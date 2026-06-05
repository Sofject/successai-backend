import Provider from "../account/enum/provider.enum.js";

const PROVIDER_ORDER = [
  Provider.Microsoft_OAuth,
  Provider.Google_OAuth,
  Provider.Custom_Imap_Smtp,
  "unknown",
];
const PRIMARY_DISPATCH_QUEUE_CHECK_EVERY = 25;
const PRIMARY_DISPATCH_QUEUE_CHECK_INTERVAL_MS = 1000;
let redisConnectionPromise;
let pipelineQueuesPromise;

const CONSUME_PRIMARY_DISPATCH_LUA = `
local workspaceKey = KEYS[1]
local accountKey = KEYS[2]
local providerKeys = { KEYS[3], KEYS[4], KEYS[5], KEYS[6] }

local workspaceLimit = tonumber(ARGV[1]) or 0
local accountLimit = tonumber(ARGV[2]) or 0
local currentProviderLimit = tonumber(ARGV[3]) or 0
local currentProviderIndex = tonumber(ARGV[4]) or 4
local ttlMs = tonumber(ARGV[5]) or 65000

local activeFlags = {
  tonumber(ARGV[6]) or 0,
  tonumber(ARGV[7]) or 0,
  tonumber(ARGV[8]) or 0,
  tonumber(ARGV[9]) or 0
}
local floors = {
  tonumber(ARGV[10]) or 0,
  tonumber(ARGV[11]) or 0,
  tonumber(ARGV[12]) or 0,
  tonumber(ARGV[13]) or 0
}

local workspaceCount = tonumber(redis.call("GET", workspaceKey) or "0")
local accountCount = tonumber(redis.call("GET", accountKey) or "0")
local providerCounts = {}
for i = 1, 4 do
  providerCounts[i] = tonumber(redis.call("GET", providerKeys[i]) or "0")
end

local currentProviderCount = providerCounts[currentProviderIndex] or 0
local reservedOutstandingOthers = 0
for i = 1, 4 do
  if i ~= currentProviderIndex and activeFlags[i] == 1 then
    local outstanding = floors[i] - (providerCounts[i] or 0)
    if outstanding > 0 then
      reservedOutstandingOthers = reservedOutstandingOthers + outstanding
    end
  end
end

local effectiveWorkspaceLimit = workspaceLimit - reservedOutstandingOthers
if effectiveWorkspaceLimit < 0 then
  effectiveWorkspaceLimit = 0
end

if accountLimit <= 0 then
  return { 0, "account", "invalid_limit", 0, workspaceCount, currentProviderCount, accountCount, effectiveWorkspaceLimit, reservedOutstandingOthers }
end

if currentProviderLimit <= 0 then
  return { 0, "provider", "invalid_limit", 0, workspaceCount, currentProviderCount, accountCount, effectiveWorkspaceLimit, reservedOutstandingOthers }
end

if workspaceLimit <= 0 then
  return { 0, "workspace", "invalid_limit", 0, workspaceCount, currentProviderCount, accountCount, effectiveWorkspaceLimit, reservedOutstandingOthers }
end

if accountCount >= accountLimit then
  return { 0, "account", "rate_limited", ttlMs, workspaceCount, currentProviderCount, accountCount, effectiveWorkspaceLimit, reservedOutstandingOthers }
end

if currentProviderCount >= currentProviderLimit then
  return { 0, "provider", "rate_limited", ttlMs, workspaceCount, currentProviderCount, accountCount, effectiveWorkspaceLimit, reservedOutstandingOthers }
end

if workspaceCount >= effectiveWorkspaceLimit then
  return { 0, "workspace", "rate_limited", ttlMs, workspaceCount, currentProviderCount, accountCount, effectiveWorkspaceLimit, reservedOutstandingOthers }
end

workspaceCount = redis.call("INCR", workspaceKey)
accountCount = redis.call("INCR", accountKey)
currentProviderCount = redis.call("INCR", providerKeys[currentProviderIndex])
redis.call("PEXPIRE", workspaceKey, ttlMs)
redis.call("PEXPIRE", accountKey, ttlMs)
redis.call("PEXPIRE", providerKeys[currentProviderIndex], ttlMs)

return { 1, "allow", "", 0, workspaceCount, currentProviderCount, accountCount, effectiveWorkspaceLimit, reservedOutstandingOthers }
`;

