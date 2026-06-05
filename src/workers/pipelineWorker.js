import { Worker } from "bullmq";
import { wrapWorkerHandler, logger } from "../common/utils/sentry.js";
import { campaignRedisConfig } from "./campaignQueue.js";
import { getPipelineQueueName, isPipelineV2Enabled, pipelineQueues } from "./pipelineQueue.js";
import { routeToDlq } from "./pipeline/stageHelpers.js";
import { handleIngestJob } from "./pipeline/ingestStage.js";
import { handlePrepareJob } from "./pipeline/prepareStage.js";
import { handleSendJob } from "./pipeline/sendStage.js";
import { handleFinalizeJob } from "./pipeline/finalizeStage.js";
import { handleDlqJob } from "./pipeline/dlqStage.js";
import {
  releaseAccountDailyCapSlot,
  releaseCampaignDailyCapSlot,
} from "../campaign-v2/account-daily-cap.service.js";

function parseConcurrency(envKey, fallback) {
  const parsed = Number.parseInt(process.env[envKey] || "", 10);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : fallback;
}

function parseRangeInt(envKey, fallback, min, max) {
  const parsed = Number.parseInt(process.env[envKey] || "", 10);
  if (!Number.isInteger(parsed)) return fallback;
  return Math.min(Math.max(parsed, min), max);
}

const SEND_RETRY_MAX_MS = parseRangeInt(
  "PIPELINE_Q_SEND_RETRY_MAX_MS",
  60000,
  1000,
  300000
);
const SEND_RETRY_JITTER_PCT = parseRangeInt(
  "PIPELINE_Q_SEND_RETRY_JITTER_PCT",
  25,
  0,
  100
);
const ACCOUNT_BUSY_RETRY_BASE_MS = parseRangeInt(
  "PIPELINE_Q_SEND_ACCOUNT_BUSY_RETRY_BASE_MS",
  15000,
  1000,
  300000
);
const ACCOUNT_BUSY_RETRY_MAX_MS = parseRangeInt(
  "PIPELINE_Q_SEND_ACCOUNT_BUSY_RETRY_MAX_MS",
  120000,
  1000,
  600000
);
const ACCOUNT_BUSY_RETRY_JITTER_PCT = parseRangeInt(
  "PIPELINE_Q_SEND_ACCOUNT_BUSY_RETRY_JITTER_PCT",
  25,
  0,
  100
);

const STAGE_CONFIG = {
  ingest: {
    queueName: getPipelineQueueName("ingest"),
    handler: handleIngestJob,
    envKey: "PIPELINE_Q_INGEST_CONCURRENCY",
    defaultConcurrency: 2,
  },
  prepare: {
    queueName: getPipelineQueueName("prepare"),
    handler: handlePrepareJob,
    envKey: "PIPELINE_Q_PREPARE_CONCURRENCY",
    defaultConcurrency: 2,
  },
  send: {
    queueName: getPipelineQueueName("send"),
    handler: handleSendJob,
    envKey: "PIPELINE_Q_SEND_CONCURRENCY",
    defaultConcurrency: 2,
  },
  finalize: {
    queueName: getPipelineQueueName("finalize"),
    handler: handleFinalizeJob,
    envKey: "PIPELINE_Q_FINALIZE_CONCURRENCY",
    defaultConcurrency: 2,
  },
  dlq: {
    queueName: getPipelineQueueName("dlq"),
    handler: handleDlqJob,
    envKey: "PIPELINE_Q_DLQ_CONCURRENCY",
    defaultConcurrency: 1,
  },
};

function computeSendRetryDelay(attemptsMade, baseDelayMs, options = {}) {
  const maxDelayMs = Number(options?.maxDelayMs || SEND_RETRY_MAX_MS);
  const jitterPct = Number(options?.jitterPct || SEND_RETRY_JITTER_PCT);
  const expDelay = Math.min(baseDelayMs * 2 ** Math.max(attemptsMade - 1, 0), maxDelayMs);
  const jitterWindow = Math.floor((expDelay * jitterPct) / 100);
  const jitter = jitterWindow > 0 ? Math.floor(Math.random() * (jitterWindow + 1)) : 0;
  return Math.min(expDelay + jitter, maxDelayMs);
}

