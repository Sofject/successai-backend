import redisConnection from "../workers/pcronRedis.js";
import logger from "../common/utils/logger.js";
import {
  normalizePositiveInt,
  shouldReconcileStaleCap,
  shouldReconcileStaleCapOnBlock,
} from "./daily-cap-reconciliation-policy.js";

const RESERVATION_TTL_SECONDS = Number(
  process.env.CAMPAIGN_DAILY_CAP_RESERVATION_TTL_SECONDS || 60 * 60 * 72
);

const RESERVE_CAP_SCRIPT = `
local key = KEYS[1]
local limit = tonumber(ARGV[1])
local baseline = tonumber(ARGV[2])
local ttl = tonumber(ARGV[3])

if not limit or limit <= 0 then
  return {0, -1}
end

local current = redis.call("GET", key)
if not current then
  redis.call("SET", key, baseline, "EX", ttl, "NX")
  current = redis.call("GET", key)
end

current = tonumber(current) or baseline
if current >= limit then
  return {0, current}
end

local nextValue = redis.call("INCR", key)
if ttl and ttl > 0 then
  redis.call("EXPIRE", key, ttl)
end

return {1, nextValue}
`;

const RELEASE_CAP_SCRIPT = `
local key = KEYS[1]
local current = redis.call("GET", key)
if not current then
  return -1
end

current = tonumber(current) or 0
if current <= 0 then
  redis.call("DEL", key)
  return 0
end

local nextValue = redis.call("DECR", key)
if nextValue <= 0 then
  redis.call("DEL", key)
  return 0
end

return nextValue
`;

const RECONCILE_CAP_SCRIPT = `
local key = KEYS[1]
local target = tonumber(ARGV[1])
local min_current = tonumber(ARGV[2])
local ttl = tonumber(ARGV[3])

local current = redis.call("GET", key)
if not current then
  return {-1, -1}
end

current = tonumber(current) or 0
target = tonumber(target) or 0
min_current = tonumber(min_current) or 0

if current < min_current or current <= target then
  return {0, current}
end

redis.call("SET", key, target)
if ttl and ttl > 0 then
  redis.call("EXPIRE", key, ttl)
end

return {1, target}
`;

function buildCapKey(scope, scopeId, windowKey) {
  return `campaign:v2:daily-cap:${scope}:${String(scopeId)}:${String(windowKey)}`;
}

async function reconcileStaleCapSlot({
  key,
  scope,
  scopeId,
  windowKey,
  current,
  baseline,
  limit,
  reason = "aged_stale_cap",
} = {}) {
  if (!key) {
    return { reconciled: false, current };
  }

  const ttl = await redisConnection.ttl(key);
  const shouldReconcile =
    reason === "blocking_limit_reached"
      ? shouldReconcileStaleCapOnBlock({
          current,
          baseline,
          limit,
        })
      : shouldReconcileStaleCap({
          current,
          baseline,
          limit,
          ttlSeconds: ttl,
          reservationTtlSeconds: RESERVATION_TTL_SECONDS,
        });

  if (!shouldReconcile) {
    return { reconciled: false, current };
  }

  const safeTtl = ttl > 0 ? ttl : RESERVATION_TTL_SECONDS;
  const [reconciledRaw, nextRaw] = await redisConnection.eval(
    RECONCILE_CAP_SCRIPT,
    1,
    key,
    baseline,
    current,
    safeTtl
  );
  const reconciled = Number(reconciledRaw || 0) === 1;
  const next = Number(nextRaw);

  if (reconciled) {
    logger.warn("[CampaignDailyCap] Reconciled stale Redis cap reservation", {
      scope,
      scopeId,
      windowKey,
      key,
      reason,
      limit,
      previous: current,
      baseline,
      next,
      ttl: safeTtl,
    });
  }

  return {
    reconciled,
    current: Number.isFinite(next) && next >= 0 ? next : current,
  };
}

async function getDailyCapSlotSnapshot({
  scope,
  scopeId,
  windowKey,
  dailyLimit,
  baselineCount = 0,
}) {
  const normalizedScopeId = scopeId ? String(scopeId) : null;
  const normalizedWindowKey = windowKey ? String(windowKey) : null;
  const limit = normalizePositiveInt(dailyLimit, 0);
  const baseline = Math.max(0, normalizePositiveInt(baselineCount, 0));

  if (!normalizedScopeId || !normalizedWindowKey || limit <= 0) {
    return {
      allowed: false,
      reason: "invalid_reservation_input",
      scope,
      scopeId: normalizedScopeId,
      windowKey: normalizedWindowKey,
      limit,
      baseline,
      current: baseline,
      remaining: Math.max(0, limit - baseline),
      key: null,
    };
  }

  const key = buildCapKey(scope, normalizedScopeId, normalizedWindowKey);
  const currentRaw = await redisConnection.get(key);
  let current = Math.max(baseline, Number(currentRaw || 0));
  const reconciliation = await reconcileStaleCapSlot({
    key,
    scope,
    scopeId: normalizedScopeId,
    windowKey: normalizedWindowKey,
    current,
    baseline,
    limit,
    reason: current >= limit ? "blocking_limit_reached" : "snapshot_check",
  });
  if (reconciliation.reconciled) {
    current = Math.max(baseline, reconciliation.current);
  }

  return {
    allowed: current < limit,
    reason: reconciliation.reconciled
      ? "stale_reservation_reconciled"
      : current < limit
        ? "reservation_available"
        : "limit_reached",
    scope,
    scopeId: normalizedScopeId,
    windowKey: normalizedWindowKey,
    limit,
    baseline,
    current,
    remaining: Math.max(0, limit - current),
    key,
    reconciled: reconciliation.reconciled,
  };
}

