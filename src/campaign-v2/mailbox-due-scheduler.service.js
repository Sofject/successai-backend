import mongoose from "mongoose";
import redisConnection from "../workers/pcronRedis.js";
import logger from "../common/utils/logger.js";
import Account from "../account/models/account.model.js";
import AccountStatus from "../account/enum/account-status.enum.js";

const DUE_ZSET_KEY =
  process.env.MAILBOX_DUE_SCHEDULER_KEY || "campaign:v2:mailbox_due";
const STATE_KEY_PREFIX =
  process.env.MAILBOX_DUE_SCHEDULER_STATE_PREFIX || "campaign:v2:mailbox_due:state";
const CAMPAIGNS_KEY_PREFIX =
  process.env.MAILBOX_DUE_SCHEDULER_CAMPAIGNS_PREFIX ||
  "campaign:v2:mailbox_due:campaigns";
const LEASE_KEY_PREFIX =
  process.env.MAILBOX_DUE_SCHEDULER_LEASE_PREFIX || "campaign:v2:mailbox_due:lease";

const CLAIM_DUE_MAILBOXES_SCRIPT = `
local dueKey = KEYS[1]
local leasePrefix = ARGV[1]
local nowMs = tonumber(ARGV[2])
local batchSize = tonumber(ARGV[3])
local leaseTtlMs = tonumber(ARGV[4])
local token = ARGV[5]

local dueMailboxes = redis.call("ZRANGEBYSCORE", dueKey, "-inf", nowMs, "LIMIT", 0, batchSize)
local claimed = {}

for _, mailboxId in ipairs(dueMailboxes) do
  local leaseKey = leasePrefix .. ":" .. mailboxId
  local leased = redis.call("SET", leaseKey, token, "PX", leaseTtlMs, "NX")
  if leased then
    redis.call("ZREM", dueKey, mailboxId)
    table.insert(claimed, mailboxId)
  end
end

return claimed
`;

const RELEASE_LEASE_SCRIPT = `
local leaseKey = KEYS[1]
local token = ARGV[1]
local current = redis.call("GET", leaseKey)
if current == token then
  redis.call("DEL", leaseKey)
  return 1
end
return 0
`;

function parseBool(value, fallback = false) {
  if (value == null) return fallback;
  return String(value).toLowerCase() === "true";
}

function parsePositiveInt(value, fallback) {
  const parsed = Number.parseInt(value, 10);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : fallback;
}

function parseNonNegativeInt(value, fallback) {
  const parsed = Number.parseInt(value, 10);
  return Number.isInteger(parsed) && parsed >= 0 ? parsed : fallback;
}

function toIdString(value) {
  if (!value) return null;
  if (typeof value === "string") return value;
  if (typeof value === "object") {
    const objectId = value._id || (typeof value.id === "string" ? value.id : null);
    if (objectId) return String(objectId);
  }
  return value?.toString?.() || null;
}

function normalizeEmail(email) {
  if (!email || typeof email !== "string") return null;
  const normalized = email.trim().toLowerCase();
  return normalized || null;
}

function getConfiguredCampaignEmails(campaign = {}) {
  const emails = Array.isArray(campaign?.options?.emailAccounts)
    ? campaign.options.emailAccounts
    : [];
  return Array.from(new Set(emails.map(normalizeEmail).filter(Boolean)));
}

function getCampaignDelayMs(campaign = {}) {
  const delayMinutes = parsePositiveInt(campaign?.options?.emailDelay, 3);
  return delayMinutes * 60 * 1000;
}

function getJitterMs() {
  return parseNonNegativeInt(process.env.MAILBOX_DUE_SCHEDULER_JITTER_MS, 15000);
}

function getTurnBudget() {
  return parsePositiveInt(process.env.MAILBOX_DUE_SCHEDULER_TURN_BUDGET, 1);
}

function getLeaseTtlMs() {
  return parsePositiveInt(process.env.MAILBOX_DUE_SCHEDULER_LEASE_TTL_MS, 60000);
}

