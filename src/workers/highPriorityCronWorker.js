import { Worker } from "bullmq";
import { wrapWorkerHandler, logger } from "../common/utils/sentry.js";
import { getWorkerConcurrency } from "./worker-config.js";
import {
  updateDkimSelectorQueue,
  removeWarmupEmailsQueue,
  makeIsReadFalseQueue,
  highPriorityCronRedisConfig
} from "./highPriorityCronQueue.js";
import {
  updateDkimSelector,
  removeWarmupEmails
} from "../warmup/warmup.service.js";
import { makeIsReadFalse } from "../account/migrationToEmailEngine.js";

const UPDATE_DKIM_SELECTOR_CONCURRENCY = getWorkerConcurrency(
  "UPDATE_DKIM_SELECTOR_QUEUE_CONCURRENCY",
  1
);
const REMOVE_WARMUP_EMAILS_CONCURRENCY = getWorkerConcurrency(
  "REMOVE_WARMUP_EMAILS_QUEUE_CONCURRENCY",
  1
);
const MAKE_IS_READ_FALSE_CONCURRENCY = getWorkerConcurrency(
  "MAKE_IS_READ_FALSE_QUEUE_CONCURRENCY",
  1
);

new Worker(
  "updateDkimSelectorQueue",
  wrapWorkerHandler(async () => {
    await updateDkimSelector();
  }),
  { ...highPriorityCronRedisConfig, concurrency: UPDATE_DKIM_SELECTOR_CONCURRENCY }
).on("failed", (job, err) => {
  logger.error("[UpdateDkimSelectorQueue] Job failed", { id: job?.id, error: err?.message || err });
});

new Worker(
  "removeWarmupEmailsQueue",
  wrapWorkerHandler(async () => {
    await removeWarmupEmails();
  }),
  { ...highPriorityCronRedisConfig, concurrency: REMOVE_WARMUP_EMAILS_CONCURRENCY }
).on("failed", (job, err) => {
  logger.error("[RemoveWarmupEmailsQueue] Job failed", { id: job?.id, error: err?.message || err });
});

new Worker(
  "makeIsReadFalseQueue",
  wrapWorkerHandler(async () => {
    await makeIsReadFalse();
  }),
  { ...highPriorityCronRedisConfig, concurrency: MAKE_IS_READ_FALSE_CONCURRENCY }
).on("failed", (job, err) => {
  logger.error("[MakeIsReadFalseQueue] Job failed", { id: job?.id, error: err?.message || err });
});

export {
  updateDkimSelectorQueue,
  removeWarmupEmailsQueue,
  makeIsReadFalseQueue
};
