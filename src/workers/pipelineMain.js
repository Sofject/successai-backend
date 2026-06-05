import "./../common/startup/config.js";
import dbConnection from "../common/startup/dbConnection.js";
import uncaughtErrors from "../common/startup/uncaughtErrors.js";
import logger from "../common/utils/logger.js";
import { initSentry } from "../common/utils/sentry.js";

initSentry();

async function startPipelineWorkers() {
  try {
    uncaughtErrors();
    await dbConnection.connect();
    await import("./pipelineWorker.js");
    logger.log(`[PipelineMain] Pipeline workers started in standalone mode on pid ${process.pid}`);
  } catch (error) {
    logger.error("[PipelineMain] Failed to start pipeline workers", error);
    process.exit(1);
  }
}

await startPipelineWorkers();