function parseNonNegativeInt(value, fallback) {
  const parsed = Number.parseInt(value, 10);
  if (!Number.isInteger(parsed) || parsed < 0) return fallback;
  return parsed;
}

function nowMs() {
  return Date.now();
}

async function getRedisConnection() {
  if (!redisConnectionPromise) {
    redisConnectionPromise = import("../workers/pcronRedis.js").then((module) => module.default);
  }
  return redisConnectionPromise;
}

async function getPipelineQueues() {
  if (!pipelineQueuesPromise) {
    pipelineQueuesPromise = import("../workers/pipelineQueue.js").then(
      (module) => module.pipelineQueues
    );
  }
  return pipelineQueuesPromise;
}

function minuteWindowStart(tsMs) {
  return Math.floor(tsMs / 60000) * 60000;
}

export function normalizeDispatchProvider(provider) {
  const normalized = String(provider || "").trim().toLowerCase();
  if (PROVIDER_ORDER.includes(normalized)) {
    return normalized;
  }
  return "unknown";
}

function parseBool(value, fallback = false) {
  if (value == null) return fallback;
  return String(value).toLowerCase() === "true";
}

function getWorkspaceBudgetDefault() {
  return parseNonNegativeInt(process.env.PRIMARY_DISPATCH_WORKSPACE_LIMIT_PER_MINUTE, 1100);
}

function getProviderLimits() {
  const workspaceDefault = getWorkspaceBudgetDefault();
  return {
    [Provider.Microsoft_OAuth]: parseNonNegativeInt(
      process.env.PRIMARY_DISPATCH_PROVIDER_LIMIT_MS_GRAPH_PER_MINUTE,
      workspaceDefault
    ),
    [Provider.Google_OAuth]: parseNonNegativeInt(
      process.env.PRIMARY_DISPATCH_PROVIDER_LIMIT_GOOGLE_PER_MINUTE,
      120
    ),
    [Provider.Custom_Imap_Smtp]: parseNonNegativeInt(
      process.env.PRIMARY_DISPATCH_PROVIDER_LIMIT_SMTP_PER_MINUTE,
      120
    ),
    unknown: parseNonNegativeInt(
      process.env.PRIMARY_DISPATCH_PROVIDER_LIMIT_UNKNOWN_PER_MINUTE,
      60
    ),
  };
}

function getProviderFloors() {
  return {
    [Provider.Microsoft_OAuth]: parseNonNegativeInt(
      process.env.PRIMARY_DISPATCH_PROVIDER_FLOOR_MS_GRAPH_PER_MINUTE,
      0
    ),
    [Provider.Google_OAuth]: parseNonNegativeInt(
      process.env.PRIMARY_DISPATCH_PROVIDER_FLOOR_GOOGLE_PER_MINUTE,
      20
    ),
    [Provider.Custom_Imap_Smtp]: parseNonNegativeInt(
      process.env.PRIMARY_DISPATCH_PROVIDER_FLOOR_SMTP_PER_MINUTE,
      20
    ),
    unknown: parseNonNegativeInt(
      process.env.PRIMARY_DISPATCH_PROVIDER_FLOOR_UNKNOWN_PER_MINUTE,
      0
    ),
  };
}

export function getSendRateGovernorConfig() {
  const workspacePerMinute = getWorkspaceBudgetDefault();
  const accountPerMinute = parseNonNegativeInt(
    process.env.PRIMARY_DISPATCH_ACCOUNT_LIMIT_PER_MINUTE,
    10
  );
  const providerPerMinuteMap = getProviderLimits();
  const providerFloorPerMinuteMap = getProviderFloors();

  return {
    enabled:
      parseBool(process.env.PRIMARY_DISPATCH_GOVERNOR_ENABLED, false) ||
      parseBool(process.env.SEND_RATE_GOVERNOR_ENABLED, false),
    providerPerMinute: providerPerMinuteMap[Provider.Microsoft_OAuth],
    workspacePerMinute,
    accountPerMinute,
    providerPerMinuteMap,
    providerFloorPerMinuteMap,
    queueSoftWatermark: parseNonNegativeInt(
      process.env.PRIMARY_DISPATCH_Q_SEND_SOFT_WATERMARK,
      4000
    ),
    queueHardWatermark: parseNonNegativeInt(
      process.env.PRIMARY_DISPATCH_Q_SEND_HARD_WATERMARK,
      8000
    ),
  };
}

