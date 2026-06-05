import redisConnection from "../workers/pcronRedis.js";
import { logger } from "../common/utils/sentry.js";

const METRICS_ENABLED =
  (process.env.V2_IDEMPOTENCY_METRICS_ENABLED || "true").toLowerCase() === "true";
const KEY_PREFIX = process.env.V2_IDEMPOTENCY_METRICS_PREFIX || "v2:idempotency:metrics";
const LOCK_ALERT_WINDOW_SEC = Number(process.env.V2_LOCK_ALERT_WINDOW_SEC || 300);
const LOCK_RENEW_ALERT_THRESHOLD = Number(process.env.V2_LOCK_RENEW_ALERT_THRESHOLD || 10);
const JOB_STALLED_ALERT_THRESHOLD = Number(process.env.V2_JOB_STALLED_ALERT_THRESHOLD || 5);
const LOCK_ALERT_COOLDOWN_SEC = Number(process.env.V2_LOCK_ALERT_COOLDOWN_SEC || 300);

function getDayKey(date = new Date()) {
  const y = date.getUTCFullYear();
  const m = String(date.getUTCMonth() + 1).padStart(2, "0");
  const d = String(date.getUTCDate()).padStart(2, "0");
  return `${KEY_PREFIX}:${y}${m}${d}`;
}

function toNumber(value) {
  const num = Number(value);
  return Number.isFinite(num) ? num : 0;
}

export async function recordMetric(metricName, value = 1, date = new Date()) {
  if (!METRICS_ENABLED || !metricName) return;
  const key = getDayKey(date);
  try {
    await redisConnection.hincrbyfloat(key, metricName, value);
    await redisConnection.expire(key, 60 * 60 * 24 * 14); // keep 14 days
  } catch (error) {
    // metrics must never break send flow
    console.error("[IdempotencyOpsMetrics] recordMetric failed:", error?.message || error);
  }
}

function getLockEventKey(eventType) {
  return `${KEY_PREFIX}:lock_events:${eventType}`;
}

function getLockAlertCooldownKey(eventType) {
  return `${KEY_PREFIX}:lock_alert_cooldown:${eventType}`;
}

function getAlertThresholdForEvent(eventType) {
  if (eventType === "lock_renew_failed") return LOCK_RENEW_ALERT_THRESHOLD;
  if (eventType === "jobs_stalled") return JOB_STALLED_ALERT_THRESHOLD;
  return 0;
}

export async function recordLockHealthEvent(eventType, metadata = {}) {
  if (!METRICS_ENABLED || !eventType) return;

  const nowMs = Date.now();
  const windowStartMs = nowMs - LOCK_ALERT_WINDOW_SEC * 1000;
  const threshold = getAlertThresholdForEvent(eventType);

  try {
    await recordMetric(eventType, 1);

    const eventKey = getLockEventKey(eventType);
    const member = `${nowMs}-${Math.random().toString(36).slice(2, 10)}`;
    await redisConnection.zadd(eventKey, nowMs, member);
    await redisConnection.zremrangebyscore(eventKey, 0, windowStartMs);
    await redisConnection.expire(eventKey, LOCK_ALERT_WINDOW_SEC * 3);

    if (!threshold || threshold <= 0) return;

    const windowCount = await redisConnection.zcard(eventKey);
    if (windowCount < threshold) return;

    const alertCooldownKey = getLockAlertCooldownKey(eventType);
    const alertArmed = await redisConnection.set(
      alertCooldownKey,
      String(nowMs),
      "EX",
      LOCK_ALERT_COOLDOWN_SEC,
      "NX"
    );

    if (!alertArmed) return;

    await recordMetric(`${eventType}_alert`, 1);
    logger.warn("[LockHealthAlert] Threshold reached", {
      eventType,
      queue: metadata.queue || null,
      jobId: metadata.jobId || null,
      error: metadata.error || null,
      windowCount,
      threshold,
      windowSeconds: LOCK_ALERT_WINDOW_SEC,
      cooldownSeconds: LOCK_ALERT_COOLDOWN_SEC,
    });
  } catch (error) {
    // metrics/alerting must never break send flow
    console.error("[IdempotencyOpsMetrics] recordLockHealthEvent failed:", error?.message || error);
  }
}

export async function recordRouteSelected(route) {
  if (!route) return;
  await recordMetric(`provider_route_split.${route}`, 1);
}

export async function recordDuration(metricName, durationMs) {
  if (!metricName) return;
  await recordMetric(metricName, 1);
  await recordMetric(`${metricName}.sum_ms`, durationMs);
}

