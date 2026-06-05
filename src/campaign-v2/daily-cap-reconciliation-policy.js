export function normalizePositiveInt(value, fallback = 0) {
  const parsed = Number.parseInt(value, 10);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : fallback;
}

function parseBool(value, fallback = false) {
  if (value === undefined || value === null || value === "") return fallback;
  return String(value).toLowerCase() === "true";
}

function getReconciliationConfig() {
  return {
    enabled: parseBool(process.env.CAMPAIGN_DAILY_CAP_RECONCILE_ENABLED, false),
    minDrift: normalizePositiveInt(
      process.env.CAMPAIGN_DAILY_CAP_RECONCILE_MIN_DRIFT,
      5
    ),
    blockMinDrift: normalizePositiveInt(
      process.env.CAMPAIGN_DAILY_CAP_RECONCILE_BLOCK_MIN_DRIFT,
      normalizePositiveInt(process.env.CAMPAIGN_DAILY_CAP_RECONCILE_MIN_DRIFT, 5)
    ),
    minAgeSeconds: normalizePositiveInt(
      process.env.CAMPAIGN_DAILY_CAP_RECONCILE_MIN_AGE_SECONDS,
      30 * 60
    ),
  };
}

function hasStaleCapDrift({
  current,
  baseline,
  limit,
  minDrift,
} = {}) {
  if (!Number.isFinite(current) || !Number.isFinite(baseline) || !Number.isFinite(limit)) {
    return false;
  }
  if (limit <= 0) return false;
  if (current < limit) return false;
  if (baseline >= limit) return false;
  if (current - baseline < minDrift) return false;
  return true;
}

export function shouldReconcileStaleCap({
  current,
  baseline,
  limit,
  ttlSeconds,
  reservationTtlSeconds,
} = {}) {
  const config = getReconciliationConfig();
  if (!config.enabled) return false;
  if (
    !hasStaleCapDrift({
      current,
      baseline,
      limit,
      minDrift: config.minDrift,
    })
  ) {
    return false;
  }

  if (
    Number.isFinite(ttlSeconds) &&
    Number.isFinite(reservationTtlSeconds) &&
    ttlSeconds > 0 &&
    reservationTtlSeconds > 0
  ) {
    const ageSeconds = reservationTtlSeconds - ttlSeconds;
    return ageSeconds >= config.minAgeSeconds;
  }

  return true;
}

export function shouldReconcileStaleCapOnBlock({
  current,
  baseline,
  limit,
} = {}) {
  const config = getReconciliationConfig();
  if (!config.enabled) return false;
  return hasStaleCapDrift({
    current,
    baseline,
    limit,
    minDrift: config.blockMinDrift,
  });
}