function getRegistrationIntervalMs() {
  return parsePositiveInt(
    process.env.MAILBOX_DUE_SCHEDULER_REGISTRATION_INTERVAL_MS,
    60000
  );
}

function getWorkspaceAllowlist() {
  const raw = process.env.MAILBOX_DUE_SCHEDULER_WORKSPACE_ALLOWLIST || "";
  return new Set(
    raw
      .split(",")
      .map((value) => value.trim())
      .filter(Boolean)
  );
}

function getSendWorkspaceAllowlist() {
  const raw = process.env.MAILBOX_DUE_SCHEDULER_SEND_WORKSPACE_ALLOWLIST || "";
  return new Set(
    raw
      .split(",")
      .map((value) => value.trim())
      .filter(Boolean)
  );
}

function isWorkspaceAllowed(workspaceId) {
  const allowlist = getWorkspaceAllowlist();
  if (allowlist.size === 0) return true;
  return allowlist.has(String(workspaceId));
}

export function isMailboxDueSchedulerSendAllowedForWorkspace(workspaceId) {
  const allowlist = getSendWorkspaceAllowlist();
  if (allowlist.size === 0) return false;
  return allowlist.has(String(workspaceId));
}

function stateKey(mailboxId) {
  return `${STATE_KEY_PREFIX}:${String(mailboxId)}`;
}

function campaignsKey(mailboxId) {
  return `${CAMPAIGNS_KEY_PREFIX}:${String(mailboxId)}`;
}

function leaseKey(mailboxId) {
  return `${LEASE_KEY_PREFIX}:${String(mailboxId)}`;
}

function calculateNextTurnAt({ baseMs = Date.now(), delayMs = 3 * 60 * 1000 } = {}) {
  const jitter = getJitterMs();
  const jitterValue = jitter > 0 ? Math.floor(Math.random() * jitter) : 0;
  return baseMs + Math.max(0, delayMs) + jitterValue;
}

export function getMailboxDueSchedulerConfig() {
  const shadowEnabled = parseBool(process.env.MAILBOX_DUE_SCHEDULER_SHADOW_ENABLED, false);
  const sendEnabled = parseBool(process.env.MAILBOX_DUE_SCHEDULER_SEND_ENABLED, false);
  const enabled = parseBool(process.env.MAILBOX_DUE_SCHEDULER_ENABLED, false);

  return {
    enabled,
    shadowEnabled,
    sendEnabled,
    active: enabled || shadowEnabled || sendEnabled,
    dueKey: DUE_ZSET_KEY,
    batchSize: parsePositiveInt(process.env.MAILBOX_DUE_SCHEDULER_BATCH_SIZE, 100),
    pollIntervalMs: parsePositiveInt(
      process.env.MAILBOX_DUE_SCHEDULER_POLL_INTERVAL_MS,
      1000
    ),
    leaseTtlMs: getLeaseTtlMs(),
    registrationIntervalMs: getRegistrationIntervalMs(),
    turnBudget: getTurnBudget(),
    jitterMs: getJitterMs(),
    sendWorkspaceAllowlistSize: getSendWorkspaceAllowlist().size,
  };
}

export function isMailboxDueSchedulerActive() {
  return getMailboxDueSchedulerConfig().active;
}

export function isMailboxDueSchedulerSendEnabled() {
  return getMailboxDueSchedulerConfig().sendEnabled;
}

export function createMailboxDueLeaseToken() {
  if (globalThis.crypto?.randomUUID) return globalThis.crypto.randomUUID();
  return `${Date.now()}-${Math.random().toString(16).slice(2)}`;
}

export async function claimDueMailboxes({
  batchSize = getMailboxDueSchedulerConfig().batchSize,
  leaseTtlMs = getLeaseTtlMs(),
  token = createMailboxDueLeaseToken(),
  nowMs = Date.now(),
} = {}) {
  const claimed = await redisConnection.eval(
    CLAIM_DUE_MAILBOXES_SCRIPT,
    1,
    DUE_ZSET_KEY,
    LEASE_KEY_PREFIX,
    String(nowMs),
    String(batchSize),
    String(leaseTtlMs),
    token
  );

  return {
    token,
    mailboxIds: Array.isArray(claimed) ? claimed : [],
  };
}

