import { Worker } from "bullmq";
import { wrapWorkerHandler, logger } from "../common/utils/sentry.js";
import { getWorkerConcurrency, getWorkerLockOptions } from "./worker-config.js";
import { inboundEventQueue, inboundEventRedisConfig } from "./inboundEventQueue.js";
import { processInboundEvent } from "../campaign-v2/inbound-event.service.js";

const INBOUND_EVENT_QUEUE_CONCURRENCY = getWorkerConcurrency(
  "INBOUND_EVENT_QUEUE_CONCURRENCY",
  5
);
const inboundLockOptions = getWorkerLockOptions("INBOUND_EVENT_WORKER", {
  lockDuration: 120000,
  lockRenewTime: 30000,
  stalledInterval: 30000,
  maxStalledCount: 1,
});

new Worker(
  "inboundEventQueue",
  wrapWorkerHandler("inboundEventQueue", async (job) => {
    await processInboundEvent(job?.data || {});
  }),
  {
    ...inboundEventRedisConfig,
    concurrency: INBOUND_EVENT_QUEUE_CONCURRENCY,
    ...inboundLockOptions,
  }
).on("failed", (job, err) => {
  logger.error("[InboundEventQueue] Job failed", {
    id: job?.id,
    name: job?.name,
    source: job?.data?.source,
    eventType: job?.data?.eventType,
    eventId: job?.data?.eventId,
    error: err?.message || err,
  });
});

export { inboundEventQueue };
