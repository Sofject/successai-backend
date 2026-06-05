import redisConnection from "../workers/pcronRedis.js";

const ENABLED =
  (process.env.MAILBOX_DISPATCH_LEASE_ENABLED || "true").toLowerCase() === "true";
const KEY_PREFIX =
  process.env.MAILBOX_DISPATCH_LEASE_PREFIX || "v2:mailbox-dispatch:lease";
const LOCK_TTL_SECONDS = Number(
  process.env.MAILBOX_DISPATCH_LEASE_TTL_SECONDS || 300
);
const LOCK_RENEW_INTERVAL_SECONDS = Number(
  process.env.MAILBOX_DISPATCH_LEASE_RENEW_INTERVAL_SECONDS || 60
);
const LOCK_MAX_RENEW_WINDOW_SECONDS = Number(
  process.env.MAILBOX_DISPATCH_LEASE_MAX_RENEW_WINDOW_SECONDS || 1800
);

function toId(value) {
  if (!value) return "none";
  if (typeof value === "string") return value;
  if (value?.toString) return value.toString();
  return String(value);
}

function leaseKey({ campaignId, mailboxId } = {}) {
  return `${KEY_PREFIX}:${toId(campaignId)}:${toId(mailboxId)}`;
}

export function isMailboxDispatchLeaseEnabled() {
  return ENABLED;
}

export function getMailboxDispatchLeaseRenewIntervalMs() {
  const seconds =
    Number.isFinite(LOCK_RENEW_INTERVAL_SECONDS) && LOCK_RENEW_INTERVAL_SECONDS > 0
      ? LOCK_RENEW_INTERVAL_SECONDS
      : 60;
  return seconds * 1000;
}

export function createMailboxDispatchLeaseToken() {
  if (globalThis.crypto?.randomUUID) return globalThis.crypto.randomUUID();
  return `${Date.now()}-${Math.random().toString(16).slice(2)}`;
}

export async function acquireMailboxDispatchLease({ campaignId, mailboxId, leaseToken } = {}) {
  const key = leaseKey({ campaignId, mailboxId });
  const value = JSON.stringify({
    leaseToken,
    campaignId: toId(campaignId),
    mailboxId: toId(mailboxId),
    createdAt: Date.now(),
  });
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

export async function releaseMailboxDispatchLease(
  { campaignId, mailboxId } = {},
  leaseToken
) {
  const key = leaseKey({ campaignId, mailboxId });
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
  } catch (error) {
    return false;
  }
}

export async function renewMailboxDispatchLease(
  { campaignId, mailboxId } = {},
  leaseToken
) {
  const key = leaseKey({ campaignId, mailboxId });
  const nowMs = Date.now();
  const maxWindowMs = LOCK_MAX_RENEW_WINDOW_SECONDS * 1000;
  const script = `
    local current = redis.call("GET", KEYS[1])
    if not current then return -1 end
    local ok, decoded = pcall(cjson.decode, current)
    if not ok or not decoded then return -4 end
    if decoded.leaseToken ~= ARGV[1] then return -2 end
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
      leaseToken,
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
