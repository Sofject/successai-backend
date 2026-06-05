import { Queue } from "bullmq";
import pcronRedisConnection from "./pcronRedis.js";

export const warmupMaintenanceRedisConfig = { connection: pcronRedisConnection, skipVersionCheck: process.env.BULLMQ_SKIP_VERSION_CHECK !== "false" };

export const warmupLabelMoveQueue = new Queue("warmupLabelMoveQueue", warmupMaintenanceRedisConfig);
export const inboxSpamCountQueue = new Queue("inboxSpamCountQueue", warmupMaintenanceRedisConfig);
export const advanceSettingQueue = new Queue("advanceSettingQueue", warmupMaintenanceRedisConfig);

