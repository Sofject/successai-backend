import { Queue } from "bullmq";
import pcronRedisConnection from "./pcronRedis.js";
import logger from "../common/utils/logger.js";
import { getWarmupDueTimeoutBackoff } from "../warmup-v2/warmup-mailbox-pacing.service.js";

export const warmupRedisConfig = { connection: pcronRedisConnection, skipVersionCheck: process.env.BULLMQ_SKIP_VERSION_CHECK !== "false" };

export const warmupQueue = new Queue("warmupQueue", warmupRedisConfig);
export const warmupReplyQueue = new Queue("warmupReplyQueue", warmupRedisConfig);
export const warmupActionsQueue = new Queue("warmupActionsQueue", warmupRedisConfig);
export const warmupDueSendQueue = new Queue("warmupDueSendQueue", warmupRedisConfig);
export const warmupDueReplyQueue = new Queue("warmupDueReplyQueue", warmupRedisConfig);

const WARMUP_JOB_OPTIONS = { removeOnComplete: true, removeOnFail: 50 };
const ACTIVE_SINGLETON_JOB_STATES = new Set([
  "waiting",
  "active",
  "delayed",
  "prioritized",
  "waiting-children",
]);

export async function enqueueWarmupSingletonIfIdle(
  queue,
  {
    jobName,
    data = {},
    jobId,
    logContext = {},
  }
) {
  const existingJob = await queue.getJob(jobId);
  if (existingJob) {
    const state = await existingJob.getState();
    if (ACTIVE_SINGLETON_JOB_STATES.has(state)) {
      logger.info("[WarmupQueue] Skipping singleton enqueue for busy queue", {
        queue: queue.name,
        jobId,
        state,
        ...logContext,
      });
      return null;
    }

    try {
      await existingJob.remove();
      logger.info("[WarmupQueue] Removed stale singleton job before enqueue", {
        queue: queue.name,
        jobId,
        state,
        ...logContext,
      });
    } catch (error) {
      logger.warn("[WarmupQueue] Failed to remove stale singleton job", {
        queue: queue.name,
        jobId,
        state,
        error: error?.message || error,
        ...logContext,
      });
    }
  }

  return queue.add(jobName, data, {
    ...WARMUP_JOB_OPTIONS,
    jobId,
  });
}

export async function enqueueWarmupSendIfIdle(context = {}) {
  return enqueueWarmupSingletonIfIdle(warmupQueue, {
    jobName: "warmupSend",
    jobId: "warmupSend:singleton",
    logContext: context,
  });
}

export async function enqueueWarmupReplyIfIdle(context = {}) {
  return enqueueWarmupSingletonIfIdle(warmupReplyQueue, {
    jobName: "warmupReply",
    jobId: "warmupReply:singleton",
    logContext: context,
  });
}

export async function enqueueWarmupActionsIfIdle(context = {}) {
  return enqueueWarmupSingletonIfIdle(warmupActionsQueue, {
    jobName: "warmupActions",
    jobId: "warmupActions:singleton",
    logContext: context,
  });
}

export async function enqueueWarmupDueSendAccount({
  accountId,
  email = null,
  source = "unknown",
  shardIndex = 0,
  shardCount = 1,
  delayMs = 0,
} = {}) {
  if (!accountId) return null;

  const normalizedAccountId = String(accountId);
  const timeoutBackoff = await getWarmupDueTimeoutBackoff({
    accountId: normalizedAccountId,
    scope: "send",
  });
  if (timeoutBackoff.active) {
    logger.info("[WarmupDueQueue] Skipping send enqueue because timeout backoff is active", {
      accountId: normalizedAccountId,
      email,
      source,
      retryAfterMs: timeoutBackoff.retryAfterMs,
    });
    return null;
  }

  const jobId = `warmupDueSend:${normalizedAccountId}`;
  const existingJob = await warmupDueSendQueue.getJob(jobId);
  if (existingJob) {
    const state = await existingJob.getState();
    if (ACTIVE_SINGLETON_JOB_STATES.has(state)) {
      logger.info("[WarmupDueQueue] Skipping account enqueue for busy job", {
        accountId: normalizedAccountId,
        email,
        jobId,
        state,
        source,
      });
      return null;
    }

    try {
      await existingJob.remove();
    } catch (error) {
      logger.warn("[WarmupDueQueue] Failed to remove stale account job", {
        accountId: normalizedAccountId,
        email,
        jobId,
        state,
        source,
        error: error?.message || error,
      });
      return null;
    }
  }

  return warmupDueSendQueue.add(
    "warmupDueSend",
    {
      accountId: normalizedAccountId,
      email,
      source,
      shardIndex,
      shardCount,
      enqueuedAt: new Date().toISOString(),
    },
    {
      ...WARMUP_JOB_OPTIONS,
      jobId,
      attempts: 1,
      delay: Math.max(0, Number(delayMs) || 0),
    }
  );
}

export async function enqueueWarmupDueReplyAccount({
  accountId,
  email = null,
  source = "unknown",
  shardIndex = 0,
  shardCount = 1,
  delayMs = 0,
} = {}) {
  if (!accountId) return null;

  const normalizedAccountId = String(accountId);
  const timeoutBackoff = await getWarmupDueTimeoutBackoff({
    accountId: normalizedAccountId,
    scope: "reply",
  });
  if (timeoutBackoff.active) {
    logger.info("[WarmupDueReplyQueue] Skipping reply enqueue because timeout backoff is active", {
      accountId: normalizedAccountId,
      email,
      source,
      retryAfterMs: timeoutBackoff.retryAfterMs,
    });
    return null;
  }

  const jobId = `warmupDueReply:${normalizedAccountId}`;
  const existingJob = await warmupDueReplyQueue.getJob(jobId);
  if (existingJob) {
    const state = await existingJob.getState();
    if (ACTIVE_SINGLETON_JOB_STATES.has(state)) {
      logger.info("[WarmupDueReplyQueue] Skipping account enqueue for busy job", {
        accountId: normalizedAccountId,
        email,
        jobId,
        state,
        source,
      });
      return null;
    }

    try {
      await existingJob.remove();
    } catch (error) {
      logger.warn("[WarmupDueReplyQueue] Failed to remove stale account job", {
        accountId: normalizedAccountId,
        email,
        jobId,
        state,
        source,
        error: error?.message || error,
      });
      return null;
    }
  }

  return warmupDueReplyQueue.add(
    "warmupDueReply",
    {
      accountId: normalizedAccountId,
      email,
      source,
      shardIndex,
      shardCount,
      enqueuedAt: new Date().toISOString(),
    },
    {
      ...WARMUP_JOB_OPTIONS,
      jobId,
      attempts: 1,
      delay: Math.max(0, Number(delayMs) || 0),
    }
  );
}

