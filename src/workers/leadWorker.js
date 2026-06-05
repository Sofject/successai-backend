import "../common/startup/config.js";
import { Worker } from 'bullmq';
import * as leadService from '../leads/leads.service.js';
import LeadSaved from '../leads/models/leads.saved.model.js';
import CompanySaved from '../leads/models/company-saved.js';
import LeadCampaignSaved from '../leads/models/leads.saved.campaign.model.js';
import { removeAccountOnEmailEngine } from '../account/account.service.js';
import { wrapWorkerHandler, logger } from '../common/utils/sentry.js';
import Person from '../leads/models/apollo-keys-cache.model.js';
import { v4 as uuidv4 } from 'uuid';
import LeadsCampaign from '../leads/models/leads-campaign.model.js';
import * as billingService from '../billing/billing.service.js'
import { filterLeadData, filterLeadDataPhone, filterLeadDataCampaign, filterLeadDataCampaignPhone } from '../leads/helper/filterData.js';
import { fetchSearchDataFromCenteralDataBase, fetchLeadByIdAndEmail, fetchCompanyDataFromCenteralDataBase } from '../leads/helper/elasticSearch.js';
import { deductLeadCredit, deductVerifiedLeadCredit } from '../leads/helper/creditDeduction.js';
import BatchCsvData from '../leads/csvData.model.js';
import mongoose, { Types } from "mongoose";
import BulkJobChunk from '../leads/models/bulk-job-chunk.model.js';
import {
  beginFinalizationChunk,
  completeFinalizationChunk,
  failFinalizationChunk,
  isChunkModeEnabledForJobType,
  markChunkDone,
  markChunkError,
  markChunkInProgress,
  prepareNextChunkDispatch,
  resolveChunkDrivenCollectionCompletion,
  recomputeParentProgress,
  rollbackPreparedChunkDispatch,
} from '../leads/services/bulk-job-orchestrator.service.js';
import {
  WORKER_CONFIG,
  getExistingSearchAfter,
  validateAndGetSavedObjectByBatch,
  validateAndGetSavedObjectById,
  updateSearchAfter,
  checkCompletion,
  findAndStartNextPendingJob,
  hasSearchAfterChanged,
  handleNoResults,
  applyQueryDelay,
  createJobOptions,
  validateJobData,
  validateEnqueuePayload,
  handleWorkerError,
  logJobSuccess,
  processJobCompletion,
  resetSearchAfterIfEpochMismatch,
  checkAndSwitchToLegacyCursor
} from './worker.util.js';
import { getLimiterConfig, getWorkerConcurrency } from './worker-config.js';
import {
  addToCampaignVerificationLookupQueue,
  apolloleadLookupQueue,
  cacheLeadLookupQueue,
  campaignLeadVerificationLookupQueue,
  campaignsLeadLookupQueue,
  cDBLeadLookupQueue,
  csvLeadLookupQueue,
  listenrichment,
  processCampaignQueue,
  processCsvQueue,
  processEmailDeletionQueue,
  redisConfig,
  successAIPollingQueue,
  useBouncerQueue,
  useCSVBouncerQueue,
  workercompanyquery,
  workerquery,
  workerquerycampaign,
} from "./leadQueues.js";
import {
  CAMPAIGN_IMPORT_QUEUE,
  COMPANY_EXPORT_QUEUE,
  LEAD_EXPORT_QUEUE,
} from "./leadQueueNames.js";

const SUCCESSAI_POLL_PENDING_THRESHOLD = Number(
  process.env.SUCCESSAI_POLL_PENDING_THRESHOLD || 10
);
const SUCCESSAI_POLL_FAST_DELAY_MS = Number(
  process.env.SUCCESSAI_POLL_FAST_DELAY_MS || 10 * 1000
);
const SUCCESSAI_POLL_SLOW_DELAY_MS = Number(
  process.env.SUCCESSAI_POLL_SLOW_DELAY_MS || 60 * 1000
);
const SUCCESSAI_POLL_MAX_ATTEMPTS = Number(
  process.env.SUCCESSAI_POLL_MAX_ATTEMPTS || 36
);


function normalizeEmail(value) {
  if (!value || typeof value !== "string") return null;
  const normalized = value.trim().toLowerCase();
  return normalized.includes("@") ? normalized : null;
}

async function checkCampaignLeadEmailStatus(email) {
  const normalizedEmail = normalizeEmail(email);
  if (!normalizedEmail) {
    return { email, status: "unknown", provider: "successai" };
  }

  const rustResult = await leadService.checkEmailStatusFromSuccessAIRustSingle(normalizedEmail);
  if (rustResult?.status && rustResult.status !== "unknown") {
    return {
      ...rustResult,
      email: normalizeEmail(rustResult.email) || normalizedEmail,
      provider: rustResult.provider || "successai-rust",
    };
  }

  const reoonResult = await leadService.checkEmailStatusFromSuccessAI([normalizedEmail], {
    taskName: `Campaign-${Date.now().toString().slice(-8)}`,
  });

  if (reoonResult?.reoonTaskStatus === "error") {
    throw new Error(`Reoon validation failed for ${normalizedEmail}`);
  }

  const validatedResult = reoonResult?.validated?.find(
    (result) => normalizeEmail(result?.email) === normalizedEmail
  );

  if (validatedResult) {
    return validatedResult;
  }

  return {
    email: normalizedEmail,
    status: reoonResult?.pending?.includes(normalizedEmail) ? "pending" : "unknown",
    provider: reoonResult?.provider || "reoon",
    reoonTaskId: reoonResult?.reoonTaskId || null,
    reoonTaskStatus: reoonResult?.reoonTaskStatus || null,
  };
}

function normalizePendingEntries(pendingEntries = []) {
  return (Array.isArray(pendingEntries) ? pendingEntries : [])
    .map((entry) => {
      if (typeof entry === "string") {
        const email = normalizeEmail(entry);
        return email ? { email } : null;
      }

      if (!entry || typeof entry !== "object") {
        return null;
      }

      const email = normalizeEmail(entry.email);
      if (!email) {
        return null;
      }

      return {
        ...entry,
        email,
      };
    })
    .filter(Boolean);
}

function getPendingTaskId(pendingEntries = []) {
  for (const entry of Array.isArray(pendingEntries) ? pendingEntries : []) {
    if (entry && typeof entry === "object" && entry.reoonTaskId) {
      return String(entry.reoonTaskId);
    }
  }
  return null;
}

function getSuccessAIPollDelay(pendingCount = 0) {
  return pendingCount <= SUCCESSAI_POLL_PENDING_THRESHOLD
    ? SUCCESSAI_POLL_FAST_DELAY_MS
    : SUCCESSAI_POLL_SLOW_DELAY_MS;
}

async function findCompletedLeadSavedParent({ leadSavedId, batchId }) {
  if (leadSavedId) {
    const savedById = await LeadSaved.findOne({ _id: leadSavedId })
      .select("_id batchId status")
      .lean();
    if (savedById?.status === "done") {
      return savedById;
    }
  }

  if (!batchId) {
    return null;
  }

  const savedByBatch = await LeadSaved.findOne({ batchId })
    .select("_id batchId status")
    .lean();
  return savedByBatch?.status === "done" ? savedByBatch : null;
}

async function ignoreStaleCompletedLeadExportChunk({ chunkId, batchId, leadSavedId, jobId }) {
  const completedParent = await findCompletedLeadSavedParent({ leadSavedId, batchId });
  if (!completedParent) {
    return false;
  }

  if (chunkId) {
    await BulkJobChunk.findOneAndUpdate(
      {
        _id: chunkId,
        status: { $in: ["pending", "inprogress"] },
      },
      {
        $set: {
          status: "cancelled",
          completedAt: new Date(),
          errorMessage: "Ignored stale export chunk because parent job already completed",
          workerFailure: false,
        },
      }
    );
  }

  logger.warn("[workerquery] Ignoring stale export chunk for already completed parent", {
    batchId,
    leadSavedId,
    jobId,
    chunkId: chunkId || null,
    completedParentId: String(completedParent._id),
  });

  return true;
}

function mergePendingEntriesWithTaskId(pendingEntries = [], validationResult = {}) {
  return pendingEntries.map((entry) => ({
    ...entry,
    validationProvider: 'reoon',
    ...(entry?.reoonTaskId
      ? { reoonTaskId: entry.reoonTaskId }
      : (validationResult?.reoonTaskId ? { reoonTaskId: String(validationResult.reoonTaskId) } : {})),
  }));
}

async function markValidationTimedOut(Model, query, pendingEntries = [], attemptCount = 0) {
  await Model.findOneAndUpdate(
    query,
    {
      $set: {
        status: 'done',
        validationStatus: 'timed_out',
        pendingEmails: pendingEntries,
        workerFailure: true,
        errorMessage: `Validation polling timed out after ${attemptCount} attempts with ${pendingEntries.length} pending emails still unresolved.`,
      }
    }
  );
}

function safeJsonParse(value) {
  if (!value) return value;
  if (typeof value === "object") return value;
  if (typeof value === "string") {
    try {
      return JSON.parse(value);
    } catch (error) {
      return value;
    }
  }
  return value;
}

function hydrateSavedLeadJobData(savedDoc, jobData = {}) {
  return {
    filteredParams: jobData.filteredParams || safeJsonParse(savedDoc?.filteredParams) || {},
    workspaceId: jobData.workspaceId || savedDoc?.workspaceId,
    batchId: jobData.batchId || savedDoc?.batchId,
    user: jobData.user || safeJsonParse(savedDoc?.userDetails) || safeJsonParse(savedDoc?.user),
    useBounce: typeof jobData.useBounce === "boolean" ? jobData.useBounce : !!savedDoc?.useBounce,
    phoneNumber: typeof jobData.phoneNumber === "boolean" ? jobData.phoneNumber : !!savedDoc?.phoneNumber,
    campaignId: jobData.campaignId || savedDoc?.campaign || null,
    campagin: jobData.campagin || safeJsonParse(savedDoc?.campaignDetails) || null,
    checkDuplicates: typeof jobData.checkDuplicates === "boolean" ? jobData.checkDuplicates : !!savedDoc?.checkDuplicates,
    search_after: jobData.search_after || savedDoc?.search_after || [],
    queryHash: jobData.queryHash || savedDoc?.queryHash || null,
    listId: jobData.listId || savedDoc?.list || null,
    listStatus: typeof jobData.listStatus === "boolean" ? jobData.listStatus : !!savedDoc?.listStatus,
    skipQuickValidation: typeof jobData.skipQuickValidation === "boolean" ? jobData.skipQuickValidation : !!savedDoc?.skipQuickValidation
  };
}

function hydrateSavedCompanyJobData(savedDoc, jobData = {}) {
  return {
    filteredParams: jobData.filteredParams || safeJsonParse(savedDoc?.filteredParams) || {},
    workspaceId: jobData.workspaceId || savedDoc?.workspaceId,
    batchId: jobData.batchId || savedDoc?.batchId,
    user: jobData.user || safeJsonParse(savedDoc?.user),
    listId: jobData.listId || savedDoc?.list || null,
    listStatus: typeof jobData.listStatus === "boolean" ? jobData.listStatus : !!savedDoc?.listStatus,
    queryHash: jobData.queryHash || savedDoc?.queryHash || null,
    search_after: jobData.search_after || savedDoc?.search_after || [],
    allListIds: jobData.allListIds || savedDoc?.targetListIds || [],
  };
}

function getChunkJobTypeForSavedDoc(savedDoc) {
  if (!savedDoc) return null;
  if (savedDoc?.campaign || savedDoc?.campaignDetails) return 'campaign_import';
  if (Object.prototype.hasOwnProperty.call(savedDoc, 'totalCompanies')) return 'company_export';
  return savedDoc?.listStatus ? 'list_import' : 'lead_export';
}

async function getChunkContext(savedDoc, queueName, jobData = {}) {
  const jobType = getChunkJobTypeForSavedDoc(savedDoc);
  const preferredChunkId = jobData?.chunkId || null;
  const chunkModeActive = !!savedDoc?.chunkModeEnabled || !!preferredChunkId;
  if (!savedDoc || !chunkModeActive || !jobType || !isChunkModeEnabledForJobType(jobType)) {
    return null;
  }

  let currentChunk = null;

  if (preferredChunkId) {
    currentChunk = await BulkJobChunk.findById(preferredChunkId).lean();
  }

  if (!currentChunk && savedDoc?.activeChunkId) {
    currentChunk = await BulkJobChunk.findById(savedDoc.activeChunkId).lean();
  }

  return {
    jobType,
    queueName,
    currentChunk,
    currentChunkId: currentChunk?._id || preferredChunkId || savedDoc?.activeChunkId || null,
  };
}

