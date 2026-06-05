import { Queue } from "bullmq";
import pcronRedisConnection from "./pcronRedis.js";
import logger from "../common/utils/logger.js";
import {
  recordCampaignSingletonEnqueue,
} from "../campaign-v2/ops-metrics.service.js";

export const campaignRedisConfig = { connection: pcronRedisConnection };

export const campaignScheduleQueue = new Queue("campaignScheduleQueue", campaignRedisConfig);

const DEFAULT_CAMPAIGN_SHARD_COUNT = 4;
const DEFAULT_CAMPAIGN_SHARDING_ENABLED = true;
const CAMPAIGN_JOB_OPTIONS = { removeOnComplete: true, removeOnFail: 50 };
const ACTIVE_SINGLETON_JOB_STATES = new Set([
  "waiting",
  "active",
  "delayed",
  "prioritized",
  "waiting-children",
]);

function parsePositiveInt(value, fallback) {
  const parsed = Number.parseInt(value, 10);
  if (!Number.isInteger(parsed) || parsed <= 0) return fallback;
  return parsed;
}

function parseBooleanEnv(value, fallback = false) {
  if (value === undefined || value === null || value === "") return fallback;
  return String(value).toLowerCase() === "true";
}

export function isCampaignV1SchedulerEnabled() {
  return parseBooleanEnv(process.env.CAMPAIGN_V1_SCHEDULER_ENABLED, true);
}

export function getCampaignShardingConfig() {
  const legacyShardWorkersEnabled = parseBooleanEnv(
    process.env.CAMPAIGN_SHARD_WORKERS_ENABLED,
    DEFAULT_CAMPAIGN_SHARDING_ENABLED
  );
  const shardingEnabled =
    process.env.CAMPAIGN_SHARDING_ENABLED !== undefined
      ? parseBooleanEnv(process.env.CAMPAIGN_SHARDING_ENABLED, DEFAULT_CAMPAIGN_SHARDING_ENABLED)
      : legacyShardWorkersEnabled;
  const shardCount = parsePositiveInt(
    process.env.CAMPAIGN_SHARD_COUNT,
    DEFAULT_CAMPAIGN_SHARD_COUNT
  );
  const forcedShardIndexRaw = Number.parseInt(
    process.env.CAMPAIGN_SHARD_PROCESS_INDEX || "",
    10
  );
  const forcedShardIndex =
    Number.isInteger(forcedShardIndexRaw) && forcedShardIndexRaw >= 0
      ? forcedShardIndexRaw
      : null;

  return {
    enabled: shardingEnabled,
    shardCount,
    forcedShardIndex,
    usingLegacyAlias:
      process.env.CAMPAIGN_SHARDING_ENABLED === undefined &&
      process.env.CAMPAIGN_SHARD_WORKERS_ENABLED !== undefined,
  };
}

export function isCampaignShardingEnabled() {
  return getCampaignShardingConfig().enabled;
}

export function getCampaignShardCount() {
  return getCampaignShardingConfig().shardCount;
}

export function getWorkspaceShardIndex(workspaceId, shardCount = getCampaignShardCount()) {
  const normalized = String(workspaceId || "");
  if (!normalized || shardCount <= 1) return 0;
  let hash = 0;
  for (let i = 0; i < normalized.length; i += 1) {
    hash = (hash * 31 + normalized.charCodeAt(i)) >>> 0;
  }
  return hash % shardCount;
}

export function getCampaignQueueNameForShard(shardIndex) {
  return `campaignScheduleQueue-shard-${shardIndex}`;
}

export function getAllCampaignQueueNames() {
  const { enabled, shardCount } = getCampaignShardingConfig();
  if (!enabled || shardCount <= 1) {
    return ["campaignScheduleQueue"];
  }
  return Array.from({ length: shardCount }, (_, index) => getCampaignQueueNameForShard(index));
}

const campaignQueueByName = new Map();

export function getCampaignQueueByName(queueName) {
  if (queueName === "campaignScheduleQueue") {
    return campaignScheduleQueue;
  }
  if (!campaignQueueByName.has(queueName)) {
    campaignQueueByName.set(queueName, new Queue(queueName, campaignRedisConfig));
  }
  return campaignQueueByName.get(queueName);
}

export function getCampaignQueueByShard(shardIndex) {
  const { enabled, shardCount } = getCampaignShardingConfig();
  if (!enabled || shardCount <= 1) {
    return campaignScheduleQueue;
  }
  return getCampaignQueueByName(getCampaignQueueNameForShard(shardIndex));
}

