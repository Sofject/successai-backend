import { Queue } from "bullmq";
import pcronRedisConnection from "./pcronRedis.js";

export const highPriorityCronRedisConfig = { connection: pcronRedisConnection, skipVersionCheck: process.env.BULLMQ_SKIP_VERSION_CHECK !== "false" };

export const updateDkimSelectorQueue = new Queue(
  "updateDkimSelectorQueue",
  highPriorityCronRedisConfig
);
export const removeWarmupEmailsQueue = new Queue(
  "removeWarmupEmailsQueue",
  highPriorityCronRedisConfig
);
export const makeIsReadFalseQueue = new Queue(
  "makeIsReadFalseQueue",
  highPriorityCronRedisConfig
);

