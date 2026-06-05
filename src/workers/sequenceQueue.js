import { Queue } from "bullmq";
import pcronRedisConnection from "./pcronRedis.js";

export const sequenceRedisConfig = { connection: pcronRedisConnection, skipVersionCheck: process.env.BULLMQ_SKIP_VERSION_CHECK !== "false" };

export const sequenceVariantsQueue = new Queue("sequenceVariantsQueue", sequenceRedisConfig);

