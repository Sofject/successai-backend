import "./../common/startup/config.js";
import dbConnection from "../common/startup/dbConnection.js";
import uncaughtErrors from "../common/startup/uncaughtErrors.js";
import logger from "../common/utils/logger.js";
import { initSentry } from "../common/utils/sentry.js";

initSentry();

async function startLeadfinderWorkers() {
  try {
    uncaughtErrors();
    await dbConnection.connect();
    await import("./leadWorker.js");
    logger.log(`[LeadMain] LeadFinder workers started in standalone mode on pid ${process.pid}`);
  } catch (error) {
    logger.error("[LeadMain] Failed to start LeadFinder workers", error);
    process.exit(1);
  }
}

await startLeadfinderWorkers();
