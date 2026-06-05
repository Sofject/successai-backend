import { Worker } from "bullmq";
import { wrapWorkerHandler, logger } from "../common/utils/sentry.js";
import appLogger from "../common/utils/logger.js";
import { getLimiterConfig, getWorkerConcurrency, getWorkerLockOptions } from "./worker-config.js";
import {
  startWarmup,
  startWarmupReply,
} from "../warmup/warmup.service.js";
import {
  startWarmupV2,
  startWarmupReplyV2,
  startWarmupActionsV2,
  processWarmupAccountV2,
  processWarmupReplyAccountV2,
} from "../warmup-v2/warmup-v2.service.js";
import Account from "../account/models/account.model.js";
import {
  warmupQueue,
  warmupReplyQueue,
  warmupActionsQueue,
  warmupRedisConfig
} from "./warmupQueue.js";
import {
  recordWarmupProviderFailure,
  recordWarmupProviderSuccess,
  recordWarmupRouteDuration,
  recordWarmupRouteSplit,
} from "../warmup/warmup-ops-metrics.service.js";
import {
  getWarmupDueTimeoutBackoffMs,
  markWarmupDueTimeoutBackoff,
} from "../warmup-v2/warmup-mailbox-pacing.service.js";

const WARMUP_QUEUE_CONCURRENCY = getWorkerConcurrency("WARMUP_QUEUE_CONCURRENCY", 2);
const warmupQueueLimiter = getLimiterConfig(
  "WARMUP_QUEUE_LIMITER_MAX",
  "WARMUP_QUEUE_LIMITER_DURATION_MS"
);
const warmupLockOptions = getWorkerLockOptions("WARMUP_WORKER", {
  lockDuration: 120000,
  lockRenewTime: 30000,
  stalledInterval: 30000,
  maxStalledCount: 1,
});
const warmupActionsConcurrency = getWorkerConcurrency("WARMUP_ACTIONS_QUEUE_CONCURRENCY", 1);
const warmupDueSendConcurrency = getWorkerConcurrency("WARMUP_DUE_SEND_QUEUE_CONCURRENCY", 20);
const warmupDueReplyConcurrency = getWorkerConcurrency(
  "WARMUP_DUE_REPLY_QUEUE_CONCURRENCY",
  warmupDueSendConcurrency
);
const warmupDueAccountTimeoutMs = Math.max(
  5000,
  Number.parseInt(process.env.WARMUP_DUE_ACCOUNT_TIMEOUT_MS || "60000", 10) || 60000
);

const useWarmupV2 = () =>
  (process.env.WARMUP_V2_ENABLED || "false").toLowerCase() === "true";
const getWarmupRoutingMode = () =>
  (process.env.WARMUP_ROUTING_MODE || "oauth_v2_smtp_v1").toLowerCase();
const isWarmupHybridMode = () => getWarmupRoutingMode() === "oauth_v2_smtp_v1";
const getWarmupWorkerMode = () => {
  if (isWarmupHybridMode()) return "oauth_v2_smtp_v1";
  if (useWarmupV2()) return "v2_only";
  return "legacy";
};
const isWarmupDueSendEnabled = () =>
  (process.env.WARMUP_DUE_SEND_ENABLED || "false").toLowerCase() === "true";
const isWarmupDueReplyEnabled = () =>
  (
    process.env.WARMUP_DUE_REPLY_ENABLED ||
    process.env.WARMUP_DUE_SEND_ENABLED ||
    "false"
  ).toLowerCase() === "true";
const shouldUseDueSchedulerForV2Send = () =>
  (process.env.WARMUP_DUE_SCHEDULER_ENABLED || "false").toLowerCase() === "true" &&
  isWarmupDueSendEnabled();
const shouldUseDueSchedulerForV2Reply = () =>
  (process.env.WARMUP_DUE_SCHEDULER_ENABLED || "false").toLowerCase() === "true" &&
  isWarmupDueReplyEnabled();

function withTimeout(promise, timeoutMs, message) {
  let timeoutId;
  const timeoutPromise = new Promise((_, reject) => {
    timeoutId = setTimeout(() => reject(new Error(message)), timeoutMs);
  });
  return Promise.race([promise, timeoutPromise]).finally(() => clearTimeout(timeoutId));
}

function classifyWarmupError(err) {
  const message = String(err?.message || "").toLowerCase();
  if (!message) return "unknown";
  if (message.includes("timeout")) return "timeout";
  if (message.includes("rate limit") || message.includes("429")) return "rate_limited";
  if (message.includes("auth") || message.includes("token") || message.includes("unauthorized")) {
    return "auth_error";
  }
  if (message.includes("network") || message.includes("econn") || message.includes("socket")) {
    return "network_error";
  }
  return "runtime_error";
}