async function markCurrentChunkStarted(chunkContext, attemptsMade = 0) {
  if (!chunkContext?.currentChunkId) return null;
  logger.info("[workerquery.chunk] Marking chunk inprogress", {
    queue: chunkContext.queueName,
    chunkId: String(chunkContext.currentChunkId),
    attemptsMade,
  });
  return markChunkInProgress(chunkContext.currentChunkId, attemptsMade);
}

async function markCurrentChunkCompleted(parentModel, savedDoc, chunkContext, counts = {}) {
  if (!chunkContext?.currentChunkId) return null;

  logger.info("[workerquery.chunk] Marking chunk done", {
    queue: chunkContext.queueName,
    parentModel,
    parentId: String(savedDoc?._id || ""),
    chunkId: String(chunkContext.currentChunkId),
    counts,
  });
  await markChunkDone(chunkContext.currentChunkId, counts);
  return recomputeParentProgress(parentModel, savedDoc._id);
}

async function markCurrentChunkFailed(parentModel, savedDoc, chunkContext, error, counts = {}) {
  if (!chunkContext?.currentChunkId) return null;

  logger.error("[workerquery.chunk] Marking chunk error", {
    queue: chunkContext.queueName,
    parentModel,
    parentId: String(savedDoc?._id || ""),
    chunkId: String(chunkContext.currentChunkId),
    error: error?.message || String(error),
    counts,
  });
  await markChunkError(chunkContext.currentChunkId, error, counts);
  return recomputeParentProgress(parentModel, savedDoc._id);
}

async function assertCurrentChunkSettled(queueName, batchId, chunkContext, fallbackChunkId = null) {
  const chunkId = chunkContext?.currentChunkId || fallbackChunkId || null;
  if (!chunkId) return;

  const liveChunk = await BulkJobChunk.findById(chunkId).lean();
  if (!liveChunk) return;

  logger.info("[workerquery.chunk] Final chunk state check", {
    queue: queueName,
    batchId,
    chunkId: String(chunkId),
    chunkStatus: liveChunk.status,
    processedCount: liveChunk.processedCount,
    successfulCount: liveChunk.successfulCount,
    failedCount: liveChunk.failedCount,
    skippedCount: liveChunk.skippedCount,
  });

  if (["pending", "inprogress"].includes(liveChunk.status)) {
    if (queueName === CAMPAIGN_IMPORT_QUEUE) {
      logger.warn("[workerquery.chunk] Campaign chunk not yet settled at final check; skipping hard failure", {
        queue: queueName,
        batchId,
        chunkId: String(chunkId),
        chunkStatus: liveChunk.status,
      });
      return;
    }

    throw new Error(
      `[${queueName}] Current chunk ${liveChunk._id} was left ${liveChunk.status} for batch ${batchId}`
    );
  }
}

async function shouldUseChunkDrivenCompletion(parentModel, savedDoc, { exhausted = false } = {}) {
  if (!savedDoc) return { enabled: false, complete: false, failed: false, summary: null };
  return resolveChunkDrivenCollectionCompletion({
    parentModel,
    parentDoc: savedDoc,
    exhausted,
  });
}

function getChunkExecutionContext({
  hydratedSearchAfter = [],
  hydratedQueryHash = null,
  existingSearchAfterValue = [],
  savedDoc,
  chunkContext,
}) {
  const currentChunk = chunkContext?.currentChunk || null;
  const chunkModeActive = !!currentChunk;

  if (chunkModeActive) {
    return {
      chunkModeActive: true,
      queryHash: currentChunk?.queryHash || hydratedQueryHash || savedDoc?.queryHash || null,
      usedSearchAfter: Array.isArray(currentChunk?.searchAfter) ? currentChunk.searchAfter : [],
    };
  }

  return {
    chunkModeActive: false,
    queryHash: hydratedQueryHash || savedDoc?.queryHash || null,
    usedSearchAfter: savedDoc?.newLeadsPhase
      ? savedDoc.search_after
      : (savedDoc?.search_after?.length
        ? savedDoc.search_after
        : (hydratedSearchAfter || existingSearchAfterValue)),
  };
}

async function finalizeLeadSavedCollection({
  savedDoc,
  batchId,
  workspaceId,
  user,
  useBounce,
  queue,
  queueName,
  currentSearchAfter,
  noResultsMessage = "No new leads found",
}) {
  const currentDoc = await LeadSaved.findOne({ batchId });
  const finalizationChunk = await beginFinalizationChunk({
    parentModel: 'LeadSaved',
    parentDoc: currentDoc || savedDoc,
    queueName,
  });

  try {
    const collectedLeads = currentDoc?.totalLeadsAdded || 0;

    if (collectedLeads > 0 && useBounce) {
      const pendingEmails = currentDoc?.pendingEmails || [];

      if (pendingEmails.length > 0) {
        await LeadSaved.findOneAndUpdate(
          { batchId },
          {
            $set: {
              status: 'validating',
              validationStatus: 'polling',
              activeChunkId: finalizationChunk?._id || null,
              batchCreationComplete: true,
            }
          }
        );

        const pollingJobData = {
          batchId,
          workspaceId,
          user,
          attemptCount: 1
        };
        await addValidatedJob(
          successAIPollingQueue,
          'successAIPollingQueue',
          'leadExportValidation',
          pollingJobData,
          {
            delay: getSuccessAIPollDelay(pendingEmails.length),
            ...createJobOptions()
          },
          ['batchId', 'workspaceId', 'attemptCount'],
          { source: `${queueName}.chunkCompletion.pendingPolling` }
        );
      } else {
        await LeadSaved.findOneAndUpdate(
          { batchId },
          {
            $set: {
              status: 'done',
              activeChunkId: finalizationChunk?._id || null,
              batchCreationComplete: true,
            }
          }
        );
      }

      await processJobCompletion(LeadSaved, queue, queueName, workspaceId, currentSearchAfter);
      await completeFinalizationChunk({
        parentModel: 'LeadSaved',
        parentId: currentDoc?._id || savedDoc?._id,
        chunkId: finalizationChunk?._id,
      });
      return true;
    }

    if (collectedLeads > 0 && !useBounce) {
      await LeadSaved.findOneAndUpdate(
        { batchId },
        {
          $set: {
            status: 'done',
            activeChunkId: finalizationChunk?._id || null,
            batchCreationComplete: true,
          }
        }
      );
    } else {
      await handleNoResults(LeadSaved, batchId, noResultsMessage);
      await LeadSaved.findOneAndUpdate(
        { batchId },
        {
          $set: {
            activeChunkId: finalizationChunk?._id || null,
            batchCreationComplete: true,
          }
        }
      );
    }

    await processJobCompletion(LeadSaved, queue, queueName, workspaceId, currentSearchAfter);
    await completeFinalizationChunk({
      parentModel: 'LeadSaved',
      parentId: currentDoc?._id || savedDoc?._id,
      chunkId: finalizationChunk?._id,
    });
    return true;
  } catch (error) {
    await failFinalizationChunk({
      parentModel: 'LeadSaved',
      parentId: currentDoc?._id || savedDoc?._id,
      chunkId: finalizationChunk?._id,
      error,
    });
    throw error;
  }
}

async function finalizeLeadCampaignCollection({
  savedDoc,
  batchId,
  workspaceId,
  user,
  useBounce,
  queue,
  queueName,
  noResultsMessage = "No new leads found",
}) {
  const currentDoc = await LeadCampaignSaved.findOne({ batchId });
  const finalizationChunk = await beginFinalizationChunk({
    parentModel: 'LeadCampaignSaved',
    parentDoc: currentDoc || savedDoc,
    queueName,
  });

  try {
    const collectedLeads = currentDoc?.totalLeadsAdded || 0;

    if (collectedLeads > 0 && useBounce) {
      const pendingEmails = currentDoc?.pendingEmails || [];

      if (pendingEmails.length > 0) {
        await LeadCampaignSaved.findOneAndUpdate(
          { batchId },
          {
            $set: {
              status: 'validating',
              validationStatus: 'polling',
              activeChunkId: finalizationChunk?._id || null,
              batchCreationComplete: true,
            }
          }
        );
      } else {
        await LeadCampaignSaved.findOneAndUpdate(
          { batchId },
          {
            $set: {
              status: 'done',
              activeChunkId: finalizationChunk?._id || null,
              batchCreationComplete: true,
            }
          }
        );
      }

      await processJobCompletion(LeadCampaignSaved, queue, queueName, workspaceId);
      await completeFinalizationChunk({
        parentModel: 'LeadCampaignSaved',
        parentId: currentDoc?._id || savedDoc?._id,
        chunkId: finalizationChunk?._id,
      });
      return true;
    }

    if (collectedLeads > 0 && !useBounce) {
      await LeadCampaignSaved.findOneAndUpdate(
        { batchId },
        {
          $set: {
            status: 'done',
            activeChunkId: finalizationChunk?._id || null,
            batchCreationComplete: true,
          }
        }
      );
    } else {
      await handleNoResults(LeadCampaignSaved, batchId, noResultsMessage);
      await LeadCampaignSaved.findOneAndUpdate(
        { batchId },
        {
          $set: {
            activeChunkId: finalizationChunk?._id || null,
            batchCreationComplete: true,
          }
        }
      );
    }

    await processJobCompletion(LeadCampaignSaved, queue, queueName, workspaceId);
    await completeFinalizationChunk({
      parentModel: 'LeadCampaignSaved',
      parentId: currentDoc?._id || savedDoc?._id,
      chunkId: finalizationChunk?._id,
    });
    return true;
  } catch (error) {
    await failFinalizationChunk({
      parentModel: 'LeadCampaignSaved',
      parentId: currentDoc?._id || savedDoc?._id,
      chunkId: finalizationChunk?._id,
      error,
    });
    throw error;
  }
}

async function finalizeCompanyCollection({
  savedDoc,
  batchId,
  workspaceId,
  queue,
  queueName,
  noResultsMessage = "done",
}) {
  const currentDoc = await CompanySaved.findOne({ batchId });
  const finalizationChunk = await beginFinalizationChunk({
    parentModel: 'CompanySaved',
    parentDoc: currentDoc || savedDoc,
    queueName,
  });

  try {
    await handleNoResults(CompanySaved, batchId, noResultsMessage);
    await CompanySaved.findOneAndUpdate(
      { batchId },
      {
        $set: {
          activeChunkId: finalizationChunk?._id || null,
          batchCreationComplete: true,
        }
      }
    );
    await processJobCompletion(CompanySaved, queue, queueName, workspaceId);
    await completeFinalizationChunk({
      parentModel: 'CompanySaved',
      parentId: currentDoc?._id || savedDoc?._id,
      chunkId: finalizationChunk?._id,
    });
    return true;
  } catch (error) {
    await failFinalizationChunk({
      parentModel: 'CompanySaved',
      parentId: currentDoc?._id || savedDoc?._id,
      chunkId: finalizationChunk?._id,
      error,
    });
    throw error;
  }
}

const CONCURRENCY = {
  campaignLeadVerificationLookupQueue: getWorkerConcurrency(
    'WORKER_CONCURRENCY_CAMPAIGN_LEAD_VERIFICATION_LOOKUP',
    2
  ),
  csvLeadLookupQueue: getWorkerConcurrency('WORKER_CONCURRENCY_CSV_LEAD_LOOKUP', 3),
  useCSVBouncerQueue: getWorkerConcurrency('WORKER_CONCURRENCY_USE_CSV_BOUNCER', 2),
  campaignsLeadLookupQueue: getWorkerConcurrency('WORKER_CONCURRENCY_CAMPAIGNS_LEAD_LOOKUP', 3),
  cacheLeadLookupQueue: getWorkerConcurrency('WORKER_CONCURRENCY_CACHE_LEAD_LOOKUP', 9),
  cDBLeadLookupQueue: getWorkerConcurrency('WORKER_CONCURRENCY_CDB_LEAD_LOOKUP', 9),
  apolloLeadLookupQueue: getWorkerConcurrency('WORKER_CONCURRENCY_APOLLO_LEAD_LOOKUP', 1),
  useBouncerQueue: getWorkerConcurrency('WORKER_CONCURRENCY_USE_BOUNCER', 3),
  processCsvQueue: getWorkerConcurrency('WORKER_CONCURRENCY_PROCESS_CSV', 3),
  processCampaignQueue: getWorkerConcurrency('WORKER_CONCURRENCY_PROCESS_CAMPAIGN', 3),
  processEmailDeletionQueue: getWorkerConcurrency('WORKER_CONCURRENCY_PROCESS_EMAIL_DELETION', 1),
  addToCampaignVerificationLookupQueue: getWorkerConcurrency(
    'WORKER_CONCURRENCY_ADD_TO_CAMPAIGN_VERIFICATION',
    3
  ),
  workerCompanyQuery: getWorkerConcurrency('WORKER_CONCURRENCY_WORKER_COMPANY_QUERY', 20),
  listEnrichment: getWorkerConcurrency('WORKER_CONCURRENCY_LIST_ENRICHMENT', 20),
  successAIPollingQueue: getWorkerConcurrency('WORKER_CONCURRENCY_SUCCESSAI_POLLING', 2)
};
const useBouncerLimiter = getLimiterConfig(
  'USE_BOUNCER_QUEUE_LIMITER_MAX',
  'USE_BOUNCER_QUEUE_LIMITER_DURATION_MS'
);
const addCampaignVerificationLimiter = getLimiterConfig(
  'ADD_TO_CAMPAIGN_VERIFICATION_LIMITER_MAX',
  'ADD_TO_CAMPAIGN_VERIFICATION_LIMITER_DURATION_MS'
);

