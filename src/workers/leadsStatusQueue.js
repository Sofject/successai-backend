import { Queue } from "bullmq";
import redisConnection from "../common/utils/config.js";

export const leadsStatusRedisConfig = { connection: redisConnection, skipVersionCheck: process.env.BULLMQ_SKIP_VERSION_CHECK !== "false" };

export const leadsCampaignStatusQueue = new Queue(
  "leadsCampaignStatusQueue",
  leadsStatusRedisConfig
);
export const leadsCsvStatusQueue = new Queue(
  "leadsCsvStatusQueue",
  leadsStatusRedisConfig
);
export const leadsCampaignSavedStatusQueue = new Queue(
  "leadsCampaignSavedStatusQueue",
  leadsStatusRedisConfig
);