function isWarmupDueTimeoutError(error) {
  return String(error?.message || "").toLowerCase().includes("timed out");
}

async function runWarmupPath({
  queueName,
  routingMode,
  executionPath,
  provider,
  stage,
  fn,
}) {
  const startedAt = Date.now();
  try {
    await fn();
    recordWarmupRouteSplit({
      queue: queueName,
      routingMode,
      executionPath,
      status: "success",
    });
    recordWarmupRouteDuration({
      queue: queueName,
      routingMode,
      executionPath,
      durationMs: Date.now() - startedAt,
    });
    if (provider && stage) {
      recordWarmupProviderSuccess({ provider, stage });
    }
  } catch (err) {
    recordWarmupRouteSplit({
      queue: queueName,
      routingMode,
      executionPath,
      status: "failed",
    });
    recordWarmupRouteDuration({
      queue: queueName,
      routingMode,
      executionPath,
      durationMs: Date.now() - startedAt,
    });
    if (provider && stage) {
      const alertState = recordWarmupProviderFailure({
        provider,
        stage,
        reason: classifyWarmupError(err),
      });
      if (alertState.alertTriggered) {
        logger.error("[WarmupOps] Provider failure threshold reached", {
          provider,
          stage,
          streak: alertState.streak,
          threshold: alertState.threshold,
        });
      }
    }
    throw err;
  }
}

const warmupSendWorker = new Worker(
  "warmupQueue",
  wrapWorkerHandler(async () => {
    const routingMode = getWarmupWorkerMode();
    if (isWarmupHybridMode()) {
      if (shouldUseDueSchedulerForV2Send()) {
        recordWarmupRouteSplit({
          queue: "warmupQueue",
          routingMode,
          executionPath: "oauth_v2_due_scheduler",
          status: "success",
        });
        appLogger.info("[WarmupQueue] Skipping singleton V2 send because warmup due scheduler is enabled");
      } else {
        await runWarmupPath({
          queueName: "warmupQueue",
          routingMode,
          executionPath: "oauth_v2",
          provider: "oauth",
          stage: "send",
          fn: () => startWarmupV2({ sendRoutes: ["router", "v2"] }),
        });
      }
      await runWarmupPath({
        queueName: "warmupQueue",
        routingMode,
        executionPath: "legacy_v1",
        provider: "legacy",
        stage: "send",
        fn: () => startWarmup({ sendRouteMode: "legacy_only" }),
      });
    } else if (useWarmupV2()) {
      if (shouldUseDueSchedulerForV2Send()) {
        recordWarmupRouteSplit({
          queue: "warmupQueue",
          routingMode,
          executionPath: "router_v2_due_scheduler",
          status: "success",
        });
        appLogger.info("[WarmupQueue] Skipping singleton V2 send because warmup due scheduler is enabled");
      } else {
        await runWarmupPath({
          queueName: "warmupQueue",
          routingMode,
          executionPath: "router_v2",
          provider: "oauth",
          stage: "send",
          fn: () => startWarmupV2({ sendRoutes: ["router", "v2"] }),
        });
      }
      await runWarmupPath({
        queueName: "warmupQueue",
        routingMode,
        executionPath: "legacy_v1",
        provider: "legacy",
        stage: "send",
        fn: () => startWarmup({ sendRouteMode: "legacy_only" }),
      });
    } else {
      await runWarmupPath({
        queueName: "warmupQueue",
        routingMode,
        executionPath: "v1_only",
        provider: "legacy",
        stage: "send",
        fn: () => startWarmup({ sendRouteMode: "legacy_only" }),
      });
    }
  }),
  {
    ...warmupRedisConfig,
    concurrency: WARMUP_QUEUE_CONCURRENCY,
    ...(warmupQueueLimiter ? { limiter: warmupQueueLimiter } : {}),
    ...warmupLockOptions,
  }
);

warmupSendWorker.on("failed", (job, err) => {
  logger.error("[WarmupQueue] Job failed", { id: job?.id, error: err?.message || err });
});

warmupSendWorker.on("error", (err) => {
  logger.error("[WarmupQueue] Worker error", { error: err?.message || err });
});

