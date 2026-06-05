import { campaignScheduleQueue, campaignScheduleQueues } from "../../workers/campaignQueue.js";
import { sequenceVariantsQueue } from "../../workers/sequenceQueue.js";
import { readEmulationQueue } from "../../workers/readEmulationQueue.js";
import {
  warmupQueue,
  warmupReplyQueue,
  warmupActionsQueue,
  warmupDueSendQueue,
  warmupDueReplyQueue,
} from "../../workers/warmupQueue.js";
import {
  warmupLabelMoveQueue,
  inboxSpamCountQueue,
  advanceSettingQueue,
} from "../../workers/warmupMaintenanceQueue.js";
import {
  sentReceivedStatsQueue,
  generateEmailsQueue,
  removeQueuedEmailsQueue,
} from "../../workers/emailMaintenanceQueue.js";
import {
  leadsCampaignStatusQueue,
  leadsCsvStatusQueue,
  leadsCampaignSavedStatusQueue,
} from "../../workers/leadsStatusQueue.js";
import { errorEmailQueue } from "../../workers/errorEmailQueue.js";
import {
  updateEmailEngineStatusQueue,
  removeErrorEmailAccountsQueue,
  syncEmailEngineAccountStatusQueue,
} from "../../workers/emailEngineAccountQueue.js";
import {
  updateDkimSelectorQueue,
  removeWarmupEmailsQueue,
  makeIsReadFalseQueue,
} from "../../workers/highPriorityCronQueue.js";
import {
  intercomUsersQueue,
  billingMaintenanceQueue,
  emailEngineHealthQueue,
  linkedinLimitResetQueue,
  uploadCsvFromLeadSavedQueue,
} from "../../workers/mediumPriorityCronQueue.js";
import {
  useBouncerQueue,
  processCsvQueue,
  processCampaignQueue,
  processEmailDeletionQueue,
  cacheLeadLookupQueue,
  cDBLeadLookupQueue,
  addToCampaignVerificationLookupQueue,
  csvLeadLookupQueue,
  campaignsLeadLookupQueue,
  campaignLeadVerificationLookupQueue,
  useCSVBouncerQueue,
  workerquery,
  workerquerycampaign,
  workercompanyquery,
  listenrichment,
  successAIPollingQueue,
  apolloleadLookupQueue,
} from "../../workers/leadQueues.js";
import {
  CAMPAIGN_IMPORT_QUEUE,
  COMPANY_EXPORT_QUEUE,
  LEAD_EXPORT_QUEUE,
} from "../../workers/leadQueueNames.js";
import { dealCreationQueue } from "../../workers/dealWorker.js";

