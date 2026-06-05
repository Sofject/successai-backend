
import { Queue, Worker } from 'bullmq';
import redisConnection from '../common/utils/config.js'; // Assuming this config exists
import os from "os";
import Campaign from "../campaigns/models/campaign.model.js";
import { processCampaignMail } from "../campaigns/campaign.service.js";
import logger from "../common/utils/logger.js";
import rollbar from "../common/utils/rollbar.js";
import { wrapWorkerHandler } from "../common/utils/sentry.js";
import { handleWorkerError } from './worker.util.js';

// ─────────────────────────────────────────────────────────────
// CONFIG
// ─────────────────────────────────────────────────────────────
const PROCESSING_TIMEOUT_MS = parseInt(process.env.PROCESSING_TIMEOUT_MS || String(15 * 60 * 1000), 10);
const ERROR_COOLDOWN_MS = parseInt(process.env.ERROR_COOLDOWN_MS || String(5 * 60 * 1000), 10);

// Smart concurrency (CPU based)
const WORKER_CONCURRENCY = Math.min(
  parseInt(process.env.WORKER_CONCURRENCY || "50", 10),
  os.cpus().length * 5
);

const LAST_ERROR_MAX_LEN = 500;

// BullMQ lock config
const LOCK_DURATION_MS = PROCESSING_TIMEOUT_MS * 2;
const LOCK_RENEW_MS = Math.floor(LOCK_DURATION_MS / 4);

const redisConfig = {
  connection: redisConnection,
};

const campaignQueue = new Queue('campaign-processing', redisConfig);

let queueErrorAt = null;
campaignQueue.on("error", (err) => {
  logger.error("[Queue] Connection error:", err);
  const now = Date.now();
  if (!queueErrorAt || now - queueErrorAt > ERROR_COOLDOWN_MS) {
    queueErrorAt = now;
    rollbar.error("[Queue] Connection error:", err);
  }
});


const campaignWorker = new Worker(
  "campaign-processing",
  wrapWorkerHandler("campaign-processing", async (job, span) => {
    const { campaignId, prioritizeLeads } = job.data;

    // Add tracing attributes
    if (span) {
      span.setAttribute("jobId", job.id);
      span.setAttribute("campaignId", campaignId);
    }

    // 🔥 SINGLE DB CALL → claim + fetch
    const campaign = await Campaign.findOneAndUpdate(
      {
        _id: campaignId,
        isLaunched: true,
        status: "active",
        $or: [
          { isProcessing: { $ne: true } },
          {
            $expr: {
              $and: [
                { $ne: ["$processingStartedAt", null] },
                {
                  $lt: [
                    "$processingStartedAt",
                    { $subtract: ["$$NOW", PROCESSING_TIMEOUT_MS] },
                  ],
                },
              ],
            },
          },
        ],
      },
      [
        {
          $set: {
            isProcessing: true,
            processingStartedAt: "$$NOW",
          },
        },
      ],
      { new: true, lean: true }
    );

    if (!campaign) return;

    try {
      await processCampaignMail(campaign, prioritizeLeads);

      // ✅ SAFE UPDATE (no race condition)
      await Campaign.updateOne(
        {
          _id: campaignId,
          isProcessing: true,
          processingStartedAt: campaign.processingStartedAt,
        },
        [
          {
            $set: {
              isProcessing: false,
            },
          },
          { $unset: ["processingStartedAt"] },
        ]
      );
    } catch (err) {
      const lastError = err.message?.slice(0, LAST_ERROR_MAX_LEN) || "unknown";
       await Campaign.updateOne(
          {
            _id: campaignId,
            isProcessing: true,
            processingStartedAt: campaign.processingStartedAt,
          },
          {
            $set: { isProcessing: false, lastError },
            $unset: { processingStartedAt: "" },
          }
        );
        await handleWorkerError(err, campaignId, "campaign-processing", Campaign, job);
      throw err;
    }
  }),
  {
    connection: redisConnection,
    concurrency: WORKER_CONCURRENCY,
    lockDuration: LOCK_DURATION_MS,
    lockRenewTime: LOCK_RENEW_MS,
  }
);


export { campaignQueue, campaignWorker };
