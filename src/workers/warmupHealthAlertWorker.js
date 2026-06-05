import axios from "axios";
import logger from "../common/utils/logger.js";
import {
  getRuntimeMetricsSnapshot,
  incrementCounter,
  setGauge,
} from "../common/utils/runtime-metrics.js";

function asBool(value, fallback = false) {
  if (value == null) return fallback;
  return String(value).toLowerCase() === "true";
}

function asInt(value, fallback, min, max) {
  const parsed = Number.parseInt(String(value ?? ""), 10);
  if (!Number.isFinite(parsed)) return fallback;
  return Math.min(max, Math.max(min, parsed));
}

function asNumber(value, fallback, min, max) {
  const parsed = Number.parseFloat(String(value ?? ""));
  if (!Number.isFinite(parsed)) return fallback;
  return Math.min(max, Math.max(min, parsed));
}

const WARMUP_HEALTH_ALERTS_ENABLED = asBool(process.env.WARMUP_HEALTH_ALERTS_ENABLED, true);
const WARMUP_HEALTH_ALERT_INTERVAL_MS = asInt(
  process.env.WARMUP_HEALTH_ALERT_INTERVAL_MS,
  60000,
  10000,
  3600000
);
const WARMUP_HEALTH_ALERT_COOLDOWN_MS = asInt(
  process.env.WARMUP_HEALTH_ALERT_COOLDOWN_MS,
  300000,
  10000,
  3600000
);
const WARMUP_ROLLOUT_GUARD_MIN_ROUTE_SAMPLE = asInt(
  process.env.WARMUP_ROLLOUT_GUARD_MIN_ROUTE_SAMPLE,
  20,
  1,
  50000
);
const WARMUP_ROLLOUT_GUARD_OAUTH_V2_FAILURE_RATE_PCT = asNumber(
  process.env.WARMUP_ROLLOUT_GUARD_OAUTH_V2_FAILURE_RATE_PCT,
  20,
  1,
  100
);
const WARMUP_ROLLOUT_GUARD_SMTP_V1_FAILURE_RATE_PCT = asNumber(
  process.env.WARMUP_ROLLOUT_GUARD_SMTP_V1_FAILURE_RATE_PCT,
  30,
  1,
  100
);
const WARMUP_SEND_FALLBACK_RATE_THRESHOLD_PCT = asNumber(
  process.env.WARMUP_SEND_FALLBACK_RATE_THRESHOLD_PCT,
  15,
  1,
  100
);
const WARMUP_SEND_FALLBACK_MIN_SAMPLE = asInt(
  process.env.WARMUP_SEND_FALLBACK_MIN_SAMPLE,
  20,
  1,
  50000
);
const WARMUP_ALERT_STAGE_STREAK_THRESHOLD = asInt(
  process.env.WARMUP_ALERT_STAGE_STREAK_THRESHOLD,
  5,
  1,
  100
);
const WARMUP_ALERT_WEBHOOK_URL = (process.env.WARMUP_ALERT_WEBHOOK_URL || "").trim();
const WARMUP_ALERT_WEBHOOK_TIMEOUT_MS = asInt(
  process.env.WARMUP_ALERT_WEBHOOK_TIMEOUT_MS,
  10000,
  1000,
  30000
);

let alertCooldownUntilMs = 0;
let passRunning = false;

function getMetricSeries(snapshot, metricType, metricName) {
  return snapshot?.[metricType]?.[metricName] || [];
}

function summarizeRouteFailures(snapshot) {
  const series = getMetricSeries(snapshot, "counters", "warmup_route_split_total");
  const stats = new Map();

  for (const entry of series) {
    const executionPath = String(entry?.labels?.executionPath || "unknown");
    const status = String(entry?.labels?.status || "unknown");
    const value = Number(entry?.value || 0);
    if (!stats.has(executionPath)) {
      stats.set(executionPath, { success: 0, failed: 0 });
    }
    const current = stats.get(executionPath);
    if (status === "failed") current.failed += value;
    if (status === "success") current.success += value;
  }

  return stats;
}