function normalizeWorkspace(workspaceId) {
  return String(workspaceId || "unknown");
}

function normalizeAccount(accountId) {
  return String(accountId || "unknown");
}

function getWindowTtlMs(timestampMs) {
  const nextMinuteMs = minuteWindowStart(timestampMs) + 60000;
  return Math.max(1000, nextMinuteMs - timestampMs + 1000);
}

function getPrimaryDispatchCounterKeys({ workspaceId, accountId, timestampMs }) {
  const windowStartMs = minuteWindowStart(timestampMs);
  return {
    workspace: `primary_dispatch:workspace:${normalizeWorkspace(workspaceId)}:${windowStartMs}`,
    account: `primary_dispatch:account:${normalizeAccount(accountId)}:${windowStartMs}`,
    providers: Object.fromEntries(
      PROVIDER_ORDER.map((provider) => [
        provider,
        `primary_dispatch:provider:${provider}:${windowStartMs}`,
      ])
    ),
  };
}

function normalizeActiveProviders(activeProviders = [], currentProvider = "unknown") {
  const normalized = new Set(
    (Array.isArray(activeProviders) ? activeProviders : [])
      .map((provider) => normalizeDispatchProvider(provider))
      .filter(Boolean)
  );
  normalized.add(normalizeDispatchProvider(currentProvider));
  return PROVIDER_ORDER.filter((provider) => normalized.has(provider));
}

export function computeReservedProviderFloor({
  providerCounts = {},
  providerFloors = {},
  activeProviders = [],
  currentProvider = "unknown",
} = {}) {
  const normalizedCurrent = normalizeDispatchProvider(currentProvider);
  return normalizeActiveProviders(activeProviders, normalizedCurrent).reduce((sum, provider) => {
    if (provider === normalizedCurrent) return sum;
    const floor = Number(providerFloors?.[provider] || 0);
    const used = Number(providerCounts?.[provider] || 0);
    return sum + Math.max(0, floor - used);
  }, 0);
}

