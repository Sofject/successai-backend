import redisConnection from "../workers/pcronRedis.js";

const ENABLED =
  (process.env.V2_ACCOUNT_FAIRNESS_ENABLED || "false").toLowerCase() === "true";
const KEY_PREFIX =
  process.env.V2_ACCOUNT_FAIRNESS_PREFIX || "v2:campaign:account_fairness";
const WINDOW_SECONDS = Number(process.env.V2_ACCOUNT_FAIRNESS_WINDOW_SECONDS || 60);
const MAX_SKEW_PER_WINDOW = Number(
  process.env.V2_ACCOUNT_FAIRNESS_MAX_SKEW_PER_WINDOW || 3
);

function toId(value) {
  if (!value) return "none";
  if (typeof value === "string") return value;
  if (value?.toString) return value.toString();
  return String(value);
}

function sanitizeWindowSeconds() {
  return Number.isFinite(WINDOW_SECONDS) && WINDOW_SECONDS > 0 ? WINDOW_SECONDS : 60;
}

function normalizeCampaignIds(campaignIds = []) {
  return Array.from(
    new Set(
      (campaignIds || [])
        .map((campaignId) => toId(campaignId))
        .filter((campaignId) => campaignId && campaignId !== "none")
    )
  ).sort();
}

function statsKey(accountId, windowKey) {
  return `${KEY_PREFIX}:window:${toId(accountId)}:${String(windowKey)}`;
}

export function isAccountFairnessEnabled() {
  return ENABLED;
}

export function getAccountFairnessWindowSeconds() {
  return sanitizeWindowSeconds();
}

export function getAccountFairnessMaxSkewPerWindow() {
  return Number.isFinite(MAX_SKEW_PER_WINDOW) && MAX_SKEW_PER_WINDOW >= 0
    ? MAX_SKEW_PER_WINDOW
    : 3;
}

export function getAccountFairnessWindowKey(nowMs = Date.now()) {
  const windowMs = getAccountFairnessWindowSeconds() * 1000;
  return Math.floor(Number(nowMs || Date.now()) / windowMs);
}

export async function tryClaimFairAccountTurn({
  accountId,
  campaignId,
  competingCampaignIds = [],
  windowKey = getAccountFairnessWindowKey(),
} = {}) {
  const normalizedAccountId = toId(accountId);
  const normalizedCampaignId = toId(campaignId);
  const normalizedCampaignIds = normalizeCampaignIds([
    ...competingCampaignIds,
    normalizedCampaignId,
  ]);

  if (!ENABLED || normalizedCampaignIds.length <= 1) {
    return {
      allowed: true,
      bypassed: !ENABLED,
      reason: normalizedCampaignIds.length <= 1 ? "single_campaign" : "disabled",
      selectedCampaignId: normalizedCampaignId,
      competingCampaignIds: normalizedCampaignIds,
      windowKey: String(windowKey),
    };
  }

  const nowMs = Date.now();
  const ttlSeconds = getAccountFairnessWindowSeconds();
  const maxSkewPerWindow = getAccountFairnessMaxSkewPerWindow();
  const script = `
    local statsKey = KEYS[1]
    local campaignId = ARGV[1]
    local ttlSeconds = tonumber(ARGV[2])
    local nowMs = ARGV[3]
    local count = tonumber(ARGV[4])
    local maxSkew = tonumber(ARGV[5]) or 0

    local competing = {}
    for i = 1, count do
      competing[i] = ARGV[5 + i]
    end

    local currentServed = tonumber(redis.call("HGET", statsKey, "served:" .. campaignId) or "0")
    local minServed = nil
    local selectedCampaign = campaignId

    for i = 1, count do
      local competingCampaignId = competing[i]
      local served = tonumber(redis.call("HGET", statsKey, "served:" .. competingCampaignId) or "0")
      if (minServed == nil) or (served < minServed) then
        minServed = served
        selectedCampaign = competingCampaignId
      end
    end

    if minServed == nil then
      minServed = 0
    end

    redis.call("HSET", statsKey,
      "selectedCampaignId", selectedCampaign,
      "updatedAt", nowMs,
      "lastEvaluatedCampaignId", campaignId,
      "lastEvaluatedServedCount", currentServed,
      "lastMinServedCount", minServed
    )
    redis.call("EXPIRE", statsKey, ttlSeconds * 10)

    if currentServed <= (minServed + maxSkew) then
      redis.call("HINCRBY", statsKey, "acceptedCount", 1)
      redis.call("HINCRBY", statsKey, "accepted:" .. campaignId, 1)
      return {1, selectedCampaign, currentServed, minServed}
    end

    redis.call("HINCRBY", statsKey, "deferredCount", 1)
    redis.call("HINCRBY", statsKey, "deferred:" .. campaignId, 1)
    return {0, selectedCampaign, currentServed, minServed}
  `;

  const result = await redisConnection.eval(
    script,
    1,
    statsKey(normalizedAccountId, windowKey),
    normalizedCampaignId,
    String(ttlSeconds),
    String(nowMs),
    String(normalizedCampaignIds.length),
    String(maxSkewPerWindow),
    ...normalizedCampaignIds
  );

  return {
    allowed: Number(result?.[0] || 0) === 1,
    bypassed: false,
    reason:
      Number(result?.[0] || 0) === 1 ? "within_skew_budget" : "skew_budget_exceeded",
    selectedCampaignId: String(result?.[1] || normalizedCampaignId),
    currentServedCount: Number(result?.[2] || 0),
    minServedCount: Number(result?.[3] || 0),
    competingCampaignIds: normalizedCampaignIds,
    windowKey: String(windowKey),
  };
}