const stageCounters = {
  ingest: { received: 0, forwarded: 0, failed: 0, dlqRouted: 0 },
  prepare: { received: 0, forwarded: 0, failed: 0, dlqRouted: 0 },
  send: { received: 0, forwarded: 0, failed: 0, dlqRouted: 0 },
  finalize: { received: 0, forwarded: 0, failed: 0, dlqRouted: 0 },
  dlq: { received: 0, forwarded: 0, failed: 0, dlqRouted: 0 },
};

const stageRuntime = new Map();

function recordStage(stage, resultStatus) {
  const metric = stageCounters[stage];
  if (!metric) return;
  metric.received += 1;
  if (resultStatus === "forwarded") metric.forwarded += 1;
  if (resultStatus === "dlq") metric.dlqRouted += 1;
  if (resultStatus === "failed") metric.failed += 1;
}

async function releaseDailyCapForExhaustedJob(payload = {}) {
  if (!payload?.dailyCap) return { failureCount: 0 };
  const results = await Promise.allSettled([
    releaseAccountDailyCapSlot({
      accountId: payload.dailyCap.accountId,
      windowKey: payload.dailyCap.accountWindowKey,
    }),
    releaseCampaignDailyCapSlot({
      campaignId: payload.dailyCap.campaignId,
      windowKey: payload.dailyCap.campaignWindowKey,
    }),
  ]);
  const failureCount = results.filter((result) => {
    if (result.status === "rejected") return true;
    return result.value?.released === false;
  }).length;

  return { failureCount, results };
}

function attachFailedHandler({ stage, queueName, worker }) {
  return worker.on("failed", async (job, err) => {
    const attemptsMade = Number(job?.attemptsMade || 0);
    const attemptsAllowed = Number(job?.opts?.attempts || 1);
    const exhausted = attemptsMade >= attemptsAllowed;

    logger.error("[Pipeline] Stage worker failed", {
      stage,
      queue: queueName,
      id: job?.id,
      traceId: job?.data?.traceId,
      attemptsMade,
      attemptsAllowed,
      exhausted,
      error: err?.message || err,
    });

    if (!exhausted || stage === "dlq") {
      return;
    }

    try {
      const releaseResult =
        stage === "send"
          ? await releaseDailyCapForExhaustedJob(job?.data || {})
          : { failureCount: 0 };
      if (releaseResult.failureCount > 0) {
        logger.warn("[Pipeline] Exhausted job daily cap release had failures", {
          stage,
          queue: queueName,
          id: job?.id,
          traceId: job?.data?.traceId,
          releaseFailureCount: releaseResult.failureCount,
        });
      }

      await routeToDlq({
        failedStage: `q_${stage}`,
        payload: job?.data || {},
        error: err,
        attempt: attemptsMade,
      });
      logger.warn("[Pipeline] Exhausted retries routed to DLQ", {
        stage,
        queue: queueName,
        id: job?.id,
        traceId: job?.data?.traceId,
        attemptsMade,
      });
    } catch (dlqError) {
      logger.error("[Pipeline] Failed to route exhausted job to DLQ", {
        stage,
        queue: queueName,
        id: job?.id,
        traceId: job?.data?.traceId,
        error: dlqError?.message || dlqError,
      });
    }
  });
}

function createStageWorker(stage, concurrency) {
  const config = STAGE_CONFIG[stage];
  if (!config) throw new Error(`Unknown pipeline stage: ${stage}`);
  const worker = new Worker(
    config.queueName,
    wrapWorkerHandler(async (job) => {
      const result = await config.handler(job, logger);
      recordStage(stage, result?.status);
      logger.info("[Pipeline] Stage event", {
        stage,
        queue: config.queueName,
        status: result?.status,
        traceId: result?.traceId || job?.data?.traceId,
        counters: stageCounters[stage],
      });
      return result;
    }),
    {
      ...campaignRedisConfig,
      concurrency,
      settings: {
        backoffStrategy: (attemptsMade, type, err, job) => {
          if (type === "pipeline_jitter") {
            if (err?.reasonCode === "account_inflight_busy") {
              return computeSendRetryDelay(attemptsMade, ACCOUNT_BUSY_RETRY_BASE_MS, {
                maxDelayMs: ACCOUNT_BUSY_RETRY_MAX_MS,
                jitterPct: ACCOUNT_BUSY_RETRY_JITTER_PCT,
              });
            }
            const baseDelay = Number(job?.opts?.backoff?.delay || 2000);
            return computeSendRetryDelay(attemptsMade, baseDelay);
          }
          return 0;
        },
      },
    }
  );

  attachFailedHandler({ stage, queueName: config.queueName, worker });
  return worker;
}