export async function consumeSendRateQuota({
  provider,
  workspaceId,
  accountId,
  activeProviders = [],
} = {}) {
  const config = getSendRateGovernorConfig();
  const normalizedProvider = normalizeDispatchProvider(provider);
  const normalizedWorkspaceId = normalizeWorkspace(workspaceId);
  const normalizedAccountId = normalizeAccount(accountId);

  if (!config.enabled) {
    return {
      allowed: true,
      reason: null,
      scope: "disabled",
      retryAfterMs: 0,
      provider: normalizedProvider,
      workspaceId: normalizedWorkspaceId,
      accountId: normalizedAccountId,
      providerFloorBorrowed: 0,
      effectiveWorkspaceLimit: config.workspacePerMinute,
    };
  }

  const timestampMs = nowMs();
  const keys = getPrimaryDispatchCounterKeys({
    workspaceId: normalizedWorkspaceId,
    accountId: normalizedAccountId,
    timestampMs,
  });
  const ttlMs = getWindowTtlMs(timestampMs);
  const providerIndex = PROVIDER_ORDER.indexOf(normalizedProvider) + 1;
  const activeProviderSet = normalizeActiveProviders(activeProviders, normalizedProvider);
  const providerLimits = config.providerPerMinuteMap;
  const providerFloors = config.providerFloorPerMinuteMap;

  const redisConnection = await getRedisConnection();
  const result = await redisConnection.eval(
    CONSUME_PRIMARY_DISPATCH_LUA,
    6,
    keys.workspace,
    keys.account,
    keys.providers[Provider.Microsoft_OAuth],
    keys.providers[Provider.Google_OAuth],
    keys.providers[Provider.Custom_Imap_Smtp],
    keys.providers.unknown,
    config.workspacePerMinute,
    config.accountPerMinute,
    providerLimits[normalizedProvider] || providerLimits.unknown,
    providerIndex > 0 ? providerIndex : 4,
    ttlMs,
    activeProviderSet.includes(Provider.Microsoft_OAuth) ? 1 : 0,
    activeProviderSet.includes(Provider.Google_OAuth) ? 1 : 0,
    activeProviderSet.includes(Provider.Custom_Imap_Smtp) ? 1 : 0,
    activeProviderSet.includes("unknown") ? 1 : 0,
    providerFloors[Provider.Microsoft_OAuth] || 0,
    providerFloors[Provider.Google_OAuth] || 0,
    providerFloors[Provider.Custom_Imap_Smtp] || 0,
    providerFloors.unknown || 0
  );

  const [
    allowedInt,
    scopeRaw,
    reasonRaw,
    retryAfterMsRaw,
    workspaceCountAfterRaw,
    providerCountAfterRaw,
    accountCountAfterRaw,
    effectiveWorkspaceLimitRaw,
    reservedOutstandingOthersRaw,
  ] = Array.isArray(result) ? result : [];

  const allowed = Number(allowedInt || 0) === 1;
  const scope = String(scopeRaw || (allowed ? "allow" : "unknown"));
  const reason = reasonRaw ? String(reasonRaw) : null;
  const retryAfterMs = Number(retryAfterMsRaw || 0);
  const workspaceCountAfter = Number(workspaceCountAfterRaw || 0);
  const providerCountAfter = Number(providerCountAfterRaw || 0);
  const accountCountAfter = Number(accountCountAfterRaw || 0);
  const effectiveWorkspaceLimit = Number(
    effectiveWorkspaceLimitRaw || config.workspacePerMinute
  );
  const reservedOutstandingOthers = Number(reservedOutstandingOthersRaw || 0);
  const rawProviderFloor = Number(providerFloors[normalizedProvider] || 0);
  const currentProviderReservedOutstanding = Math.max(0, rawProviderFloor - providerCountAfter);
  const providerFloorBorrowed = Math.max(0, rawProviderFloor - currentProviderReservedOutstanding);

  return {
    allowed,
    reason,
    scope,
    retryAfterMs,
    provider: normalizedProvider,
    workspaceId: normalizedWorkspaceId,
    accountId: normalizedAccountId,
    countAfter: scope === "provider" ? providerCountAfter : scope === "account" ? accountCountAfter : workspaceCountAfter,
    limit:
      scope === "provider"
        ? Number(providerLimits[normalizedProvider] || providerLimits.unknown || 0)
        : scope === "account"
          ? config.accountPerMinute
          : effectiveWorkspaceLimit,
    workspaceCountAfter,
    workspaceLimit: config.workspacePerMinute,
    effectiveWorkspaceLimit,
    providerCountAfter,
    providerLimit: Number(providerLimits[normalizedProvider] || providerLimits.unknown || 0),
    accountCountAfter,
    accountLimit: config.accountPerMinute,
    reservedOutstandingOthers,
    providerFloorBorrowed,
    activeProviders: activeProviderSet,
  };
}

export function derivePrimaryDispatchQueueAction(counts = {}, config = getSendRateGovernorConfig()) {
  const waiting = Number(counts.waiting || 0);
  const active = Number(counts.active || 0);
  const delayed = Number(counts.delayed || 0);
  const failed = Number(counts.failed || 0);
  const depth = waiting + active + delayed;
  const soft = Number(config.queueSoftWatermark || 0);
  const hard = Number(config.queueHardWatermark || 0);

  let action = "allow";
  if (hard > 0 && depth >= hard) {
    action = "hard_stop";
  } else if (soft > 0 && depth >= soft) {
    action = "soft_stop";
  }

  return {
    action,
    depth,
    waiting,
    active,
    delayed,
    failed,
    soft,
    hard,
  };
}

export async function getPrimaryDispatchQueueDepth() {
  const pipelineQueues = await getPipelineQueues();
  const counts = await pipelineQueues.send.getJobCounts(
    "waiting",
    "active",
    "delayed",
    "failed"
  );
  return derivePrimaryDispatchQueueAction(counts);
}

export function shouldRefreshPrimaryDispatchQueueState(state = {}) {
  if (!state?.lastSnapshot) return true;
  if ((state.acceptedSinceLastCheck || 0) >= PRIMARY_DISPATCH_QUEUE_CHECK_EVERY) return true;
  return nowMs() - Number(state.lastCheckedAtMs || 0) >= PRIMARY_DISPATCH_QUEUE_CHECK_INTERVAL_MS;
}

export const __testables = {
  PROVIDER_ORDER,
  computeReservedProviderFloor,
  derivePrimaryDispatchQueueAction,
  normalizeDispatchProvider,
  normalizeActiveProviders,
};