async function reserveDailyCapSlot({
  scope,
  scopeId,
  windowKey,
  dailyLimit,
  baselineCount = 0,
}) {
  const normalizedScopeId = scopeId ? String(scopeId) : null;
  const normalizedWindowKey = windowKey ? String(windowKey) : null;
  const limit = normalizePositiveInt(dailyLimit, 0);
  const baseline = Math.max(0, normalizePositiveInt(baselineCount, 0));

  if (!normalizedScopeId || !normalizedWindowKey || limit <= 0) {
    return {
      allowed: false,
      reason: "invalid_reservation_input",
      scope,
      scopeId: normalizedScopeId,
      windowKey: normalizedWindowKey,
      limit,
      current: baseline,
      key: null,
    };
  }

  const key = buildCapKey(scope, normalizedScopeId, normalizedWindowKey);
  const [allowedRaw, currentRaw] = await redisConnection.eval(
    RESERVE_CAP_SCRIPT,
    1,
    key,
    limit,
    baseline,
    RESERVATION_TTL_SECONDS
  );
  if (Number(allowedRaw) !== 1) {
    const current = Number(currentRaw) || 0;
    const reconciliation = await reconcileStaleCapSlot({
      key,
      scope,
      scopeId: normalizedScopeId,
      windowKey: normalizedWindowKey,
      current,
      baseline,
      limit,
      reason: "blocking_limit_reached",
    });

    if (reconciliation.reconciled) {
      return reserveDailyCapSlot({
        scope,
        scopeId: normalizedScopeId,
        windowKey: normalizedWindowKey,
        dailyLimit: limit,
        baselineCount: baseline,
      });
    }
  }

  return {
    allowed: Number(allowedRaw) === 1,
    reason: Number(allowedRaw) === 1 ? "reserved" : "limit_reached",
    scope,
    scopeId: normalizedScopeId,
    windowKey: normalizedWindowKey,
    limit,
    current: Number(currentRaw) || 0,
    key,
  };
}

export const __testables = {
  shouldReconcileStaleCap,
  shouldReconcileStaleCapOnBlock,
};

async function releaseDailyCapSlot({ scope, scopeId, windowKey }) {
  const normalizedScopeId = scopeId ? String(scopeId) : null;
  const normalizedWindowKey = windowKey ? String(windowKey) : null;
  if (!normalizedScopeId || !normalizedWindowKey) {
    return { released: false, reason: "invalid_reservation_input" };
  }

  const key = buildCapKey(scope, normalizedScopeId, normalizedWindowKey);
  const current = await redisConnection.eval(RELEASE_CAP_SCRIPT, 1, key);
  return {
    released: true,
    scope,
    scopeId: normalizedScopeId,
    windowKey: normalizedWindowKey,
    current: Number(current) || 0,
    key,
  };
}

export async function reserveAccountDailyCapSlot({
  accountId,
  windowKey,
  dailyLimit,
  baselineCount = 0,
}) {
  return reserveDailyCapSlot({
    scope: "account",
    scopeId: accountId,
    windowKey,
    dailyLimit,
    baselineCount,
  });
}

export async function releaseAccountDailyCapSlot({
  accountId,
  windowKey,
}) {
  return releaseDailyCapSlot({
    scope: "account",
    scopeId: accountId,
    windowKey,
  });
}

export async function getAccountDailyCapSlotSnapshot({
  accountId,
  windowKey,
  dailyLimit,
  baselineCount = 0,
}) {
  return getDailyCapSlotSnapshot({
    scope: "account",
    scopeId: accountId,
    windowKey,
    dailyLimit,
    baselineCount,
  });
}

export async function reserveCampaignDailyCapSlot({
  campaignId,
  windowKey,
  dailyLimit,
  baselineCount = 0,
}) {
  return reserveDailyCapSlot({
    scope: "campaign",
    scopeId: campaignId,
    windowKey,
    dailyLimit,
    baselineCount,
  });
}

export async function releaseCampaignDailyCapSlot({
  campaignId,
  windowKey,
}) {
  return releaseDailyCapSlot({
    scope: "campaign",
    scopeId: campaignId,
    windowKey,
  });
}

export async function getCampaignDailyCapSlotSnapshot({
  campaignId,
  windowKey,
  dailyLimit,
  baselineCount = 0,
}) {
  return getDailyCapSlotSnapshot({
    scope: "campaign",
    scopeId: campaignId,
    windowKey,
    dailyLimit,
    baselineCount,
  });
}
