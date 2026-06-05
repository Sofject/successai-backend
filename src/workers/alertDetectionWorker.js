import { Worker } from "bullmq";
import { wrapWorkerHandler, logger } from "../common/utils/sentry.js";
import { getWorkerConcurrency } from "./worker-config.js";
import { alertDetectionQueue, alertDetectionRedisConfig } from "./alertDetectionQueue.js";
import { runAlertDetection } from "../admin/alert-detection.service.js";

const ALERT_DETECTION_CONCURRENCY = getWorkerConcurrency(
  "ALERT_DETECTION_QUEUE_CONCURRENCY",
  1 // Run only 1 at a time to prevent overlapping scans
);

// Max execution time: 2 minutes (should be much faster)
const MAX_EXECUTION_TIME_MS = parseInt(process.env.ALERT_MAX_PROCESSING_TIME_MS) || 120000;

const worker = new Worker(
  "alertDetectionQueue",
  wrapWorkerHandler(async (job) => {
    const startTime = Date.now();
    logger.info('[Alert Detection Worker] Starting alert detection job', { jobId: job.id });

    try {
      // Set timeout to prevent runaway jobs
      const timeoutPromise = new Promise((_, reject) =>
        setTimeout(() => reject(new Error('Alert detection exceeded max execution time')), MAX_EXECUTION_TIME_MS)
      );

      const detectionPromise = runAlertDetection();

      const result = await Promise.race([detectionPromise, timeoutPromise]);

      const duration = Date.now() - startTime;
      logger.info('[Alert Detection Worker] Completed alert detection job', {
        jobId: job.id,
        durationMs: duration,
        result
      });

      return result;
    } catch (error) {
      const duration = Date.now() - startTime;
      logger.error('[Alert Detection Worker] Alert detection job failed', {
        jobId: job.id,
        error: error.message,
        stack: error.stack,
        durationMs: duration
      });
      throw error;
    }
  }),
  {
    ...alertDetectionRedisConfig,
    concurrency: ALERT_DETECTION_CONCURRENCY,
    lockDuration: MAX_EXECUTION_TIME_MS, // Prevent job overlap
    lockRenewTime: MAX_EXECUTION_TIME_MS / 2
  }
);

worker.on("completed", (job, result) => {
  logger.info('[Alert Detection Worker] Job completed successfully', {
    jobId: job.id,
    campaignsProcessed: result?.campaignsProcessed,
    alertsGenerated: result?.alertsGenerated,
    durationMs: result?.durationMs
  });
});

worker.on("failed", (job, err) => {
  logger.error('[Alert Detection Worker] Job failed', {
    jobId: job?.id,
    error: err?.message || err,
    stack: err?.stack
  });
});

worker.on("error", (err) => {
  logger.error('[Alert Detection Worker] Worker error', {
    error: err?.message || err
  });
});

export { alertDetectionQueue };
