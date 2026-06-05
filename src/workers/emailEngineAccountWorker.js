import { Worker } from "bullmq";
import { wrapWorkerHandler, logger } from "../common/utils/sentry.js";
import { getWorkerConcurrency } from "./worker-config.js";
import {
  updateEmailEngineStatusQueue,
  removeErrorEmailAccountsQueue,
  syncEmailEngineAccountStatusQueue,
  emailEngineAccountRedisConfig
} from "./emailEngineAccountQueue.js";
import { updateEmailEngineAccountStatus } from "../account/account.service.js";
import {
  removeErrorEmailAccounts,
  syncEmailEngineAccountStatus
} from "../account/migrationToEmailEngine.js";

const UPDATE_EMAIL_ENGINE_STATUS_CONCURRENCY = getWorkerConcurrency(
  "UPDATE_EMAIL_ENGINE_STATUS_QUEUE_CONCURRENCY",
  1
);
const REMOVE_ERROR_EMAIL_ACCOUNTS_CONCURRENCY = getWorkerConcurrency(
  "REMOVE_ERROR_EMAIL_ACCOUNTS_QUEUE_CONCURRENCY",
  1
);
const SYNC_EMAIL_ENGINE_STATUS_CONCURRENCY = getWorkerConcurrency(
  "SYNC_EMAIL_ENGINE_STATUS_QUEUE_CONCURRENCY",
  1
);

new Worker(
  "updateEmailEngineStatusQueue",
  wrapWorkerHandler(async () => {
    await updateEmailEngineAccountStatus();
  }),
  { ...emailEngineAccountRedisConfig, concurrency: UPDATE_EMAIL_ENGINE_STATUS_CONCURRENCY }
).on("failed", (job, err) => {
  logger.error("[UpdateEmailEngineStatusQueue] Job failed", { id: job?.id, error: err?.message || err });
});

new Worker(
  "removeErrorEmailAccountsQueue",
  wrapWorkerHandler(async () => {
    await removeErrorEmailAccounts();
  }),
  { ...emailEngineAccountRedisConfig, concurrency: REMOVE_ERROR_EMAIL_ACCOUNTS_CONCURRENCY }
).on("failed", (job, err) => {
  logger.error("[RemoveErrorEmailAccountsQueue] Job failed", { id: job?.id, error: err?.message || err });
});

new Worker(
  "syncEmailEngineAccountStatusQueue",
  wrapWorkerHandler(async () => {
    await syncEmailEngineAccountStatus();
  }),
  { ...emailEngineAccountRedisConfig, concurrency: SYNC_EMAIL_ENGINE_STATUS_CONCURRENCY }
).on("failed", (job, err) => {
  logger.error("[SyncEmailEngineAccountStatusQueue] Job failed", { id: job?.id, error: err?.message || err });
});

export {
  updateEmailEngineStatusQueue,
  removeErrorEmailAccountsQueue,
  syncEmailEngineAccountStatusQueue
};