export async function recordFairAccountServed({
  accountId,
  campaignId,
  windowKey = getAccountFairnessWindowKey(),
  acceptedCount = 1,
} = {}) {
  if (!ENABLED) return { recorded: false, reason: "disabled" };

  const normalizedAccountId = toId(accountId);
  const normalizedCampaignId = toId(campaignId);
  const key = statsKey(normalizedAccountId, windowKey);
  const ttlSeconds = getAccountFairnessWindowSeconds();

  await redisConnection.hset(
    key,
    "lastServedCampaignId",
    normalizedCampaignId,
    "lastServedAt",
    String(Date.now())
  );
  await redisConnection.hincrby(key, "servedCount", Number(acceptedCount || 0));
  await redisConnection.hincrby(
    key,
    `served:${normalizedCampaignId}`,
    Number(acceptedCount || 0)
  );
  await redisConnection.expire(key, ttlSeconds * 10);

  return {
    recorded: true,
    accountId: normalizedAccountId,
    campaignId: normalizedCampaignId,
    windowKey: String(windowKey),
  };
}

export async function reconcileFairAccountServedOutcome({
  accountId,
  campaignId,
  traceId,
  outcome = "confirm",
  windowKey = getAccountFairnessWindowKey(),
} = {}) {
  if (!ENABLED) return { recorded: false, reason: "disabled" };

  const normalizedAccountId = toId(accountId);
  const normalizedCampaignId = toId(campaignId);
  const normalizedTraceId = toId(traceId);
  const normalizedOutcome = String(outcome || "confirm").toLowerCase();
  const key = statsKey(normalizedAccountId, windowKey);
  const ttlSeconds = getAccountFairnessWindowSeconds();

  if (!normalizedTraceId || normalizedTraceId === "none") {
    return { recorded: false, reason: "missing_trace_id" };
  }

  const eventField = `outcome:${normalizedTraceId}`;
  const script = `
    local key = KEYS[1]
    local eventField = ARGV[1]
    local campaignId = ARGV[2]
    local outcome = ARGV[3]
    local ttlSeconds = tonumber(ARGV[4])

    if redis.call("HEXISTS", key, eventField) == 1 then
      return {0, redis.call("HGET", key, eventField)}
    end

    if outcome == "revert" then
      local servedCount = tonumber(redis.call("HGET", key, "servedCount") or "0")
      if servedCount > 0 then
        redis.call("HINCRBY", key, "servedCount", -1)
      end

      local campaignServedKey = "served:" .. campaignId
      local campaignServed = tonumber(redis.call("HGET", key, campaignServedKey) or "0")
      if campaignServed > 0 then
        redis.call("HINCRBY", key, campaignServedKey, -1)
      end

      redis.call("HINCRBY", key, "revertedCount", 1)
      redis.call("HINCRBY", key, "reverted:" .. campaignId, 1)
    else
      redis.call("HINCRBY", key, "confirmedCount", 1)
      redis.call("HINCRBY", key, "confirmed:" .. campaignId, 1)
    end

    redis.call("HSET", key, eventField, outcome)
    redis.call("EXPIRE", key, ttlSeconds * 10)
    return {1, outcome}
  `;

  const result = await redisConnection.eval(
    script,
    1,
    key,
    eventField,
    normalizedCampaignId,
    normalizedOutcome,
    String(ttlSeconds)
  );

  return {
    recorded: Number(result?.[0] || 0) === 1,
    outcome: String(result?.[1] || normalizedOutcome),
    accountId: normalizedAccountId,
    campaignId: normalizedCampaignId,
    traceId: normalizedTraceId,
    windowKey: String(windowKey),
  };
}

export async function getAccountFairnessWindowState(
  accountId,
  windowKey = getAccountFairnessWindowKey()
) {
  const normalizedAccountId = toId(accountId);
  const key = statsKey(normalizedAccountId, windowKey);
  const data = await redisConnection.hgetall(key);
  return {
    accountId: normalizedAccountId,
    windowKey: String(windowKey),
    enabled: ENABLED,
    state: data || {},
  };
}
