import Redis from "ioredis";
import { logger } from "../common/utils/sentry.js";

const REDIS_RETRY_MAX_ATTEMPTS = Number(process.env.REDIS_RETRY_MAX_ATTEMPTS || 10);
const REDIS_RETRY_LOG_EVERY_N = Number(process.env.REDIS_RETRY_LOG_EVERY_N || 50);
const REDIS_RETRY_LOG_FIRST_ATTEMPT =
  (process.env.REDIS_RETRY_LOG_FIRST_ATTEMPT || "false").toLowerCase() === "true";

const pcronRedisConfig = {
  port: process.env.PCRON_REDIS_PORT || process.env.REDIS_PORT,
  host: process.env.PCRON_REDIS_HOST || process.env.REDIS_HOST,
  maxRetriesPerRequest: null,
  enableReadyCheck: false,
  connectTimeout: 10000,
  commandTimeout: 30000,
  keepAlive: 30000,
  lazyConnect: false,
  enableOfflineQueue: true,
  autoResubscribe: true,
  autoResendUnfulfilledCommands: true,
  retryStrategy(times) {
    if (times > REDIS_RETRY_MAX_ATTEMPTS) {
      logger.error("[PCRON Redis] Max retry attempts reached");
      return null;
    }
    const delay = Math.min(Math.pow(2, times) * 100, 5000);
    const jitter = Math.random() * 100;
    if (
      (REDIS_RETRY_LOG_FIRST_ATTEMPT && times === 1) ||
      times % REDIS_RETRY_LOG_EVERY_N === 0
    ) {
      logger.warn(`[PCRON Redis] Retry attempt #${times}, waiting ${delay + jitter}ms`);
    }
    return delay + jitter;
  },
  reconnectOnError(err) {
    const targetErrors = ["READONLY", "ECONNRESET", "ETIMEDOUT", "ECONNREFUSED", "EPIPE"];
    if (targetErrors.some((e) => err.message.includes(e))) {
      logger.warn("[PCRON Redis] Reconnecting after error", { message: err.message });
      return true;
    }
    return false;
  },
};

const pcronRedisPassword = process.env.PCRON_REDIS_PASS || process.env.REDIS_PASS;
if (pcronRedisPassword && process.env.NODE_ENV !== "local") {
  pcronRedisConfig.password = pcronRedisPassword;
  pcronRedisConfig.tls = {};
}

const pcronRedisConnection = new Redis(pcronRedisConfig);
let reconnectEventCount = 0;

pcronRedisConnection.on("connect", () => {
  logger.info("[PCRON Redis] Connecting...");
});

pcronRedisConnection.on("ready", () => {
  reconnectEventCount = 0;
  logger.info("[PCRON Redis] Connection ready and operational");
});

pcronRedisConnection.on("close", () => {
  logger.warn("[PCRON Redis] Connection closed");
});

pcronRedisConnection.on("reconnecting", (time) => {
  reconnectEventCount += 1;
  if (
    (REDIS_RETRY_LOG_FIRST_ATTEMPT && reconnectEventCount === 1) ||
    reconnectEventCount % REDIS_RETRY_LOG_EVERY_N === 0
  ) {
    logger.warn(`[PCRON Redis] Reconnecting attempt #${reconnectEventCount} in ${time}ms`);
  }
});

pcronRedisConnection.on("end", () => {
  logger.error("[PCRON Redis] Connection permanently closed");
});

pcronRedisConnection.on("error", (err) => {
  logger.error("[PCRON Redis] Error", { message: err.message });
});

export async function closePcronRedisConnection() {
  try {
    if (pcronRedisConnection.status === "ready" || pcronRedisConnection.status === "connect") {
      await pcronRedisConnection.quit();
      return;
    }
    pcronRedisConnection.disconnect();
  } catch (error) {
    logger.warn("[PCRON Redis] Graceful quit failed, forcing disconnect", {
      message: error?.message || String(error),
    });
    pcronRedisConnection.disconnect();
  }
}

export default pcronRedisConnection;