const warmupReplyWorker = new Worker(
  "warmupReplyQueue",
  wrapWorkerHandler(async () => {
    const routingMode = getWarmupWorkerMode();
    if (isWarmupHybridMode()) {
      if (shouldUseDueSchedulerForV2Reply()) {
        recordWarmupRouteSplit({
          queue: "warmupReplyQueue",
          routingMode,
          executionPath: "oauth_v2_reply_due_scheduler",
          status: "success",
        });
        appLogger.info("[WarmupReplyQueue] Skipping singleton V2 reply because warmup due scheduler is enabled");
      } else {
        await runWarmupPath({
          queueName: "warmupReplyQueue",
          routingMode,
          executionPath: "oauth_v2",
          provider: "oauth",
          stage: "reply",
          fn: () => startWarmupReplyV2({ sendRoutes: ["router", "v2"] }),
        });
      }
      await runWarmupPath({
        queueName: "warmupReplyQueue",
        routingMode,
        executionPath: "legacy_v1",
        provider: "legacy",
        stage: "reply",
        fn: () => startWarmupReply({ sendRouteMode: "legacy_only" }),
      });
    } else if (useWarmupV2()) {
      if (shouldUseDueSchedulerForV2Reply()) {
        recordWarmupRouteSplit({
          queue: "warmupReplyQueue",
          routingMode,
          executionPath: "router_v2_reply_due_scheduler",
          status: "success",
        });
        appLogger.info("[WarmupReplyQueue] Skipping singleton V2 reply because warmup due scheduler is enabled");
      } else {
        await runWarmupPath({
          queueName: "warmupReplyQueue",
          routingMode,
          executionPath: "router_v2",
          provider: "oauth",
          stage: "reply",
          fn: () => startWarmupReplyV2({ sendRoutes: ["router", "v2"] }),
        });
      }
      await runWarmupPath({
        queueName: "warmupReplyQueue",
        routingMode,
        executionPath: "legacy_v1",
        provider: "legacy",
        stage: "reply",
        fn: () => startWarmupReply({ sendRouteMode: "legacy_only" }),
      });
    } else {
      await runWarmupPath({
        queueName: "warmupReplyQueue",
        routingMode,
        executionPath: "v1_only",
        provider: "legacy",
        stage: "reply",
        fn: () => startWarmupReply({ sendRouteMode: "legacy_only" }),
      });
    }
  }),
  {
    ...warmupRedisConfig,
    concurrency: WARMUP_QUEUE_CONCURRENCY,
    ...(warmupQueueLimiter ? { limiter: warmupQueueLimiter } : {}),
    ...warmupLockOptions,
  }
);

warmupReplyWorker.on("failed", (job, err) => {
  logger.error("[WarmupReplyQueue] Job failed", { id: job?.id, error: err?.message || err });
});

warmupReplyWorker.on("error", (err) => {
  logger.error("[WarmupReplyQueue] Worker error", { error: err?.message || err });
});

const warmupActionsWorker = new Worker(
  "warmupActionsQueue",
  wrapWorkerHandler(async () => {
    const routingMode = getWarmupWorkerMode();
    if (isWarmupHybridMode() || useWarmupV2()) {
      await runWarmupPath({
        queueName: "warmupActionsQueue",
        routingMode,
        executionPath: "oauth_v2_actions",
        provider: "oauth",
        stage: "actions",
        fn: () => startWarmupActionsV2(),
      });
    } else {
      recordWarmupRouteSplit({
        queue: "warmupActionsQueue",
        routingMode,
        executionPath: "skipped_legacy",
        status: "success",
      });
    }
  }),
  {
    ...warmupRedisConfig,
    concurrency: warmupActionsConcurrency,
    ...warmupLockOptions,
  }
);

warmupActionsWorker.on("failed", (job, err) => {
  logger.error("[WarmupActionsQueue] Job failed", { id: job?.id, error: err?.message || err });
});

warmupActionsWorker.on("error", (err) => {
  logger.error("[WarmupActionsQueue] Worker error", { error: err?.message || err });
});

const warmupDueSendWorker = new Worker(
  "warmupDueSendQueue",
  wrapWorkerHandler(async (job) => {
    if (!isWarmupDueSendEnabled()) {
      return { skipped: true, reason: "warmup_due_send_disabled" };
    }

    const accountId = job?.data?.accountId;
    if (!accountId) {
      return { skipped: true, reason: "missing_account_id" };
    }

    const account = await Account.findById(accountId).populate("workspaceId", "timezone");
    if (!account) {
      return { skipped: true, reason: "account_not_found", accountId };
    }

    const startedAt = Date.now();
    let result;
    try {
      result = await withTimeout(
        processWarmupAccountV2(account),
        warmupDueAccountTimeoutMs,
        `Warmup due account processing timed out after ${warmupDueAccountTimeoutMs}ms`
      );
    } catch (error) {
      if (!isWarmupDueTimeoutError(error)) throw error;
      const backoffMs = getWarmupDueTimeoutBackoffMs();
      await markWarmupDueTimeoutBackoff({
        accountId: account._id,
        scope: "send",
        backoffMs,
      });
      appLogger.warn("[WarmupDueQueue] Deferred account after timeout", {
        accountId: account._id?.toString(),
        email: account.email,
        timeoutMs: warmupDueAccountTimeoutMs,
        backoffMs,
        durationMs: Date.now() - startedAt,
      });
      return {
        status: "deferred",
        reason: "warmup_due_timeout",
        sentCount: 0,
        timeoutMs: warmupDueAccountTimeoutMs,
        retryAfterMs: backoffMs,
      };
    }

    appLogger.info("[WarmupDueQueue] Account job finished", {
      accountId: account._id?.toString(),
      email: account.email,
      status: result?.status || "unknown",
      reason: result?.reason || "unknown",
      sentCount: result?.sentCount || 0,
      durationMs: Date.now() - startedAt,
      shardIndex: job?.data?.shardIndex ?? null,
      shardCount: job?.data?.shardCount ?? null,
    });

    return result;
  }),
  {
    ...warmupRedisConfig,
    concurrency: warmupDueSendConcurrency,
    ...warmupLockOptions,
  }
);

