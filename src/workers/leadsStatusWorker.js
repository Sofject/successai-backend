import { Worker } from "bullmq";
import { wrapWorkerHandler, logger } from "../common/utils/sentry.js";
import { getWorkerConcurrency } from "./worker-config.js";
import {
  leadsCampaignStatusQueue,
  leadsCsvStatusQueue,
  leadsCampaignSavedStatusQueue,
  leadsStatusRedisConfig
} from "./leadsStatusQueue.js";
import {
  leadsCsvStatusUpdate,
  leadsCampaignSavedStatusUpdate
} from "../leads/leads.service.js";
import { leadsCampaignStatusUpdate as campaignLeadsCampaignStatusUpdate } from "../campaigns/campaign.service.js";

const LEADS_CAMPAIGN_STATUS_CONCURRENCY = getWorkerConcurrency(
  "LEADS_CAMPAIGN_STATUS_QUEUE_CONCURRENCY",
  1
);
const LEADS_CSV_STATUS_CONCURRENCY = getWorkerConcurrency(
  "LEADS_CSV_STATUS_QUEUE_CONCURRENCY",
  1
);
const LEADS_CAMPAIGN_SAVED_STATUS_CONCURRENCY = getWorkerConcurrency(
  "LEADS_CAMPAIGN_SAVED_STATUS_QUEUE_CONCURRENCY",
  1
);

new Worker(
  "leadsCampaignStatusQueue",
  wrapWorkerHandler(async () => {
    await campaignLeadsCampaignStatusUpdate();
  }),
  { ...leadsStatusRedisConfig, concurrency: LEADS_CAMPAIGN_STATUS_CONCURRENCY }
).on("failed", (job, err) => {
  logger.error("[LeadsCampaignStatusQueue] Job failed", { id: job?.id, error: err?.message || err });
});

new Worker(
  "leadsCsvStatusQueue",
  wrapWorkerHandler(async () => {
    await leadsCsvStatusUpdate();
  }),
  { ...leadsStatusRedisConfig, concurrency: LEADS_CSV_STATUS_CONCURRENCY }
).on("failed", (job, err) => {
  logger.error("[LeadsCsvStatusQueue] Job failed", { id: job?.id, error: err?.message || err });
});

new Worker(
  "leadsCampaignSavedStatusQueue",
  wrapWorkerHandler(async () => {
    await leadsCampaignSavedStatusUpdate();
  }),
  { ...leadsStatusRedisConfig, concurrency: LEADS_CAMPAIGN_SAVED_STATUS_CONCURRENCY }
).on("failed", (job, err) => {
  logger.error("[LeadsCampaignSavedStatusQueue] Job failed", { id: job?.id, error: err?.message || err });
});

export {
  leadsCampaignStatusQueue,
  leadsCsvStatusQueue,
  leadsCampaignSavedStatusQueue
};
