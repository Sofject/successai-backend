import { isHttpError } from "http-errors";
import logger from "../utils/logger.js";
import Sentry from "../utils/sentry.js";

export default function errorMiddleware(err, req, res, next) {  
  const isHttp = isHttpError(err);
  const status = err.status || err.statusCode || 500;
  const isExpected = isHttp && status < 500;

  const baseContext = {
    url: req.url,
    method: req.method,
    body: req.body,
    params: req.params,
    query: req.query,
    userId: req.user?._id?.toString(),
    workspaceId: req.user?.workspaceId?.toString(),
  };

  if (isExpected) {
    logger.warn(`Handled error: ${err.message}`, {
      message: err.message,
      status,
      ...baseContext,
    });

    return res.status(status).send({
      error: {
        message: err.message,
        status,
      },
    });
  }

  logger.error(`Unhandled error: ${err.message}`, {
    message: err.message,
    stack: err.stack,
    status,
    ...baseContext,
  });

  Sentry.captureException(err, {
    tags: {
      errorType: isHttp ? "http-5xx" : "unhandled-error",
      statusCode: status.toString(),
    },
    extra: baseContext,
  });

  res.status(status).send({
    error: {
      message: err.message || "Internal Server Error",
    },
  });
   return next(err);
}
