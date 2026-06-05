import { incrementCounter, observeHistogram, setGauge } from "../common/utils/runtime-metrics.js";

const providerFailureStreaks = new Map();
const KNOWN_FALLBACK_REASONS = new Set([
  "lambda_timeout",
  "lambda_connection",
  "lambda_auth_403",
  "provider_5xx",
]);

function toSafeLabel(value, fallback = "unknown") {
  if (!value) return fallback;
  return String(value).toLowerCase();
}

function getStreakKey(provider, stage) {
  return `${provider}:${stage}`;
}

function parseThreshold(value, fallback) {
  const parsed = Number.parseInt(value, 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

function toFallbackReasonLabel(value) {
  const normalized = toSafeLabel(value, "unknown");
  if (KNOWN_FALLBACK_REASONS.has(normalized)) return normalized;
  return "unknown";
}

function normalizeProviderForThreshold(provider) {
  const normalized = toSafeLabel(provider);
  if (normalized.includes("google")) return "google";
  if (normalized.includes("microsoft")) return "microsoft";
  if (normalized.includes("smtp") || normalized.includes("custom")) return "smtp";
  return "default";
}

function getFailureAlertThreshold(provider) {
  const defaultThreshold = parseThreshold(process.env.WARMUP_PROVIDER_FAILURE_ALERT_THRESHOLD, 5);
  const thresholdKey = normalizeProviderForThreshold(provider);

  if (thresholdKey === "google") {
    return parseThreshold(process.env.WARMUP_PROVIDER_FAILURE_ALERT_THRESHOLD_GOOGLE, defaultThreshold);
  }
  if (thresholdKey === "microsoft") {
    return parseThreshold(process.env.WARMUP_PROVIDER_FAILURE_ALERT_THRESHOLD_MICROSOFT, defaultThreshold);
  }
  if (thresholdKey === "smtp") {
    return parseThreshold(process.env.WARMUP_PROVIDER_FAILURE_ALERT_THRESHOLD_SMTP, defaultThreshold);
  }
  return defaultThreshold;
}

function areFailureAlertsEnabled() {
  return (process.env.WARMUP_PROVIDER_FAILURE_ALERTS_ENABLED || "true").toLowerCase() === "true";
}

export function recordWarmupRouteSplit({
  queue = "unknown",
  routingMode = "legacy",
  executionPath = "unknown",
  status = "success",
} = {}) {
  incrementCounter("warmup_route_split_total", 1, {
    queue: toSafeLabel(queue),
    routingMode: toSafeLabel(routingMode, "legacy"),
    executionPath: toSafeLabel(executionPath),
    status: toSafeLabel(status),
  });
}

export function recordWarmupRouteDuration({
  queue = "unknown",
  routingMode = "legacy",
  executionPath = "unknown",
  durationMs = 0,
} = {}) {
  observeHistogram("warmup_route_duration_ms", Number(durationMs || 0), {
    queue: toSafeLabel(queue),
    routingMode: toSafeLabel(routingMode, "legacy"),
    executionPath: toSafeLabel(executionPath),
  });
}

export function recordWarmupSendRoute({
  stage = "send",
  provider = "unknown",
  route = "unknown",
  status = "success",
  fallbackReason,
} = {}) {
  const normalizedRoute = toSafeLabel(route);
  const normalizedStage = toSafeLabel(stage);
  const normalizedProvider = toSafeLabel(provider);
  const normalizedStatus = toSafeLabel(status);
  const reasonLabel =
    normalizedRoute === "email_engine_fallback"
      ? toFallbackReasonLabel(fallbackReason)
      : undefined;

  incrementCounter("warmup_send_route_total", 1, {
    stage: normalizedStage,
    provider: normalizedProvider,
    route: normalizedRoute,
    status: normalizedStatus,
    fallbackReason: reasonLabel,
  });
}

export function recordWarmupLifecycle({
  action = "unknown",
  provider = "unknown",
  reason = "none",
} = {}) {
  incrementCounter("warmup_lifecycle_total", 1, {
    action: toSafeLabel(action),
    provider: toSafeLabel(provider),
    reason: toSafeLabel(reason, "none"),
  });
}

export function recordWarmupProviderSuccess({ provider = "unknown", stage = "unknown" } = {}) {
  const normalizedProvider = toSafeLabel(provider);
  const normalizedStage = toSafeLabel(stage);
  const streakKey = getStreakKey(normalizedProvider, normalizedStage);

  incrementCounter("warmup_provider_success_total", 1, {
    provider: normalizedProvider,
    stage: normalizedStage,
  });

  if (providerFailureStreaks.has(streakKey)) {
    providerFailureStreaks.delete(streakKey);
  }

  setGauge("warmup_provider_failure_streak_current", 0, {
    provider: normalizedProvider,
    stage: normalizedStage,
  });
}

export function recordWarmupProviderFailure({
  provider = "unknown",
  stage = "unknown",
  reason = "unknown",
} = {}) {
  const normalizedProvider = toSafeLabel(provider);
  const normalizedStage = toSafeLabel(stage);
  const normalizedReason = toSafeLabel(reason);
  const streakKey = getStreakKey(normalizedProvider, normalizedStage);

  incrementCounter("warmup_provider_failure_total", 1, {
    provider: normalizedProvider,
    stage: normalizedStage,
    reason: normalizedReason,
  });

  const nextStreak = (providerFailureStreaks.get(streakKey) || 0) + 1;
  providerFailureStreaks.set(streakKey, nextStreak);
  setGauge("warmup_provider_failure_streak_current", nextStreak, {
    provider: normalizedProvider,
    stage: normalizedStage,
  });

  const threshold = getFailureAlertThreshold(normalizedProvider);
  if (!areFailureAlertsEnabled() || nextStreak < threshold) {
    return { alertTriggered: false, streak: nextStreak, threshold };
  }

  if (nextStreak === threshold) {
    incrementCounter("warmup_provider_failure_alert_total", 1, {
      provider: normalizedProvider,
      stage: normalizedStage,
      threshold: String(threshold),
    });
    return { alertTriggered: true, streak: nextStreak, threshold };
  }

  return { alertTriggered: false, streak: nextStreak, threshold };
}