const SHUTDOWN_DRAIN_TIMEOUT_MS = Number(process.env.BULL_DRAIN_TIMEOUT_MS || 12000);
const SHUTDOWN_DRAIN_POLL_MS = Number(process.env.BULL_DRAIN_POLL_MS || 500);

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function buildManagedQueues() {
  const campaignQueues = campaignScheduleQueues?.length
    ? campaignScheduleQueues.map((queue) => ({ name: queue.name, queue }))
    : [{ name: "campaignScheduleQueue", queue: campaignScheduleQueue }];
  return [
    ...campaignQueues,
    { name: "sequenceVariantsQueue", queue: sequenceVariantsQueue },
    { name: "readEmulationQueue", queue: readEmulationQueue },
    { name: "warmupQueue", queue: warmupQueue },
    { name: "warmupReplyQueue", queue: warmupReplyQueue },
    { name: "warmupActionsQueue", queue: warmupActionsQueue },
    { name: "warmupDueSendQueue", queue: warmupDueSendQueue },
    { name: "warmupDueReplyQueue", queue: warmupDueReplyQueue },
    { name: "warmupLabelMoveQueue", queue: warmupLabelMoveQueue },
    { name: "inboxSpamCountQueue", queue: inboxSpamCountQueue },
    { name: "advanceSettingQueue", queue: advanceSettingQueue },
    { name: "sentReceivedStatsQueue", queue: sentReceivedStatsQueue },
    { name: "generateEmailsQueue", queue: generateEmailsQueue },
    { name: "removeQueuedEmailsQueue", queue: removeQueuedEmailsQueue },
    { name: "leadsCampaignStatusQueue", queue: leadsCampaignStatusQueue },
    { name: "leadsCsvStatusQueue", queue: leadsCsvStatusQueue },
    { name: "leadsCampaignSavedStatusQueue", queue: leadsCampaignSavedStatusQueue },
    { name: "errorEmailQueue", queue: errorEmailQueue },
    { name: "updateEmailEngineStatusQueue", queue: updateEmailEngineStatusQueue },
    { name: "removeErrorEmailAccountsQueue", queue: removeErrorEmailAccountsQueue },
    { name: "syncEmailEngineAccountStatusQueue", queue: syncEmailEngineAccountStatusQueue },
    { name: "updateDkimSelectorQueue", queue: updateDkimSelectorQueue },
    { name: "removeWarmupEmailsQueue", queue: removeWarmupEmailsQueue },
    { name: "makeIsReadFalseQueue", queue: makeIsReadFalseQueue },
    { name: "intercomUsersQueue", queue: intercomUsersQueue },
    { name: "billingMaintenanceQueue", queue: billingMaintenanceQueue },
    { name: "emailEngineHealthQueue", queue: emailEngineHealthQueue },
    { name: "linkedinLimitResetQueue", queue: linkedinLimitResetQueue },
    { name: "uploadCsvFromLeadSavedQueue", queue: uploadCsvFromLeadSavedQueue },
    { name: "apolloleadLookupQueue", queue: apolloleadLookupQueue },
    { name: "useBouncerQueue", queue: useBouncerQueue },
    { name: "processCsvQueue", queue: processCsvQueue },
    { name: "processCampaignQueue", queue: processCampaignQueue },
    { name: "processEmailDeletionQueue", queue: processEmailDeletionQueue },
    { name: "cacheLeadLookupQueue", queue: cacheLeadLookupQueue },
    { name: "cDBLeadLookupQueue", queue: cDBLeadLookupQueue },
    { name: "addToCampaignVerificationLookupQueue", queue: addToCampaignVerificationLookupQueue },
    { name: "csvLeadLookupQueue", queue: csvLeadLookupQueue },
    { name: "campaignsLeadLookupQueue", queue: campaignsLeadLookupQueue },
    { name: "campaignLeadVerificationLookupQueue", queue: campaignLeadVerificationLookupQueue },
    { name: "useCSVBouncerQueue", queue: useCSVBouncerQueue },
    { name: LEAD_EXPORT_QUEUE, queue: workerquery },
    { name: CAMPAIGN_IMPORT_QUEUE, queue: workerquerycampaign },
    { name: COMPANY_EXPORT_QUEUE, queue: workercompanyquery },
    { name: "listenrichment", queue: listenrichment },
    { name: "successAIPollingQueue", queue: successAIPollingQueue },
    { name: "dealCreationQueue", queue: dealCreationQueue },
  ];
}

async function pauseQueues(queues) {
  await Promise.allSettled(
    queues.map(async ({ name, queue }) => {
      await queue.pause(false);
      return name;
    })
  );
}

async function getActiveCounts(queues) {
  const results = await Promise.allSettled(
    queues.map(async ({ name, queue }) => {
      const counts = await queue.getJobCounts("active", "waiting", "delayed", "paused");
      return { name, counts };
    })
  );

  return results
    .filter((r) => r.status === "fulfilled")
    .map((r) => r.value);
}

async function waitForDrain(queues, timeoutMs, pollMs) {
  const deadline = Date.now() + timeoutMs;
  let lastSnapshot = [];

  while (Date.now() < deadline) {
    lastSnapshot = await getActiveCounts(queues);
    const totalActive = lastSnapshot.reduce((sum, row) => sum + (row.counts.active || 0), 0);
    if (totalActive === 0) {
      return { drained: true, snapshot: lastSnapshot };
    }
    await sleep(pollMs);
  }

  return { drained: false, snapshot: lastSnapshot };
}

async function closeQueues(queues) {
  await Promise.allSettled(
    queues.map(async ({ queue }) => {
      await queue.close();
    })
  );
}

export async function gracefulBullMqShutdown(logger = console) {
  const queues = buildManagedQueues();
  logger.log(`[Shutdown] BullMQ: pausing ${queues.length} queues`);
  await pauseQueues(queues);

  const drainResult = await waitForDrain(
    queues,
    SHUTDOWN_DRAIN_TIMEOUT_MS,
    SHUTDOWN_DRAIN_POLL_MS
  );

  if (!drainResult.drained) {
    logger.warn(
      `[Shutdown] BullMQ drain timeout (${SHUTDOWN_DRAIN_TIMEOUT_MS}ms). Continuing with queue close.`
    );
  } else {
    logger.log("[Shutdown] BullMQ active jobs drained");
  }

  await closeQueues(queues);
  logger.log("[Shutdown] BullMQ queues closed");
}
