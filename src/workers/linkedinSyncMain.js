import "./../common/startup/config.js";
import dbConnection from "../common/startup/dbConnection.js";
import uncaughtErrors from "../common/startup/uncaughtErrors.js";
import logger from "../common/utils/logger.js";
import { initSentry } from "../common/utils/sentry.js";
import { mainUnipile } from "./unipile.js";

initSentry();

async function startLinkedinSyncWorker() {
  try {
    uncaughtErrors();
    await dbConnection.connect();
    await mainUnipile();
    logger.log(`[LinkedinSyncMain] LinkedIn acceptance sync started in standalone mode on pid ${process.pid}`);
  } catch (error) {
    logger.error("[LinkedinSyncMain] Failed to start LinkedIn acceptance sync", error);
    process.exit(1);
  }
}

await startLinkedinSyncWorker();
