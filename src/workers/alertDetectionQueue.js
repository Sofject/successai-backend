import { Queue } from "bullmq";
import pcronRedisConnection from "./pcronRedis.js";

export const alertDetectionRedisConfig = {
  connection: pcronRedisConnection,
  skipVersionCheck: process.env.BULLMQ_SKIP_VERSION_CHECK !== "false"
};

export const alertDetectionQueue = new Queue(
  "alertDetectionQueue",
  alertDetectionRedisConfig
);
