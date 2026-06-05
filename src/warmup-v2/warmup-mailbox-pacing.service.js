import redisConnection from "../workers/pcronRedis.js";

const DEFAULT_WARMUP_MAILBOX_PACING_MS = 60000;
const DEFAULT_WARMUP_TIMEOUT_BACKOFF_MS = 5 * 60 * 1000;

function parsePositiveInt(value, fallback) {
  const parsed = Number.parseInt(value, 10);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : fallback;
}

function getMailboxPacingMs() {
  return parsePositiveInt(
    process.env.WARMUP_MAILBOX_PACING_MS || process.env.WARMUP_MIN_SEND_GAP_MS,
    DEFAULT_WARMUP_MAILBOX_PACING_MS
  );
}

export function getWarmupDueTimeoutBackoffMs() {
  return parsePositiveInt(
    process.env.WARMUP_DUE_TIMEOUT_BACKOFF_MS,
    DEFAULT_WARMUP_TIMEOUT_BACKOFF_MS
  );
}

function pacingKey(accountId) {
  return `warmup:v2:mailbox_pacing:${String(accountId)}`;
}

function timeoutBackoffKey(accountId, scope) {
  return `warmup:v2:due_timeout_backoff:${String(scope || "any")}:${String(accountId)}`;
}

export async function reserveWarmupMailboxPacing({
  accountId,
  scope = "warmup",
  pacingMs = getMailboxPacingMs(),
} = {}) {
  if (!accountId) {
    return { allowed: false, reason: "missing_account_id", retryAfterMs: pacingMs };
  }

  const key = pacingKey(accountId);
  const token = `${scope}:${Date.now()}:${Math.random().toString(16).slice(2)}`;
  const result = await redisConnection.set(key, token, "PX", pacingMs, "NX");
  if (result === "OK") {
    return { allowed: true, key, token, pacingMs, retryAfterMs: 0 };
  }

  const ttlMs = await redisConnection.pttl(key);
  return {
    allowed: false,
    reason: "mailbox_pacing_active",
    key,
    retryAfterMs: ttlMs > 0 ? ttlMs : pacingMs,
  };
}

export async function releaseWarmupMailboxPacing(reservation = {}) {
  if (!reservation?.key || !reservation?.token) return false;
  const script = `
    if redis.call("GET", KEYS[1]) == ARGV[1] then
      return redis.call("DEL", KEYS[1])
    end
    return 0
  `;
  const released = await redisConnection.eval(script, 1, reservation.key, reservation.token);
  return released === 1;
}

export async function markWarmupDueTimeoutBackoff({
  accountId,
  scope = "send",
  backoffMs = getWarmupDueTimeoutBackoffMs(),
} = {}) {
  if (!accountId) return { marked: false, reason: "missing_account_id", backoffMs };
  const key = timeoutBackoffKey(accountId, scope);
  await redisConnection.set(key, String(Date.now()), "PX", backoffMs);
  return { marked: true, key, backoffMs };
}

export async function getWarmupDueTimeoutBackoff({
  accountId,
  scope = "send",
} = {}) {
  if (!accountId) return { active: false, retryAfterMs: 0 };
  const key = timeoutBackoffKey(accountId, scope);
  const ttlMs = await redisConnection.pttl(key);
  return {
    active: ttlMs > 0,
    retryAfterMs: ttlMs > 0 ? ttlMs : 0,
  };
}