async function addValidatedJob(queue, queueName, jobName, data, opts, requiredFields = [], context = {}) {
  validateEnqueuePayload({
    queueName,
    jobName,
    data,
    requiredFields,
    context
  });
  const createdJob = await queue.add(jobName, data, opts);
  const createdJobId = createdJob?.id != null ? String(createdJob.id) : null;

  if (!createdJobId) {
    throw new Error(`Queue ${queueName} returned a job without id for ${jobName}`);
  }

  const persistedJob = await queue.getJob(createdJobId);
  if (!persistedJob) {
    throw new Error(`Queue ${queueName} did not persist job ${createdJobId} for ${jobName}`);
  }

  return createdJob;
}

function isEmailAlreadyProcessed(email, processedData) {
  return processedData.some(lead => lead.email === email);
}

const campaignsLeadVerificationLookupQueue = new Worker('campaignLeadVerificationLookupQueue', async job => {
  const { user,
    batchId,
    workspaceId,
    filteredDataSelected,
    campaignId,
    campagin, useBounce,
    checkDuplicates } = job?.data;

  if (checkDuplicates && useBounce) {
    const leads = await leadService.duplicateCheck(campaignId, filteredDataSelected, workspaceId);
    if (leads.length === 0) {
      return;
    }
    const emails = leads.map(({ email }) => email);
    const emailStatusResponses = await leadService.checkEmailStatusFromUseBouncerBulk(emails);
    const deliverableEmails = emailStatusResponses
      .filter(response => response.status === 'deliverable')
      .map(response => response.email);
    const deliverableLeads = leads.filter(lead =>
      deliverableEmails.includes(lead.email)
    );
    const lead = deliverableLeads;
    const leadsResponse = await leadService.saveToCampaignData(
      lead,
      campagin,
      user,
      workspaceId,
      checkDuplicates
    );
    const count = emailStatusResponses?.length;
    await deductVerifiedLeadCredit(user, workspaceId, count);
    return leadsResponse;
  } else if (!checkDuplicates && useBounce) {
    const emails = filteredDataSelected.map(({ email }) => email);
    const emailStatusResponses = await leadService.checkEmailStatusFromUseBouncerBulk(emails);
    const deliverableEmails = emailStatusResponses
      .filter(response => response.status === 'deliverable')
      .map(response => response.email);
    const deliverableLeads = filteredDataSelected.filter(lead =>
      deliverableEmails.includes(lead.email)
    );
    const leads = deliverableLeads;
    const leadsResponse = await leadService.saveToCampaignData(
      leads,
      campagin,
      user,
      workspaceId,
      checkDuplicates
    );
    const count = emailStatusResponses?.length;
    await deductVerifiedLeadCredit(user, workspaceId, count);
    return leadsResponse;
  }
}, {
  ...redisConfig,
  concurrency: CONCURRENCY.campaignLeadVerificationLookupQueue
});

const csvLeadsLookupQueue = new Worker('csvLeadLookupQueue', async job => {
  const { batchId, user, workspaceId, useBounce, phoneNumber } = job.data;
  const filteredParams = Object.fromEntries(
    Object.entries(job?.data?.newData).filter(([_, value]) => {
      if (value == null) return false;
      if (Array.isArray(value)) {
        const nonNullArray = value.filter((v) => v != null);
        return nonNullArray.length > 0;
      }

      return true;
    })
  );
  const response = await fetchSearchDataFromCenteralDataBase({
    filteredParams,
  });
  let filteredDataSelected = [];
  if (phoneNumber) {
    filteredDataSelected = response?.records?.map(filterLeadDataPhone);
  } else {
    filteredDataSelected = response?.records?.map(filterLeadData);
  }

  if (useBounce) {
    const savedDoc = await leadService.updateEmailBatches(batchId, filteredDataSelected);

    if (savedDoc?.emailBatches.length >= savedDoc?.totalLeads - 1) {
      await leadService.processEmailBatches(savedDoc, phoneNumber);
    }

    return;
  }

  const leadsCount = filteredDataSelected?.length;
  const findSavedObj = await LeadSaved.findOne({ batchId });
  if (findSavedObj) {
    await LeadSaved.findOneAndUpdate(
      { batchId },
      { $push: { data: { $each: filteredDataSelected } } },
      { new: true, upsert: true }
    );
    if (phoneNumber) {
      const leadCount = await billingService.findUserPlanUsage(workspaceId);
      const leadsCredits = leadCount?.leadsCredits;
      if (leadsCredits > 0) {
        await deductLeadCredit(user, workspaceId, leadsCount)
      }
    } else {
      await deductLeadCredit(user, workspaceId, leadsCount);
    }
    return
  }
}, {
  ...redisConfig,
  concurrency: CONCURRENCY.csvLeadLookupQueue
});

const useCSVBouncerQueueWorker = new Worker('useCSVBouncerQueue', async job => {
  const { filteredDataSelected, workspaceId, user, batchId, response, maxRange, phoneNumber } = job.data;
  if (maxRange) {
    const emails = filteredDataSelected.map(({ email }) => email);
    const emailStatusResponses = await leadService.checkEmailStatusFromUseBouncerBulk(emails);
    const deliverableEmails = emailStatusResponses
      .filter(response => response.status === 'deliverable')
      .map(response => response.email);
    const deliverableLeads = filteredDataSelected.filter(lead =>
      deliverableEmails.includes(lead.email)
    );
    const leadsCounts = filteredDataSelected?.length;
    const findSavedObjs = await LeadSaved.findOne({ batchId });
    if (findSavedObjs) {
      await LeadSaved.findOneAndUpdate(
        { batchId },
        { $push: { data: { $each: deliverableLeads } } },
        { new: true, upsert: true }
      );
      const count = emailStatusResponses?.length;
      await deductVerifiedLeadCredit(workspaceId, count);
      if (phoneNumber) {
        const leadCount = await billingService.findUserPlanUsage(workspaceId);
        const leadsCredits = leadCount?.leadsCredits;
        if (leadsCredits > 0) {
          await deductLeadCredit(user, workspaceId, leadsCounts);
        }
      } else {
        await deductLeadCredit(user, workspaceId, leadsCounts);
      }
    }
    return;
  }
  const emails = filteredDataSelected.map(({ email }) => email);
  const emailStatusResponses = await leadService.checkEmailStatusFromUseBouncerBulk(emails);
  const deliverableEmails = emailStatusResponses
    .filter(response => response.status === 'deliverable')
    .map(response => response.email);
  const deliverableLeads = filteredDataSelected.filter(lead =>
    deliverableEmails.includes(lead.email)
  );
  const leadsCounts = filteredDataSelected?.length;
  const findSavedObjs = await LeadSaved.findOne({ batchId });
  if (findSavedObjs) {
    await LeadSaved.findOneAndUpdate(
      { batchId },
      { $push: { data: { $each: deliverableLeads } } },
      { new: true, upsert: true }
    );
    const count = emailStatusResponses?.length;
    await deductVerifiedLeadCredit(workspaceId, count);
    const phoneNumbersCount = deliverableLeads.filter(lead => lead.phone_numbers).length;
    const leadsCount = phoneNumbersCount;
    if (phoneNumber) {
      const deductLeadsCreditPhone = leadsCounts;
      const leadCount = await billingService.findUserPlanUsage(workspaceId);
      const leadsCredits = leadCount?.leadsCredits;
      if (leadsCredits > 0) {
        await deductLeadCredit(user, workspaceId, leadsCounts);
      }
    }
    return;
  }
}, {
  ...redisConfig,
  concurrency: CONCURRENCY.useCSVBouncerQueue
});
const campaignsLeadsLookupQueue = new Worker('campaignsLeadLookupQueue', async job => {
  const { batchId, user, workspaceId, useBounce, campagin, campaignId, checkDuplicates, phoneNumber } = job.data;
  const filteredParams = Object.fromEntries(
    Object.entries(job?.data?.newData).filter(([_, value]) => {
      if (value == null) return false;
      if (Array.isArray(value)) {
        const nonNullArray = value.filter((v) => v != null);
        return nonNullArray.length > 0;
      }

      return true;
    })
  );
  const response = await fetchSearchDataFromCenteralDataBase({
    filteredParams,
  });
  let filteredDataSelected = [];
  if (phoneNumber) {
    filteredDataSelected = response?.records
      ?.filter((lead) => lead?.email)
      .map(filterLeadDataCampaignPhone);
  } else {
    filteredDataSelected = response?.records
      ?.filter((lead) => lead?.email)
      .map(filterLeadDataCampaign);
  }
  const uniqueLeadsArray = Array.from(
    new Map(filteredDataSelected.map(item => [item?.email, item])).values()
  );

  if (checkDuplicates && useBounce) {
    const leads = await leadService.duplicateCheck(campaignId, filteredDataSelected, workspaceId);
    const batchAdjustment = (filteredDataSelected.length ?? 0) - (leads.length ?? 0);
    const savedDoc = await leadService.updateEmailBatchesCampaign(batchId, leads, batchAdjustment);
    if (leads.length === 0) {
      return;
    }

    if (savedDoc?.emailBatches.length >= savedDoc?.totalLeads - 1) {
      await leadService.processEmailBatchesCampaign(savedDoc, phoneNumber);
    }

    return;

  } else if (checkDuplicates && !useBounce) {
    const leads = await leadService.duplicateCheck(campaignId, uniqueLeadsArray, workspaceId);
    if (leads.length === 0) {
      return;
    }
    const leadsResponse = await leadService.saveToCampaignData(
      leads,
      campagin,
      user,
      workspaceId,
      checkDuplicates,
      phoneNumber
    );
    return leadsResponse;
  } else if (!checkDuplicates && useBounce) {
    const savedDoc = await leadService.updateEmailBatchesCampaign(batchId, filteredDataSelected);

    if (savedDoc?.emailBatches.length >= savedDoc?.totalLeads - 1) {
      await leadService.processEmailBatchesCampaign(savedDoc, phoneNumber);
    }
    return;
  } else {
    const leads = uniqueLeadsArray;
    const leadsResponse = await leadService.saveToCampaignData(
      leads,
      campagin,
      user,
      workspaceId,
      checkDuplicates,
      phoneNumber
    );
    return leadsResponse;
  }
}, {
  ...redisConfig,
  concurrency: CONCURRENCY.campaignsLeadLookupQueue
});

const cacheLeadsLookupQueue = new Worker('cacheLeadLookupQueue', async job => {
  const { id, phoneNumber, leadSavedId, user, workspaceId, useBounceSelect, name, campaignId } = job.data;
  let SavedModel = LeadSaved;
  try {
    // Validate required job data fields
    validateJobData(job.data, ['leadSavedId', 'user', 'workspaceId']);

    // Determine which model to use based on whether it's a campaign job
    SavedModel = campaignId ? LeadCampaignSaved : LeadSaved;

    // Validate and get saved object
    const findSavedObj = await validateAndGetSavedObjectById(SavedModel, leadSavedId);
    if (!findSavedObj) {
      return;
    }

    // Check completion status before processing
    const totalProcessedLeads = (findSavedObj?.data?.length || 0) + (findSavedObj?.skipLeads || 0) + (findSavedObj?.emptyLead || 0);
    const totalLeads = findSavedObj?.totalLeads || 0;

    if (await checkCompletion(SavedModel, findSavedObj.batchId, totalProcessedLeads, totalLeads, useBounceSelect)) {
      await processJobCompletion(SavedModel, cacheLeadLookupQueue, 'cacheLeadLookupQueue', workspaceId);
      return;
    }


    let existingPerson;

    let identifier = null;
    if (typeof id === 'string') {
      identifier = id.trim();
    } else if (id && typeof id === 'object') {
      if (typeof id.email === 'string' && id.email.trim()) {
        identifier = id.email.trim().toLowerCase();
      } else if (typeof id.linkedin === 'string' && id.linkedin.trim()) {
        identifier = id.linkedin.trim();
      }
    }

    // Validate ID format and perform lookup
    if (!identifier) {
      await SavedModel.findByIdAndUpdate(leadSavedId, { $inc: { emptyLead: 1 } }, { new: true });
      return;
    }

    // Determine if the identifier is email, LinkedIn URL, or Apollo person id
    if (typeof identifier === 'string' && identifier.includes('@')) {
      // Email format
      existingPerson = await Person.findOne({ email: identifier.toLowerCase() });
    } else if (typeof identifier === 'string' && /linkedin\.com\/in\//i.test(identifier)) {
      existingPerson = await Person.findOne({
        $or: [
          { linkedin_url: identifier },
          { linkedin: identifier }
        ]
      });
    } else {
      // Apollo person id format
      existingPerson = await Person.findOne({ _id: identifier });
    }

    if (existingPerson) {
      const jobData = job.data;
      const leadEmail = existingPerson?.email;

      if (leadEmail) {
        await useBouncerQueue.add(
          `useBouncerLookUpJob`,
          {
            leadEmail: leadEmail,
            jobData: jobData,
            apolloData: existingPerson,
            phoneNumber: phoneNumber,
          },
          createJobOptions()
        );
      } else {
        await SavedModel.findByIdAndUpdate(leadSavedId, { $inc: { emptyLead: 1 } }, { new: true });
      }
    } else {
      await cDBLeadLookupQueue.add(
        'cDBLeadLookupQueueJob',
        job.data,
        createJobOptions()
      );
    }
  } catch (error) {
    await handleWorkerError(error, leadSavedId, 'cacheLeadsLookupQueue', SavedModel, job);
  }
}, {
  ...redisConfig,
  concurrency: CONCURRENCY.cacheLeadLookupQueue
});

