import { Worker } from "bullmq";
import { wrapWorkerHandler, logger } from "../common/utils/sentry.js";
import { getWorkerConcurrency } from "./worker-config.js";
import {
  sentReceivedStatsQueue,
  generateEmailsQueue,
  removeQueuedEmailsQueue,
  emailMaintenanceRedisConfig
} from "./emailMaintenanceQueue.js";
import {
  updateSentReceivedCountStat,
  generateAndSaveEmail,
  removeQueuedEmails
} from "../warmup/warmup.service.js";

const SENT_RECEIVED_STATS_CONCURRENCY = getWorkerConcurrency(
  "SENT_RECEIVED_STATS_QUEUE_CONCURRENCY",
  1
);
const GENERATE_EMAILS_CONCURRENCY = getWorkerConcurrency("GENERATE_EMAILS_QUEUE_CONCURRENCY", 1);
const REMOVE_QUEUED_EMAILS_CONCURRENCY = getWorkerConcurrency(
  "REMOVE_QUEUED_EMAILS_QUEUE_CONCURRENCY",
  1
);

new Worker(
  "sentReceivedStatsQueue",
  wrapWorkerHandler(async () => {
    await updateSentReceivedCountStat();
  }),
  { ...emailMaintenanceRedisConfig, concurrency: SENT_RECEIVED_STATS_CONCURRENCY }
).on("failed", (job, err) => {
  logger.error("[SentReceivedStatsQueue] Job failed", { id: job?.id, error: err?.message || err });
});

new Worker(
  "generateEmailsQueue",
  wrapWorkerHandler(async () => {
    await generateAndSaveEmail();
  }),
  { ...emailMaintenanceRedisConfig, concurrency: GENERATE_EMAILS_CONCURRENCY }
).on("failed", (job, err) => {
  logger.error("[GenerateEmailsQueue] Job failed", { id: job?.id, error: err?.message || err });
});

new Worker(
  "removeQueuedEmailsQueue",
  wrapWorkerHandler(async () => {
    await removeQueuedEmails();
  }),
  { ...emailMaintenanceRedisConfig, concurrency: REMOVE_QUEUED_EMAILS_CONCURRENCY }
).on("failed", (job, err) => {
  logger.error("[RemoveQueuedEmailsQueue] Job failed", { id: job?.id, error: err?.message || err });
});

export { sentReceivedStatsQueue, generateEmailsQueue, removeQueuedEmailsQueue };
