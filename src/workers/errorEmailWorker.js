import { Worker } from "bullmq";
import { wrapWorkerHandler, logger } from "../common/utils/sentry.js";
import { getWorkerConcurrency } from "./worker-config.js";
import { errorEmailQueue, errorEmailRedisConfig } from "./errorEmailQueue.js";
import {
  processErrorEmail as processErrorEmailV1,
} from "../campaigns/campaign.service.js";
import {
  processErrorEmail as processErrorEmailV2,
} from "../campaign-v2/campaign-v2.service.js";

const ERROR_EMAIL_QUEUE_CONCURRENCY = getWorkerConcurrency(
  "ERROR_EMAIL_QUEUE_CONCURRENCY",
  1
);
const useCampaignV2 = () => (process.env.USE_CAMPAIGN_V2 || "false").toLowerCase() === "true";

new Worker(
  "errorEmailQueue",
  wrapWorkerHandler(async () => {
    if (useCampaignV2()) {
      await processErrorEmailV2();
    } else {
      await processErrorEmailV1();
    }
  }),
  { ...errorEmailRedisConfig, concurrency: ERROR_EMAIL_QUEUE_CONCURRENCY }
).on("failed", (job, err) => {
  logger.error("[ErrorEmailQueue] Job failed", { id: job?.id, error: err?.message || err });
});

export { errorEmailQueue };
