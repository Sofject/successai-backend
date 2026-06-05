import crypto from "crypto";
import redisConnection from "../workers/pcronRedis.js";

const DEFAULT_LOCK_TTL_MS = 10 * 60 * 1000;

const ACQUIRE_MAILBOX_COOLDOWN_LUA = `
local key = KEYS[1]
local token = ARGV[1]
local ttlMs = tonumber(ARGV[2]) or 0

local existing = redis.call("GET", key)
if existing then
  local remaining = redis.call("PTTL", key)
  return { 0, remaining, existing }
end

redis.call("PSETEX", key, ttlMs, token)
return { 1, ttlMs, token }
`;

const FINALIZE_MAILBOX_COOLDOWN_LUA = `
local key = KEYS[1]
local token = ARGV[1]
local cooldownMs = tonumber(ARGV[2]) or 0

local existing = redis.call("GET", key)
if not existing then
  if cooldownMs <= 0 then
    return { 1, 0, token }
  end

  redis.call("PSETEX", key, cooldownMs, token)
  return { 1, cooldownMs, token }
end

if existing ~= token then
  return { 0, redis.call("PTTL", key), existing or "" }
end

if cooldownMs <= 0 then
  redis.call("DEL", key)
  return { 1, 0, token }
end

redis.call("PEXPIRE", key, cooldownMs)
return { 1, cooldownMs, token }
`;

const RELEASE_MAILBOX_COOLDOWN_LUA = `
local key = KEYS[1]
local token = ARGV[1]

local existing = redis.call("GET", key)
if existing ~= token then
  return { 0, redis.call("PTTL", key), existing or "" }
end

redis.call("DEL", key)
return { 1, 0, token }
`;

function parsePositiveInt(value, fallback = 0) {
  const parsed = Number.parseInt(value, 10);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : fallback;
}

function normalizeAccountId(accountId) {
  if (!accountId) return null;
  const normalized = String(accountId).trim();
  return normalized || null;
}

function getMailboxCooldownKey(accountId) {
  return `mailbox_cooldown:${accountId}`;
}

function normalizeTtlMs(value) {
  const ttlMs = Number(value);
  if (!Number.isFinite(ttlMs)) return 0;
  return ttlMs > 0 ? Math.floor(ttlMs) : 0;
}

export function createMailboxCooldownToken() {
  return `mbx_${crypto.randomUUID()}`;
}

export function getMailboxCooldownMsForAccount(account = {}, campaign = null) {
  const accountWaitMinutes = Number(
    account?.campaign?.waitTime ?? account?.accountToUse?.campaign?.waitTime ?? 0
  );
  const campaignDelayMinutes = Number(campaign?.options?.emailDelay ?? 0);
  const campaignRandomMinutes = Number(campaign?.options?.randomDelay ?? 0);

  // Take the larger of account-level or campaign-level minimum gap.
  const baseMinutes = Math.max(
    Number.isFinite(accountWaitMinutes) && accountWaitMinutes > 0 ? accountWaitMinutes : 0,
    Number.isFinite(campaignDelayMinutes) && campaignDelayMinutes > 0 ? campaignDelayMinutes : 0
  );

  if (baseMinutes <= 0) return 0;

  // Add random component matching campaign randomDelay (0 to randomDelay minutes)
  const randomMs =
    Number.isFinite(campaignRandomMinutes) && campaignRandomMinutes > 0
      ? Math.floor(Math.random() * campaignRandomMinutes * 60 * 1000)
      : 0;

  return Math.floor(baseMinutes * 60 * 1000) + randomMs;
}

export function getMailboxCooldownLockTtlMs(cooldownMs = 0) {
  const configuredLockTtlMs = parsePositiveInt(
    process.env.MAILBOX_COOLDOWN_LOCK_TTL_MS,
    DEFAULT_LOCK_TTL_MS
  );
  return Math.max(configuredLockTtlMs, normalizeTtlMs(cooldownMs), 1000);
}

export async function getMailboxCooldownState({ accountId } = {}) {
  const normalizedAccountId = normalizeAccountId(accountId);
  if (!normalizedAccountId) {
    return { active: false, ttlMs: 0, owner: null };
  }

  const key = getMailboxCooldownKey(normalizedAccountId);
  const [owner, ttlRaw] = await Promise.all([
    redisConnection.get(key),
    redisConnection.pttl(key),
  ]);
  const ttlMs = normalizeTtlMs(ttlRaw);

  return {
    active: ttlMs > 0,
    ttlMs,
    owner: owner || null,
  };
}

export async function acquireMailboxCooldownSlot({
  accountId,
  token,
  lockTtlMs = getMailboxCooldownLockTtlMs(),
} = {}) {
  const normalizedAccountId = normalizeAccountId(accountId);
  if (!normalizedAccountId || !token) {
    return { acquired: false, ttlMs: 0, owner: null, reason: "invalid_arguments" };
  }

  const ttlMs = Math.max(1000, normalizeTtlMs(lockTtlMs) || DEFAULT_LOCK_TTL_MS);
  const key = getMailboxCooldownKey(normalizedAccountId);
  const result = await redisConnection.eval(
    ACQUIRE_MAILBOX_COOLDOWN_LUA,
    1,
    key,
    token,
    String(ttlMs)
  );

  return {
    acquired: Number(result?.[0] || 0) === 1,
    ttlMs: normalizeTtlMs(result?.[1]),
    owner: result?.[2] ? String(result[2]) : null,
  };
}

export async function finalizeMailboxCooldownSlot({
  accountId,
  token,
  cooldownMs,
} = {}) {
  const normalizedAccountId = normalizeAccountId(accountId);
  if (!normalizedAccountId || !token) {
    return { finalized: false, ttlMs: 0, owner: null, reason: "invalid_arguments" };
  }

  const key = getMailboxCooldownKey(normalizedAccountId);
  const result = await redisConnection.eval(
    FINALIZE_MAILBOX_COOLDOWN_LUA,
    1,
    key,
    token,
    String(Math.max(0, normalizeTtlMs(cooldownMs)))
  );

  return {
    finalized: Number(result?.[0] || 0) === 1,
    ttlMs: normalizeTtlMs(result?.[1]),
    owner: result?.[2] ? String(result[2]) : null,
  };
}

export async function releaseMailboxCooldownSlot({ accountId, token } = {}) {
  const normalizedAccountId = normalizeAccountId(accountId);
  if (!normalizedAccountId || !token) {
    return { released: false, ttlMs: 0, owner: null, reason: "invalid_arguments" };
  }

  const key = getMailboxCooldownKey(normalizedAccountId);
  const result = await redisConnection.eval(
    RELEASE_MAILBOX_COOLDOWN_LUA,
    1,
    key,
    token
  );

  return {
    released: Number(result?.[0] || 0) === 1,
    ttlMs: normalizeTtlMs(result?.[1]),
    owner: result?.[2] ? String(result[2]) : null,
  };
}