function getDefaultConcurrencyForStage(stage) {
  const config = STAGE_CONFIG[stage];
  if (!config) return 1;
  return parseConcurrency(config.envKey, config.defaultConcurrency);
}

async function rebuildStageWorker(stage, concurrency) {
  const existing = stageRuntime.get(stage);
  if (existing?.worker) {
    await existing.worker.close();
  }
  const worker = createStageWorker(stage, concurrency);
  stageRuntime.set(stage, {
    stage,
    queueName: STAGE_CONFIG[stage].queueName,
    concurrency,
    worker,
    updatedAt: new Date().toISOString(),
  });
  return stageRuntime.get(stage);
}

export async function setPipelineStageConcurrency(stage, concurrency) {
  const safeConcurrency = Number.parseInt(String(concurrency || ""), 10);
  if (!Number.isInteger(safeConcurrency) || safeConcurrency < 1 || safeConcurrency > 50) {
    throw new Error("invalid_stage_concurrency");
  }
  if (!STAGE_CONFIG[stage]) {
    throw new Error("invalid_stage");
  }
  const before = getPipelineWorkerRuntimeState();
  await rebuildStageWorker(stage, safeConcurrency);
  const after = getPipelineWorkerRuntimeState();
  return { before, after, stage, concurrency: safeConcurrency };
}

export async function setPipelineStagePaused(stage, paused) {
  if (!STAGE_CONFIG[stage]) {
    throw new Error("invalid_stage");
  }
  const queue = pipelineQueues[stage];
  if (!queue) {
    throw new Error("queue_not_found");
  }
  if (paused) {
    await queue.pause();
  } else {
    await queue.resume();
  }
  return {
    stage,
    paused: Boolean(paused),
    at: new Date().toISOString(),
  };
}

export async function getPipelineWorkerRuntimeState() {
  const states = {};
  for (const stage of Object.keys(STAGE_CONFIG)) {
    const queue = pipelineQueues[stage];
    const runtime = stageRuntime.get(stage) || null;
    const paused = queue ? await queue.isPaused() : false;
    states[stage] = {
      queueName: STAGE_CONFIG[stage].queueName,
      paused,
      concurrency: runtime?.concurrency || getDefaultConcurrencyForStage(stage),
      updatedAt: runtime?.updatedAt || null,
      counters: stageCounters[stage],
    };
  }
  return states;
}

const enabled = isPipelineV2Enabled();

async function initializePipelineWorkers() {
  if (!enabled) return;
  for (const stage of Object.keys(STAGE_CONFIG)) {
    const concurrency = getDefaultConcurrencyForStage(stage);
    await rebuildStageWorker(stage, concurrency);
  }
}

await initializePipelineWorkers();

const pipelineWorkers = enabled
  ? Object.keys(STAGE_CONFIG)
      .map((stage) => stageRuntime.get(stage)?.worker)
      .filter(Boolean)
  : [];

if (enabled) {
  console.log("[Pipeline] V2 pipeline workers initialized", {
    queueNames: {
      ingest: getPipelineQueueName("ingest"),
      prepare: getPipelineQueueName("prepare"),
      send: getPipelineQueueName("send"),
      finalize: getPipelineQueueName("finalize"),
      dlq: getPipelineQueueName("dlq"),
    },
  });
  logger.info("[Pipeline] V2 pipeline workers initialized", {
    queueNames: {
      ingest: getPipelineQueueName("ingest"),
      prepare: getPipelineQueueName("prepare"),
      send: getPipelineQueueName("send"),
      finalize: getPipelineQueueName("finalize"),
      dlq: getPipelineQueueName("dlq"),
    },
  });
} else {
  console.log("[Pipeline] V2 pipeline workers disabled (PIPELINE_V2_ENABLED=false)");
  logger.info("[Pipeline] V2 pipeline workers disabled (PIPELINE_V2_ENABLED=false)");
}

export { pipelineWorkers, stageCounters };

