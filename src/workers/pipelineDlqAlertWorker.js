import logger from "../common/utils/logger.js";
import { incrementCounter, setGauge } from "../common/utils/runtime-metrics.js";
import { pipelineQueues } from "./pipelineQueue.js";
import { getDlqDashboardTiles } from "./pipeline/dlqMetrics.service.js";

function asBool(value, fallback = false) {
  if (value == null) return fallback;
  return String(value).toLowerCase() === "true";
}

function asInt(value, fallback, min, max) {
  const parsed = Number.parseInt(String(value ?? ""), 10);
  if (!Number.isFinite(parsed)) return fallback;
  return Math.min(max, Math.max(min, parsed));
}

const DLQ_ALERTS_ENABLED = asBool(process.env.PIPELINE_DLQ_ALERTS_ENABLED, true);
const DLQ_ALERT_INTERVAL_MS = asInt(
  process.env.PIPELINE_DLQ_ALERT_INTERVAL_MS,
  60000,
  10000,
  3600000
);
const DLQ_ALERT_DEPTH_THRESHOLD = asInt(
  process.env.PIPELINE_DLQ_ALERT_DEPTH_THRESHOLD,
  25,
  1,
  100000
);
const DLQ_ALERT_GROWTH_THRESHOLD = asInt(
  process.env.PIPELINE_DLQ_ALERT_GROWTH_THRESHOLD,
  10,
  1,
  100000
);
const DLQ_ALERT_WINDOW_MINUTES = asInt(
  process.env.PIPELINE_DLQ_ALERT_WINDOW_MINUTES,
  5,
  1,
  240
);
const DLQ_ALERT_COOLDOWN_MS = asInt(
  process.env.PIPELINE_DLQ_ALERT_COOLDOWN_MS,
  300000,
  10000,
  3600000
);

const history = [];
let alertCooldownUntilMs = 0;
let passRunning = false;

function trimHistory(nowMs) {
  const minTs = nowMs - DLQ_ALERT_WINDOW_MINUTES * 60 * 1000;
  while (history.length > 0 && history[0].ts < minTs) {
    history.shift();
  }
}

async function runDlqAlertPass() {
  if (!DLQ_ALERTS_ENABLED || passRunning) return;
  passRunning = true;

  try {
    const dlqQueue = pipelineQueues?.dlq;
    if (!dlqQueue) return;

    const counts = await dlqQueue.getJobCounts(
      "waiting",
      "active",
      "delayed",
      "paused",
      "failed",
      "prioritized"
    );

    const nowMs = Date.now();
    const waiting = Number(counts?.waiting || 0) + Number(counts?.prioritized || 0);
    const active = Number(counts?.active || 0);
    const delayed = Number(counts?.delayed || 0);
    const paused = Number(counts?.paused || 0);
    const failed = Number(counts?.failed || 0);
    const depth = waiting + active + delayed + paused + failed;

    history.push({ ts: nowMs, depth });
    trimHistory(nowMs);
    const baseline = history.length > 0 ? history[0].depth : depth;
    const growth = depth - baseline;

    setGauge("pipeline_dlq_depth", depth);
    setGauge("pipeline_dlq_growth_window", growth, {
      windowMinutes: DLQ_ALERT_WINDOW_MINUTES,
    });

    const depthExceeded = depth >= DLQ_ALERT_DEPTH_THRESHOLD;
    const growthExceeded = growth >= DLQ_ALERT_GROWTH_THRESHOLD;
    if (!depthExceeded && !growthExceeded) return;
    if (nowMs < alertCooldownUntilMs) return;

    alertCooldownUntilMs = nowMs + DLQ_ALERT_COOLDOWN_MS;
    incrementCounter("pipeline_dlq_alerts_total", 1, {
      type: depthExceeded && growthExceeded ? "depth_and_growth" : depthExceeded ? "depth" : "growth",
    });

    const tiles = await getDlqDashboardTiles({ sampleSize: 100, topLimit: 3 });
    logger.warn("[Pipeline][DLQ Alert] Growth/depth threshold exceeded", {
      queueName: tiles?.queueName || "pipeline_q_dlq",
      depth,
      growth,
      thresholds: {
        depth: DLQ_ALERT_DEPTH_THRESHOLD,
        growth: DLQ_ALERT_GROWTH_THRESHOLD,
        windowMinutes: DLQ_ALERT_WINDOW_MINUTES,
      },
      cooldownMs: DLQ_ALERT_COOLDOWN_MS,
      topReasonCodes: tiles?.topReasonCodes || [],
      topFailedStages: tiles?.topFailedStages || [],
      replayEligibleSample: tiles?.tiles?.replayEligibleSample || 0,
      replayBlockedSample: tiles?.tiles?.replayBlockedSample || 0,
    });
  } catch (error) {
    logger.error("[Pipeline][DLQ Alert] Pass failed", {
      message: error?.message || String(error),
    });
  } finally {
    passRunning = false;
  }
}

function startDlqAlertWorker() {
  if (!DLQ_ALERTS_ENABLED) {
    logger.info("[Pipeline][DLQ Alert] Worker disabled by flag");
    return;
  }

  logger.info("[Pipeline][DLQ Alert] Worker started", {
    intervalMs: DLQ_ALERT_INTERVAL_MS,
    depthThreshold: DLQ_ALERT_DEPTH_THRESHOLD,
    growthThreshold: DLQ_ALERT_GROWTH_THRESHOLD,
    windowMinutes: DLQ_ALERT_WINDOW_MINUTES,
    cooldownMs: DLQ_ALERT_COOLDOWN_MS,
  });

  const timer = setInterval(() => {
    runDlqAlertPass().catch((error) => {
      logger.error("[Pipeline][DLQ Alert] Interval execution failed", {
        message: error?.message || String(error),
      });
    });
  }, DLQ_ALERT_INTERVAL_MS);
  if (typeof timer.unref === "function") timer.unref();
}

startDlqAlertWorker();

