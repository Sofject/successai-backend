import redisConnection from "../workers/pcronRedis.js";

const ENABLED =
  (process.env.WARMUP_ACCOUNT_LEASE_ENABLED || "true").toLowerCase() === "true";
const KEY_PREFIX =
  process.env.WARMUP_ACCOUNT_LEASE_PREFIX || "warmup:v2:account:lease";
const LOCK_TTL_SECONDS = Number(
  process.env.WARMUP_ACCOUNT_LEASE_TTL_SECONDS || 300
);

function toId(value) {
  if (!value) return "none";
  if (typeof value === "string") return value;
  if (value?.toString) return value.toString();
  return String(value);
}

function leaseKey(accountId, scope = "send") {
  return `${KEY_PREFIX}:${scope}:${toId(accountId)}`;
}

export function createWarmupAccountLeaseToken() {
  if (globalThis.crypto?.randomUUID) return globalThis.crypto.randomUUID();
  return `${Date.now()}-${Math.random().toString(16).slice(2)}`;
}

export async function acquireWarmupAccountLease({ accountId, leaseToken, scope = "send" } = {}) {
  if (!ENABLED) return { acquired: true };

  const key = leaseKey(accountId, scope);
  const value = JSON.stringify({ leaseToken, accountId: toId(accountId), createdAt: Date.now() });
  const result = await redisConnection.set(key, value, "EX", LOCK_TTL_SECONDS, "NX");
  if (result === "OK") return { acquired: true };

  const [ttlMs, ownerRaw] = await Promise.all([
    redisConnection.pttl(key),
    redisConnection.get(key),
  ]);
  return { acquired: false, ttlMs, owner: ownerRaw || null };
}

export async function releaseWarmupAccountLease({ accountId, scope = "send" } = {}, leaseToken) {
  if (!ENABLED) return true;

  const key = leaseKey(accountId, scope);
  const script = `
    local current = redis.call("GET", KEYS[1])
    if not current then return 0 end
    local ok, decoded = pcall(cjson.decode, current)
    if not ok or not decoded then return 0 end
    if decoded.leaseToken == ARGV[1] then
      redis.call("DEL", KEYS[1])
      return 1
    end
    return 0
  `;
  try {
    const released = await redisConnection.eval(script, 1, key, leaseToken);
    return released === 1;
  } catch {
    return false;
  }
}
