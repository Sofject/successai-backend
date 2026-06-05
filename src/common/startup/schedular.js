import cron from "node-cron";
import {
  startReadEmulation,
  startWarmup,
  startWarmupReply,
  updateUserInboxSpamCount,
  advanceSettingShowMore,
  updateDkimSelector,
  warmupLabelMove,
  updateSentReceivedCountStat,
  warmupStop,
  startWarmupReplyForWaleed,
  startWarmupforWaleed,
  generateAndSaveEmail,
  removeQueuedEmails,
  removeWarmupEmails
} from "../../warmup/warmup.service.js";
import {
  enqueueWarmupActionsIfIdle,
  enqueueWarmupReplyIfIdle,
  enqueueWarmupSendIfIdle,
} from "../../workers/warmupQueue.js";
import { dailyPoolHealthCheck } from "../../warmup/warmup-pool-rebalancing.service.js";

import {
  montlyResetLifeTimeDealCredits,
  resetAppsumoPlandata,
  resetYearlyPlanData,
  dailyLeadLimitResetForAllUsers,
  defaultBounceCredit,
  defaultFreeUser,
  resetYearlyAddons,
  checkSubscriptionExpiryToday
} from "../../billing/billing.service.js";
import {
  processCampaignSchedule,
  // findBounceMail,
  processErrorEmail,
  getAccountsWithFreeTrialUsers as getAccountsWithFreeTrialUsersV1,
  processSequenceVariants,
  scheduleDailyCampaignReactivation as scheduleDailyCampaignReactivationV1,
  reactivateExhaustedCampaigns as reactivateExhaustedCampaignsV1
  // getAccountsWithAppSumoRefundDisable
  // getAccountsWithAppSumoRefund
} from "../../campaigns/campaign.service.js";
import {
  getAccountsWithFreeTrialUsers as getAccountsWithFreeTrialUsersV2,
  scheduleDailyCampaignReactivation as scheduleDailyCampaignReactivationV2,
  fetchMissedPubSubEmails,
  reactivateExhaustedCampaigns as reactivateExhaustedCampaignsV2
} from "../../campaign-v2/campaign-v2.service.js";
import {
  setupGmailWatchForAllAccounts,
  renewExpiringGmailWatches
} from "../../campaign-v2/gmail-watch-setup.service.js";
import {
  setupOutlookGraphWatchForAllAccounts,
  renewExpiringOutlookGraphSubscriptions
} from "../../campaign-v2/outlook-graph-setup.service.js";
import {
  getCustomImapReplySyncCronExpression,
  isCustomImapReplySyncEnabled,
  pollCustomImapRepliesOnce
} from "../../campaign-v2/custom-imap-reply-sync.service.js";
// import  updateEmailReplies  from "../../unibox/unibox.service.js";
import {
  leadsCsvStatusUpdate,
  enrichedStatusUpdate,
  removeOldLeadsfromApolloCache,
  leadsCampaignSavedStatusUpdate,
  recoverStuckPendingJobs,
} from "../../leads/leads.service.js";
// import { updateEmailReplies } from "../../unibox/unibox.service.js";
import { updateIntercomTrailAttribute, updateIntercomUsers, createMissingUsersOnIntercom } from "../../intercom/intercom.service.js";
import {
  updateEmailEngineAccountStatus,
  updatePausedAccounts,
  removeFailedSmtpAccounts,
  clearExpiredNativeDailyLimits,
} from "../../account/account.service.js";
import logger from "../utils/logger.js";

async function enqueueSingletonJob(queue, jobName, options = {}) {
  const jobId = options.jobId || `${jobName}:singleton`;
  const existingJob = await queue.getJob(jobId);

  if (existingJob) {
    const state = await existingJob.getState();
    if (["waiting", "active", "delayed", "prioritized", "waiting-children"].includes(state)) {
      logger.info("[Scheduler] Singleton queue job already in flight; skipping enqueue", {
        queue: queue.name,
        jobName,
        jobId,
        state,
      });
      return existingJob;
    }

    try {
      await existingJob.remove();
      logger.info("[Scheduler] Removed stale singleton queue job before enqueue", {
        queue: queue.name,
        jobName,
        jobId,
        state,
      });
    } catch (error) {
      logger.warn("[Scheduler] Failed to remove stale singleton queue job", {
        queue: queue.name,
        jobName,
        jobId,
        state,
        error: error?.message || error,
      });
    }
  }

  return queue.add(jobName, {}, { ...options, jobId });
}