function collectRolloutGuardBreaches(snapshot) {
  const breaches = [];
  const routeStats = summarizeRouteFailures(snapshot);
  const thresholdByPath = new Map([
    ["oauth_v2", WARMUP_ROLLOUT_GUARD_OAUTH_V2_FAILURE_RATE_PCT],
    ["v2_only", WARMUP_ROLLOUT_GUARD_OAUTH_V2_FAILURE_RATE_PCT],
    ["smtp_v1", WARMUP_ROLLOUT_GUARD_SMTP_V1_FAILURE_RATE_PCT],
    ["v1_only", WARMUP_ROLLOUT_GUARD_SMTP_V1_FAILURE_RATE_PCT],
  ]);

  for (const [executionPath, threshold] of thresholdByPath.entries()) {
    const stat = routeStats.get(executionPath);
    if (!stat) continue;
    const total = Number(stat.success || 0) + Number(stat.failed || 0);
    if (total < WARMUP_ROLLOUT_GUARD_MIN_ROUTE_SAMPLE) continue;
    const failureRatePct = total > 0 ? (Number(stat.failed || 0) * 100) / total : 0;
    if (failureRatePct >= threshold) {
      breaches.push({
        type: "route_failure_rate",
        executionPath,
        sampleSize: total,
        failureCount: Number(stat.failed || 0),
        failureRatePct: Number(failureRatePct.toFixed(2)),
        thresholdPct: threshold,
      });
    }
  }

  const sendRouteSeries = getMetricSeries(snapshot, "counters", "warmup_send_route_total");
  const fallbackStatsByStage = new Map();
  for (const entry of sendRouteSeries) {
    const stage = String(entry?.labels?.stage || "unknown");
    const route = String(entry?.labels?.route || "unknown");
    const value = Number(entry?.value || 0);

    if (!fallbackStatsByStage.has(stage)) {
      fallbackStatsByStage.set(stage, { total: 0, fallback: 0 });
    }

    const current = fallbackStatsByStage.get(stage);
    current.total += value;
    if (route === "email_engine_fallback") {
      current.fallback += value;
    }
  }

  for (const [stage, stat] of fallbackStatsByStage.entries()) {
    if (stat.total < WARMUP_SEND_FALLBACK_MIN_SAMPLE) continue;
    const fallbackRatePct = stat.total > 0 ? (Number(stat.fallback || 0) * 100) / stat.total : 0;
    if (fallbackRatePct >= WARMUP_SEND_FALLBACK_RATE_THRESHOLD_PCT) {
      breaches.push({
        type: "send_fallback_rate",
        stage,
        sampleSize: Number(stat.total || 0),
        fallbackCount: Number(stat.fallback || 0),
        fallbackRatePct: Number(fallbackRatePct.toFixed(2)),
        thresholdPct: WARMUP_SEND_FALLBACK_RATE_THRESHOLD_PCT,
      });
    }
  }

  const streakSeries = getMetricSeries(snapshot, "gauges", "warmup_provider_failure_streak_current");
  for (const entry of streakSeries) {
    const streak = Number(entry?.value || 0);
    if (streak < WARMUP_ALERT_STAGE_STREAK_THRESHOLD) continue;
    breaches.push({
      type: "provider_stage_streak",
      provider: String(entry?.labels?.provider || "unknown"),
      stage: String(entry?.labels?.stage || "unknown"),
      streak,
      threshold: WARMUP_ALERT_STAGE_STREAK_THRESHOLD,
    });
  }

  return breaches;
}

function buildSlackPayload(title, breaches) {
  const lines = breaches.map((breach) => {
    if (breach.type === "route_failure_rate") {
      return `• ${breach.executionPath}: ${breach.failureRatePct}% failed (${breach.failureCount}/${breach.sampleSize}), threshold ${breach.thresholdPct}%`;
    }
    if (breach.type === "send_fallback_rate") {
      return `• ${breach.stage} fallback: ${breach.fallbackRatePct}% (${breach.fallbackCount}/${breach.sampleSize}), threshold ${breach.thresholdPct}%`;
    }
    return `• ${breach.provider}/${breach.stage}: streak ${breach.streak}, threshold ${breach.threshold}`;
  });

  return {
    text: title,
    blocks: [
      {
        type: "section",
        text: {
          type: "mrkdwn",
          text: `*${title}*`,
        },
      },
      {
        type: "section",
        text: {
          type: "mrkdwn",
          text: lines.join("\n"),
        },
      },
    ],
  };
}

