import { Worker } from "bullmq";
import { wrapWorkerHandler, logger } from "../common/utils/sentry.js";
import { getWorkerConcurrency } from "./worker-config.js";
import {
  intercomUsersQueue,
  billingMaintenanceQueue,
  emailEngineHealthQueue,
  linkedinLimitResetQueue,
  uploadCsvFromLeadSavedQueue,
  mediumPriorityCronRedisConfig
} from "./mediumPriorityCronQueue.js";
import { updateIntercomUsers } from "../intercom/intercom.service.js";
import {
  montlyResetLifeTimeDealCredits,
  resetAppsumoPlandata,
  resetYearlyPlanData,
  resetYearlyAddons,
  defaultFreeUser
} from "../billing/billing.service.js";
import { postUpdateOfEmailEngineInstanceStatsInSlack, checkIpHealth } from "../email-engine/email-engine.js";
import { resetLinkedinAccountLimit as resetLinkedinAccountLimitV1 } from "../campaigns/campaign.service.js";
import { resetLinkedinAccountLimit as resetLinkedinAccountLimitV2 } from "../campaign-v2/campaign-v2.service.js";
import { startUploadCSVFromLeadSaved } from "../common/utils/uploadImg.js";

const INTERCOM_USERS_CONCURRENCY = getWorkerConcurrency("INTERCOM_USERS_QUEUE_CONCURRENCY", 1);
const BILLING_MAINTENANCE_CONCURRENCY = getWorkerConcurrency(
  "BILLING_MAINTENANCE_QUEUE_CONCURRENCY",
  1
);
const EMAIL_ENGINE_HEALTH_CONCURRENCY = getWorkerConcurrency(
  "EMAIL_ENGINE_HEALTH_QUEUE_CONCURRENCY",
  1
);
const LINKEDIN_LIMIT_RESET_CONCURRENCY = getWorkerConcurrency(
  "LINKEDIN_LIMIT_RESET_QUEUE_CONCURRENCY",
  1
);
const UPLOAD_CSV_LEADS_CONCURRENCY = getWorkerConcurrency(
  "UPLOAD_CSV_FROM_LEAD_SAVED_QUEUE_CONCURRENCY",
  1
);
const useCampaignV2 = () => (process.env.USE_CAMPAIGN_V2 || "false").toLowerCase() === "true";

new Worker(
  "intercomUsersQueue",
  wrapWorkerHandler(async () => {
    await updateIntercomUsers();
  }),
  { ...mediumPriorityCronRedisConfig, concurrency: INTERCOM_USERS_CONCURRENCY }
).on("failed", (job, err) => {
  logger.error("[IntercomUsersQueue] Job failed", { id: job?.id, error: err?.message || err });
});

new Worker(
  "billingMaintenanceQueue",
  wrapWorkerHandler(async (job) => {
    const type = job?.data?.type;
    if (type === "defaultFreeUser") return await defaultFreeUser();
    if (type === "resetYearlyPlanData") return await resetYearlyPlanData();
    if (type === "resetYearlyAddons") return await resetYearlyAddons();
    if (type === "resetAppsumoPlandata") return await resetAppsumoPlandata();
    if (type === "montlyResetLifeTimeDealCredits") return await montlyResetLifeTimeDealCredits();
  }),
  { ...mediumPriorityCronRedisConfig, concurrency: BILLING_MAINTENANCE_CONCURRENCY }
).on("failed", (job, err) => {
  logger.error("[BillingMaintenanceQueue] Job failed", { id: job?.id, error: err?.message || err });
});

new Worker(
  "emailEngineHealthQueue",
  wrapWorkerHandler(async (job) => {
    const type = job?.data?.type;
    if (type === "postUpdateOfEmailEngineInstanceStatsInSlack") return await postUpdateOfEmailEngineInstanceStatsInSlack();
    if (type === "checkIpHealth") return await checkIpHealth();
  }),
  { ...mediumPriorityCronRedisConfig, concurrency: EMAIL_ENGINE_HEALTH_CONCURRENCY }
).on("failed", (job, err) => {
  logger.error("[EmailEngineHealthQueue] Job failed", { id: job?.id, error: err?.message || err });
});

new Worker(
  "linkedinLimitResetQueue",
  wrapWorkerHandler(async (job) => {
    const type = job?.data?.type;
    if (!type) return;
    if (useCampaignV2()) {
      await resetLinkedinAccountLimitV2(type);
    } else {
      await resetLinkedinAccountLimitV1(type);
    }
  }),
  { ...mediumPriorityCronRedisConfig, concurrency: LINKEDIN_LIMIT_RESET_CONCURRENCY }
).on("failed", (job, err) => {
  logger.error("[LinkedinLimitResetQueue] Job failed", { id: job?.id, error: err?.message || err });
});

new Worker(
  "uploadCsvFromLeadSavedQueue",
  wrapWorkerHandler(async () => {
    await startUploadCSVFromLeadSaved();
  }),
  { ...mediumPriorityCronRedisConfig, concurrency: UPLOAD_CSV_LEADS_CONCURRENCY }
).on("failed", (job, err) => {
  logger.error("[UploadCsvFromLeadSavedQueue] Job failed", { id: job?.id, error: err?.message || err });
});

export {
  intercomUsersQueue,
  billingMaintenanceQueue,
  emailEngineHealthQueue,
  linkedinLimitResetQueue,
  uploadCsvFromLeadSavedQueue
};