import {
  campaignScheduleQueue,
  getAllCampaignQueueNames,
  getCampaignQueueByName,
  enqueueAllCampaignScheduleShardsIfIdle,
  getCampaignShardCount,
  isCampaignShardingEnabled
} from "../../workers/campaignQueue.js";
import { evaluateCampaignQueueLag } from "../../campaign-v2/backpressure.service.js";
import { recordBackpressureDecision } from "../../campaign-v2/ops-metrics.service.js";
import { sequenceVariantsQueue } from "../../workers/sequenceQueue.js";
import { readEmulationQueue } from "../../workers/readEmulationQueue.js";
import {
  warmupLabelMoveQueue,
  inboxSpamCountQueue,
  advanceSettingQueue
} from "../../workers/warmupMaintenanceQueue.js";
import {
  sentReceivedStatsQueue,
  generateEmailsQueue,
  removeQueuedEmailsQueue
} from "../../workers/emailMaintenanceQueue.js";
import {
  leadsCampaignStatusQueue,
  leadsCsvStatusQueue,
  leadsCampaignSavedStatusQueue
} from "../../workers/leadsStatusQueue.js";
import { errorEmailQueue } from "../../workers/errorEmailQueue.js";
import {
  updateEmailEngineStatusQueue,
  removeErrorEmailAccountsQueue,
  syncEmailEngineAccountStatusQueue
} from "../../workers/emailEngineAccountQueue.js";
import {
  updateDkimSelectorQueue,
  removeWarmupEmailsQueue,
  makeIsReadFalseQueue
} from "../../workers/highPriorityCronQueue.js";
import { alertDetectionQueue } from "../../workers/alertDetectionQueue.js";
import { billingMaintenanceQueue, linkedinLimitResetQueue } from "../../workers/mediumPriorityCronQueue.js";

