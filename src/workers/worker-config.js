import { logger } from "../common/utils/sentry.js";

const MAX_WORKER_CONCURRENCY = Number(process.env.MAX_WORKER_CONCURRENCY || 20);

function parseIntOrDefault(value, defaultValue) {
  const parsed = Number.parseInt(value, 10);
  if (Number.isNaN(parsed)) return defaultValue;
  return parsed;
}

function readBoundedInt(envName, defaultValue, { min = 1, max = MAX_WORKER_CONCURRENCY } = {}) {
  const raw = process.env[envName];
  const parsed = parseIntOrDefault(raw, defaultValue);

  if (!Number.isInteger(parsed) || parsed < min || parsed > max) {
    logger.warn(
      `[WorkerConfig] Invalid ${envName}=${raw}. Using ${defaultValue} (allowed ${min}-${max}).`
    );
    return defaultValue;
  }

  return parsed;
}

function readOptionalPositiveInt(envName, defaultValue = 0) {
  const raw = process.env[envName];
  const parsed = parseIntOrDefault(raw, defaultValue);
  if (!Number.isInteger(parsed) || parsed < 0) {
    logger.warn(`[WorkerConfig] Invalid ${envName}=${raw}. Using ${defaultValue}.`);
    return defaultValue;
  }
  return parsed;
}

export function getWorkerConcurrency(envName, defaultValue) {
  return readBoundedInt(envName, defaultValue);
}

export function getLimiterConfig(maxEnvName, durationEnvName) {
  const max = readOptionalPositiveInt(maxEnvName, 0);
  const duration = readOptionalPositiveInt(durationEnvName, 0);
  if (max > 0 && duration > 0) {
    return { max, duration };
  }
  return undefined;
}

export function getWorkerLockOptions(prefix, defaults = {}) {
  const lockDuration = readOptionalPositiveInt(
    `${prefix}_LOCK_DURATION_MS`,
    defaults.lockDuration ?? 120000
  );
  const lockRenewTime = readOptionalPositiveInt(
    `${prefix}_LOCK_RENEW_TIME_MS`,
    defaults.lockRenewTime ?? 30000
  );
  const stalledInterval = readOptionalPositiveInt(
    `${prefix}_STALLED_INTERVAL_MS`,
    defaults.stalledInterval ?? 30000
  );
  const maxStalledCount = readOptionalPositiveInt(
    `${prefix}_MAX_STALLED_COUNT`,
    defaults.maxStalledCount ?? 1
  );

  return { lockDuration, lockRenewTime, stalledInterval, maxStalledCount };
}