export async function enqueueCampaignSingletonIfIdle(
  queue,
  {
    jobName = "campaignSchedule",
    data = {},
    jobId,
    logContext = {},
  } = {}
) {
  const metricSource = logContext?.source || "unknown";
  recordCampaignSingletonEnqueue({
    queueName: queue.name,
    action: "checked",
    state: "unknown",
    source: metricSource,
  });
  logger.info("[CampaignScheduleQueue] Checking singleton job before enqueue", {
    queue: queue.name,
    jobId,
    ...logContext,
  });
  const existingJob = await queue.getJob(jobId);
  if (existingJob) {
    const state = await existingJob.getState();
    logger.info("[CampaignScheduleQueue] Found existing singleton job", {
      queue: queue.name,
      jobId,
      state,
      isActive: ACTIVE_SINGLETON_JOB_STATES.has(state),
      ...logContext,
    });
    if (ACTIVE_SINGLETON_JOB_STATES.has(state)) {
      recordCampaignSingletonEnqueue({
        queueName: queue.name,
        action: "skipped_busy",
        state,
        source: metricSource,
      });
      logger.info("[CampaignScheduleQueue] Skipping singleton enqueue for busy shard", {
        queue: queue.name,
        jobId,
        state,
        ...logContext,
      });
      return null;
    }

    try {
      await existingJob.remove();
      recordCampaignSingletonEnqueue({
        queueName: queue.name,
        action: "removed_inactive",
        state,
        source: metricSource,
      });
      logger.info("[CampaignScheduleQueue] Removed inactive singleton job before enqueue", {
        queue: queue.name,
        jobId,
        state,
        ...logContext,
      });
    } catch (error) {
      recordCampaignSingletonEnqueue({
        queueName: queue.name,
        action: "remove_inactive_failed",
        state,
        source: metricSource,
      });
      logger.warn("[CampaignScheduleQueue] Failed to remove inactive singleton job before enqueue", {
        queue: queue.name,
        jobId,
        state,
        error: error?.message || error,
        ...logContext,
      });
      return null;
    }
  } else {
    logger.info("[CampaignScheduleQueue] No existing singleton job found, proceeding to enqueue", {
      queue: queue.name,
      jobId,
      ...logContext,
    });
  }

  const job = await queue.add(jobName, data, {
    ...CAMPAIGN_JOB_OPTIONS,
    jobId,
  });
  recordCampaignSingletonEnqueue({
    queueName: queue.name,
    action: "enqueued",
    state: existingJob ? "removed_inactive" : "none",
    source: metricSource,
  });
  logger.info("[CampaignScheduleQueue] Singleton job enqueued", {
    queue: queue.name,
    jobId,
    jobBullId: job?.id,
    ...logContext,
  });
  return job;
}

export async function enqueueCampaignScheduleForShard(shardIndex = 0, context = {}) {
  const { enabled, shardCount } = getCampaignShardingConfig();
  const useSharding = enabled && shardCount > 1;
  const normalizedShardIndex = useSharding ? shardIndex : 0;
  const queue = useSharding
    ? getCampaignQueueByShard(normalizedShardIndex)
    : campaignScheduleQueue;
  const jobId = useSharding
    ? `campaignSchedule:singleton:${normalizedShardIndex}`
    : "campaignSchedule:singleton";
  const data = useSharding
    ? {
        shardIndex: normalizedShardIndex,
        shardCount,
        ...context,
      }
    : { ...context };

  return enqueueCampaignSingletonIfIdle(queue, {
    jobName: "campaignSchedule",
    data,
    jobId,
    logContext: context,
  });
}

export async function enqueueCampaignScheduleForWorkspace(workspaceId, context = {}) {
  const { enabled, shardCount } = getCampaignShardingConfig();
  const useSharding = enabled && shardCount > 1;
  const shardIndex = useSharding ? getWorkspaceShardIndex(workspaceId, shardCount) : 0;
  return enqueueCampaignScheduleForShard(shardIndex, {
    workspaceId,
    ...context,
  });
}

export async function enqueueAllCampaignScheduleShardsIfIdle(context = {}) {
  const { enabled, shardCount } = getCampaignShardingConfig();
  const useSharding = enabled && shardCount > 1;
  if (!useSharding) {
    return enqueueCampaignScheduleForShard(0, context);
  }
  return Promise.all(
    Array.from({ length: shardCount }, (_, shardIndex) =>
      enqueueCampaignScheduleForShard(shardIndex, context)
    )
  );
}

// Keep startup safe: avoid eager shard queue construction during module import.
// Additional shard queues are created lazily via getCampaignQueueByShard/getCampaignQueueByName.
export const campaignScheduleQueues = [campaignScheduleQueue];
