import "./../common/startup/config.js";
import dbConnection from "../common/startup/dbConnection.js";
import uncaughtErrors from "../common/startup/uncaughtErrors.js";
import logger from "../common/utils/logger.js";
import { initSentry } from "../common/utils/sentry.js";

initSentry();

async function startAlertDetectionWorker() {
  try {
    uncaughtErrors();
    await dbConnection.connect();
    await import("./alertDetectionWorker.js");
    logger.log(
      `[Alert Detection Main] Alert detection worker started in standalone mode on pid ${process.pid}`
    );
  } catch (error) {
    logger.error("[Alert Detection Main] Failed to start alert detection worker", error);
    process.exit(1);
  }
}

await startAlertDetectionWorker();