export async function releaseMailboxDueLease(mailboxId, token) {
  if (!mailboxId || !token) return false;
  const released = await redisConnection.eval(
    RELEASE_LEASE_SCRIPT,
    1,
    leaseKey(mailboxId),
    token
  );
  return Number(released || 0) === 1;
}

export async function scheduleMailboxNextTurn({
  mailboxId,
  nextTurnAtMs,
  delayMs,
  reason = "scheduled",
} = {}) {
  if (!mailboxId) return { scheduled: false, reason: "missing_mailbox_id" };

  const score = Number.isFinite(nextTurnAtMs)
    ? nextTurnAtMs
    : calculateNextTurnAt({ delayMs });

  await redisConnection.zadd(DUE_ZSET_KEY, String(score), String(mailboxId));
  await redisConnection.hset(stateKey(mailboxId), {
    nextTurnAtMs: String(score),
    lastScheduleReason: reason,
    updatedAtMs: String(Date.now()),
  });

  return { scheduled: true, mailboxId: String(mailboxId), nextTurnAtMs: score };
}

export async function registerCampaignMailboxesForDueScheduler(campaigns = [], context = {}) {
  if (!isMailboxDueSchedulerActive()) {
    return { skipped: true, reason: "mailbox_due_scheduler_disabled" };
  }

  const campaignList = Array.isArray(campaigns) ? campaigns : [];
  const registrationIntervalMs = getRegistrationIntervalMs();
  const shardIndex = Number.parseInt(context?.shardIndex ?? 0, 10);
  const shardCount = Number.parseInt(context?.shardCount ?? 1, 10);
  const registrationGateKey = `${STATE_KEY_PREFIX}:registration_gate:${Number.isInteger(shardIndex) ? shardIndex : 0}:${Number.isInteger(shardCount) ? shardCount : 1}`;
  const gateResult = await redisConnection.set(
    registrationGateKey,
    String(Date.now()),
    "PX",
    registrationIntervalMs,
    "NX"
  );

  if (gateResult !== "OK") {
    return {
      skipped: true,
      reason: "registration_interval_active",
      registrationIntervalMs,
    };
  }

  const workspaceIds = new Set();
  const emails = new Set();
  const emailVariants = new Set();
  const campaignByWorkspaceEmail = new Map();

  for (const campaign of campaignList) {
    const campaignId = toIdString(campaign?._id);
    const workspaceId = toIdString(campaign?.workspaceId);
    if (!campaignId || !workspaceId) continue;
    if (!isWorkspaceAllowed(workspaceId)) continue;

    const rawCampaignEmails = Array.isArray(campaign?.options?.emailAccounts)
      ? campaign.options.emailAccounts.filter((email) => typeof email === "string")
      : [];
    const campaignEmails = getConfiguredCampaignEmails(campaign);
    if (!campaignEmails.length) continue;

    workspaceIds.add(workspaceId);
    for (const rawEmail of rawCampaignEmails) {
      const trimmed = rawEmail.trim();
      if (trimmed) emailVariants.add(trimmed);
    }
    for (const email of campaignEmails) {
      emails.add(email);
      const key = `${workspaceId}:${email}`;
      if (!campaignByWorkspaceEmail.has(key)) {
        campaignByWorkspaceEmail.set(key, []);
      }
      campaignByWorkspaceEmail.get(key).push({
        campaignId,
        delayMs: getCampaignDelayMs(campaign),
      });
    }
  }

  if (!workspaceIds.size || !emails.size) {
    return { registered: 0, reason: "no_campaign_mailboxes" };
  }

  const accounts = await Account.find(
    {
      workspaceId: {
        $in: Array.from(workspaceIds)
          .filter((workspaceId) => mongoose.Types.ObjectId.isValid(workspaceId))
          .map((workspaceId) => new mongoose.Types.ObjectId(workspaceId)),
      },
      email: { $in: Array.from(new Set([...emails, ...emailVariants])) },
      status: AccountStatus.Connected,
      isPaused: { $ne: true },
    },
    {
      _id: 1,
      email: 1,
      workspaceId: 1,
      provider: 1,
      "campaign.dailyLimit": 1,
    }
  ).lean();

  let registered = 0;
  let campaignLinks = 0;
  const nowMs = Date.now();
  const pipeline = redisConnection.pipeline();

  for (const account of accounts) {
    const mailboxId = toIdString(account?._id);
    const workspaceId = toIdString(account?.workspaceId);
    const email = normalizeEmail(account?.email);
    if (!mailboxId || !workspaceId || !email) continue;

    const linkedCampaigns = campaignByWorkspaceEmail.get(`${workspaceId}:${email}`) || [];
    if (!linkedCampaigns.length) continue;

    const minDelayMs = linkedCampaigns.reduce(
      (min, item) => Math.min(min, Number(item.delayMs || 3 * 60 * 1000)),
      3 * 60 * 1000
    );
    const nextTurnAtMs = nowMs + Math.floor(Math.random() * Math.max(1, getJitterMs()));

    pipeline.zadd(DUE_ZSET_KEY, "NX", String(nextTurnAtMs), mailboxId);
    pipeline.hset(stateKey(mailboxId), {
      mailboxId,
      workspaceId,
      email,
      provider: account?.provider || "unknown",
      dailyLimit: String(account?.campaign?.dailyLimit || 0),
      delayMs: String(minDelayMs),
      lastRegisteredAtMs: String(nowMs),
      updatedAtMs: String(nowMs),
    });

    const mailboxCampaignKey = campaignsKey(mailboxId);
    for (const linkedCampaign of linkedCampaigns) {
      pipeline.sadd(mailboxCampaignKey, linkedCampaign.campaignId);
      campaignLinks += 1;
    }
    pipeline.expire(mailboxCampaignKey, 60 * 60 * 24 * 3);
    pipeline.expire(stateKey(mailboxId), 60 * 60 * 24 * 3);
    registered += 1;
  }

  if (registered > 0) {
    await pipeline.exec();
  }

  logger.info("[MailboxDueScheduler] Registered campaign mailboxes", {
    inputCampaigns: campaignList.length,
    registered,
    campaignLinks,
  });

  return {
    registered,
    campaignLinks,
    inputCampaigns: campaignList.length,
  };
}

