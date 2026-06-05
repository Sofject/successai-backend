import { Worker } from "bullmq";
import { wrapWorkerHandler, logger } from "../common/utils/sentry.js";
import { getWorkerConcurrency, getWorkerLockOptions } from "./worker-config.js";
import {
  warmupLabelMoveQueue,
  inboxSpamCountQueue,
  advanceSettingQueue,
  warmupMaintenanceRedisConfig
} from "./warmupMaintenanceQueue.js";
import {
  warmupLabelMove,
  updateUserInboxSpamCount,
  advanceSettingShowMore
} from "../warmup/warmup.service.js";

const WARMUP_LABEL_MOVE_CONCURRENCY = getWorkerConcurrency(
  "WARMUP_LABEL_MOVE_QUEUE_CONCURRENCY",
  1
);
const INBOX_SPAM_COUNT_CONCURRENCY = getWorkerConcurrency(
  "INBOX_SPAM_COUNT_QUEUE_CONCURRENCY",
  1
);
const ADVANCE_SETTING_CONCURRENCY = getWorkerConcurrency(
  "ADVANCE_SETTING_QUEUE_CONCURRENCY",
  1
);
const warmupMaintenanceLockOptions = getWorkerLockOptions("WARMUP_MAINTENANCE_WORKER", {
  lockDuration: 10 * 60 * 1000,
  lockRenewTime: 60 * 1000,
  stalledInterval: 60 * 1000,
  maxStalledCount: 1,
});

new Worker(
  "warmupLabelMoveQueue",
  wrapWorkerHandler(async () => {
    await warmupLabelMove();
  }),
  {
    ...warmupMaintenanceRedisConfig,
    concurrency: WARMUP_LABEL_MOVE_CONCURRENCY,
    ...warmupMaintenanceLockOptions,
  }
).on("failed", (job, err) => {
  logger.error("[WarmupLabelMoveQueue] Job failed", { id: job?.id, error: err?.message || err });
});

new Worker(
  "inboxSpamCountQueue",
  wrapWorkerHandler(async () => {
    await updateUserInboxSpamCount();
  }),
  {
    ...warmupMaintenanceRedisConfig,
    concurrency: INBOX_SPAM_COUNT_CONCURRENCY,
    ...warmupMaintenanceLockOptions,
  }
).on("failed", (job, err) => {
  logger.error("[InboxSpamCountQueue] Job failed", { id: job?.id, error: err?.message || err });
});

new Worker(
  "advanceSettingQueue",
  wrapWorkerHandler(async () => {
    await advanceSettingShowMore();
  }),
  {
    ...warmupMaintenanceRedisConfig,
    concurrency: ADVANCE_SETTING_CONCURRENCY,
    ...warmupMaintenanceLockOptions,
  }
).on("failed", (job, err) => {
  logger.error("[AdvanceSettingQueue] Job failed", { id: job?.id, error: err?.message || err });
});

export { warmupLabelMoveQueue, inboxSpamCountQueue, advanceSettingQueue };
