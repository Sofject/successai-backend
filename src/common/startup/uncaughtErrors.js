import logger from "../utils/logger.js";
import Sentry from "../utils/sentry.js";

export default function uncaughtErrors() {
  process.on("uncaughtException", (err) => {
    logger.fatal("UNCAUGHT EXCEPTION", err);

    Sentry.captureException(err, {
      level: "fatal",
      tags: {
        errorType: "uncaught-exception",
        worker: process.pid.toString(),
      },
    });

    setTimeout(() => process.exit(1), 1000);
  });

  process.on("unhandledRejection", (reason) => {
    logger.error("UNHANDLED REJECTION", reason);

    Sentry.captureException(reason, {
      level: "error",
      tags: {
        errorType: "unhandled-rejection",
        worker: process.pid.toString(),
      },
    });
  });
}
