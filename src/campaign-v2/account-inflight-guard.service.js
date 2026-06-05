import crypto from "crypto";
import redisConnection from "../workers/pcronRedis.js";

const ENABLED =
  (process.env.V2_ACCOUNT_INFLIGHT_GUARD_ENABLED || "true").toLowerCase() === "true";
const KEY_PREFIX =
  process.env.V2_ACCOUNT_INFLIGHT_PREFIX || "v2:campaign:account_inflight";
const MAX_INFLIGHT_PER_ACCOUNT = Number(process.env.V2_ACCOUNT_INFLIGHT_MAX || 2);
const SLOT_TTL_SECONDS = Number(process.env.V2_ACCOUNT_INFLIGHT_SLOT_TTL_SECONDS || 60);

function keyForAccount(accountId) {
  return `${KEY_PREFIX}:${String(accountId)}`;
}

function extractAccountIdFromKey(key) {
  const prefix = `${KEY_PREFIX}:`;
  if (!key || !key.startsWith(prefix)) return null;
  return key.slice(prefix.length) || null;
}

export function createInflightToken() {
  if (crypto.randomUUID) return crypto.randomUUID();
  return `${Date.now()}-${Math.random().toString(16).slice(2)}`;
}

export function isAccountInflightGuardEnabled() {
  return ENABLED;
}

export function getAccountInflightMax() {
  return MAX_INFLIGHT_PER_ACCOUNT;
}

export async function acquireAccountInflightSlot(accountId, token) {
  if (!ENABLED) {
    return { acquired: true, bypassed: true, max: MAX_INFLIGHT_PER_ACCOUNT, active: 0 };
  }

  const key = keyForAccount(accountId);
  const nowMs = Date.now();
  const ttlMs = SLOT_TTL_SECONDS * 1000;

  const script = `
    local key = KEYS[1]
    local nowMs = tonumber(ARGV[1])
    local ttlMs = tonumber(ARGV[2])
    local token = ARGV[3]
    local maxSlots = tonumber(ARGV[4])

    redis.call("ZREMRANGEBYSCORE", key, "-inf", nowMs - ttlMs)
    local active = redis.call("ZCARD", key)
    if active < maxSlots then
      redis.call("ZADD", key, nowMs, token)
      redis.call("PEXPIRE", key, ttlMs * 2)
      return {1, active + 1}
    end
    return {0, active}
  `;

  const result = await redisConnection.eval(
    script,
    1,
    key,
    String(nowMs),
    String(ttlMs),
    token,
    String(MAX_INFLIGHT_PER_ACCOUNT)
  );

  const acquired = Number(result?.[0]) === 1;
  const active = Number(result?.[1] || 0);

  return {
    acquired,
    active,
    max: MAX_INFLIGHT_PER_ACCOUNT,
    bypassed: false,
  };
}

export async function releaseAccountInflightSlot(accountId, token) {
  if (!ENABLED || !token) return false;
  const key = keyForAccount(accountId);

  const script = `
    local key = KEYS[1]
    local token = ARGV[1]
    local removed = redis.call("ZREM", key, token)
    if redis.call("ZCARD", key) == 0 then
      redis.call("DEL", key)
    end
    return removed
  `;

  try {
    const removed = await redisConnection.eval(script, 1, key, token);
    return Number(removed) > 0;
  } catch {
    return false;
  }
}

export async function getAccountInflightSnapshot(accountId) {
  if (!ENABLED) {
    return {
      active: 0,
      max: MAX_INFLIGHT_PER_ACCOUNT,
      enabled: false,
    };
  }

  const key = keyForAccount(accountId);
  const nowMs = Date.now();
  const ttlMs = SLOT_TTL_SECONDS * 1000;
  const active = Number(await redisConnection.zcount(key, nowMs - ttlMs, "+inf")) || 0;

  return {
    active,
    max: MAX_INFLIGHT_PER_ACCOUNT,
    enabled: true,
  };
}

export async function getAccountInflightCounts({ limit = 200 } = {}) {
  if (!ENABLED) return { perAccount: {}, totalActive: 0 };

  let cursor = "0";
  const keys = [];
  const match = `${KEY_PREFIX}:*`;

  do {
    const result = await redisConnection.scan(cursor, "MATCH", match, "COUNT", "200");
    cursor = result?.[0] || "0";
    const batch = result?.[1] || [];
    for (const key of batch) {
      keys.push(key);
      if (keys.length >= limit) break;
    }
    if (keys.length >= limit) break;
  } while (cursor !== "0");

  if (!keys.length) return { perAccount: {}, totalActive: 0 };

  const perAccount = {};
  let totalActive = 0;

  const counts = await Promise.all(keys.map((key) => redisConnection.zcard(key)));
  for (let i = 0; i < keys.length; i += 1) {
    const accountId = extractAccountIdFromKey(keys[i]);
    if (!accountId) continue;
    const active = Number(counts[i] || 0);
    if (active <= 0) continue;
    perAccount[accountId] = active;
    totalActive += active;
  }

  return { perAccount, totalActive };
}