const cdbLeadsLookupQueue = new Worker('cDBLeadLookupQueue', async job => {
  const jobData = job.data?.data ?? job.data;
  const { id, leadSavedId, phoneNumber, campaignId } = jobData;
  let SavedModel = LeadSaved;

  try {
    // Validate required job data fields
    validateJobData(jobData, ['id', 'leadSavedId', 'user', 'workspaceId']);

    // Determine which model to use based on whether it's a campaign job
    SavedModel = campaignId ? LeadCampaignSaved : LeadSaved;

    // Validate and get saved object
    const findSavedObj = await validateAndGetSavedObjectById(SavedModel, leadSavedId);
    if (!findSavedObj) {
      return;
    }

    let identifier = null;
    if (typeof id === 'string') {
      identifier = id.trim();
    } else if (id && typeof id === 'object') {
      if (typeof id.email === 'string' && id.email.trim()) {
        identifier = id.email.trim().toLowerCase();
      } else if (typeof id.linkedin === 'string' && id.linkedin.trim()) {
        identifier = id.linkedin.trim();
      }
    }

    if (!identifier) {
      await SavedModel.findByIdAndUpdate(leadSavedId, { $inc: { emptyLead: 1 } }, { new: true });
      return;
    }

    const responseDB = await fetchLeadByIdAndEmail(identifier);

    if (responseDB) {
      const leadEmail = responseDB?.email;
      if (leadEmail) {
        await useBouncerQueue.add(
          `useBouncerLookUpJob`,
          {
            leadEmail: leadEmail,
            jobData: jobData,
            apolloData: responseDB,
            phoneNumber: phoneNumber,
          },
          createJobOptions()
        );
      } else {
        await SavedModel.findByIdAndUpdate(leadSavedId, { $inc: { emptyLead: 1 } }, { new: true });
      }
    } else {
      if (!jobData?.campaignId) {
        const savedDoc = await SavedModel.findByIdAndUpdate(leadSavedId, { $inc: { emptyLead: 1 } }, { new: true });

        // Check if all leads have been processed - use consistent counting
        const totalProcessedLeads = (savedDoc?.totalLeadsAdded || 0) + (savedDoc?.skipLeads || 0) + (savedDoc?.emptyLead || 0);
        const totalLeads = savedDoc?.totalLeads || 0;

        if (totalProcessedLeads >= totalLeads) {
          await SavedModel.findByIdAndUpdate(savedDoc._id, {
            $set: { status: "done" },
          });
        }
      }
    }
  } catch (error) {
    await handleWorkerError(error, leadSavedId, 'cdbLeadsLookupQueue', SavedModel, job);
  }
}, {
  ...redisConfig,
  concurrency: CONCURRENCY.cDBLeadLookupQueue
});

const leadLookupWorker = new Worker('apolloleadLookupQueue', async job => {
  const { id, leadSavedId, useBounce } = job.data.data.data;
  let response = null;
  try {
    const sampleReqId = uuidv4();
    response = await leadService.rotateRateLimitedKeys(sampleReqId, id);
  } catch (error) {
    await LeadSaved.findByIdAndUpdate(leadSavedId, { $inc: { emptyLead: 1 } });
    rollbar.error('Error processing apolloleadLookupJob::::::', error);
  }
  const jobData = job.data.data.data;
  const requestsLeftInMinute = parseInt(response?.headers['x-minute-requests-left']);
  if (requestsLeftInMinute < 2) {
    let duration = 60 * 1000; // 60 secs delay
    await leadLookupWorker.rateLimit(duration);
    throw Worker.RateLimitError();
  }
  const leadEmail = response?.data?.person?.email;
  if (leadEmail) {
    await useBouncerQueue.add(
      `useBouncerLookUpJob`,
      {
        leadEmail: leadEmail, jobData: jobData, apolloData: response.data.person
      },
      createJobOptions()
    );
  } else {
    await LeadSaved.findByIdAndUpdate(leadSavedId, { $inc: { emptyLead: 1 } });
  }
}, {
  ...redisConfig,
  concurrency: CONCURRENCY.apolloLeadLookupQueue
});

const useBouncerQueueWorker = new Worker('useBouncerQueue', async job => {
  const { leadEmail, jobData, apolloData, phoneNumber } = job.data;
  const normalizedLeadEmail = normalizeEmail(leadEmail);

  let bounceStatus = 'deliverable';

  if (jobData.useBounceSelect) {
    try {
      // validate from rust, if unknown then valifate from SuccessAI
      const response = await leadService.checkEmailStatusFromSuccessAIRustSingle(leadEmail);

      if (response.status === 'unknown') {

        // Use SuccessAI validation instead of UseBouncer
        const validationResult = await leadService.checkEmailStatusFromSuccessAI([leadEmail]);

        // Check if email was immediately validated
        const validatedResult = validationResult.validated.find(r => normalizeEmail(r.email) === normalizedLeadEmail);

        if (validatedResult) {
          bounceStatus = validatedResult.status.toLowerCase(); // "deliverable", "undeliverable"
        } else if (validationResult.pending.includes(normalizedLeadEmail)) {
          // Email is still processing - will be handled by polling
          bounceStatus = 'validating';

          // Store pending email for polling
          await leadService.storePendingValidation({
            leadSavedId: jobData.leadSavedId,
            email: leadEmail,
            apolloData,
            jobData,
            phoneNumber,
            campaignId: jobData?.campaignId,
            workspaceId: jobData?.workspaceId,
            user: jobData?.user,
            reoonTaskId: validationResult?.reoonTaskId,
          });
        } else {
          // Fallback to deliverable if not found in either array
          bounceStatus = 'processing';
        }
      } else {
        bounceStatus = response.status;
      }
    } catch (error) {
      console.error('Error processing SuccessAI validation:', error);
      bounceStatus = 'processing'; // Fallback on error to avoid blocking
    }
  }

  const myJobData = {
    ...jobData,
    apolloData: apolloData,
    bounceStatus: bounceStatus,
    phoneNumber: phoneNumber
  };
  
  if (jobData?.campaignId) {
    await processCampaignQueue.add(
      'processCampaignQueueJob',
      myJobData,
      createJobOptions()
    );
  } else {
    await processCsvQueue.add(
      'processCsvQueueJob',
      myJobData,
      createJobOptions()
    );
  }
}, {
  ...redisConfig,
  ...(useBouncerLimiter ? { limiter: useBouncerLimiter } : {}),
  concurrency: CONCURRENCY.useBouncerQueue
});

const processCsvQueueWorker = new Worker('processCsvQueue', async job => {
  const { data } = job;
  const user = data.user;
  const leadSavedId = data?.leadSavedId;
  const requestId = data?.requestId;
  const bounceStatus = data?.bounceStatus;
  const apolloData = data?.apolloData;
  const useBounce = data?.useBounceSelect;
  const leadType = data?.name;
  const workspaceId = data?.workspaceId;
  const phoneNumber = data?.phoneNumber;
  await leadService.storeData(apolloData, user, requestId, leadSavedId, bounceStatus, useBounce, leadType, workspaceId, phoneNumber);
}, {
  ...redisConfig,
  concurrency: CONCURRENCY.processCsvQueue
});

const processAddToCampaignQueueWorker = new Worker('processCampaignQueue', async job => {
  const { data } = job;
  const user = data.user;
  const bounceStatus = data?.bounceStatus;
  const campaignId = data?.campaignId;
  const apolloData = data?.apolloData;
  const workspaceId = data?.workspaceId;
  const checkDuplicates = data?.checkDuplicates;
  const phoneNumber = data?.phoneNumber;
  const leadSavedId = data?.leadSavedId;
  await leadService.saveLeadsToCampaign(apolloData, user, campaignId, bounceStatus, workspaceId, checkDuplicates, phoneNumber, leadSavedId);
}, {
  ...redisConfig,
  concurrency: CONCURRENCY.processCampaignQueue
});

const emailDeletionQueueWorker = new Worker('processEmailDeletionQueue', async job => {
  const { account } = job.data;
  try {
    await removeAccountOnEmailEngine(account?.emailEngineAccountId, account);
  } catch (error) {
    console.error('Error processing apolloleadLookupJob::::::', error);
    rollbar.error('Error processing apolloleadLookupJob::::::', error);
  }
}, {
  ...redisConfig,
  concurrency: CONCURRENCY.processEmailDeletionQueue
});

const addCampaignVerificationLookupQueue = new Worker('addToCampaignVerificationLookupQueue', async job => {
  if (job?.data?.verified){
    const response = await checkCampaignLeadEmailStatus(job?.data?.filteredLead?.email);

    const count = 1
    await deductVerifiedLeadCredit(job?.data?.user ,job?.data?.workspaceId, count);

    await BatchCsvData.findOneAndUpdate(
      {
        list: job?.data?.listId,
        'data.email': job?.data?.filteredLead?.email
      },
      {
        $set: {
          'data.status': response.status,
          'data.verifyAt': new Date(),
        }
      },
      {
        new: true
      }
    );

    return
  }
  if (job?.data?.checkDuplicates) {
    const exists = await LeadsCampaign.exists({
      email: job?.data?.filterLead?.email,
      workspaceId: job?.data?.filterLead?.workspaceId
    });

    if (exists) return;
  }
  let response;
  try {
    response = await checkCampaignLeadEmailStatus(job?.data?.filterLead?.email);
    const count = 1
    await deductVerifiedLeadCredit(job?.data?.user, job?.data?.filterLead?.workspaceId || job?.data?.workspaceId, count);
  } catch (error) {
    console.error('Error processing addToCampaignVerificationLookupQueue::::::', error);
    throw error;
  }
  if (response?.status === "deliverable") {
    if (job?.data?.id){
      try {
        const item = job?.data?.filterLead;
        const test = await BatchCsvData.updateOne(
          { workspaceId: job.data.workspaceId, "data.email": item.email },
          {
            $set: {
              workspaceId: job.data.workspaceId,
              batchId: job.data.id,
              createdAt: new Date(),
              updatedAt: new Date(),
              csvId: new mongoose.Types.ObjectId(job.data.id),
              list: job.data.id,
              data: item,
            },
          },
          { upsert: true }
        );

      } catch (err) {
        console.error('Error saving to BatchCsvData:', err);
      }
    } else {
      const lead = job?.data?.filterLead;
  
      if (job?.data?.checkDuplicates) {
        const exists = await LeadsCampaign.exists({
          email: lead?.email,
          workspaceId: lead?.workspaceId
        });
  
        if (exists) return;
      }
      await LeadsCampaign.create(lead);
    }
  }
  else {
    return;
  }

}, {
  ...redisConfig,
  ...(addCampaignVerificationLimiter ? { limiter: addCampaignVerificationLimiter } : {}),
  concurrency: CONCURRENCY.addToCampaignVerificationLookupQueue
});

