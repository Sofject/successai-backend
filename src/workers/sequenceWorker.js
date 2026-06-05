import { Worker } from "bullmq";
import { wrapWorkerHandler, logger } from "../common/utils/sentry.js";
import { sequenceVariantsQueue, sequenceRedisConfig } from "./sequenceQueue.js";
import {
  getLimiterConfig,
  getWorkerConcurrency,
  getWorkerLockOptions,
} from "./worker-config.js";
import {
  processSequenceVariants as processSequenceVariantsV1,
} from "../campaigns/campaign.service.js";
import {
  processSequenceVariants as processSequenceVariantsV2,
} from "../campaign-v2/campaign-v2.service.js";

const SEQUENCE_QUEUE_CONCURRENCY = getWorkerConcurrency("SEQUENCE_QUEUE_CONCURRENCY", 2);
const useCampaignV2 = () => (process.env.USE_CAMPAIGN_V2 || "false").toLowerCase() === "true";
const limiter = getLimiterConfig(
  "SEQUENCE_QUEUE_LIMITER_MAX",
  "SEQUENCE_QUEUE_LIMITER_DURATION_MS"
);
const sequenceLockOptions = getWorkerLockOptions("SEQUENCE_WORKER", {
  lockDuration: 120000,
  lockRenewTime: 30000,
  stalledInterval: 30000,
  maxStalledCount: 1,
});

new Worker(
  "sequenceVariantsQueue",
  wrapWorkerHandler(async () => {
    if (useCampaignV2()) {
      await processSequenceVariantsV2();
    } else {
      await processSequenceVariantsV1();
    }
  }),
  {
    ...sequenceRedisConfig,
    concurrency: SEQUENCE_QUEUE_CONCURRENCY,
    ...sequenceLockOptions,
    ...(limiter ? { limiter } : {}),
  }
).on("failed", (job, err) => {
  logger.error("[SequenceVariantsQueue] Job failed", { id: job?.id, error: err?.message || err });
});

export { sequenceVariantsQueue };
