import "./../common/startup/config.js";
import dbConnection from "../common/startup/dbConnection.js";
import uncaughtErrors from "../common/startup/uncaughtErrors.js";
import logger from "../common/utils/logger.js";
import { initSentry } from "../common/utils/sentry.js";
import Campaign from "../campaigns/models/campaign.model.js";
import { getAllCampaignQueueNames, getCampaignShardingConfig } from "./campaignQueue.js";

initSentry();

async function clearStuckCampaigns() {
  const stuckThreshold = new Date(Date.now() - 2 * 60 * 1000); // 2 minutes ago
  const result = await Campaign.updateMany(
    { isProcessing: true, processingStartedAt: { $lt: stuckThreshold } },
    { $set: { isProcessing: false }, $unset: { processingStartedAt: "" } }
  );
  if (result.modifiedCount > 0) {
    logger.log(`[CampaignMain] Cleared ${result.modifiedCount} stuck campaign(s) on startup`);
  }
}

async function startCampaignWorkers() {
  try {
    uncaughtErrors();
    await dbConnection.connect();
    await clearStuckCampaigns();
    const { campaignScheduleWorkers, mailboxDispatchWorkers } = await import("./campaignWorker.js");
    const { mailboxDueSchedulerRuntime } = await import("./mailboxDueSchedulerWorker.js");
    const { campaignWorker } = await import("./campaign.worker.js");
    const sharding = getCampaignShardingConfig();

    process.on("SIGTERM", async () => {
      logger.log("[CampaignMain] SIGTERM received, shutting down workers gracefully");
      await Promise.all([
        ...campaignScheduleWorkers.map((w) => w.close()),
        ...mailboxDispatchWorkers.map((w) => w.close()),
        mailboxDueSchedulerRuntime.close(),
        campaignWorker.close(),
      ]);
      logger.log("[CampaignMain] Workers closed, exiting");
      process.exit(0);
    });

    logger.log(
      `[CampaignMain] Campaign scheduler workers started in standalone mode on pid ${process.pid} for shard ${process.env.CAMPAIGN_SHARD_PROCESS_INDEX ?? "all"}`
    );
    logger.info("[CampaignMain] Campaign shard runtime initialized", {
      pid: process.pid,
      sharding,
      queueNames: getAllCampaignQueueNames(),
    });
  } catch (error) {
    logger.error("[CampaignMain] Failed to start campaign scheduler workers", error);
    process.exit(1);
  }
}

await startCampaignWorkers();
