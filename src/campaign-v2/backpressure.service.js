function parseNonNegativeInt(value, fallback) {
  const parsed = Number.parseInt(value, 10);
  if (!Number.isInteger(parsed) || parsed < 0) return fallback;
  return parsed;
}

function getLagConfig({ enabledEnvKey, softLimitEnvKey, hardLimitEnvKey, defaults }) {
  const softLimit = parseNonNegativeInt(process.env[softLimitEnvKey], defaults.softLimit);
  const hardLimit = parseNonNegativeInt(process.env[hardLimitEnvKey], defaults.hardLimit);
  return {
    enabled: (process.env[enabledEnvKey] || "false").toLowerCase() === "true",
    softLimit,
    hardLimit: hardLimit >= softLimit ? hardLimit : softLimit,
  };
}

export function getBackpressureConfig() {
  return getLagConfig({
    enabledEnvKey: "DYNAMIC_BACKPRESSURE_ENABLED",
    softLimitEnvKey: "QUEUE_LAG_SOFT_LIMIT",
    hardLimitEnvKey: "QUEUE_LAG_HARD_LIMIT",
    defaults: { softLimit: 100, hardLimit: 300 },
  });
}

export function getPipelineBackpressureConfig() {
  return getLagConfig({
    enabledEnvKey: "PIPELINE_DYNAMIC_BACKPRESSURE_ENABLED",
    softLimitEnvKey: "PIPELINE_QUEUE_LAG_SOFT_LIMIT",
    hardLimitEnvKey: "PIPELINE_QUEUE_LAG_HARD_LIMIT",
    defaults: { softLimit: 250, hardLimit: 750 },
  });
}

function getLagFromCounts(counts = {}) {
  return Number(counts.waiting || 0) + Number(counts.active || 0) + Number(counts.delayed || 0);
}

function nowMs() {
  return Date.now();
}

function getCircuitConfig() {
  return {
    enabled: (process.env.PROVIDER_CIRCUIT_BREAKER_ENABLED || "false").toLowerCase() === "true",
    failureThreshold: parseNonNegativeInt(process.env.PROVIDER_CIRCUIT_BREAKER_FAILURE_THRESHOLD, 5),
    openMs: parseNonNegativeInt(process.env.PROVIDER_CIRCUIT_BREAKER_OPEN_MS, 60000),
  };
}

const providerCircuitState = new Map();

function normalizeProviderKey(provider) {
  return String(provider || "unknown").toLowerCase();
}

function getProviderState(providerKey) {
  if (!providerCircuitState.has(providerKey)) {
    providerCircuitState.set(providerKey, {
      consecutiveTransientFailures: 0,
      openUntil: 0,
      lastFailureAt: 0,
      lastSuccessAt: 0,
      lastErrorType: null,
    });
  }
  return providerCircuitState.get(providerKey);
}

function isCircuitOpen(state) {
  return Number(state?.openUntil || 0) > nowMs();
}

export function isProviderCircuitOpen(provider) {
  const circuitConfig = getCircuitConfig();
  if (!circuitConfig.enabled) return false;
  const providerKey = normalizeProviderKey(provider);
  const state = getProviderState(providerKey);
  return isCircuitOpen(state);
}

export function recordProviderSendResult({
  provider,
  success = false,
  transient = false,
  errorType = null,
} = {}) {
  const circuitConfig = getCircuitConfig();
  if (!circuitConfig.enabled) return;
  const providerKey = normalizeProviderKey(provider);
  const state = getProviderState(providerKey);

  if (success) {
    state.consecutiveTransientFailures = 0;
    state.openUntil = 0;
    state.lastSuccessAt = nowMs();
    state.lastErrorType = null;
    return;
  }

  state.lastFailureAt = nowMs();
  state.lastErrorType = errorType || null;

  if (!transient) {
    return;
  }

  state.consecutiveTransientFailures += 1;
  if (state.consecutiveTransientFailures >= circuitConfig.failureThreshold) {
    state.openUntil = nowMs() + circuitConfig.openMs;
  }
}

export function getProviderCircuitSnapshot() {
  const circuitConfig = getCircuitConfig();
  const providers = {};
  let openCircuitCount = 0;
  for (const [providerKey, state] of providerCircuitState.entries()) {
    const open = isCircuitOpen(state);
    if (open) openCircuitCount += 1;
    providers[providerKey] = {
      open,
      openUntil: state.openUntil || 0,
      consecutiveTransientFailures: state.consecutiveTransientFailures || 0,
      lastFailureAt: state.lastFailureAt || 0,
      lastSuccessAt: state.lastSuccessAt || 0,
      lastErrorType: state.lastErrorType || null,
    };
  }
  return {
    enabled: circuitConfig.enabled,
    failureThreshold: circuitConfig.failureThreshold,
    openMs: circuitConfig.openMs,
    openCircuitCount,
    providers,
  };
}

export async function evaluateCampaignQueueLag(queueEntries = []) {
  const config = getBackpressureConfig();
  return evaluateQueueLag(queueEntries, config);
}

export async function evaluatePipelineQueueLag(queueEntries = []) {
  const config = getPipelineBackpressureConfig();
  return evaluateQueueLag(queueEntries, config);
}

async function evaluateQueueLag(queueEntries = [], config) {
  if (!config.enabled) {
    return {
      ...config,
      action: "allow",
      totalLag: 0,
      maxQueueLag: 0,
      queueStats: [],
    };
  }

  const queueStats = [];
  for (const entry of queueEntries) {
    const queueName = entry?.queueName || "campaignScheduleQueue";
    const queue = entry?.queue;
    if (!queue) continue;

    const counts = await queue.getJobCounts("waiting", "active", "delayed");
    const lag = getLagFromCounts(counts);
    queueStats.push({
      queueName,
      waiting: Number(counts.waiting || 0),
      active: Number(counts.active || 0),
      delayed: Number(counts.delayed || 0),
      lag,
    });
  }

  const totalLag = queueStats.reduce((sum, item) => sum + item.lag, 0);
  const maxQueueLag = queueStats.reduce((max, item) => Math.max(max, item.lag), 0);

  let action = "allow";
  if (totalLag >= config.hardLimit || maxQueueLag >= config.hardLimit) {
    action = "block";
  } else if (totalLag >= config.softLimit || maxQueueLag >= config.softLimit) {
    action = "throttle";
  }

  return {
    ...config,
    action,
    totalLag,
    maxQueueLag,
    queueStats,
  };
}