export async function getMailboxDueState(mailboxId) {
  if (!mailboxId) return null;
  const [state, campaignIds, score] = await Promise.all([
    redisConnection.hgetall(stateKey(mailboxId)),
    redisConnection.smembers(campaignsKey(mailboxId)),
    redisConnection.zscore(DUE_ZSET_KEY, String(mailboxId)),
  ]);

  return {
    ...(state || {}),
    mailboxId: String(mailboxId),
    campaignIds: Array.isArray(campaignIds) ? campaignIds : [],
    nextTurnAtMs: score ? Number(score) : Number(state?.nextTurnAtMs || 0),
  };
}

export async function recordMailboxDueTurnResult({
  mailboxId,
  selectedCampaignId = null,
  action = "shadow",
  reason = "completed",
  delayMs = null,
} = {}) {
  if (!mailboxId) return;
  const nowMs = Date.now();
  const update = {
    lastTurnAtMs: String(nowMs),
    lastTurnAction: action,
    lastTurnReason: reason,
    updatedAtMs: String(nowMs),
  };
  if (selectedCampaignId) {
    update.lastSelectedCampaignId = String(selectedCampaignId);
  }
  await redisConnection.hset(stateKey(mailboxId), update);
  await scheduleMailboxNextTurn({
    mailboxId,
    delayMs: Number(delayMs || 3 * 60 * 1000),
    reason,
  });
}
