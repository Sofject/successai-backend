import redisConnection from "../pcronRedis.js";

const ENABLED =
  (process.env.PIPELINE_ENQUEUE_LEASE_ENABLED || "true").toLowerCase() === "true";
const KEY_PREFIX =
  process.env.PIPELINE_ENQUEUE_LEASE_PREFIX || "v2:pipeline:enqueue:lease";
const LOCK_TTL_SECONDS = Number(
  process.env.PIPELINE_ENQUEUE_LEASE_TTL_SECONDS || 900
);

function leaseKey(fingerprint) {
  return `${KEY_PREFIX}:${String(fingerprint || "none")}`;
}

export function isPipelineEnqueueLeaseEnabled() {
  return ENABLED;
}

export function createPipelineEnqueueLeaseToken() {
  if (globalThis.crypto?.randomUUID) return globalThis.crypto.randomUUID();
  return `${Date.now()}-${Math.random().toString(16).slice(2)}`;
}

export async function acquirePipelineEnqueueLease(fingerprint, leaseToken) {
  const key = leaseKey(fingerprint);
  const value = JSON.stringify({
    leaseToken,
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

export async function releasePipelineEnqueueLease(fingerprint, leaseToken) {
  const key = leaseKey(fingerprint);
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
