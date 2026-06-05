import { Queue } from "bullmq";
import pcronRedisConnection from "./pcronRedis.js";

export const inboundEventRedisConfig = {
  connection: pcronRedisConnection,
  skipVersionCheck: process.env.BULLMQ_SKIP_VERSION_CHECK !== "false",
};

export const inboundEventQueue = new Queue("inboundEventQueue", inboundEventRedisConfig);
