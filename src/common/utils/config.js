import Redis from "ioredis";

const REDIS_RETRY_MAX_ATTEMPTS = Number(process.env.REDIS_RETRY_MAX_ATTEMPTS || 10);
const REDIS_RETRY_LOG_EVERY_N = Number(process.env.REDIS_RETRY_LOG_EVERY_N || 50);
const REDIS_RETRY_LOG_FIRST_ATTEMPT =
  (process.env.REDIS_RETRY_LOG_FIRST_ATTEMPT || "false").toLowerCase() === "true";

const redisConfig = {
  port: process.env.REDIS_PORT,
  host: process.env.REDIS_HOST,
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
      console.error("[Redis] Max retry attempts reached");
      return null;
    }
    const delay = Math.min(Math.pow(2, times) * 100, 5000);
    const jitter = Math.random() * 100;
    if (
      (REDIS_RETRY_LOG_FIRST_ATTEMPT && times === 1) ||
      times % REDIS_RETRY_LOG_EVERY_N === 0
    ) {
      console.warn(`[Redis] Retry attempt #${times}, waiting ${delay + jitter}ms`);
    }
    return delay + jitter;
  },
  reconnectOnError(err) {
    const targetErrors = ["READONLY", "ECONNRESET", "ETIMEDOUT", "ECONNREFUSED", "EPIPE"];
    if (targetErrors.some((e) => err.message.includes(e))) {
      console.warn("[Redis] Reconnecting after error:", err.message);
      return true;
    }
    return false;
  },
};

if (process.env.REDIS_PASS && process.env.NODE_ENV !== "local") {
  redisConfig.password = process.env.REDIS_PASS;
  redisConfig.tls = {};
}

const redisConnection = new Redis(redisConfig);
let reconnectEventCount = 0;

redisConnection.on("connect", () => {
  console.log("[Redis] Connecting...");
});

redisConnection.on("ready", () => {
  reconnectEventCount = 0;
  console.log("[Redis] Connection ready and operational");
});

redisConnection.on("close", () => {
  console.warn("[Redis] Connection closed");
});

redisConnection.on("reconnecting", (time) => {
  reconnectEventCount += 1;
  if (
    (REDIS_RETRY_LOG_FIRST_ATTEMPT && reconnectEventCount === 1) ||
    reconnectEventCount % REDIS_RETRY_LOG_EVERY_N === 0
  ) {
    console.warn(`[Redis] Reconnecting attempt #${reconnectEventCount} in ${time}ms`);
  }
});

redisConnection.on("end", () => {
  console.error("[Redis] Connection permanently closed");
});

redisConnection.on("error", (err) => {
  console.error("[Redis] Error:", err.message);
});

export async function closeRedisConnection() {
  try {
    if (redisConnection.status === "ready" || redisConnection.status === "connect") {
      await redisConnection.quit();
      return;
    }
    redisConnection.disconnect();
  } catch (error) {
    console.warn("[Redis] Graceful quit failed, forcing disconnect:", error?.message || error);
    redisConnection.disconnect();
  }
}

export default redisConnection;
