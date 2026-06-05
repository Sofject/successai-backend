import { ExpressAdapter } from '@bull-board/express';
import { createBullBoard } from '@bull-board/api';
import { BullMQAdapter } from '@bull-board/api/dist/src/queueAdapters/bullMQ.js';
import {
  useBouncerQueue,
  processCsvQueue,
  processCampaignQueue,
  cacheLeadLookupQueue,
  cDBLeadLookupQueue,
  workerquery,
  workerquerycampaign,
  successAIPollingQueue
} from '../workers/leadQueues.js';
import {
  warmupQueue,
  warmupReplyQueue,
  warmupActionsQueue,
  warmupDueSendQueue,
  warmupDueReplyQueue
} from "../workers/warmupQueue.js";
import { campaignScheduleQueue } from "../workers/campaignQueue.js";
import { sequenceVariantsQueue } from "../workers/sequenceQueue.js";
import { readEmulationQueue } from "../workers/readEmulationQueue.js";
import {
  warmupLabelMoveQueue,
  inboxSpamCountQueue,
  advanceSettingQueue
} from "../workers/warmupMaintenanceQueue.js";
import {
  sentReceivedStatsQueue,
  generateEmailsQueue,
  removeQueuedEmailsQueue
} from "../workers/emailMaintenanceQueue.js";
import {
  leadsCampaignStatusQueue,
  leadsCsvStatusQueue,
  leadsCampaignSavedStatusQueue
} from "../workers/leadsStatusQueue.js";
import { errorEmailQueue } from "../workers/errorEmailQueue.js";
import {
  updateEmailEngineStatusQueue,
  removeErrorEmailAccountsQueue,
  syncEmailEngineAccountStatusQueue
} from "../workers/emailEngineAccountQueue.js";
import {
  updateDkimSelectorQueue,
  removeWarmupEmailsQueue,
  makeIsReadFalseQueue
} from "../workers/highPriorityCronQueue.js";
import {
  intercomUsersQueue,
  billingMaintenanceQueue,
  emailEngineHealthQueue,
  linkedinLimitResetQueue,
  uploadCsvFromLeadSavedQueue
} from "../workers/mediumPriorityCronQueue.js";
import { pipelineQueues } from "../workers/pipelineQueue.js";
import { getDlqDashboardTiles } from "../workers/pipeline/dlqMetrics.service.js";
import { adminAuthBull } from '../common/middleware/auth.middleware.js'

export function setupBullBoard(app) {
  const serverAdapter = new ExpressAdapter();
  serverAdapter.setBasePath('/bull-board');

  const queues = [
    new BullMQAdapter(cacheLeadLookupQueue),
    new BullMQAdapter(cDBLeadLookupQueue),
    new BullMQAdapter(useBouncerQueue),
    new BullMQAdapter(processCsvQueue),
    new BullMQAdapter(processCampaignQueue),
    new BullMQAdapter(workerquery),
    new BullMQAdapter(workerquerycampaign),
    new BullMQAdapter(successAIPollingQueue),
    new BullMQAdapter(warmupQueue),
    new BullMQAdapter(warmupReplyQueue),
    new BullMQAdapter(warmupActionsQueue),
    new BullMQAdapter(warmupDueSendQueue),
    new BullMQAdapter(warmupDueReplyQueue),
    new BullMQAdapter(campaignScheduleQueue),
    new BullMQAdapter(sequenceVariantsQueue),
    new BullMQAdapter(readEmulationQueue),
    new BullMQAdapter(warmupLabelMoveQueue),
    new BullMQAdapter(inboxSpamCountQueue),
    new BullMQAdapter(advanceSettingQueue),
    new BullMQAdapter(sentReceivedStatsQueue),
    new BullMQAdapter(generateEmailsQueue),
    new BullMQAdapter(removeQueuedEmailsQueue),
    new BullMQAdapter(leadsCampaignStatusQueue),
    new BullMQAdapter(leadsCsvStatusQueue),
    new BullMQAdapter(leadsCampaignSavedStatusQueue),
    new BullMQAdapter(errorEmailQueue),
    new BullMQAdapter(updateEmailEngineStatusQueue),
    new BullMQAdapter(removeErrorEmailAccountsQueue),
    new BullMQAdapter(syncEmailEngineAccountStatusQueue),
    new BullMQAdapter(updateDkimSelectorQueue),
    new BullMQAdapter(removeWarmupEmailsQueue),
    new BullMQAdapter(makeIsReadFalseQueue),
    new BullMQAdapter(intercomUsersQueue),
    new BullMQAdapter(billingMaintenanceQueue),
    new BullMQAdapter(emailEngineHealthQueue),
    new BullMQAdapter(linkedinLimitResetQueue),
    new BullMQAdapter(uploadCsvFromLeadSavedQueue),
    new BullMQAdapter(pipelineQueues.ingest),
    new BullMQAdapter(pipelineQueues.prepare),
    new BullMQAdapter(pipelineQueues.send),
    new BullMQAdapter(pipelineQueues.finalize),
    new BullMQAdapter(pipelineQueues.dlq)
  ];

  createBullBoard({
    queues,
    serverAdapter,
  });

  app.get("/bull-board/api/dlq-tiles", adminAuthBull, async (req, res) => {
    try {
      const sampleSizeRaw = Number.parseInt(req?.query?.sampleSize || "200", 10);
      const topLimitRaw = Number.parseInt(req?.query?.topLimit || "5", 10);
      const sampleSize = Number.isInteger(sampleSizeRaw)
        ? Math.max(10, Math.min(sampleSizeRaw, 1000))
        : 200;
      const topLimit = Number.isInteger(topLimitRaw)
        ? Math.max(1, Math.min(topLimitRaw, 20))
        : 5;

      const tiles = await getDlqDashboardTiles({ sampleSize, topLimit });
      res.json(tiles);
    } catch (error) {
      res.status(500).json({
        message: "Failed to load DLQ dashboard tiles",
        error: error?.message || String(error),
      });
    }
  });

  app.use('/bull-board', adminAuthBull, serverAdapter.getRouter());
}