const workerqueryLookupQueue = new Worker(LEAD_EXPORT_QUEUE, wrapWorkerHandler(LEAD_EXPORT_QUEUE, async (job, span) => {
  const { batchId, leadSavedId } = job.data;
  let findSavedObj = null;
  let chunkContext = null;
  let workerError = null;

  try {
    if (job.attemptsMade > 1) {
      logger.info(`Retry attempt for workerquery`, {
        batchId,
        attemptsMade: job.attemptsMade,
        maxAttempts: job.opts.attempts,
      });
    }

    logger.info(`Validating job data`, { batchId, queue: LEAD_EXPORT_QUEUE });
    validateJobData(job.data, ['batchId']);

    if (leadSavedId) {
      findSavedObj = await validateAndGetSavedObjectById(LeadSaved, leadSavedId);
    }
    if (!findSavedObj) {
      findSavedObj = await validateAndGetSavedObjectByBatch(LeadSaved, batchId);
    }
    if (!findSavedObj) {
      const ignoredStaleChunk = await ignoreStaleCompletedLeadExportChunk({
        batchId,
        leadSavedId,
        chunkId: job.data?.chunkId || null,
        jobId: job.id,
      });
      if (ignoredStaleChunk) {
        return;
      }

      logger.error('[workerquery] Unable to resolve LeadSaved parent for queued job', {
        batchId,
        leadSavedId,
        jobId: job.id,
        chunkId: job.data?.chunkId || null,
      });
      if (job.data?.chunkId) {
        throw new Error(`LeadSaved parent not found for batch ${batchId}`);
      }
      return;
    }

    chunkContext = await getChunkContext(findSavedObj, LEAD_EXPORT_QUEUE, job.data);
    logger.info("[workerquery.trace] Resolved parent and chunk context", {
      batchId,
      jobId: String(job.id),
      leadSavedId: leadSavedId || null,
      parentId: String(findSavedObj?._id || ""),
      activeChunkId: String(findSavedObj?.activeChunkId || ""),
      currentChunkId: String(chunkContext?.currentChunkId || ""),
      currentChunkStatus: chunkContext?.currentChunk?.status || null,
    });
    await markCurrentChunkStarted(chunkContext, job.attemptsMade);

    const {
      filteredParams,
      workspaceId,
      user,
      useBounce,
      phoneNumber,
      campaignId,
      campagin,
      checkDuplicates,
      search_after,
      queryHash,
      listId,
      listStatus,
      skipQuickValidation
    } = hydrateSavedLeadJobData(findSavedObj, job.data);

    const existingSearchAfterValue = await getExistingSearchAfter(LeadSaved, workspaceId, queryHash);
    const executionContext = getChunkExecutionContext({
      hydratedSearchAfter: search_after,
      hydratedQueryHash: queryHash,
      existingSearchAfterValue,
      savedDoc: findSavedObj,
      chunkContext,
    });
    const effectiveQueryHash = executionContext.queryHash;

    const currentIndexEpoch = process.env.INDEX_EPOCH || null;
    await resetSearchAfterIfEpochMismatch(LeadSaved, findSavedObj, currentIndexEpoch);

    let totalProcessedLeads = findSavedObj?.totalLeadsProcessed || findSavedObj?.totalLeadsAdded || 0;
    let totalLeads = findSavedObj?.totalLeads || 0;
    const usedSearchAfter = executionContext.usedSearchAfter;

    const result = await fetchSearchDataFromCenteralDataBase({
      filteredParams,
      search_after: usedSearchAfter,
      batchId,
      remainingCount: Math.max(0, totalLeads - totalProcessedLeads)
    });

    const response = result.records;
    logger.info("[workerquery.trace] Search results fetched", {
      batchId,
      jobId: String(job.id),
      currentChunkId: String(chunkContext?.currentChunkId || ""),
      responseCount: response.length,
      hasSearchAfter: !!result.search_after,
      searchAfter: result.search_after || null,
      totalProcessedLeads,
      totalLeads,
    });

    if (response.length === 0) {
      await markCurrentChunkCompleted("LeadSaved", findSavedObj, chunkContext, {
        processedCount: 0,
        successfulCount: 0,
        failedCount: 0,
        skippedCount: 0,
      });

      const chunkTerminal = await shouldUseChunkDrivenCompletion("LeadSaved", findSavedObj, {
        exhausted: true,
      });
      if (chunkTerminal.complete) {
        await finalizeLeadSavedCollection({
          savedDoc: findSavedObj,
          batchId,
          workspaceId,
          user,
          useBounce,
          queue: workerquery,
          queueName: LEAD_EXPORT_QUEUE,
          currentSearchAfter: findSavedObj.search_after,
        });
        return;
      }

      // No more leads found - check if we have any leads to validate
      const currentDoc = await LeadSaved.findOne({ batchId });
      const collectedLeads = currentDoc?.totalLeadsAdded || 0;

      if (collectedLeads > 0 && useBounce) {
        logger.info(`All leads collected. Checking for pending validations.`, {
          batchId,
          collectedLeads,
          queue: LEAD_EXPORT_QUEUE,
        });

        // Check if there are emails still processing on SuccessAI side
        const pendingEmails = currentDoc?.pendingEmails || [];

        if (pendingEmails.length > 0) {
          logger.info(`Emails still processing. Starting polling.`, {
            batchId,
            pendingEmailsCount: pendingEmails.length,
            queue: LEAD_EXPORT_QUEUE,
          });

          // Update status to validating and start polling for pending emails
          await LeadSaved.findOneAndUpdate(
            { batchId },
            {
              $set: {
                status: 'validating',
                validationStatus: 'polling'
              }
            }
          );

          // Start polling for pending emails only
          const pollingJobData = {
            batchId,
            workspaceId,
            user,
            attemptCount: 1
          };
          await addValidatedJob(
            successAIPollingQueue,
            'successAIPollingQueue',
            'leadExportValidation',
            pollingJobData,
            {
            delay: getSuccessAIPollDelay(pendingEmails.length),
            ...createJobOptions()
            },
            ['batchId', 'workspaceId', 'attemptCount'],
            { source: 'workerquery.noResults.pendingPolling' }
          );
        } else {
          // No pending emails - all validation complete
          await LeadSaved.findOneAndUpdate(
            { batchId },
            { $set: { status: 'done' } }
          );
        }

        await processJobCompletion(LeadSaved, workerquery, LEAD_EXPORT_QUEUE, workspaceId, findSavedObj.search_after);
        return;
      }

      await handleNoResults(LeadSaved, batchId, "No new leads found");
      await processJobCompletion(LeadSaved, workerquery, LEAD_EXPORT_QUEUE, workspaceId);
      return;
    }

    const successfulCountBefore = findSavedObj?.totalLeadsAdded || 0;

    await leadService.saveToCsv({
      workspaceId,
      batchId,
      user,
      response,
      useBounce, // Use actual useBounce setting from job data
      phoneNumber,
      csvId: findSavedObj?._id,
      listId,
      listStatus,
      queryHash,
      skipQuickValidation
    });
    logger.info("[workerquery.trace] saveToCsv completed", {
      batchId,
      jobId: String(job.id),
      responseCount: response.length,
      currentChunkId: String(chunkContext?.currentChunkId || ""),
    });

    // Track real fetched/processed progress separately from saved/imported count.
    // This keeps bulk-job ETA/progress truthful without changing stop/completion logic.
    await LeadSaved.findOneAndUpdate(
      { batchId },
      {
        $inc: {
          totalLeadsProcessed: response.length
        }
      }
    );

    if (result.search_after) {
      if (!hasSearchAfterChanged(findSavedObj?.search_after, result.search_after)) {
        const latestSavedObj = await LeadSaved.findOne({ batchId }).lean();
        const successfulCountAfter = latestSavedObj?.totalLeadsAdded || 0;
        const successfulDelta = Math.max(0, successfulCountAfter - successfulCountBefore);

        await markCurrentChunkCompleted("LeadSaved", findSavedObj, chunkContext, {
          processedCount: response.length,
          successfulCount: successfulDelta,
          failedCount: 0,
          skippedCount: Math.max(0, response.length - successfulDelta),
        });

        const chunkTerminal = await shouldUseChunkDrivenCompletion("LeadSaved", latestSavedObj || findSavedObj, {
          exhausted: true,
        });
        if (chunkTerminal.complete) {
          await finalizeLeadSavedCollection({
            savedDoc: latestSavedObj || findSavedObj,
            batchId,
            workspaceId,
            user,
            useBounce,
            queue: workerquery,
            queueName: LEAD_EXPORT_QUEUE,
            currentSearchAfter: latestSavedObj?.search_after || findSavedObj?.search_after,
          });
        }
        return;
      }

      await updateSearchAfter(LeadSaved, batchId, result.search_after);
      await checkAndSwitchToLegacyCursor(LeadSaved, findSavedObj, result.search_after);
    }

    findSavedObj = await LeadSaved.findOne({ batchId }).lean();
    const successfulCountAfter = findSavedObj?.totalLeadsAdded || 0;
    const successfulDelta = Math.max(0, successfulCountAfter - successfulCountBefore);

    await markCurrentChunkCompleted("LeadSaved", findSavedObj, chunkContext, {
      processedCount: response.length,
      successfulCount: successfulDelta,
      failedCount: 0,
      skippedCount: Math.max(0, response.length - successfulDelta),
    });

    totalProcessedLeads = findSavedObj?.totalLeadsProcessed || findSavedObj?.totalLeadsAdded || 0;
    totalLeads = findSavedObj?.totalLeads || 0;

    const chunkDrivenCompletion = await shouldUseChunkDrivenCompletion("LeadSaved", findSavedObj);

    if (chunkDrivenCompletion.complete || (!chunkDrivenCompletion.enabled && await checkCompletion(LeadSaved, batchId, totalProcessedLeads, totalLeads, false))) {
      logger.info('All leads have been collected. Starting validation process.', {
        batchId,
        totalProcessedLeads,
        totalLeads,
        queue: LEAD_EXPORT_QUEUE,
      });

      await finalizeLeadSavedCollection({
        savedDoc: findSavedObj,
        batchId,
        workspaceId,
        user,
        useBounce,
        queue: workerquery,
        queueName: LEAD_EXPORT_QUEUE,
        currentSearchAfter: findSavedObj.search_after,
      });
      return;
    }

    if (result.records.length > 0 && findSavedObj?.search_after) {
      await applyQueryDelay(filteredParams);

      const { chunk: nextChunk, payload: nextWorkerQueryJobData, complete: dispatchComplete } = await prepareNextChunkDispatch({
        parentModel: 'LeadSaved',
        parentDoc: findSavedObj,
        queueName: LEAD_EXPORT_QUEUE,
        currentChunk: chunkContext?.currentChunk,
        requestedCount: totalLeads,
        searchAfter: findSavedObj.search_after,
        queryHash: effectiveQueryHash,
      });

      if (dispatchComplete) {
        await finalizeLeadSavedCollection({
          savedDoc: findSavedObj,
          batchId,
          workspaceId,
          user,
          useBounce,
          queue: workerquery,
          queueName: LEAD_EXPORT_QUEUE,
          currentSearchAfter: findSavedObj.search_after,
        });
        await assertCurrentChunkSettled(LEAD_EXPORT_QUEUE, batchId, chunkContext, job.data?.chunkId || null);
        return;
      }

      logger.info("[workerquery.trace] Prepared next chunk dispatch", {
        batchId,
        jobId: String(job.id),
        currentChunkId: String(chunkContext?.currentChunkId || ""),
        nextChunkId: String(nextChunk?._id || ""),
        nextChunkIndex: nextChunk?.chunkIndex ?? null,
        nextSearchAfter: findSavedObj.search_after || null,
      });

      try {
        await addValidatedJob(
          workerquery,
          LEAD_EXPORT_QUEUE,
          LEAD_EXPORT_QUEUE,
          nextWorkerQueryJobData,
          createJobOptions(),
          ['batchId'],
          { source: 'workerquery.pagination' }
        );
        logger.info("[workerquery.trace] Next chunk enqueued", {
          batchId,
          jobId: String(job.id),
          nextChunkId: String(nextChunk?._id || ""),
          nextChunkIndex: nextChunk?.chunkIndex ?? null,
        });
      } catch (enqueueError) {
        await rollbackPreparedChunkDispatch({
          parentModel: 'LeadSaved',
          parentId: findSavedObj._id,
          previousActiveChunkId: chunkContext?.currentChunkId,
          chunkId: nextChunk?._id,
        });
        throw enqueueError;
      }

    }

    logJobSuccess('workerquery', batchId, job);

    // Optional: use the passed span for additional attributes
    if (filteredParams && span) {
      span.setAttribute("queryHash", effectiveQueryHash);
      span.setAttribute("hasSearchAfter", Array.isArray(usedSearchAfter) ? usedSearchAfter.length > 0 : !!usedSearchAfter);
      span.setAttribute("responseCount", response.length);
    }

  } catch (error) {
    workerError = error;
    if (findSavedObj) {
      await markCurrentChunkFailed("LeadSaved", findSavedObj, chunkContext, error);
    }
    const errorResult = await handleWorkerError(error, batchId, LEAD_EXPORT_QUEUE, LeadSaved, job);
    if (errorResult?.isFinalAttempt && findSavedObj?.workspaceId) {
      await processJobCompletion(LeadSaved, workerquery, LEAD_EXPORT_QUEUE, findSavedObj.workspaceId);
    }
    throw error;
  } finally {
    if (!workerError) {
      await assertCurrentChunkSettled(LEAD_EXPORT_QUEUE, batchId, chunkContext, job.data?.chunkId || null);
    }
  }
}), {
  ...redisConfig,
  concurrency: WORKER_CONFIG.CONCURRENCY[LEAD_EXPORT_QUEUE]
});


