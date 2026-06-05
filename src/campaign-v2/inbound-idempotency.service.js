import redisConnection from "../workers/pcronRedis.js";

const KEY_PREFIX = process.env.V2_INBOUND_IDEMPOTENCY_PREFIX || "v2:inbound:idempotency";
const PROCESSING_LOCK_TTL_SECONDS = Number(
  process.env.V2_INBOUND_PROCESSING_LOCK_TTL_SECONDS || 300
);
const PROCESSED_TTL_SECONDS = Number(
  process.env.V2_INBOUND_PROCESSED_TTL_SECONDS || 60 * 60 * 24 * 3
);

function processingKey(eventId) {
  return `${KEY_PREFIX}:processing:${eventId}`;
}

function processedKey(eventId) {
  return `${KEY_PREFIX}:processed:${eventId}`;
}

export async function tryAcquireInboundProcessingLock(eventId) {
  const key = processingKey(eventId);
  const token = globalThis.crypto?.randomUUID?.() || `${Date.now()}-${Math.random()}`;
  const result = await redisConnection.set(
    key,
    token,
    "EX",
    PROCESSING_LOCK_TTL_SECONDS,
    "NX"
  );
  return {
    acquired: result === "OK",
    token,
  };
}

export async function isInboundEventProcessed(eventId) {
  const exists = await redisConnection.exists(processedKey(eventId));
  return exists === 1;
}

export async function markInboundEventProcessed(eventId) {
  await redisConnection.set(
    processedKey(eventId),
    JSON.stringify({ processedAt: Date.now() }),
    "EX",
    PROCESSED_TTL_SECONDS
  );
}

export async function releaseInboundProcessingLock(eventId, token) {
  const key = processingKey(eventId);
  const script = `
    local current = redis.call("GET", KEYS[1])
    if not current then return 0 end
    if current == ARGV[1] then
      redis.call("DEL", KEYS[1])
      return 1
    end
    return 0
  `;
  try {
    const released = await redisConnection.eval(script, 1, key, token);
    return released === 1;
  } catch (error) {
    return false;
  }
}
