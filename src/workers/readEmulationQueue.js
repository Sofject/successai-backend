import { Queue } from "bullmq";
import pcronRedisConnection from "./pcronRedis.js";

export const readEmulationRedisConfig = { connection: pcronRedisConnection, skipVersionCheck: process.env.BULLMQ_SKIP_VERSION_CHECK !== "false" };

export const readEmulationQueue = new Queue("readEmulationQueue", readEmulationRedisConfig);