const workerqueryLookupQueueCampaign = new Worker(CAMPAIGN_IMPORT_QUEUE, wrapWorkerHandler(CAMPAIGN_IMPORT_QUEUE, async (job, span) => {
  const { batchId, leadCampaignSavedId } = job.data;
  let findSavedObj = null;
  let chunkContext = null;
  let workerError = null;
  try {
    if (job.attemptsMade > 1) {
      logger.info(`Retry attempt for workerquerycampaign`, {
        batchId,
        attempt: job.attemptsMade,
        maxAttempts: job.opts.attempts,
      });
    }

    validateJobData(job.data, ['batchId']);

    if (leadCampaignSavedId) {
      findSavedObj = await validateAndGetSavedObjectById(LeadCampaignSaved, leadCampaignSavedId);
    }
    if (!findSavedObj) {
      findSavedObj = await validateAndGetSavedObjectByBatch(LeadCampaignSaved, batchId);
    }
    if (!findSavedObj) {
      throw new Error(`LeadCampaignSaved parent not found for batch ${batchId}`);
    }

    chunkContext = await getChunkContext(findSavedObj, CAMPAIGN_IMPORT_QUEUE, job.data);
    await markCurrentChunkStarted(chunkContext, job.attemptsMade);

    const {
      filteredParams,
      workspaceId,
      user,
      useBounce,
      phoneNumber,
      campaignId,
      campagin,
      checkDuplicates,
      search_after,
      queryHash,
      listId
    } = hydrateSavedLeadJobData(findSavedObj, job.data);

    // Add span attributes
    span?.setAttribute("campaignId", campaignId);

    const currentIndexEpoch = process.env.INDEX_EPOCH || null;
    await resetSearchAfterIfEpochMismatch(LeadCampaignSaved, findSavedObj, currentIndexEpoch);

    const existingSearchAfterValue = await getExistingSearchAfter(LeadCampaignSaved, workspaceId, queryHash);
    const executionContext = getChunkExecutionContext({
      hydratedSearchAfter: search_after,
      hydratedQueryHash: queryHash,
      existingSearchAfterValue,
      savedDoc: findSavedObj,
      chunkContext,
    });
    const effectiveQueryHash = executionContext.queryHash;
    span?.setAttribute("queryHash", effectiveQueryHash);

    let totalProcessedLeads = useBounce
      ? (findSavedObj?.totalLeadsProcessed || 0)
      : (findSavedObj?.totalLeadsAdded || 0);
    let totalLeads = findSavedObj?.totalLeads || 0;
    const usedSearchAfter = executionContext.usedSearchAfter;

    if (useBounce && totalProcessedLeads >= totalLeads) {
      await markCurrentChunkCompleted("LeadCampaignSaved", findSavedObj, chunkContext, {
        processedCount: 0, successfulCount: 0, failedCount: 0, skippedCount: 0,
      });
      await finalizeLeadCampaignCollection({
        savedDoc: findSavedObj, batchId, workspaceId, user, useBounce,
        queue: workerquerycampaign, queueName: CAMPAIGN_IMPORT_QUEUE,
      });
      await assertCurrentChunkSettled(CAMPAIGN_IMPORT_QUEUE, batchId, chunkContext, job.data?.chunkId || null);
      return;
    }

    const result = await fetchSearchDataFromCenteralDataBase({
      filteredParams,
      search_after: usedSearchAfter,
      batchId,
      remainingCount: Math.max(0, totalLeads - totalProcessedLeads)
    });

    const response = result.records;

    if (response.length === 0) {
      await markCurrentChunkCompleted("LeadCampaignSaved", findSavedObj, chunkContext, {
        processedCount: 0,
        successfulCount: 0,
        failedCount: 0,
        skippedCount: 0,
      });

      const chunkTerminal = await shouldUseChunkDrivenCompletion("LeadCampaignSaved", findSavedObj, {
        exhausted: true,
      });
      if (chunkTerminal.complete) {
        await finalizeLeadCampaignCollection({
          savedDoc: findSavedObj,
          batchId,
          workspaceId,
          user,
          useBounce,
          queue: workerquerycampaign,
          queueName: CAMPAIGN_IMPORT_QUEUE,
        });
        await assertCurrentChunkSettled(CAMPAIGN_IMPORT_QUEUE, batchId, chunkContext, job.data?.chunkId || null);
        return;
      }

      const currentDoc = await LeadCampaignSaved.findOne({ batchId });
      const collectedLeads = currentDoc?.totalLeadsAdded || 0;

      if (collectedLeads > 0 && useBounce) {
        logger.info(`All leads collected. Checking for pending validations.`, {
          batchId,
          collectedLeads,
        });

        // Check if there are emails still processing on SuccessAI side
        const pendingEmails = currentDoc?.pendingEmails || [];

        if (pendingEmails.length > 0) {
          logger.info(`Emails still processing. Starting polling.`, {
            batchId,
            pendingEmailsCount: pendingEmails.length,
          });

          // Update status to validating and start polling for pending emails
          await LeadCampaignSaved.findOneAndUpdate(
            { batchId },
            {
              $set: {
                status: 'validating',
                validationStatus: 'polling'
              }
            }
          );

          const pollingJobData = {
            campaignId,
            workspaceId,
            batchId,
            user,
            attemptCount: 1
          };
          await addValidatedJob(
            successAIPollingQueue,
            'successAIPollingQueue',
            'campaignExportValidation',
            pollingJobData,
            {
              delay: getSuccessAIPollDelay(pendingEmails.length),
              ...createJobOptions()
            },
            ['campaignId', 'workspaceId', 'batchId', 'attemptCount'],
            { source: 'workerquerycampaign.noResults.pendingPolling' }
          );
        } else {
          // No pending emails - all validation complete
          await LeadCampaignSaved.findOneAndUpdate(
            { batchId },
            { $set: { status: 'done', validationStatus: 'completed' } }
          );
        }

        await processJobCompletion(LeadCampaignSaved, workerquerycampaign, CAMPAIGN_IMPORT_QUEUE, workspaceId, findSavedObj.search_after);
        await assertCurrentChunkSettled(CAMPAIGN_IMPORT_QUEUE, batchId, chunkContext, job.data?.chunkId || null);
        return;
      }

      await handleNoResults(LeadCampaignSaved, batchId, "No new leads found");
      await processJobCompletion(LeadCampaignSaved, workerquerycampaign, CAMPAIGN_IMPORT_QUEUE, workspaceId);
      await assertCurrentChunkSettled(CAMPAIGN_IMPORT_QUEUE, batchId, chunkContext, job.data?.chunkId || null);
      return;
    }

    const successfulCountBefore = useBounce
      ? (findSavedObj?.totalVerifyLeadsAdded || 0)
      : (findSavedObj?.totalLeadsAdded || 0);

    if (campaignId) {
      await leadService.saveToCampaignProcess({
        workspaceId,
        batchId,
        user,
        response,
        useBounce,
        campaignId: campagin?._id || campaignId,
        campagin,
        checkDuplicates,
        phoneNumber,
        listId
      });
    }

    // Early stop: if useBounce and verified or processed count reached requested, finalize immediately
    if (useBounce) {
      const freshDoc = await LeadCampaignSaved.findOne({ batchId }).lean();
      const verifiedDone = (freshDoc?.totalVerifyLeadsAdded || 0) >= (freshDoc?.totalLeads || 0);
      const processedDone = (freshDoc?.totalLeadsProcessed || 0) >= (freshDoc?.totalLeads || 0);
      if (verifiedDone || processedDone) {
        const successDelta = Math.max(0, (freshDoc?.totalVerifyLeadsAdded || 0) - successfulCountBefore);
        await markCurrentChunkCompleted("LeadCampaignSaved", findSavedObj, chunkContext, {
          processedCount: response.length,
          successfulCount: successDelta,
          failedCount: 0,
          skippedCount: Math.max(0, response.length - successDelta),
        });
        await finalizeLeadCampaignCollection({
          savedDoc: freshDoc,
          batchId,
          workspaceId,
          user,
          useBounce,
          queue: workerquerycampaign,
          queueName: CAMPAIGN_IMPORT_QUEUE,
        });
        await assertCurrentChunkSettled(CAMPAIGN_IMPORT_QUEUE, batchId, chunkContext, job.data?.chunkId || null);
        return;
      }
    }

    if (result.search_after) {
      if (!hasSearchAfterChanged(findSavedObj?.search_after, result.search_after)) {
        const latestSavedObj = await LeadCampaignSaved.findOne({ batchId }).lean();
        const successfulCountAfter = useBounce
          ? (latestSavedObj?.totalVerifyLeadsAdded || 0)
          : (latestSavedObj?.totalLeadsAdded || 0);
        const successfulDelta = Math.max(0, successfulCountAfter - successfulCountBefore);

        await markCurrentChunkCompleted("LeadCampaignSaved", findSavedObj, chunkContext, {
          processedCount: response.length,
          successfulCount: successfulDelta,
          failedCount: 0,
          skippedCount: Math.max(0, response.length - successfulDelta),
        });

        const chunkTerminal = await shouldUseChunkDrivenCompletion("LeadCampaignSaved", latestSavedObj || findSavedObj, {
          exhausted: true,
        });
        if (chunkTerminal.complete) {
          await finalizeLeadCampaignCollection({
            savedDoc: latestSavedObj || findSavedObj,
            batchId,
            workspaceId,
            user,
            useBounce,
            queue: workerquerycampaign,
            queueName: CAMPAIGN_IMPORT_QUEUE,
          });
        }
        await assertCurrentChunkSettled(CAMPAIGN_IMPORT_QUEUE, batchId, chunkContext, job.data?.chunkId || null);
        return;
      }
      await updateSearchAfter(LeadCampaignSaved, batchId, result.search_after);
      await checkAndSwitchToLegacyCursor(LeadCampaignSaved, findSavedObj, result.search_after);
    }

    findSavedObj = await LeadCampaignSaved.findOne({ batchId }).lean();
    const successfulCountAfter = useBounce
      ? (findSavedObj?.totalVerifyLeadsAdded || 0)
      : (findSavedObj?.totalLeadsAdded || 0);
    const successfulDelta = Math.max(0, successfulCountAfter - successfulCountBefore);

    await markCurrentChunkCompleted("LeadCampaignSaved", findSavedObj, chunkContext, {
      processedCount: response.length,
      successfulCount: successfulDelta,
      failedCount: 0,
      skippedCount: Math.max(0, response.length - successfulDelta),
    });

    totalProcessedLeads = findSavedObj?.totalLeadsProcessed || findSavedObj?.totalLeadsAdded || 0;
    totalLeads = findSavedObj?.totalLeads || 0;

    const chunkDrivenCompletion = await shouldUseChunkDrivenCompletion("LeadCampaignSaved", findSavedObj);

    if (chunkDrivenCompletion.complete || (!chunkDrivenCompletion.enabled && await checkCompletion(LeadCampaignSaved, batchId, totalProcessedLeads, totalLeads, useBounce))) {
      logger.info('All leads have been collected. Starting validation process.', {
        batchId,
        totalProcessedLeads,
        totalLeads,
      });

      await finalizeLeadCampaignCollection({
        savedDoc: findSavedObj,
        batchId,
        workspaceId,
        user,
        useBounce,
        queue: workerquerycampaign,
        queueName: CAMPAIGN_IMPORT_QUEUE,
      });
      await assertCurrentChunkSettled(CAMPAIGN_IMPORT_QUEUE, batchId, chunkContext, job.data?.chunkId || null);
      return;
    }

    if (result.records.length > 0 && findSavedObj?.search_after) {
      const { chunk: nextChunk, payload: nextWorkerQueryCampaignJobData, complete: dispatchComplete } = await prepareNextChunkDispatch({
        parentModel: 'LeadCampaignSaved',
        parentDoc: findSavedObj,
        queueName: CAMPAIGN_IMPORT_QUEUE,
        currentChunk: chunkContext?.currentChunk,
        requestedCount: totalLeads,
        searchAfter: findSavedObj.search_after,
        queryHash: effectiveQueryHash,
      });

      if (dispatchComplete) {
        await finalizeLeadCampaignCollection({
          savedDoc: findSavedObj,
          batchId,
          workspaceId,
          user,
          useBounce,
          queue: workerquerycampaign,
          queueName: CAMPAIGN_IMPORT_QUEUE,
        });
        await assertCurrentChunkSettled(CAMPAIGN_IMPORT_QUEUE, batchId, chunkContext, job.data?.chunkId || null);
        return;
      }

      try {
        await addValidatedJob(
          workerquerycampaign,
          CAMPAIGN_IMPORT_QUEUE,
          CAMPAIGN_IMPORT_QUEUE,
          nextWorkerQueryCampaignJobData,
          createJobOptions(),
          ['batchId'],
          { source: 'workerquerycampaign.pagination' }
        );
      } catch (enqueueError) {
        await rollbackPreparedChunkDispatch({
          parentModel: 'LeadCampaignSaved',
          parentId: findSavedObj._id,
          previousActiveChunkId: chunkContext?.currentChunkId,
          chunkId: nextChunk?._id,
        });
        throw enqueueError;
      }
    }

    logJobSuccess('workerquerycampaign', batchId, job);
    await assertCurrentChunkSettled(CAMPAIGN_IMPORT_QUEUE, batchId, chunkContext, job.data?.chunkId || null);

  } catch (error) {
    workerError = error;
    if (findSavedObj) {
      await markCurrentChunkFailed("LeadCampaignSaved", findSavedObj, chunkContext, error);
    }
    const errorResult = await handleWorkerError(error, batchId, CAMPAIGN_IMPORT_QUEUE, LeadCampaignSaved, job);
    if (errorResult?.isFinalAttempt && findSavedObj?.workspaceId) {
      await processJobCompletion(LeadCampaignSaved, workerquerycampaign, CAMPAIGN_IMPORT_QUEUE, findSavedObj.workspaceId);
    }
    throw error;
  } finally {
    if (!workerError) {
      await assertCurrentChunkSettled(CAMPAIGN_IMPORT_QUEUE, batchId, chunkContext, job.data?.chunkId || null);
    }
  }
}), {
  ...redisConfig,
  concurrency: WORKER_CONFIG.CONCURRENCY[CAMPAIGN_IMPORT_QUEUE]
});

