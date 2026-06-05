import redisConnection from "../workers/pcronRedis.js";
import { buildDeterministicIdempotencyKey } from "../common/utils/idempotencyKey.js";

const ENABLED =
  (process.env.V2_SEND_IDEMPOTENCY_ENABLED || "true").toLowerCase() === "true";
const KEY_PREFIX = process.env.V2_SEND_IDEMPOTENCY_PREFIX || "v2:send:idempotency";
const LOCK_TTL_SECONDS = Number(process.env.V2_SEND_IDEMPOTENCY_LOCK_TTL_SECONDS || 600);
const LOCK_RENEW_INTERVAL_SECONDS = Number(
  process.env.V2_SEND_IDEMPOTENCY_LOCK_RENEW_INTERVAL_SECONDS || 120
);
const LOCK_MAX_RENEW_WINDOW_SECONDS = Number(
  process.env.V2_SEND_IDEMPOTENCY_LOCK_MAX_RENEW_WINDOW_SECONDS || 1800
);
const SENT_TTL_SECONDS = Number(process.env.V2_SEND_IDEMPOTENCY_SENT_TTL_SECONDS || 60 * 60 * 24 * 14);

function toId(value) {
  if (!value) return "none";
  if (typeof value === "string") return value;
  if (value?.toString) return value.toString();
  return String(value);
}

function lockKey(fingerprint) {
  return `${KEY_PREFIX}:lock:${fingerprint}`;
}

function sentKey(fingerprint) {
  return `${KEY_PREFIX}:sent:${fingerprint}`;
}

export function isSendIdempotencyEnabled() {
  return ENABLED;
}

export function getSendClaimRenewIntervalMs() {
  const seconds = Number.isFinite(LOCK_RENEW_INTERVAL_SECONDS) && LOCK_RENEW_INTERVAL_SECONDS > 0
    ? LOCK_RENEW_INTERVAL_SECONDS
    : 120;
  return seconds * 1000;
}

export function createClaimToken() {
  if (globalThis.crypto?.randomUUID) return globalThis.crypto.randomUUID();
  return `${Date.now()}-${Math.random().toString(16).slice(2)}`;
}

export function buildSendIdempotencyKey({
  workspaceId,
  campaignId,
  leadId,
  sequenceId,
  sequenceStep,
  channel = "email",
  accountScope,
} = {}) {
  return buildDeterministicIdempotencyKey({
    workspaceId,
    campaignId,
    leadId,
    sequenceId,
    sequenceStep,
    channel,
    accountScope,
  });
}

export function buildSendFingerprint(campaignEmail, account) {
  return buildSendIdempotencyKey({
    workspaceId: toId(campaignEmail?.workspaceId),
    campaignId: toId(campaignEmail?.campaign_id),
    leadId: toId(campaignEmail?.lead_id),
    sequenceId: toId(campaignEmail?.sequence_id),
    sequenceStep: Number(campaignEmail?.sequence_step || 0),
    channel: "email",
    accountScope: toId(campaignEmail?.from || account?._id || "auto"),
  });
}

export async function acquireSendClaim(fingerprint, claimToken) {
  const key = lockKey(fingerprint);
  const value = JSON.stringify({ claimToken, createdAt: Date.now() });
  const result = await redisConnection.set(key, value, "EX", LOCK_TTL_SECONDS, "NX");
  if (result === "OK") {
    return { acquired: true };
  }

  const [ttlMs, ownerRaw] = await Promise.all([
    redisConnection.pttl(key),
    redisConnection.get(key),
  ]);

  return {
    acquired: false,
    ttlMs,
    owner: ownerRaw || null,
  };
}

export async function releaseSendClaim(fingerprint, claimToken) {
  const key = lockKey(fingerprint);
  const script = `
    local current = redis.call("GET", KEYS[1])
    if not current then return 0 end
    local decoded = cjson.decode(current)
    if decoded and decoded.claimToken == ARGV[1] then
      redis.call("DEL", KEYS[1])
      return 1
    end
    return 0
  `;
  try {
    const released = await redisConnection.eval(script, 1, key, claimToken);
    return released === 1;
  } catch (error) {
    return false;
  }
}

export async function renewSendClaim(fingerprint, claimToken) {
  const key = lockKey(fingerprint);
  const nowMs = Date.now();
  const maxWindowMs = LOCK_MAX_RENEW_WINDOW_SECONDS * 1000;
  const script = `
    local current = redis.call("GET", KEYS[1])
    if not current then return -1 end
    local ok, decoded = pcall(cjson.decode, current)
    if not ok or not decoded then return -4 end
    if decoded.claimToken ~= ARGV[1] then return -2 end
    local createdAt = tonumber(decoded.createdAt or 0)
    local nowMs = tonumber(ARGV[2])
    local maxWindowMs = tonumber(ARGV[3])
    if createdAt > 0 and maxWindowMs > 0 and (nowMs - createdAt) > maxWindowMs then
      return -3
    end
    redis.call("EXPIRE", KEYS[1], tonumber(ARGV[4]))
    return 1
  `;
  try {
    const renewed = await redisConnection.eval(
      script,
      1,
      key,
      claimToken,
      String(nowMs),
      String(maxWindowMs),
      String(LOCK_TTL_SECONDS)
    );
    if (renewed === 1) return { renewed: true };
    if (renewed === -1) return { renewed: false, reason: "missing_lock" };
    if (renewed === -2) return { renewed: false, reason: "token_mismatch" };
    if (renewed === -3) return { renewed: false, reason: "max_window_exceeded" };
    return { renewed: false, reason: "invalid_lock_payload" };
  } catch (error) {
    return { renewed: false, reason: "redis_error", error: error?.message || String(error) };
  }
}

export async function isFingerprintMarkedSent(fingerprint) {
  const exists = await redisConnection.exists(sentKey(fingerprint));
  return exists === 1;
}

export async function markFingerprintSent(fingerprint, messageId = null) {
  const key = sentKey(fingerprint);
  const payload = JSON.stringify({
    messageId: messageId || null,
    sentAt: Date.now(),
  });
  await redisConnection.set(key, payload, "EX", SENT_TTL_SECONDS);
}

