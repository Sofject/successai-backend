import { Worker } from "bullmq";
import { wrapWorkerHandler, logger } from "../common/utils/sentry.js";
import {
  campaignScheduleQueue,
  campaignRedisConfig,
  getAllCampaignQueueNames,
  getCampaignQueueByName,
  getCampaignShardCount,
  getCampaignShardingConfig,
  isCampaignV1SchedulerEnabled,
} from "./campaignQueue.js";
import {
  evaluateCampaignQueueLag,
  evaluatePipelineQueueLag,
  getProviderCircuitSnapshot,
} from "../campaign-v2/backpressure.service.js";
import {
  processCampaignSchedule as processCampaignScheduleV1,
} from "../campaigns/campaign.service.js";
import {
  processCampaignSchedule as processCampaignScheduleV2,
} from "../campaign-v2/campaign-v2.service.js";
import {
  enqueuePipelineIngestShadow,
  isPipelinePrimaryPathEnabled,
} from "./pipelineProducer.js";
import { pipelineQueues } from "./pipelineQueue.js";
import {
  recordBackpressureDecision,
  recordCampaignRuntimeTopology,
  recordCampaignSchedulerJob,
  recordMailboxDispatchQueueDepth,
  recordProviderCircuitState,
} from "../campaign-v2/ops-metrics.service.js";
import {
  mailboxDispatchQueue,
  isMailboxFirstExecutionEnabled,
} from "./mailboxDispatchQueue.js";
import {
  processMailboxDispatchJob,
} from "../campaign-v2/campaign-v2.service.js";

const CAMPAIGN_QUEUE_CONCURRENCY = parseInt(process.env.CAMPAIGN_QUEUE_CONCURRENCY || "2", 10);
const CAMPAIGN_SCHEDULE_LOCK_DURATION_MS = parseInt(process.env.CAMPAIGN_SCHEDULE_LOCK_DURATION_MS || String(5 * 60 * 1000), 10);
const CAMPAIGN_SCHEDULE_LOCK_RENEW_MS = Math.floor(CAMPAIGN_SCHEDULE_LOCK_DURATION_MS / 4);
const DEFAULT_CAMPAIGN_QUEUE_NAME = "campaignScheduleQueue";
const CIRCUIT_THROTTLE_MS = parseInt(process.env.PROVIDER_CIRCUIT_BREAKER_THROTTLE_MS || "500", 10);
const QUEUE_THROTTLE_MS = parseInt(process.env.QUEUE_BACKPRESSURE_THROTTLE_MS || "300", 10);
const MAILBOX_DISPATCH_QUEUE_CONCURRENCY = parseInt(
  process.env.MAILBOX_DISPATCH_QUEUE_CONCURRENCY || "2",
  10
);
const campaignShardingConfig = getCampaignShardingConfig();
const campaignV1SchedulerEnabled = isCampaignV1SchedulerEnabled();

