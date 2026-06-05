import { Queue } from "bullmq";
import pcronRedisConnection from "./pcronRedis.js";

export const emailMaintenanceRedisConfig = { connection: pcronRedisConnection, skipVersionCheck: process.env.BULLMQ_SKIP_VERSION_CHECK !== "false" };

export const sentReceivedStatsQueue = new Queue("sentReceivedStatsQueue", emailMaintenanceRedisConfig);
export const generateEmailsQueue = new Queue("generateEmailsQueue", emailMaintenanceRedisConfig);
export const removeQueuedEmailsQueue = new Queue("removeQueuedEmailsQueue", emailMaintenanceRedisConfig);