export async function getMetricsForDate(date = new Date()) {
  const key = getDayKey(date);
  const data = await redisConnection.hgetall(key);
  return { key, data };
}

export async function getMetricsSnapshot() {
  const now = new Date();
  const yesterday = new Date(now.getTime() - 24 * 60 * 60 * 1000);
  const [{ key: todayKey, data: todayRaw }, { key: yesterdayKey, data: yesterdayRaw }] =
    await Promise.all([getMetricsForDate(now), getMetricsForDate(yesterday)]);

  const today = Object.fromEntries(
    Object.entries(todayRaw || {}).map(([k, v]) => [k, toNumber(v)])
  );
  const yesterdayData = Object.fromEntries(
    Object.entries(yesterdayRaw || {}).map(([k, v]) => [k, toNumber(v)])
  );

  const routeSplit = Object.entries(today)
    .filter(([k]) => k.startsWith("provider_route_split."))
    .reduce((acc, [k, v]) => {
      const route = k.replace("provider_route_split.", "");
      acc[route] = v;
      return acc;
    }, {});

  const avgClaimToSendMs =
    today["claim_to_send_ms"] > 0
      ? today["claim_to_send_ms.sum_ms"] / today["claim_to_send_ms"]
      : 0;

  return {
    generatedAt: now,
    keys: { today: todayKey, yesterday: yesterdayKey },
    counters: {
      attempts_total: today.attempts_total || 0,
      claims_attempted: today.claims_attempted || 0,
      claims_acquired: today.claims_acquired || 0,
      claims_rejected: today.claims_rejected || 0,
      claims_success: today.claims_success || 0,
      dedupe_blocked: today.dedupe_blocked || 0,
      stale_lock_recovered: today.stale_lock_recovered || 0,
      reconcile_checks: today.reconcile_checks || 0,
      reconcile_confirmed_sent: today.reconcile_confirmed_sent || 0,
      sent_success: today.sent_success || 0,
      sent_failed_transient: today.sent_failed_transient || 0,
      sent_failed_permanent: today.sent_failed_permanent || 0,
      duplicate_email_detected: today.duplicate_email_detected || 0,
      account_inflight_acquired: today.account_inflight_acquired || 0,
      account_inflight_throttled: today.account_inflight_throttled || 0,
      lock_renew_failed: today.lock_renew_failed || 0,
      claim_release_failed: today.claim_release_failed || 0,
      jobs_stalled: today.jobs_stalled || 0,
      lock_renew_failed_alert: today.lock_renew_failed_alert || 0,
      jobs_stalled_alert: today.jobs_stalled_alert || 0,
      finalize_attempted: today.finalize_attempted || 0,
      finalize_applied_created: today.finalize_applied_created || 0,
      finalize_applied_existing: today.finalize_applied_existing || 0,
      finalize_recovered_partial: today.finalize_recovered_partial || 0,
      finalize_duplicate_prevented: today.finalize_duplicate_prevented || 0,
      finalize_send_failed_marked_unread: today.finalize_send_failed_marked_unread || 0,
      finalize_skipped_shadow_send_failed: today.finalize_skipped_shadow_send_failed || 0,
      finalize_skipped_missing_fields: today.finalize_skipped_missing_fields || 0,
      finalize_skipped_invalid_object_id: today.finalize_skipped_invalid_object_id || 0,
      template_version_mismatch_total: today.template_version_mismatch_total || 0,
      template_rerender_total: today.template_rerender_total || 0,
      template_rerender_success_total: today.template_rerender_success_total || 0,
      template_rerender_failed_total: today.template_rerender_failed_total || 0,
    },
    timings: {
      claim_to_send_ms_avg: avgClaimToSendMs,
      claim_to_send_ms_count: today.claim_to_send_ms || 0,
      template_rerender_ms_avg:
        today["template_rerender_ms"] > 0
          ? today["template_rerender_ms.sum_ms"] / today["template_rerender_ms"]
          : 0,
      template_rerender_ms_count: today.template_rerender_ms || 0,
    },
    providerRouteSplit: routeSplit,
    lockHealth: {
      thresholds: {
        lock_renew_failed: LOCK_RENEW_ALERT_THRESHOLD,
        jobs_stalled: JOB_STALLED_ALERT_THRESHOLD,
      },
      windowSeconds: LOCK_ALERT_WINDOW_SEC,
      cooldownSeconds: LOCK_ALERT_COOLDOWN_SEC,
    },
    rawToday: today,
    rawYesterday: yesterdayData,
  };
}