async function wait(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function parseShardIndex(queueName) {
  const match = String(queueName || "").match(/-shard-(\d+)$/);
  if (!match) return 0;
  const parsed = Number.parseInt(match[1], 10);
  return Number.isInteger(parsed) ? parsed : 0;
}

function mergeBackpressureStates(states = []) {
  const normalized = states.filter(Boolean);
  const hasBlock = normalized.some((state) => state.action === "block");
  const hasThrottle = normalized.some((state) => state.action === "throttle");

  return {
    action: hasBlock ? "block" : hasThrottle ? "throttle" : "allow",
    totalLag: normalized.reduce((sum, state) => sum + Number(state.totalLag || 0), 0),
    maxQueueLag: normalized.reduce((max, state) => Math.max(max, Number(state.maxQueueLag || 0)), 0),
    softLimit: normalized.reduce((max, state) => Math.max(max, Number(state.softLimit || 0)), 0),
    hardLimit: normalized.reduce((max, state) => Math.max(max, Number(state.hardLimit || 0)), 0),
  };
}

const workerQueueNames = (() => {
  if (campaignShardingConfig.forcedShardIndex !== null) {
    const shardCount = getCampaignShardCount();
    if (!campaignShardingConfig.enabled || shardCount <= 1) {
      return [DEFAULT_CAMPAIGN_QUEUE_NAME];
    }
    return [`campaignScheduleQueue-shard-${campaignShardingConfig.forcedShardIndex}`];
  }
  return campaignShardingConfig.enabled ? getAllCampaignQueueNames() : [DEFAULT_CAMPAIGN_QUEUE_NAME];
})();

const campaignScheduleWorkers = workerQueueNames.map((queueName) =>
  new Worker(
    queueName,
    wrapWorkerHandler(async (job) => {
      const jobStartedAt = Date.now();
      const [campaignQueueLagState, pipelineQueueLagState] = await Promise.all([
        evaluateCampaignQueueLag([
          { queueName, queue: getCampaignQueueByName(queueName) },
        ]),
        evaluatePipelineQueueLag([
          { queueName: "pipeline_q_ingest", queue: pipelineQueues.ingest },
          { queueName: "pipeline_q_prepare", queue: pipelineQueues.prepare },
          { queueName: "pipeline_q_send", queue: pipelineQueues.send },
          { queueName: "pipeline_q_finalize", queue: pipelineQueues.finalize },
        ]),
      ]);
      const intakeBackpressureState = mergeBackpressureStates([
        campaignQueueLagState,
        pipelineQueueLagState,
      ]);

      recordBackpressureDecision({
        action: campaignQueueLagState.action,
        totalLag: campaignQueueLagState.totalLag,
        maxQueueLag: campaignQueueLagState.maxQueueLag,
        softLimit: campaignQueueLagState.softLimit,
        hardLimit: campaignQueueLagState.hardLimit,
        source: "worker_intake_campaign",
      });
      recordBackpressureDecision({
        action: pipelineQueueLagState.action,
        totalLag: pipelineQueueLagState.totalLag,
        maxQueueLag: pipelineQueueLagState.maxQueueLag,
        softLimit: pipelineQueueLagState.softLimit,
        hardLimit: pipelineQueueLagState.hardLimit,
        source: "worker_intake_pipeline",
      });

      if (intakeBackpressureState.action === "block") {
        logger.warn("[CampaignScheduleQueue] Worker skipped due to intake backpressure", {
          queue: queueName,
          campaignQueueLagState,
          pipelineQueueLagState,
          intakeBackpressureState,
        });
        return;
      }
      if (intakeBackpressureState.action === "throttle") {
        await wait(QUEUE_THROTTLE_MS);
      }

      const circuitSnapshot = getProviderCircuitSnapshot();
      recordProviderCircuitState({
        openCircuitCount: circuitSnapshot.openCircuitCount || 0,
        source: "worker",
      });
      if (circuitSnapshot.enabled && circuitSnapshot.openCircuitCount > 0) {
        logger.warn("[CampaignScheduleQueue] Worker throttled due to open provider circuit", {
          queue: queueName,
          openCircuitCount: circuitSnapshot.openCircuitCount,
        });
        await wait(CIRCUIT_THROTTLE_MS);
      }

      const shardIndex = parseShardIndex(queueName);
      const shardCount = getCampaignShardCount();
      recordCampaignSchedulerJob({
        queueName,
        action: "started",
        phase: "v2",
        shardIndex,
        shardCount,
      });

      try {
        if (!isPipelinePrimaryPathEnabled()) {
          await enqueuePipelineIngestShadow({ shardIndex, shardCount, queueName });
        }
        await processCampaignScheduleV2({ shardIndex, shardCount });

        if (campaignV1SchedulerEnabled) {
          if (queueName === DEFAULT_CAMPAIGN_QUEUE_NAME || shardIndex === 0) {
            await processCampaignScheduleV1();
          } else {
            logger.info("[CampaignScheduleQueue] Skipping V1 processing on non-primary shard", {
              queue: queueName,
              shardIndex,
            });
          }
        } else {
          logger.info("[CampaignScheduleQueue] V1 scheduler disabled by CAMPAIGN_V1_SCHEDULER_ENABLED", {
            queue: queueName,
            shardIndex,
          });
        }

        recordCampaignSchedulerJob({
          queueName,
          action: "completed",
          phase: campaignV1SchedulerEnabled ? "v2_plus_legacy_v1" : "v2_only",
          shardIndex,
          shardCount,
          durationMs: Date.now() - jobStartedAt,
        });
      } catch (error) {
        recordCampaignSchedulerJob({
          queueName,
          action: "failed",
          phase: campaignV1SchedulerEnabled ? "v2_plus_legacy_v1" : "v2_only",
          shardIndex,
          shardCount,
          durationMs: Date.now() - jobStartedAt,
        });
        logger.error("[CampaignScheduleQueue] Scheduler job failed", {
          id: job?.id,
          queue: queueName,
          durationMs: Date.now() - jobStartedAt,
          error: error?.message || error,
        });
        throw error;
      }
    }),
    { ...campaignRedisConfig, concurrency: CAMPAIGN_QUEUE_CONCURRENCY, lockDuration: CAMPAIGN_SCHEDULE_LOCK_DURATION_MS, lockRenewTime: CAMPAIGN_SCHEDULE_LOCK_RENEW_MS }
  ).on("failed", (job, err) => {
    logger.error("[CampaignScheduleQueue] Job failed", {
      id: job?.id,
      queue: queueName,
      error: err?.message || err,
    });
  })
);

const mailboxDispatchWorkers = isMailboxFirstExecutionEnabled()
  ? [
      new Worker(
        "campaignMailboxDispatchQueue",
        wrapWorkerHandler(async (job) => {
          const counts = await mailboxDispatchQueue.getJobCounts("waiting", "active", "delayed");
          recordMailboxDispatchQueueDepth({
            waiting: counts?.waiting || 0,
            active: counts?.active || 0,
            delayed: counts?.delayed || 0,
          });
          await processMailboxDispatchJob(job?.data || {});
        }),
        { ...campaignRedisConfig, concurrency: MAILBOX_DISPATCH_QUEUE_CONCURRENCY }
      ).on("failed", (job, err) => {
        logger.error("[MailboxDispatchQueue] Job failed", {
          id: job?.id,
          error: err?.message || err,
        });
      }),
    ]
  : [];

logger.info("[CampaignScheduleQueue] Worker queues initialized", {
  queueCount: campaignScheduleWorkers.length,
  queues: workerQueueNames,
  concurrency: CAMPAIGN_QUEUE_CONCURRENCY,
  sharding: campaignShardingConfig,
  campaignV1SchedulerEnabled,
});

logger.info("[MailboxDispatchQueue] Worker queue initialized", {
  enabled: isMailboxFirstExecutionEnabled(),
  concurrency: MAILBOX_DISPATCH_QUEUE_CONCURRENCY,
});

recordCampaignRuntimeTopology({
  shardCount: campaignShardingConfig.shardCount,
  shardingEnabled: campaignShardingConfig.enabled,
  forcedShardIndex: campaignShardingConfig.forcedShardIndex,
  queueCount: workerQueueNames.length,
  campaignQueueConcurrency: CAMPAIGN_QUEUE_CONCURRENCY,
  mailboxDispatchConcurrency: MAILBOX_DISPATCH_QUEUE_CONCURRENCY,
  mailboxFirstExecutionEnabled: isMailboxFirstExecutionEnabled(),
  legacySchedulerEnabled: campaignV1SchedulerEnabled,
});

export { campaignScheduleQueue, campaignScheduleWorkers, mailboxDispatchQueue, mailboxDispatchWorkers };
