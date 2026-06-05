import { Queue } from "bullmq";
import pcronRedisConnection from "./pcronRedis.js";

export const mediumPriorityCronRedisConfig = { connection: pcronRedisConnection, skipVersionCheck: process.env.BULLMQ_SKIP_VERSION_CHECK !== "false" };

export const intercomUsersQueue = new Queue("intercomUsersQueue", mediumPriorityCronRedisConfig);
export const billingMaintenanceQueue = new Queue("billingMaintenanceQueue", mediumPriorityCronRedisConfig);
export const emailEngineHealthQueue = new Queue("emailEngineHealthQueue", mediumPriorityCronRedisConfig);
export const linkedinLimitResetQueue = new Queue("linkedinLimitResetQueue", mediumPriorityCronRedisConfig);
export const uploadCsvFromLeadSavedQueue = new Queue("uploadCsvFromLeadSavedQueue", mediumPriorityCronRedisConfig);

