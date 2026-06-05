import { Queue } from "bullmq";
import pcronRedisConnection from "./pcronRedis.js";

export const errorEmailRedisConfig = { connection: pcronRedisConnection, skipVersionCheck: process.env.BULLMQ_SKIP_VERSION_CHECK !== "false" };

export const errorEmailQueue = new Queue("errorEmailQueue", errorEmailRedisConfig);

