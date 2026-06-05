import redisConnection from "../workers/pcronRedis.js";
import moment from "moment";

const RESERVATION_TTL_SECONDS = Number(
  process.env.WARMUP_DAILY_CAP_TTL_SECONDS || 60 * 60 * 26
);

const KEY_PREFIX =
  process.env.WARMUP_DAILY_CAP_PREFIX || "warmup:v2:daily-cap";

// Atomic INCR with limit check; seeds counter from DB baseline on first use
const RESERVE_SCRIPT = `
local key      = KEYS[1]
local limit    = tonumber(ARGV[1])
local baseline = tonumber(ARGV[2])
local ttl      = tonumber(ARGV[3])

if not limit or limit <= 0 then
  return {0, -1}
end

if redis.call("EXISTS", key) == 0 then
  redis.call("SET", key, baseline, "EX", ttl, "NX")
end

local current = tonumber(redis.call("GET", key) or baseline)
if current >= limit then
  return {0, current}
end

local next = redis.call("INCR", key)
redis.call("EXPIRE", key, ttl)
return {1, next}
`;

function buildCapKey(accountId) {
  const windowKey = moment().utc().format("YYYYMMDD");
  return `${KEY_PREFIX}:${String(accountId)}:${windowKey}`;
}

export async function reserveWarmupDailyCapSlot({ accountId, dailyLimit, baselineCount = 0 }) {
  const key = buildCapKey(accountId);
  const limit = Math.max(0, Math.floor(Number(dailyLimit) || 0));
  const baseline = Math.max(0, Math.floor(Number(baselineCount) || 0));

  if (!accountId || limit <= 0) {
    return { allowed: false, reason: "invalid_input", current: baseline, limit, key };
  }

  const [allowedRaw, currentRaw] = await redisConnection.eval(
    RESERVE_SCRIPT,
    1,
    key,
    limit,
    baseline,
    RESERVATION_TTL_SECONDS
  );

  return {
    allowed: Number(allowedRaw) === 1,
    reason: Number(allowedRaw) === 1 ? "reserved" : "limit_reached",
    current: Number(currentRaw) || 0,
    limit,
    key,
  };
}

export async function getWarmupDailyCapCount(accountId) {
  const key = buildCapKey(accountId);
  const raw = await redisConnection.get(key);
  return { count: raw !== null ? Number(raw) : null, key };
}

export async function releaseWarmupDailyCapSlot(accountId) {
  const key = buildCapKey(accountId);
  const script = `
local key = KEYS[1]
if redis.call("EXISTS", key) == 0 then
  return 0
end

local current = tonumber(redis.call("GET", key) or "0")
if current <= 0 then
  redis.call("SET", key, 0)
  return 0
end

return redis.call("DECR", key)
`;

  const currentRaw = await redisConnection.eval(script, 1, key);
  return { count: Number(currentRaw) || 0, key };
}
