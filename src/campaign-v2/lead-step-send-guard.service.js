import redisConnection from "../workers/pcronRedis.js";
import CampaignEmail from "../campaigns/models/campaign-email.model.js";
import { buildDeterministicIdempotencyKey } from "../common/utils/idempotencyKey.js";

const ENABLED =
  (process.env.V2_LEAD_STEP_SEND_GUARD_ENABLED || "true").toLowerCase() === "true";
const KEY_PREFIX =
  process.env.V2_LEAD_STEP_SEND_GUARD_PREFIX || "v2:campaign:lead_step_send";
const LOCK_TTL_SECONDS = Number(
  process.env.V2_LEAD_STEP_SEND_GUARD_LOCK_TTL_SECONDS || 900
);
const SENT_TTL_SECONDS = Number(
  process.env.V2_LEAD_STEP_SEND_GUARD_SENT_TTL_SECONDS || 60 * 60 * 24 * 30
);

function toId(value) {
  if (value == null || value === "") return "";
  if (typeof value === "string") return value;
  if (typeof value === "object") {
    const objectId = value._id || (typeof value.id === "string" ? value.id : null);
    if (objectId) return String(objectId);
  }
  return value?.toString?.() || String(value);
}

function toNumber(value, fallback = 0) {
  const number = Number(value);
  return Number.isFinite(number) ? number : fallback;
}

function normalizeGuardParts(parts = {}) {
  return {
    workspaceId: toId(parts.workspaceId),
    campaignId: toId(parts.campaignId),
    leadId: toId(parts.leadId),
    sequenceId: toId(parts.sequenceId),
    sequenceStep: toNumber(parts.sequenceStep, 0),
    channel: String(parts.channel || "email").trim().toLowerCase() || "email",
  };
}

function hasRequiredGuardParts(parts = {}) {
  return Boolean(
    parts.campaignId &&
      parts.leadId &&
      parts.sequenceId &&
      parts.sequenceStep > 0 &&
      parts.channel
  );
}

function lockKey(fingerprint) {
  return `${KEY_PREFIX}:lock:${fingerprint}`;
}

function sentKey(fingerprint) {
  return `${KEY_PREFIX}:sent:${fingerprint}`;
}

export function isLeadStepSendGuardEnabled() {
  return ENABLED;
}

export function createLeadStepGuardToken() {
  if (globalThis.crypto?.randomUUID) return globalThis.crypto.randomUUID();
  return `${Date.now()}-${Math.random().toString(16).slice(2)}`;
}

export function buildLeadStepSendKey(parts = {}) {
  const normalized = normalizeGuardParts(parts);
  if (!hasRequiredGuardParts(normalized)) return null;
  return buildDeterministicIdempotencyKey({
    ...normalized,
    accountScope: "global",
  });
}

export function buildLeadStepSendKeyFromPayload(payload = {}) {
  return buildLeadStepSendKey({
    workspaceId: payload.workspaceId,
    campaignId: payload.campaignId,
    leadId: payload.leadId,
    sequenceId: payload.sequenceId,
    sequenceStep: payload.sequenceStep,
    channel: payload.channel || "email",
  });
}

export function buildLeadStepDuplicateFilter(payload = {}) {
  const campaignId = toId(payload.campaignId);
  const leadId = toId(payload.leadId);
  const sequenceId = toId(payload.sequenceId);
  const sequenceStep = toNumber(payload.sequenceStep, 0);

  if (!campaignId || !leadId || !sequenceId || sequenceStep <= 0) return null;
  return {
    campaign_id: campaignId,
    lead_id: leadId,
    sequence_id: sequenceId,
    sequence_step: sequenceStep,
    isDeleted: { $ne: true },
  };
}

export async function findExistingLeadStepSend(payload = {}) {
  const filter = buildLeadStepDuplicateFilter(payload);
  if (!filter) return null;
  return CampaignEmail.findOne(filter, {
    _id: 1,
    unique_id: 1,
    idempotency_key: 1,
    message_id: 1,
    campaign_id: 1,
    lead_id: 1,
    sequence_id: 1,
    sequence_step: 1,
    sent_on: 1,
    createdAt: 1,
  }).lean();
}

export async function acquireLeadStepSendGuard(fingerprint, token) {
  if (!fingerprint || !token) {
    return { acquired: false, reason: "missing_guard_input" };
  }

  const existingSent = await redisConnection.get(sentKey(fingerprint));
  if (existingSent) {
    return {
      acquired: false,
      reason: "lead_step_already_sent_marker",
      sentMarker: existingSent,
    };
  }

  const key = lockKey(fingerprint);
  const value = JSON.stringify({ token, createdAt: Date.now() });
  const result = await redisConnection.set(key, value, "EX", LOCK_TTL_SECONDS, "NX");
  if (result === "OK") return { acquired: true };

  const [ttlMs, owner] = await Promise.all([
    redisConnection.pttl(key),
    redisConnection.get(key),
  ]);
  return {
    acquired: false,
    reason: "lead_step_send_inflight",
    ttlMs,
    owner,
  };
}

export async function releaseLeadStepSendGuard(fingerprint, token) {
  if (!fingerprint || !token) return false;
  const script = `
    local current = redis.call("GET", KEYS[1])
    if not current then return 0 end
    local ok, decoded = pcall(cjson.decode, current)
    if not ok or not decoded then return 0 end
    if decoded.token == ARGV[1] then
      redis.call("DEL", KEYS[1])
      return 1
    end
    return 0
  `;
  try {
    const released = await redisConnection.eval(script, 1, lockKey(fingerprint), token);
    return released === 1;
  } catch {
    return false;
  }
}

export async function markLeadStepSendGuardSent(fingerprint, metadata = {}) {
  if (!fingerprint) return;
  const payload = JSON.stringify({
    sentAt: Date.now(),
    messageId: metadata.messageId || null,
    traceId: metadata.traceId || null,
    accountId: metadata.accountId || null,
  });
  await redisConnection.set(sentKey(fingerprint), payload, "EX", SENT_TTL_SECONDS);
}