warmupDueSendWorker.on("failed", (job, err) => {
  appLogger.error("[WarmupDueQueue] Job failed", {
    id: job?.id,
    accountId: job?.data?.accountId,
    email: job?.data?.email,
    error: err?.message || err,
  });
});

warmupDueSendWorker.on("error", (err) => {
  appLogger.error("[WarmupDueQueue] Worker error", { error: err?.message || err });
});

const warmupDueReplyWorker = new Worker(
  "warmupDueReplyQueue",
  wrapWorkerHandler(async (job) => {
    if (!isWarmupDueReplyEnabled()) {
      return { skipped: true, reason: "warmup_due_reply_disabled" };
    }

    const accountId = job?.data?.accountId;
    if (!accountId) {
      return { skipped: true, reason: "missing_account_id" };
    }

    const account = await Account.findById(accountId).populate("workspaceId", "timezone");
    if (!account) {
      return { skipped: true, reason: "account_not_found", accountId };
    }

    const startedAt = Date.now();
    let result;
    try {
      result = await withTimeout(
        processWarmupReplyAccountV2(account),
        warmupDueAccountTimeoutMs,
        `Warmup due reply processing timed out after ${warmupDueAccountTimeoutMs}ms`
      );
    } catch (error) {
      if (!isWarmupDueTimeoutError(error)) throw error;
      const backoffMs = getWarmupDueTimeoutBackoffMs();
      await markWarmupDueTimeoutBackoff({
        accountId: account._id,
        scope: "reply",
        backoffMs,
      });
      appLogger.warn("[WarmupDueReplyQueue] Deferred account after timeout", {
        accountId: account._id?.toString(),
        email: account.email,
        timeoutMs: warmupDueAccountTimeoutMs,
        backoffMs,
        durationMs: Date.now() - startedAt,
      });
      return {
        status: "deferred",
        reason: "warmup_due_reply_timeout",
        repliedCount: 0,
        timeoutMs: warmupDueAccountTimeoutMs,
        retryAfterMs: backoffMs,
      };
    }

    appLogger.info("[WarmupDueReplyQueue] Account job finished", {
      accountId: account._id?.toString(),
      email: account.email,
      status: result?.status || "unknown",
      reason: result?.reason || "unknown",
      repliedCount: result?.repliedCount || 0,
      durationMs: Date.now() - startedAt,
      shardIndex: job?.data?.shardIndex ?? null,
      shardCount: job?.data?.shardCount ?? null,
    });

    return result;
  }),
  {
    ...warmupRedisConfig,
    concurrency: warmupDueReplyConcurrency,
    ...warmupLockOptions,
  }
);

warmupDueReplyWorker.on("failed", (job, err) => {
  appLogger.error("[WarmupDueReplyQueue] Job failed", {
    id: job?.id,
    accountId: job?.data?.accountId,
    email: job?.data?.email,
    error: err?.message || err,
  });
});

warmupDueReplyWorker.on("error", (err) => {
  appLogger.error("[WarmupDueReplyQueue] Worker error", { error: err?.message || err });
});

const { warmupDueSchedulerRuntime } = await import("../warmup-v2/warmup-due-scheduler.service.js");

export const warmupWorkers = [
  warmupSendWorker,
  warmupReplyWorker,
  warmupActionsWorker,
  warmupDueSendWorker,
  warmupDueReplyWorker,
];

appLogger.info("[WarmupWorker] Workers registered", {
  routingMode: getWarmupWorkerMode(),
  sendConcurrency: WARMUP_QUEUE_CONCURRENCY,
  replyConcurrency: WARMUP_QUEUE_CONCURRENCY,
  actionsConcurrency: warmupActionsConcurrency,
  dueSendConcurrency: warmupDueSendConcurrency,
  dueReplyConcurrency: warmupDueReplyConcurrency,
  dueAccountTimeoutMs: warmupDueAccountTimeoutMs,
  dueSchedulerActive: Boolean(warmupDueSchedulerRuntime),
});
