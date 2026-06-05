import { Queue } from "bullmq";
import { campaignRedisConfig } from "./campaignQueue.js";

const STAGE_QUEUE_NAMES = {
  ingest: "pipeline_q_ingest",
  prepare: "pipeline_q_prepare",
  send: "pipeline_q_send",
  finalize: "pipeline_q_finalize",
  dlq: "pipeline_q_dlq",
};

function parsePositiveInt(value, fallback) {
  const parsed = Number.parseInt(value, 10);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : fallback;
}

export function isPipelineV2Enabled() {
  return (process.env.PIPELINE_V2_ENABLED || "false").toLowerCase() === "true";
}

export function getPipelineQueueName(stage) {
  return STAGE_QUEUE_NAMES[stage];
}

export const pipelineQueues = Object.fromEntries(
  Object.entries(STAGE_QUEUE_NAMES).map(([stage, queueName]) => [
    stage,
    new Queue(queueName, campaignRedisConfig),
  ])
);

const DEFAULT_ATTEMPTS = parsePositiveInt(process.env.PIPELINE_STAGE_ATTEMPTS, 3);
const DEFAULT_BACKOFF_MS = parsePositiveInt(process.env.PIPELINE_STAGE_BACKOFF_MS, 1000);
const SEND_ATTEMPTS = parsePositiveInt(process.env.PIPELINE_Q_SEND_ATTEMPTS, 5);
const SEND_BACKOFF_BASE_MS = parsePositiveInt(
  process.env.PIPELINE_Q_SEND_RETRY_BASE_MS,
  2000
);
const KEEP_COMPLETED_FOR_DEBUG =
  (process.env.PIPELINE_V2_DEBUG_KEEP_COMPLETED || "false").toLowerCase() === "true";

export function getPipelineJobOptions(stage, overrides = {}) {
  const stageAttempts = stage === "send" ? SEND_ATTEMPTS : DEFAULT_ATTEMPTS;
  const stageBackoff =
    stage === "send"
      ? {
          type: "pipeline_jitter",
          delay: SEND_BACKOFF_BASE_MS,
        }
      : {
          type: "exponential",
          delay: DEFAULT_BACKOFF_MS,
        };

  return {
    removeOnComplete: KEEP_COMPLETED_FOR_DEBUG ? false : true,
    removeOnFail: 100,
    attempts: stageAttempts,
    backoff: stageBackoff,
    ...overrides,
  };
}

export async function enqueueToStage(stage, payload, jobName = stage, options = {}) {
  const queue = pipelineQueues[stage];
  if (!queue) throw new Error(`Unknown pipeline stage queue: ${stage}`);
  return queue.add(jobName, payload, getPipelineJobOptions(stage, options));
}