const workercompanyLookupQueue = new Worker(COMPANY_EXPORT_QUEUE, wrapWorkerHandler(COMPANY_EXPORT_QUEUE, async (job, span) => {
  const { batchId, companySavedId } = job.data;
  let findSavedObj = null;
  let chunkContext = null;

  try {
    if (job.attemptsMade > 1) {
      logger.info(`Retry attempt for workercompanyquery`, {
        batchId,
        attempt: job.attemptsMade,
        maxAttempts: job.opts.attempts,
      });
    }

    validateJobData(job.data, ['batchId']);

    if (companySavedId) {
      findSavedObj = await validateAndGetSavedObjectById(CompanySaved, companySavedId);
    }
    if (!findSavedObj) {
      findSavedObj = await validateAndGetSavedObjectByBatch(CompanySaved, batchId);
    }
    if (!findSavedObj) {
      logger.error('[workercompanyquery] Unable to resolve CompanySaved parent for queued job', {
        batchId,
        companySavedId,
        jobId: job.id,
        chunkId: job.data?.chunkId || null,
      });
      if (job.data?.chunkId) {
        throw new Error(`CompanySaved parent not found for batch ${batchId}`);
      }
      return;
    }

    chunkContext = await getChunkContext(findSavedObj, COMPANY_EXPORT_QUEUE, job.data);
    await markCurrentChunkStarted(chunkContext, job.attemptsMade);

    const {
      filteredParams,
      workspaceId,
      user,
      listId,
      listStatus,
      queryHash,
      search_after
    } = hydrateSavedCompanyJobData(findSavedObj, job.data);

    // Add span attributes
    span?.setAttribute("listId", listId);

    const currentIndexEpoch = process.env.INDEX_EPOCH || null;
    await resetSearchAfterIfEpochMismatch(CompanySaved, findSavedObj, currentIndexEpoch);

    const existingSearchAfterValue = await getExistingSearchAfter(CompanySaved, workspaceId, queryHash);
    const executionContext = getChunkExecutionContext({
      hydratedSearchAfter: search_after,
      hydratedQueryHash: queryHash,
      existingSearchAfterValue,
      savedDoc: findSavedObj,
      chunkContext,
    });
    const effectiveQueryHash = executionContext.queryHash;
    const usedSearchAfter = executionContext.usedSearchAfter;
    span?.setAttribute("queryHash", effectiveQueryHash);

    const trimmedSearchAfter = Array.isArray(usedSearchAfter) && usedSearchAfter.length === 3
      ? usedSearchAfter.slice(1)
      : usedSearchAfter;

    const result = await fetchCompanyDataFromCenteralDataBase({
      filteredParams,
      search_after: trimmedSearchAfter,
      batchId
    });
    
    if (!result.records || result.records.length === 0) {
      await markCurrentChunkCompleted("CompanySaved", findSavedObj, chunkContext, {
        processedCount: 0,
        successfulCount: 0,
        failedCount: 0,
        skippedCount: 0,
      });

      const chunkTerminal = await shouldUseChunkDrivenCompletion("CompanySaved", findSavedObj, {
        exhausted: true,
      });
      if (chunkTerminal.complete) {
        await finalizeCompanyCollection({
          savedDoc: findSavedObj,
          batchId,
          workspaceId,
          queue: workercompanyquery,
          queueName: COMPANY_EXPORT_QUEUE,
        });
        return;
      }

      await handleNoResults(CompanySaved, batchId, "done");
      await processJobCompletion(CompanySaved, workercompanyquery, COMPANY_EXPORT_QUEUE, workspaceId);
      return;
    }
    
    // Save the results
    const successfulCountBefore = findSavedObj?.totalCompaniesAdded || 0;

    await leadService.saveCompanyToCsv({
      workspaceId,
      batchId,
      user,
      response: result.records,
      csvId: findSavedObj?._id,
      listId,
      listStatus,
      queryHash: effectiveQueryHash
    });

    if (result.search_after) {
      if (!hasSearchAfterChanged(findSavedObj?.search_after, result.search_after)) {
        const latestSavedObj = await CompanySaved.findOne({ batchId }).lean();
        const successfulCountAfter = latestSavedObj?.totalCompaniesAdded || 0;
        const successfulDelta = Math.max(0, successfulCountAfter - successfulCountBefore);

        await markCurrentChunkCompleted("CompanySaved", findSavedObj, chunkContext, {
          processedCount: result.records.length,
          successfulCount: successfulDelta,
          failedCount: 0,
          skippedCount: Math.max(0, result.records.length - successfulDelta),
        });
        const chunkTerminal = await shouldUseChunkDrivenCompletion("CompanySaved", latestSavedObj || findSavedObj, {
          exhausted: true,
        });
        if (chunkTerminal.complete) {
          await finalizeCompanyCollection({
            savedDoc: latestSavedObj || findSavedObj,
            batchId,
            workspaceId,
            queue: workercompanyquery,
            queueName: COMPANY_EXPORT_QUEUE,
          });
        }
        return;
      }

      await updateSearchAfter(CompanySaved, batchId, result.search_after);
      await checkAndSwitchToLegacyCursor(CompanySaved, findSavedObj, result.search_after);
    } else {
      const latestSavedObj = await CompanySaved.findOne({ batchId }).lean();
      const successfulCountAfter = latestSavedObj?.totalCompaniesAdded || 0;
      const successfulDelta = Math.max(0, successfulCountAfter - successfulCountBefore);

      await markCurrentChunkCompleted("CompanySaved", latestSavedObj || findSavedObj, chunkContext, {
        processedCount: result.records.length,
        successfulCount: successfulDelta,
        failedCount: 0,
        skippedCount: Math.max(0, result.records.length - successfulDelta),
      });

      const chunkTerminal = await shouldUseChunkDrivenCompletion("CompanySaved", latestSavedObj || findSavedObj, {
        exhausted: true,
      });
      if (chunkTerminal.complete) {
        await finalizeCompanyCollection({
          savedDoc: latestSavedObj || findSavedObj,
          batchId,
          workspaceId,
          queue: workercompanyquery,
          queueName: COMPANY_EXPORT_QUEUE,
        });
        return;
      }

      await handleNoResults(CompanySaved, batchId, "done");
      await processJobCompletion(CompanySaved, workercompanyquery, COMPANY_EXPORT_QUEUE, workspaceId);
      return;
    }

    const updatedSavedObj = await CompanySaved.findOne({ batchId }).lean();
    const successfulCountAfter = updatedSavedObj?.totalCompaniesAdded || 0;
    const successfulDelta = Math.max(0, successfulCountAfter - successfulCountBefore);

    await markCurrentChunkCompleted("CompanySaved", updatedSavedObj, chunkContext, {
      processedCount: result.records.length,
      successfulCount: successfulDelta,
      failedCount: 0,
      skippedCount: Math.max(0, result.records.length - successfulDelta),
    });

    const totalProcessedCompanies = updatedSavedObj?.totalCompaniesProcessed || updatedSavedObj?.totalCompaniesAdded || 0;
    const totalCompanies = updatedSavedObj?.totalCompanies || 0;

    const chunkDrivenCompletion = await shouldUseChunkDrivenCompletion("CompanySaved", updatedSavedObj);

    if (chunkDrivenCompletion.complete || (!chunkDrivenCompletion.enabled && await checkCompletion(CompanySaved, batchId, totalProcessedCompanies, totalCompanies))) {
      await finalizeCompanyCollection({
        savedDoc: updatedSavedObj,
        batchId,
        workspaceId,
        queue: workercompanyquery,
        queueName: COMPANY_EXPORT_QUEUE,
      });
      return;
    }
    
    if (result.records.length > 0 && updatedSavedObj?.search_after) {
      const { chunk: nextChunk, payload: nextWorkerCompanyJobData, complete: dispatchComplete } = await prepareNextChunkDispatch({
        parentModel: 'CompanySaved',
        parentDoc: updatedSavedObj,
        queueName: COMPANY_EXPORT_QUEUE,
        currentChunk: chunkContext?.currentChunk,
        requestedCount: totalCompanies,
        searchAfter: updatedSavedObj.search_after,
        queryHash: effectiveQueryHash,
      });

      if (dispatchComplete) {
        await finalizeCompanyCollection({
          savedDoc: updatedSavedObj,
          batchId,
          workspaceId,
          queue: workercompanyquery,
          queueName: COMPANY_EXPORT_QUEUE,
        });
        await assertCurrentChunkSettled(COMPANY_EXPORT_QUEUE, batchId, chunkContext, job.data?.chunkId || null);
        return;
      }

      try {
        await addValidatedJob(
          workercompanyquery,
          COMPANY_EXPORT_QUEUE,
          COMPANY_EXPORT_QUEUE,
          nextWorkerCompanyJobData,
          createJobOptions(),
          ['batchId'],
          { source: 'workercompanyquery.pagination' }
        );
      } catch (enqueueError) {
        await rollbackPreparedChunkDispatch({
          parentModel: 'CompanySaved',
          parentId: updatedSavedObj._id,
          previousActiveChunkId: chunkContext?.currentChunkId,
          chunkId: nextChunk?._id,
        });
        throw enqueueError;
      }
    }

    logJobSuccess('workercompanyquery', batchId, job);

  } catch (error) {
    if (findSavedObj) {
      await markCurrentChunkFailed("CompanySaved", findSavedObj, chunkContext, error);
    }
    const errorResult = await handleWorkerError(error, batchId, COMPANY_EXPORT_QUEUE, CompanySaved, job);
    if (errorResult?.isFinalAttempt && findSavedObj?.workspaceId) {
      await processJobCompletion(CompanySaved, workercompanyquery, COMPANY_EXPORT_QUEUE, findSavedObj.workspaceId);
    }
    throw error;
  }
}), {
  ...redisConfig,
  concurrency: CONCURRENCY.workerCompanyQuery
});