import {
  migrateData,
  removePausedEmailAccounts,
  removeConnectedEmailAccounts,
  populateEmailEngineModel,
  referenceExistingRecords,
  divideAccounts,
  removeErrorEmailAccounts,
  deleteAll,
  syncEmailEngineAccountStatus,
  removeDuplicateAccountFromEmailEngine,
  addDomainToAccounts,
  testAllSpfAndDKim,
  removeDanglingAccounts,
  makeIsReadFalse,
  correctingRecords,
  updateAllFieldsForApis,
  updateExistingAccountsForApis,
  updateExistingCampaigns,
  updateExistingEmails,
  createCampaignAnalytics,
  createCampaignActivity,
  createCampaignAnalyticsForEmailClick,
  createCampaignActivityForOpen,
} from "../../account/migrationToEmailEngine.js";
import { updateUnreadCounts } from "../../unibox/unibox.service.js";
import {
  domainAuthenticationAndSelectors,
  getDeliveryResult,
  makeDeliveryTest,
} from "../utils/domainAuthenticationCheck.js";
import { getAllWorkspacesAndCreateLists } from "../../lists/list.service.js";
// import seedApiKey from "../../leads/keys.seed.js";
// import { getactiveApiKeys } from "../../leads/apolloKeyManager.js";
import * as workspaceServices from "../../common/services/workspace.service.js";
import { getTotalHeapSizeInGB } from "../utils/utils.js";
import { checkIpHealth, postUpdateOfEmailEngineInstanceStatsInSlack } from "../../email-engine/email-engine.js";
import { updateWorkspaceAccounts } from "./deleteAccounts.js";
import { startUploadCSVFromLeadSaved } from "../utils/uploadImg.js";
import { processMonthlyCreditsOfWhiteLabelUsers } from "./updateWhiteLabelSubUserMonthlyCredits.js";
import { updateUserExpiry } from "./whiteLabelUserExpiryDateUpdateDaily.js";
import { pollGoogleSheetBindingsOnce } from "../../integration/google-sheet/google-sheet-sync.service.js";
import { generateAnalyticsSnapshot } from "../../admin/admin.service.js";
import { updateDueWarmupContactsToReady } from "../../DFYInfraSetUp/DFYInfraSetUp.services.js";
// import { generateAnalyticsSnapshot, generateCampaignAnalyticsSnapshot, generateLeadsAnalyticsSnapshot } from "../../admin/admin.service.js";
// import { mainUnipile } from "../../workers/unipile.js"
// import seedApiKey from "../../leads/keys.seed.js";
// import { getactiveApiKeys } from "../../leads/apolloKeyManager.js";
export default function schedular() {
  {
    // Run Google Sheet sync every 4 hours
    const expr = "0 0 */4 * * *"; 
    const limit = 25; 
    cron.schedule(expr, async () => {
      try {
        await pollGoogleSheetBindingsOnce({ limit });
      } catch (err) {
       throw err;
      }
    });
  }

  // cron.schedule("0 0 * * *", migrateAllCreditLogs()); 
  // getAllWorkspacesAndCreateLists()
  // updateSearchVerification()
  // updateWorkspaceAccounts()
  // workspaceServices.updateSpecificUserLeads()
  // workspaceServices.createVariantsForSequences()
  // workspaceServices.updateEmailForWithVariants()
  // workspaceServices.migrateEarlyBirdData();
  // updateExistingEmails()
  // createCampaignActivityForOpen()
  // createCampaignAnalyticsForEmailClick()
  // createCampaignActivity()
  // createCampaignAnalytics()
  // updateExistingCampaigns()
  // Workspace
  // workspaceServices.updateWorkspaceTimezone();
  // workspaceServices.createDefaultWorkspace();  // 1st
  // workspaceServices.setCurrentWorkspaceIdInUser(); // 2nd
  // workspaceServices.setDefaultWorkspaceId(); // 3rd
  // workspaceServices.setCurrentWorkspaceIdInLeadsCampaign(); // 5th
  // workspaceServices.setCurrentWorkspaceIdInLeadsCampaignSaved(); // 6th
  // workspaceServices.setCurrentWorkspaceIdInLeadsUsage(); // 7th
  // workspaceServices.setCurrentWorkspaceIdInLeadsSaved(); // 8th
  // workspaceServices.setCurrentWorkspaceIdInBlocklist(); // 9th
  // workspaceServices.setCurrentWorkspaceIdInTags(); // 10th
  // workspaceServices.setCurrentWorkspaceIdInCampaignEmailLabel(); // 11th
  // workspaceServices.setCurrentWorkspaceIdInCampaignEvent(); //12th
  // workspaceServices.setIsEarlyBirdInWorkspace(); //13th
  // workspaceServices.setAppsumoCodeInWorkspace(); //14th
  // workspaceServices.retainLatestErrorLogs();
  // workspaceServices.cleanUpLeadsCampaign();
  // workspaceServices.cleanUpCampaignEmails();
  // workspaceServices.cleanUpCampaignActivities();
  // workspaceServices.cleanUpLeadUsageForDeletedUsers();
  // APIs
  // updateExistingAccountsForApis() // 1st
  // updateAllFieldsForApis();
  // getTotalHeapSizeInGB();
  // correctingRecords();
  // makeIsReadFalse();
  // getDeliveryResult('eef555ff-2c7a-4327-9d0c-be2c9b22a691');
  // enrichedStatusUpdate();
  // removeDanglingAccounts
  // testAllSpfAndDKim()
  // addDomainToAccounts()
  // updateExistingAccounts()
  // syncEmailEngineAccountStatus()
  // updateUnreadCounts();
  // getAccountsWithAppSumoRefundDisable();
  // getAccountsWithAppSumoRefund();
  // startWarmupforWaleed();
  // generateAndSaveEmail();
  // getAccountsWithFreeTrialUsers();
  // removeDuplicateAccountFromEmailEngine();
  // seedApiKey(true);
  // getactiveApiKeys();
  // dailyLeadsCreditsStatusUpdate();
  // defaultBounceCredit();
  // updateIntercomUsers()
  // updateWorkspaceAccounts()
  // fetchLeadSavedRecords()
  // startUploadCSVFromLeadSaved(2, 100)


  const allowLocalCron = (process.env.ALLOW_LOCAL_CRON || "false").toLowerCase() === "true";
  if ((process.env.NODE_ENV === "local" && !allowLocalCron) || process.env.STOP_CRON === "true") {
    logger.warn("[Scheduler] Cron startup skipped", {
      nodeEnv: process.env.NODE_ENV,
      allowLocalCron,
      stopCron: process.env.STOP_CRON,
    });
    return;
  }
  // logger.log("Schedular is running...");
  const useWarmupV2 = (process.env.WARMUP_V2_ENABLED || "false").toLowerCase() === "true";
  const campaignIntakeSchedulerEnabled =
    (
      process.env.CAMPAIGN_INTAKE_SCHEDULER_ENABLED ??
      process.env.EMBED_CAMPAIGN_WORKERS ??
      "true"
    ).toLowerCase() === "true";
  const warmupQueueSchedulerEnabled =
    (process.env.EMBED_WARMUP_WORKERS || "true").toLowerCase() === "true" &&
    (process.env.WARMUP_QUEUE_SCHEDULER_ENABLED || "true").toLowerCase() === "true";
  const warmupSendCronExpression =
    process.env.WARMUP_SEND_CRON_EXPRESSION || "0 */5 * * * *";
  const warmupReplyCronExpression =
    process.env.WARMUP_REPLY_CRON_EXPRESSION || "30 */7 * * * *";
  const warmupActionsCronExpression =
    process.env.WARMUP_ACTIONS_CRON_EXPRESSION || "0 0 * * * *";
  const enqueueWarmupSend = () =>
    enqueueWarmupSendIfIdle({ source: "warmup_send_cron" });
  const enqueueWarmupReply = () =>
    enqueueWarmupReplyIfIdle({ source: "warmup_reply_cron" });
  const enqueueWarmupActions = () =>
    enqueueWarmupActionsIfIdle({ source: "warmup_actions_cron" });
  if (!warmupQueueSchedulerEnabled) {
    logger.info("[Warmup] Queue schedules disabled for this runtime");
  } else if (useWarmupV2) {
    logger.info("[Warmup] Deterministic queue schedules enabled", {
      sendExpression: warmupSendCronExpression,
      replyExpression: warmupReplyCronExpression,
      actionsExpression: warmupActionsCronExpression,
      mode: "v2",
    });
    cron.schedule(warmupSendCronExpression, enqueueWarmupSend);
    cron.schedule(warmupReplyCronExpression, enqueueWarmupReply);
    cron.schedule(warmupActionsCronExpression, enqueueWarmupActions);
  } else {
    logger.info("[Warmup] Deterministic queue schedules enabled", {
      sendExpression: warmupSendCronExpression,
      replyExpression: warmupReplyCronExpression,
      mode: "v1",
    });
    cron.schedule(warmupSendCronExpression, enqueueWarmupSend);
    cron.schedule(warmupReplyCronExpression, enqueueWarmupReply);
  }

  if (isCustomImapReplySyncEnabled()) {
    const customImapReplySyncCronExpression = getCustomImapReplySyncCronExpression();
    logger.info("[CustomImapReplySync] deterministic poll enabled", {
      expression: customImapReplySyncCronExpression,
    });
    cron.schedule(customImapReplySyncCronExpression, async () => {
      try {
        await pollCustomImapRepliesOnce();
      } catch (error) {
        logger.error("[CustomImapReplySync] poll cycle failed", error);
      }
    });
  }
  cron.schedule("*/2 * * * *", domainAuthenticationAndSelectors); //Every 2 mins
  // scheduleRandomTask(ms("5m"), ms("10m"), startWarmup);
  // scheduleRandomTask(ms("7m"), ms("15m"), startWarmupReply);
  
  logger.log('✅ Campaign V1 and V2 enabled — routing via v2CampaignAccess DB property per user');
  // Fetch missed Pub/Sub emails on startup when V2 is enabled
  fetchMissedPubSubEmails().catch(err => {
    logger.error('Error fetching missed Pub/Sub emails on startup:', { error: err?.message, stack: err?.stack });
  });

  // Set up Gmail watch for all Google OAuth accounts on startup
  setupGmailWatchForAllAccounts().catch(err => {
    logger.error('Error setting up Gmail watch on startup:', { error: err?.message, stack: err?.stack });
  });
  // Set up Outlook Graph subscriptions for all Microsoft OAuth accounts on startup
  setupOutlookGraphWatchForAllAccounts().catch(err => {
    logger.error('Error setting up Outlook Graph subscriptions on startup:', { error: err?.message, stack: err?.stack });
  });

  // Renew Gmail watches daily (they expire after 7 days)
  cron.schedule("0 2 * * *", renewExpiringGmailWatches, { timezone: "UTC" }); // Daily at 2 AM
  // Renew Outlook Graph subscriptions daily (they expire after up to 3 days)
  cron.schedule("15 2 * * *", renewExpiringOutlookGraphSubscriptions, { timezone: "UTC" }); // Daily at 2:15 AM
  // Clear stale native daily sending limit flags (auto-expire after 24h)
  cron.schedule("30 0 * * *", clearExpiredNativeDailyLimits, { timezone: "UTC" }); // Daily at 00:30 AM

  const campaignIntakeCronExpression =
    process.env.CAMPAIGN_INTAKE_RECONCILIATION_CRON_EXPRESSION ||
    process.env.CAMPAIGN_INTAKE_CRON_EXPRESSION ||
    "0 * * * * *";
  const enqueueCampaignSchedule = async () => {
    try {
      logger.info("[Campaign V2] Campaign intake cron tick started");
      const shardCount = getCampaignShardCount();
      const useSharding = isCampaignShardingEnabled() && shardCount > 1;

      const queueEntries = useSharding
        ? getAllCampaignQueueNames().map((queueName) => ({
          queueName,
          queue: getCampaignQueueByName(queueName),
        }))
        : [{ queueName: "campaignScheduleQueue", queue: campaignScheduleQueue }];
      const backpressure = await evaluateCampaignQueueLag(queueEntries);
      recordBackpressureDecision({
        action: backpressure.action,
        totalLag: backpressure.totalLag,
        maxQueueLag: backpressure.maxQueueLag,
        softLimit: backpressure.softLimit,
        hardLimit: backpressure.hardLimit,
        source: "scheduler_intake",
      });
      if (backpressure.action !== "allow") {
        logger.warn("[Campaign V2] Backpressure intake guard engaged", {
          action: backpressure.action,
          totalLag: backpressure.totalLag,
          maxQueueLag: backpressure.maxQueueLag,
          softLimit: backpressure.softLimit,
          hardLimit: backpressure.hardLimit,
        });
        return null;
      }

      const result = await enqueueAllCampaignScheduleShardsIfIdle({
        source: useSharding ? "cron_scheduler_shards" : "cron_scheduler",
      });
      logger.info("[Campaign V2] Campaign intake cron tick completed", { result });
      const completionElapsedMs = Date.now() - lastLeadsCampaignStatusUpdateAt;
      logger.info("[Scheduler] completion sidecar eligibility", {
        completionElapsedMs,
        lastLeadsCampaignStatusUpdateAt,
        leadsCampaignStatusUpdateMinIntervalMs,
      });
      if (completionElapsedMs >= leadsCampaignStatusUpdateMinIntervalMs) {
        logger.info("[Scheduler] invoking completion sidecar");
        await enqueueLeadsCampaignStatusUpdate("campaign_intake_sidecar");
      }
      return result;
    } catch (error) {
      logger.error("[Campaign V2] Campaign intake cron tick failed", {
        error: error.message,
        stack: error.stack,
      });
      return null;
    }
  };
  if (campaignIntakeSchedulerEnabled) {
    logger.info("[Campaign V2] Campaign intake reconciliation scheduled", {
      expression: campaignIntakeCronExpression,
    });
    cron.schedule(campaignIntakeCronExpression, enqueueCampaignSchedule);
  } else {
    logger.info("[Campaign V2] Campaign intake reconciliation disabled for this runtime");
  }
  cron.schedule('5 * * * *', scheduleDailyCampaignReactivationV2, { timezone: "UTC" }); // Run at 5 minutes past every hour to check all campaigns
  // cron.schedule("*/10 * * * *", mainUnipile); // Every 10 minutes
  const sequenceJobOptions = {
    removeOnComplete: true,
    removeOnFail: 50,
    attempts: parseInt(process.env.SEQUENCE_QUEUE_ATTEMPTS || "3", 10),
    backoff: {
      type: "exponential",
      delay: parseInt(process.env.SEQUENCE_QUEUE_BACKOFF_MS || "30000", 10)
    }
  };
  const enqueueSequenceVariants = () =>
    sequenceVariantsQueue.add("sequenceVariants", {}, sequenceJobOptions);
  cron.schedule("*/30 * * * *", enqueueSequenceVariants); // Every 30 minutes
  const readEmulationJobOptions = { removeOnComplete: true, removeOnFail: 50 };
  const enqueueReadEmulation = () =>
    enqueueSingletonJob(readEmulationQueue, "readEmulation", readEmulationJobOptions);
  cron.schedule("0 * * * *", enqueueReadEmulation); //Every hour
  const warmupMaintenanceJobOptions = { removeOnComplete: true, removeOnFail: 50 };
  const enqueueWarmupLabelMove = () =>
    enqueueSingletonJob(
      warmupLabelMoveQueue,
      "warmupLabelMove",
      warmupMaintenanceJobOptions
    );
  const enqueueAdvanceSetting = () =>
    enqueueSingletonJob(
      advanceSettingQueue,
      "advanceSetting",
      warmupMaintenanceJobOptions
    );
  const enqueueInboxSpamCount = () =>
    enqueueSingletonJob(
      inboxSpamCountQueue,
      "inboxSpamCount",
      warmupMaintenanceJobOptions
    );
  cron.schedule("*/17 * * * *", enqueueWarmupLabelMove); //Every 17 minutes
  cron.schedule("*/26 * * * *", enqueueAdvanceSetting); //Every 26 minutes
  const warmupInboxSpamCountCronExpression =
    process.env.WARMUP_INBOX_SPAM_COUNT_CRON_EXPRESSION || "0 */10 * * * *";
  const highPriorityJobOptions = { removeOnComplete: true, removeOnFail: 50 };
  const enqueueUpdateDkimSelector = () =>
    updateDkimSelectorQueue.add("updateDkimSelector", {}, highPriorityJobOptions);
  const enqueueRemoveWarmupEmails = () =>
    removeWarmupEmailsQueue.add("removeWarmupEmails", {}, highPriorityJobOptions);
  const enqueueMakeIsReadFalse = () =>
    makeIsReadFalseQueue.add("makeIsReadFalse", {}, highPriorityJobOptions);
  cron.schedule("0 23 * * *", enqueueUpdateDkimSelector); //At 11:00 PM
  const emailMaintenanceJobOptions = { removeOnComplete: true, removeOnFail: 50 };
  const enqueueSentReceivedStats = () =>
    sentReceivedStatsQueue.add("sentReceivedStats", {}, emailMaintenanceJobOptions);
  const enqueueGenerateEmails = () =>
    generateEmailsQueue.add("generateEmails", {}, emailMaintenanceJobOptions);
  const enqueueRemoveQueuedEmails = () =>
    removeQueuedEmailsQueue.add("removeQueuedEmails", {}, emailMaintenanceJobOptions);
  cron.schedule("43 * * * *", enqueueSentReceivedStats); //At 43 minutes past the hour
  logger.info("[Warmup] Deterministic inbox spam count schedule enabled", {
    expression: warmupInboxSpamCountCronExpression,
  });
  cron.schedule(warmupInboxSpamCountCronExpression, enqueueInboxSpamCount);
  const mediumPriorityJobOptions = { removeOnComplete: true, removeOnFail: 50 };
  const enqueueBillingMaintenance = (type) =>
    billingMaintenanceQueue.add(type, { type }, { ...mediumPriorityJobOptions, jobId: type });
  cron.schedule("30 22 * * *", () => enqueueBillingMaintenance("defaultFreeUser")); //At 10:30 PM
  cron.schedule("30 22 * * *", () => enqueueBillingMaintenance("resetYearlyPlanData")); //At 10:30 PM
  cron.schedule("30 20 * * *", () => enqueueBillingMaintenance("resetYearlyAddons")); //At 8:30 PM
  cron.schedule("30 22 * * *", () => enqueueBillingMaintenance("resetAppsumoPlandata")); //At 10:30 PM appsumo user's plan update
  cron.schedule("0 */6 * * *", () => enqueueBillingMaintenance("montlyResetLifeTimeDealCredits")); //Every 6 hour
  // line 2032 in campaign.service.js deals with campaign email sending when cron job runs the calculation there needs to be updated if the processCampaignSchedule time is changed
  // EE removed: updateEmailEngineAccountStatus cron disabled
  cron.schedule("0 */12 * * *", processErrorEmail); //At 0 minutes past the hour, every 12 hours
  // cron.schedule("*/15 * * * *", findBounceMail); //Every 15 minutes
  // previously At 0 minutes past the hour, every 2 hours now

  let lastLeadsCampaignStatusUpdateAt = 0;
  const leadsCampaignStatusUpdateMinIntervalMs = Number(
    process.env.LEADS_CAMPAIGN_STATUS_UPDATE_MIN_INTERVAL_MS || 5 * 60 * 1000
  );
  const enqueueLeadsCampaignStatusUpdate = async (source) => {
    try {
      const job = await leadsCampaignStatusQueue.add(
        "leadsCampaignStatus",
        { source, queuedAt: new Date().toISOString() },
        {
          jobId: "leadsCampaignStatus",
          removeOnComplete: true,
          removeOnFail: 20,
        }
      );
      lastLeadsCampaignStatusUpdateAt = Date.now();
      logger.info("[Scheduler] leadsCampaignStatusUpdate enqueued", {
        source,
        jobId: job?.id,
      });
    } catch (error) {
      logger.error("[Scheduler] failed to enqueue leadsCampaignStatusUpdate", {
        source,
        error: error?.message || error,
        stack: error?.stack,
      });
    }
  };

  const leadsCampaignStatusUpdateCronExpression =
    process.env.LEADS_CAMPAIGN_STATUS_UPDATE_CRON_EXPRESSION || "*/15 * * * *";
  logger.info("[Scheduler] leadsCampaignStatusUpdate scheduled", {
    expression: leadsCampaignStatusUpdateCronExpression,
  });
  cron.schedule(leadsCampaignStatusUpdateCronExpression, async () => {
    await enqueueLeadsCampaignStatusUpdate("cron_15m");
  });

  cron.schedule("*/3 * * * *", leadsCsvStatusUpdate); // Every 3 minutes
  cron.schedule("*/3 * * * *", leadsCampaignSavedStatusUpdate); // Every 3 minutes
  cron.schedule("*/5 * * * *", recoverStuckPendingJobs); // Every 5 minutes
  /*Update Intercom trail period after every 24 hours for new users*/
  // cron.schedule("0 3 * * *", updateIntercomTrailAttribute); //At 03:00 AM
  cron.schedule("0 3 * * *", updateIntercomUsers); //At 03:00 AM

  // Warmup pool health check and auto-rebalancing - runs daily at 3:30 AM
  const warmupPoolHealthCheckEnabled =
    (process.env.WARMUP_POOL_HEALTH_CHECK_ENABLED || "true").toLowerCase() === "true";
  const warmupPoolHealthCheckCronExpression =
    process.env.WARMUP_POOL_HEALTH_CHECK_CRON_EXPRESSION || "30 3 * * *";

  if (warmupPoolHealthCheckEnabled) {
    cron.schedule(warmupPoolHealthCheckCronExpression, async () => {
      try {
        await dailyPoolHealthCheck();
      } catch (error) {
        console.error("[Scheduler] Daily pool health check failed:", error);
      }
    });
    console.log(`[Scheduler] Warmup pool health check scheduled: ${warmupPoolHealthCheckCronExpression}`);
  }

  cron.schedule("*/30 * * * *", generateAndSaveEmail); // The cron job expression "0 0 * * *" specifies that the job runs at midnight, which is equivalent to 12:00 AM.
  // fetching email replies
  // cron.schedule("*/20 * * * *", () =>
  // updateEmailReplies()
  // ); //Every 20 minutes
  cron.schedule("0 0 * * *", dailyLeadLimitResetForAllUsers); // The cron job expression "0 0 * * *" specifies that the job runs at midnight, which is equivalent to 12:00 AM.

  // Reset LinkedIn daily usage limits every day at midnight UTC
  cron.schedule("0 0 * * *", () => linkedinLimitResetQueue.add("resetLinkedinDaily", { type: "dailyLimit" }, { removeOnComplete: true, removeOnFail: 20 }), { timezone: "UTC" });
  // Reset LinkedIn weekly usage limits every Sunday at midnight UTC
  cron.schedule("0 0 * * 0", () => linkedinLimitResetQueue.add("resetLinkedinWeekly", { type: "weeklyLimit" }, { removeOnComplete: true, removeOnFail: 20 }), { timezone: "UTC" });
  // Reset LinkedIn monthly usage limits on the 1st of each month at midnight UTC
  cron.schedule("0 0 1 * *", () => linkedinLimitResetQueue.add("resetLinkedinMonthly", { type: "monthlyLimit" }, { removeOnComplete: true, removeOnFail: 20 }), { timezone: "UTC" });
  const removeErrorEmailAccountsCronExpression =
    process.env.REMOVE_ERROR_EMAIL_ACCOUNTS_CRON_EXPRESSION || "0 0 */2 * * *";
  const syncEmailEngineAccountStatusCronExpression =
    process.env.SYNC_EMAIL_ENGINE_ACCOUNT_STATUS_CRON_EXPRESSION || "0 0 */4 * * *";
  const emailEngineAccountJobOptions = { removeOnComplete: true, removeOnFail: 50 };
  const enqueueRemoveErrorEmailAccounts = () =>
    removeErrorEmailAccountsQueue.add("removeErrorEmailAccounts", {}, emailEngineAccountJobOptions);
  const enqueueSyncEmailEngineAccountStatus = () =>
    syncEmailEngineAccountStatusQueue.add("syncEmailEngineAccountStatus", {}, emailEngineAccountJobOptions);
  cron.schedule(removeErrorEmailAccountsCronExpression, enqueueRemoveErrorEmailAccounts); // Every 2 hours by default
  cron.schedule(syncEmailEngineAccountStatusCronExpression, enqueueSyncEmailEngineAccountStatus); // Every 4 hours by default
  cron.schedule("0 * * * *", enqueueRemoveQueuedEmails);
  cron.schedule("*/30 * * * *", enqueueMakeIsReadFalse); // Every 30 min
  // updating stats counts send, received and inbox
  // cron.schedule('0 0 * * *', removeOldLeadsfromApolloCache); // Run every day.
  const removeWarmupEmailsCronExpression =
    process.env.REMOVE_WARMUP_EMAILS_CRON_EXPRESSION || "0 0 */2 * * *";
  cron.schedule(removeWarmupEmailsCronExpression, enqueueRemoveWarmupEmails); // Every 2 hours by default
  // cron.schedule("15 13 * * *", correctingRecords); //At 1:15 PM
  // cron.schedule("15 13 * * *", removePausedEmailAccounts); //At 1:15 PM run first
  // cron.schedule("15 13 * * *", removeConnectedEmailAccounts); //At 1:15 PM run second

  // cron.schedule("30 22 * * *", populateEmailEngineModel);
  // cron.schedule("30 22 * * *", referenceExistingRecords);
  // cron.schedule("30 22 * * *", updatePausedAccounts);
  // cron.schedule("30 22 * * *", divideAccounts);

  // cron.schedule("30 22 * * *", deleteAll);
  // cron.schedule("30 22 * * *", migrateData);
  // cron.schedule("30 22 * * *", removeFailedSmtpAccounts);
  cron.schedule("0 8 * * *", postUpdateOfEmailEngineInstanceStatsInSlack); // At 08:00 AM
  cron.schedule('0 */8 * * *', checkIpHealth); // Every 8 hours
  cron.schedule("0 0 * * 0", startUploadCSVFromLeadSaved); //Every Sunday
  cron.schedule("0 0 * * *", processMonthlyCreditsOfWhiteLabelUsers); // Every day
  cron.schedule("*/10 * * * *", updateUserExpiry); // Every 10 minutes

  //cron.schedule("0 */6 * * *", fetchLeadSavedRecords); //Every 6 hour

  cron.schedule('0 0 * * *', generateAnalyticsSnapshot); // 12am every day
  cron.schedule('0 7 * * *', checkSubscriptionExpiryToday); // 7am every day — send expiry reminder emails

  // Alert Detection System - runs every 5 minutes
  const alertDetectionEnabled = (process.env.ALERT_DETECTION_ENABLED || "true").toLowerCase() === "true";
  const alertDetectionCronExpression = process.env.ALERT_DETECTION_INTERVAL || "*/5 * * * *";
  if (alertDetectionEnabled) {
    const alertDetectionJobOptions = { removeOnComplete: true, removeOnFail: 50 };
    const enqueueAlertDetection = () =>
      alertDetectionQueue.add("alertDetection", {}, alertDetectionJobOptions);

    logger.info("[Alert Detection] Alert detection scheduled", {
      expression: alertDetectionCronExpression,
      enabled: alertDetectionEnabled
    });
    cron.schedule(alertDetectionCronExpression, enqueueAlertDetection);
  } else {
    logger.info("[Alert Detection] Alert detection is disabled");
  }
}
