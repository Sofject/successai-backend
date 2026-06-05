import { Queue } from "bullmq";
import pcronRedisConnection from "./pcronRedis.js";

export const emailEngineAccountRedisConfig = { connection: pcronRedisConnection, skipVersionCheck: process.env.BULLMQ_SKIP_VERSION_CHECK !== "false" };

export const updateEmailEngineStatusQueue = new Queue(
  "updateEmailEngineStatusQueue",
  emailEngineAccountRedisConfig
);
export const removeErrorEmailAccountsQueue = new Queue(
  "removeErrorEmailAccountsQueue",
  emailEngineAccountRedisConfig
);
export const syncEmailEngineAccountStatusQueue = new Queue(
  "syncEmailEngineAccountStatusQueue",
  emailEngineAccountRedisConfig
);