const workerlistenrichment = new Worker('listenrichment', async job => {
  const { filterLead, workspaceId, usersId, listId, verified } = job.data;
  const responseDB = await fetchLeadByIdAndEmail(filterLead?.data?.email);
  const filteredLead = filterLeadDataPhone(responseDB);
  if (!filteredLead.email) {
    return
  } 
  const leadsCount = 1;
  await deductLeadCredit(null, workspaceId, leadsCount)

  await BatchCsvData.findOneAndUpdate(
    {
      list: listId,
      'data.email': filteredLead.email
    },
    {
      $set: {
        'data.name': filteredLead.name,
        'data.first_name': filteredLead.first_name,
        'data.last_name': filteredLead.last_name,
        'data.email_status': filteredLead.email_status,
        'data.phone_numbers': filteredLead.phone_numbers,
        'data.title': filteredLead.title,
        'data.location': filteredLead.location,
        'data.country': filteredLead.country,
        'data.city': filteredLead.city,
        'data.state': filteredLead.state,
        'data.company': filteredLead.company,
        'data.industry': filteredLead.industry,
        'data.company_location': filteredLead.company_location,
        'data.profile_pic': filteredLead.profile_pic,
        'data.linkedin_url': filteredLead.linkedin_url
      }
    },
    {
      new: true
    }
  );

  if (verified) {
    const bouncerLookupJobData = {
      filteredLead, listId, verified, workspaceId
    };
    await addValidatedJob(
      addToCampaignVerificationLookupQueue,
      'addToCampaignVerificationLookupQueue',
      'useBouncerLookUpJob',
      bouncerLookupJobData,
      createJobOptions(),
      ['filteredLead', 'workspaceId'],
      { source: 'listenrichment.verified' }
    );
  }

}, {
  ...redisConfig,
  concurrency: CONCURRENCY.listEnrichment
});

// Regular lead export validation handler - handles only non-campaign batches
async function handleLeadExportValidation(job) {
  const { batchId, workspaceId, user, attemptCount = 1 } = job.data;

  // Get current document to access pendingEmails - LeadSaved only
  const currentDoc = await LeadSaved.findOne({ batchId });
  if (!currentDoc) {
    return;
  }

  // Check if there are pending emails to process
  if (!currentDoc.pendingEmails || currentDoc.pendingEmails.length === 0) {
    return;
  }

  const pendingEntries = normalizePendingEntries(currentDoc.pendingEmails);
  const pendingEmails = pendingEntries.map((entry) => entry.email);
  if (pendingEmails.length === 0) {
    await LeadSaved.findOneAndUpdate(
      { batchId },
      { $set: { pendingEmails: [] } }
    );
    return;
  }

  const reoonTaskId = getPendingTaskId(pendingEntries);

  // Send ONLY pending emails for validation check
  const validationResult = await leadService.checkEmailStatusFromSuccessAI(pendingEmails, {
    taskId: reoonTaskId,
    taskName: `Lead-${String(batchId || '').slice(-12)}`,
  });

  // Update validation status for ALL newly validated emails
  if (validationResult.validated.length > 0) {

    let deliverableCount = 0;

    // Handle regular BatchCsvData - update ALL validated emails
    for (const result of validationResult.validated) {
      await BatchCsvData.findOneAndUpdate(
        { batchId, "data.email": result.email },
        {
          $set: {
            "data.validation_status": result.status.toUpperCase(),
            "data.email_status": result.status.toUpperCase(),
            verifyAt: new Date()
          }
        }
      );

      // Count only deliverable leads
      if (result.status.toLowerCase() === 'deliverable') {
        deliverableCount++;
      }
    }

  }

  const stillPendingSet = new Set((validationResult.pending || []).map(normalizeEmail).filter(Boolean));
  const updatedPendingEntries = pendingEntries
    .filter((entry) => stillPendingSet.has(entry.email))
    .map((entry) => ({
      ...entry,
      ...mergePendingEntriesWithTaskId([entry], validationResult)[0],
    }));

  await LeadSaved.findOneAndUpdate(
    { batchId },
    {
      $set: {
        pendingEmails: updatedPendingEntries,
      }
    }
  );

  if (validationResult.pending.length > 0) {
    if (attemptCount >= SUCCESSAI_POLL_MAX_ATTEMPTS) {
      await markValidationTimedOut(
        LeadSaved,
        { batchId },
        updatedPendingEntries,
        attemptCount
      );
      return;
    }
    const pollingJobData = {
      batchId,
      workspaceId,
      user,
      attemptCount: attemptCount + 1
    };
    await addValidatedJob(
      successAIPollingQueue,
      'successAIPollingQueue',
      'leadExportValidation',
      pollingJobData,
      {
      delay: getSuccessAIPollDelay(validationResult.pending.length),
      ...createJobOptions()
      },
      ['batchId', 'workspaceId', 'attemptCount'],
      { source: 'handleLeadExportValidation.retry' }
    );
  } else {
    // Update status to done when polling completes
    await LeadSaved.findOneAndUpdate(
      { batchId },
      {
        $set: {
          status: 'done',
          validationStatus: 'completed'
        }
      }
    );
  }
}

// Campaign-level polling handler
async function handleCampaignPolling(job) {
  const { campaignId, workspaceId, batchId, user, attemptCount = 1 } = job.data;
  
  
  // 🔍 Get the specific batch for polling
  const specificBatch = await LeadCampaignSaved.findOne({
    batchId,
    workspaceId,
    pendingEmails: { $exists: true, $not: { $size: 0 } }
  });
  
  if (!specificBatch || specificBatch.pendingEmails.length === 0) {
    return; // All done!
  }

  const pendingEntries = normalizePendingEntries(specificBatch.pendingEmails);
  if (pendingEntries.length === 0) {
    await LeadCampaignSaved.findOneAndUpdate(
      { batchId },
      { $set: { pendingEmails: [] } }
    );
    return;
  }

  // Get pending emails from this specific batch
  const allPendingEmails = [];
  const batchEmailMap = new Map(); // Track which emails belong to which batch
  const reoonTaskId = getPendingTaskId(pendingEntries);

  for (const pendingEmail of pendingEntries) {
    allPendingEmails.push(pendingEmail.email);
    batchEmailMap.set(pendingEmail.email, {
      batchId: specificBatch.batchId,
      leadData: pendingEmail.leadData
    });
  }
  
  // 🚀 ONE API call for ALL pending emails
  const validationResult = await leadService.checkEmailStatusFromSuccessAI(allPendingEmails, {
    taskId: reoonTaskId,
    taskName: `Campaign-${String(batchId || '').slice(-12)}`,
  });

  // Process validated emails
  if (validationResult.validated.length > 0) {
    await leadService.processValidatedCampaignEmails(validationResult.validated, batchEmailMap, campaignId);
  }
  
  // Update this specific batch to remove processed emails
  await leadService.updateAllBatchesPendingEmails(
    [{ ...specificBatch.toObject(), pendingEmails: pendingEntries }],
    validationResult.pending,
    validationResult.reoonTaskId
  );


  // Continue polling if still have pending emails
  if (validationResult.pending.length > 0) {
    if (attemptCount >= SUCCESSAI_POLL_MAX_ATTEMPTS) {
      await markValidationTimedOut(
        LeadCampaignSaved,
        { batchId },
        mergePendingEntriesWithTaskId(
          pendingEntries.filter((entry) => (validationResult.pending || []).map(normalizeEmail).filter(Boolean).includes(entry.email)),
          validationResult
        ),
        attemptCount
      );
      return;
    }
    const pollingJobData = {
      campaignId,
      workspaceId,
      batchId,
      user,
      attemptCount: attemptCount + 1
    };
    await addValidatedJob(
      successAIPollingQueue,
      'successAIPollingQueue',
      'campaignExportValidation',
      pollingJobData,
      {
      delay: getSuccessAIPollDelay(validationResult.pending.length),
      ...createJobOptions()
      },
      ['campaignId', 'workspaceId', 'batchId', 'attemptCount'],
      { source: 'handleCampaignPolling.retry' }
    );
  } else {    
    // Update status to done when polling completes
    await LeadCampaignSaved.findOneAndUpdate(
      { batchId }, 
      { 
        $set: { 
          status: 'done',
          validationStatus: 'completed'
        } 
      }
    );
  }
}

// Individual email polling validation handler
async function handlePollValidation(job) {
  const { leadSavedId, workspaceId, campaignId, user, attemptCount = 1 } = job.data;


  // Get current document - check both LeadSaved and LeadCampaignSaved
  let currentDoc;
  let isCampaign = false;
  
  if (campaignId) {
    currentDoc = await LeadCampaignSaved.findById(leadSavedId);
    isCampaign = true;
    if (!currentDoc) {
      return;
    }
  } else {
    currentDoc = await LeadSaved.findById(leadSavedId);
    if (!currentDoc) {
      return;
    }
  }

  // Check if there are pending emails to process
  if (!currentDoc.pendingEmails || currentDoc.pendingEmails.length === 0) {
    return;
  }

  const pendingEntries = normalizePendingEntries(currentDoc.pendingEmails);
  if (pendingEntries.length === 0) {
    if (isCampaign) {
      await LeadCampaignSaved.findByIdAndUpdate(leadSavedId, { $set: { pendingEmails: [] } });
    } else {
      await LeadSaved.findByIdAndUpdate(leadSavedId, { $set: { pendingEmails: [] } });
    }
    return;
  }

  // Get emails to validate from the current document's pendingEmails
  const emailsToValidate = pendingEntries.map(pe => pe.email);
  const reoonTaskId = getPendingTaskId(pendingEntries);

  // Send emails for validation check
  const validationResult = await leadService.checkEmailStatusFromSuccessAI(emailsToValidate, {
    taskId: reoonTaskId,
    taskName: `Polling-${String(leadSavedId || '').slice(-10)}`,
  });

  // Process validated emails individually
  if (validationResult.validated.length > 0) {

    for (const result of validationResult.validated) {
      // Find the pending email data
      const pendingEmailData = pendingEntries.find(pe => pe.email === normalizeEmail(result.email));
      if (pendingEmailData) {
        if (isCampaign) {
          // Process campaign leads - route to processCampaignQueue
          const jobData = {
            ...pendingEmailData.jobData,
            apolloData: pendingEmailData.apolloData,
            bounceStatus: result.status.toLowerCase(),
            phoneNumber: pendingEmailData.phoneNumber
          };
          
          await processCampaignQueue.add('processCampaignQueueJob', jobData, createJobOptions());
        } else {
          // Process CSV/list leads through storeData
          await leadService.storeData(
            pendingEmailData.apolloData,
            user,
            null, // requestId - not used in this context
            currentDoc._id, // Use the document ID
            result.status.toLowerCase(), // bounceStatus
            true, // useBounce
            pendingEmailData.jobData?.name,
            workspaceId,
            pendingEmailData.phoneNumber
          );
        }
      }
    }
  }

  // Update pending emails array by removing validated emails
  const stillPendingSet = new Set((validationResult.pending || []).map(normalizeEmail).filter(Boolean));
  const stillPendingEmails = emailsToValidate.filter(email => stillPendingSet.has(email));
  const updatedPendingEntries = pendingEntries
    .filter((entry) => stillPendingSet.has(entry.email))
    .map((entry) => ({
      ...entry,
      ...mergePendingEntriesWithTaskId([entry], validationResult)[0],
    }));

  // Update the database to remove validated emails from pendingEmails array
  const updateData = {
    $set: {
      pendingEmails: updatedPendingEntries,
      ...(stillPendingEmails.length === 0 ? { status: 'done', validationStatus: 'completed' } : {})
    }
  };

  if (isCampaign) {
    await LeadCampaignSaved.findByIdAndUpdate(leadSavedId, updateData);
  } else {
    await LeadSaved.findByIdAndUpdate(leadSavedId, updateData);
  }


  if (stillPendingEmails.length === 0) {
    return;
  }

  if (attemptCount >= SUCCESSAI_POLL_MAX_ATTEMPTS) {
    const Model = isCampaign ? LeadCampaignSaved : LeadSaved;
    await markValidationTimedOut(
      Model,
      { _id: leadSavedId },
      updatedPendingEntries,
      attemptCount
    );
  } else {
    // Continue polling with remaining pending emails
    const pollingJobData = {
      leadSavedId,
      workspaceId,
      campaignId,
      user,
      attemptCount: attemptCount + 1
    };
    await addValidatedJob(
      successAIPollingQueue,
      'successAIPollingQueue',
      'pollValidation',
      pollingJobData,
      {
      delay: getSuccessAIPollDelay(stillPendingEmails.length),
      ...createJobOptions()
      },
      ['leadSavedId', 'workspaceId', 'attemptCount'],
      { source: 'handlePollValidation.retry' }
    );
  }
}

// SuccessAI polling worker - optimized to send only pending emails
const successAIPollingWorker = new Worker('successAIPollingQueue', async job => {
  try {
    // Handle campaign-level polling
    if (job.name === 'campaignExportValidation') {
      return await handleCampaignPolling(job);
    }
    
    // Handle regular lead export validation
    if (job.name === 'leadExportValidation') {
      return await handleLeadExportValidation(job);
    }
    
    // Handle individual email polling validation
    if (job.name === 'pollValidation') {
      return await handlePollValidation(job);
    }

    // This code should not be reached - all polling jobs should be handled above
    console.error(`Unknown polling job type: ${job.name}`);

  } catch (error) {
    console.error(`Error in SuccessAI polling:`, error);
    throw error;
  }
}, {
  ...redisConfig,
  concurrency: CONCURRENCY.successAIPollingQueue
});

export {};

