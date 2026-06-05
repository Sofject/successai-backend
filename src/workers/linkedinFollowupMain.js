import "./../common/startup/config.js";
import dbConnection from "../common/startup/dbConnection.js";
import uncaughtErrors from "../common/startup/uncaughtErrors.js";
import logger from "../common/utils/logger.js";
import { initSentry } from "../common/utils/sentry.js";
import { startMessageService } from "./linkedinAutoMessageService.js";

initSentry();

async function startLinkedinFollowupWorker() {
  try {
    uncaughtErrors();
    await dbConnection.connect();
    await startMessageService();
    logger.log(`[LinkedinFollowupMain] LinkedIn follow-up worker started in standalone mode on pid ${process.pid}`);
  } catch (error) {
    logger.error("[LinkedinFollowupMain] Failed to start LinkedIn follow-up worker", error);
    process.exit(1);
  }
}

await startLinkedinFollowupWorker();