async function sendWarmupAlertWebhook(breaches) {
  if (!WARMUP_ALERT_WEBHOOK_URL) return;

  const title = "[Warmup][Rollout Guard] Threshold exceeded";
  const payload = WARMUP_ALERT_WEBHOOK_URL.includes("hooks.slack.com")
    ? buildSlackPayload(title, breaches)
    : {
        title,
        breaches,
        timestamp: new Date().toISOString(),
      };

  try {
    await axios.post(WARMUP_ALERT_WEBHOOK_URL, payload, {
      headers: { "Content-Type": "application/json" },
      timeout: WARMUP_ALERT_WEBHOOK_TIMEOUT_MS,
    });
    incrementCounter("warmup_rollout_guard_webhook_sent_total", 1);
  } catch (error) {
    incrementCounter("warmup_rollout_guard_webhook_failed_total", 1);
    logger.error("[Warmup][Rollout Guard] Failed to send alert webhook", {
      message: error?.message || String(error),
    });
  }
}

async function runWarmupHealthAlertPass() {
  if (!WARMUP_HEALTH_ALERTS_ENABLED || passRunning) return;
  passRunning = true;

  try {
    const snapshot = getRuntimeMetricsSnapshot();
    const breaches = collectRolloutGuardBreaches(snapshot);
    setGauge("warmup_rollout_guard_breach_count", breaches.length);

    if (!breaches.length) return;

    const nowMs = Date.now();
    if (nowMs < alertCooldownUntilMs) return;
    alertCooldownUntilMs = nowMs + WARMUP_HEALTH_ALERT_COOLDOWN_MS;

    incrementCounter("warmup_rollout_guard_alerts_total", 1, {
      breachType: breaches[0]?.type || "unknown",
    });

    logger.warn("[Warmup][Rollout Guard] Threshold exceeded", {
      breachCount: breaches.length,
      breaches,
      cooldownMs: WARMUP_HEALTH_ALERT_COOLDOWN_MS,
    });

    await sendWarmupAlertWebhook(breaches);
  } catch (error) {
    logger.error("[Warmup][Rollout Guard] Alert pass failed", {
      message: error?.message || String(error),
    });
  } finally {
    passRunning = false;
  }
}

function startWarmupHealthAlertWorker() {
  if (!WARMUP_HEALTH_ALERTS_ENABLED) {
    logger.info("[Warmup][Rollout Guard] Worker disabled by flag");
    return;
  }

  logger.info("[Warmup][Rollout Guard] Worker started", {
    intervalMs: WARMUP_HEALTH_ALERT_INTERVAL_MS,
    cooldownMs: WARMUP_HEALTH_ALERT_COOLDOWN_MS,
    minRouteSample: WARMUP_ROLLOUT_GUARD_MIN_ROUTE_SAMPLE,
    oauthV2FailureRatePct: WARMUP_ROLLOUT_GUARD_OAUTH_V2_FAILURE_RATE_PCT,
    smtpV1FailureRatePct: WARMUP_ROLLOUT_GUARD_SMTP_V1_FAILURE_RATE_PCT,
    sendFallbackRateThresholdPct: WARMUP_SEND_FALLBACK_RATE_THRESHOLD_PCT,
    sendFallbackMinSample: WARMUP_SEND_FALLBACK_MIN_SAMPLE,
    stageStreakThreshold: WARMUP_ALERT_STAGE_STREAK_THRESHOLD,
    webhookEnabled: Boolean(WARMUP_ALERT_WEBHOOK_URL),
  });

  const timer = setInterval(() => {
    runWarmupHealthAlertPass().catch((error) => {
      logger.error("[Warmup][Rollout Guard] Interval execution failed", {
        message: error?.message || String(error),
      });
    });
  }, WARMUP_HEALTH_ALERT_INTERVAL_MS);

  if (typeof timer.unref === "function") timer.unref();
}

startWarmupHealthAlertWorker();
