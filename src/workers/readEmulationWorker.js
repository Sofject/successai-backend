import { Worker } from "bullmq";
import { wrapWorkerHandler, logger } from "../common/utils/sentry.js";
import { readEmulationQueue, readEmulationRedisConfig } from "./readEmulationQueue.js";
import { startReadEmulation } from "../warmup/warmup.service.js";
import { getWorkerConcurrency, getWorkerLockOptions } from "./worker-config.js";

const READ_EMULATION_QUEUE_CONCURRENCY = getWorkerConcurrency(
  "READ_EMULATION_QUEUE_CONCURRENCY",
  1
);
const readEmulationLockOptions = getWorkerLockOptions("READ_EMULATION_WORKER", {
  lockDuration: 120000,
  lockRenewTime: 30000,
  stalledInterval: 30000,
  maxStalledCount: 1,
});

new Worker(
  "readEmulationQueue",
  wrapWorkerHandler(async () => {
    await startReadEmulation();
  }),
  {
    ...readEmulationRedisConfig,
    concurrency: READ_EMULATION_QUEUE_CONCURRENCY,
    ...readEmulationLockOptions,
  }
).on("failed", (job, err) => {
  logger.error("[ReadEmulationQueue] Job failed", { id: job?.id, error: err?.message || err });
});

export { readEmulationQueue };
