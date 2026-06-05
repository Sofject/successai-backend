import Sentry, { logger, setTag } from '../common/utils/sentry.js';
import {
  buildChunkQueuePayload,
  cancelChunk,
  createBulkJobChunk,
  isChunkModeEnabledForJobType,
  recomputeParentProgress,
} from '../leads/services/bulk-job-orchestrator.service.js';
import BulkJobChunk from '../leads/models/bulk-job-chunk.model.js';
import {
  CAMPAIGN_IMPORT_QUEUE,
  COMPANY_EXPORT_QUEUE,
  LEAD_EXPORT_QUEUE,
} from './leadQueueNames.js';

const WORKER_RETRY_ATTEMPTS = Number(process.env.WORKER_JOB_ATTEMPTS || 3);
const WORKER_BACKOFF_TYPE = process.env.WORKER_JOB_BACKOFF_TYPE || 'fixed';
const WORKER_BACKOFF_DELAY = Number(process.env.WORKER_JOB_BACKOFF_DELAY_MS || 0);
const MAX_ACTIVE_LEAD_EXPORTS_PER_WORKSPACE = Number(
  process.env.LEADFINDER_MAX_ACTIVE_EXPORTS_PER_WORKSPACE || 1
);
const MAX_ACTIVE_LEAD_LIST_IMPORTS_PER_WORKSPACE = Number(
  process.env.LEADFINDER_MAX_ACTIVE_LIST_IMPORTS_PER_WORKSPACE || 1
);
const MAX_ACTIVE_LEAD_CAMPAIGN_IMPORTS_PER_WORKSPACE = Number(
  process.env.LEADFINDER_MAX_ACTIVE_CAMPAIGN_IMPORTS_PER_WORKSPACE || 1
);
const STRANDED_EXPORT_REQUEUE_MS = Number(
  process.env.LEADFINDER_STRANDED_EXPORT_REQUEUE_MS || 30000
);
const STRANDED_CAMPAIGN_IMPORT_MS = Number(
  process.env.LEADFINDER_STRANDED_CAMPAIGN_IMPORT_MS || 30000
);

export const WORKER_CONFIG = {
  DELAY_FOR_SMALL_QUERIES: 4000,
  MAX_QUERY_KEYS: 8,
  CONCURRENCY: {
    [LEAD_EXPORT_QUEUE]: Number(process.env.WORKER_CONCURRENCY_WORKERQUERY || 15),
    [CAMPAIGN_IMPORT_QUEUE]: Number(process.env.WORKER_CONCURRENCY_WORKERQUERYCAMPAIGN || 9)
  },
  RETRY_ATTEMPTS: WORKER_RETRY_ATTEMPTS,
  QUEUE_OPTIONS: {
    removeOnComplete: {
      age: 3600,
      count: 10,
    },
    removeOnFail: {
      age: 24 * 3600,
    },
  },
  WORKER_RETRY_CONFIG: {
    MAX_WORKER_RETRIES: 3,
    RETRY_DELAY_MS: 5000,
    BACKOFF_TYPE: WORKER_BACKOFF_TYPE,
    BACKOFF_DELAY: WORKER_BACKOFF_DELAY,
  }
};

export const KEYS_TO_IGNORE = ['all_results', 'startFrom', 'per_page', 'start', 'end'];

export async function resetSearchAfterIfEpochMismatch(Model, findSavedObj, currentEpoch) {
  if (!currentEpoch) return;
  if (findSavedObj.indexEpoch === currentEpoch) return;

  // Look for cursor from a previous download with same queryHash
  let legacyCursor = [];
  if (findSavedObj.queryHash) {
    const prevDoc = await Model.findOne({
      workspaceId: findSavedObj.workspaceId,
      queryHash: findSavedObj.queryHash,
      batchId: { $ne: findSavedObj.batchId },
      search_after: { $exists: true, $ne: null, $not: { $size: 0 } }
    }).sort({ createdAt: -1 }).select('search_after').lean();

    legacyCursor = prevDoc?.search_after || [];
  }

  const update = {
    search_after: [],
    indexEpoch: currentEpoch,
    legacySearchAfter: legacyCursor,
    newLeadsPhase: legacyCursor.length > 0,
  };

  await Model.updateOne({ batchId: findSavedObj.batchId }, { $set: update });
  Object.assign(findSavedObj, update);

  logger.info('search_after reset for epoch change', {
    batchId: findSavedObj.batchId,
    previousEpoch: findSavedObj.indexEpoch ?? 'none',
    currentEpoch,
    hasLegacyCursor: legacyCursor.length > 0,
  });
}

export async function checkAndSwitchToLegacyCursor(Model, findSavedObj, lastSearchAfter) {
  if (!findSavedObj.newLeadsPhase) return false;
  if (!findSavedObj.legacySearchAfter?.length) return false;

  const currentQScore = parseFloat(lastSearchAfter?.[0]);
  const legacyQScore = parseFloat(findSavedObj.legacySearchAfter[0]);

  if (isNaN(currentQScore) || currentQScore <= legacyQScore) {
    const update = {
      search_after: findSavedObj.legacySearchAfter,
      legacySearchAfter: [],
      newLeadsPhase: false,
    };
    await Model.updateOne({ batchId: findSavedObj.batchId }, { $set: update });
    Object.assign(findSavedObj, update);
    logger.info('Switched to legacy cursor after new-leads phase', {
      batchId: findSavedObj.batchId,
    });
    return true;
  }
  return false;
}

export async function getExistingSearchAfter(Model, workspaceId, queryHash) {
  if (!queryHash) return null;
  
  try {
    const existing = await Model.findOne({
      workspaceId,
      queryHash,
      search_after: {
        $exists: true,
        $ne: null,
        $not: { $size: 0 }
      }
    })
    .sort({ createdAt: -1 })
    .select("search_after")
    .lean();
    
    return existing?.search_after || null;
  } catch (error) {
    logger.error('Error fetching existing search_after', {
      error: error.message,
      workspaceId,
      queryHash,
    });
    Sentry.captureException(error, {
      tags: { function: 'getExistingSearchAfter' },
    });
    return null;
  }
}

export async function validateAndGetSavedObjectByBatch(Model, batchId) {
  try {
    const findSavedObj = await Model.findOne({ batchId }).lean();
    
    if (!findSavedObj) {
      return null;
    }
    
    if (findSavedObj.status === 'done') {
      return null;
    }
    
    return findSavedObj;
  } catch (error) {
    logger.error('Error validating saved object for batchId', {
      batchId,
      error: error.message,
    });
    Sentry.captureException(error, {
      tags: { function: 'validateAndGetSavedObjectByBatch', batchId },
    });
    return null;
  }
}

export async function validateAndGetSavedObjectById(Model, leadSavedId) {
  try {
    const findSavedObj = await Model.findOne({ _id: leadSavedId }).lean();
    
    if (!findSavedObj) {
      return null;
    }
    
    if (findSavedObj.status === 'done') {
      return null;
    }
    
    return findSavedObj;
  } catch (error) {
    logger.error('Error validating saved object for leadSavedId', {
      leadSavedId,
      error: error.message,
    });
    Sentry.captureException(error, {
      tags: { function: 'validateAndGetSavedObjectById', leadSavedId },
    });
    return null;
  }
}

export async function updateSearchAfter(Model, batchId, searchAfterValue) {
  try {
    const normalizedValue = Array.isArray(searchAfterValue) 
      ? searchAfterValue 
      : [searchAfterValue];
    
    await Model.updateOne(
      { batchId },
      { $set: { search_after: normalizedValue } }
    );
    
    return normalizedValue;
  } catch (error) {
    logger.error('Error updating search_after for batchId', {
      batchId,
      error: error.message,
    });
    Sentry.captureException(error, {
      tags: { function: 'updateSearchAfter', batchId },
    });
    throw error;
  }
}

export async function checkCompletion(Model, batchId, totalProcessed, totalLeads, useBounce = false) {
  try {
    if (totalProcessed >= totalLeads) {
      const status = "done";
      await Model.findOneAndUpdate(
        { batchId },
        { $set: { status } }
      );
      return true;
    }
    return false;
  } catch (error) {
    logger.error('Error checking completion for batchId', {
      batchId,
      error: error.message,
    });
    Sentry.captureException(error, {
      tags: { function: 'checkCompletion', batchId },
    });
    return false;
  }
}

function buildLeadSavedActiveExportQuery(workspaceId) {
  return {
    workspaceId,
    status: "inprogress",
    $or: [
      { listStatus: false },
      { listStatus: { $exists: false } },
      { listStatus: null },
    ],
  };
}

function buildLeadSavedActiveListImportQuery(workspaceId) {
  return {
    workspaceId,
    status: "inprogress",
    listStatus: true,
  };
}

function buildLeadCampaignSavedActiveImportQuery(workspaceId) {
  return {
    workspaceId,
    status: "inprogress",
  };
}

function isLeadSavedListImport(jobDoc) {
  return jobDoc?.listStatus === true;
}

async function getStrandedLeadSavedExportIds(Model, workspaceId) {
  const cutoff = new Date(Date.now() - Math.max(0, STRANDED_EXPORT_REQUEUE_MS));
  const activeExports = await Model.find({
    ...buildLeadSavedActiveExportQuery(workspaceId),
    activeChunkId: { $exists: true, $ne: null },
    updatedAt: { $lte: cutoff },
  })
    .select('_id activeChunkId updatedAt')
    .lean();

  if (!activeExports.length) {
    return [];
  }

  const chunkIds = activeExports
    .map((doc) => doc.activeChunkId)
    .filter(Boolean);

  if (!chunkIds.length) {
    return [];
  }

  const chunks = await BulkJobChunk.find({
    _id: { $in: chunkIds },
    status: 'pending',
    chunkType: 'search_page',
  })
    .select('_id')
    .lean();

  const pendingChunkIds = new Set(chunks.map((chunk) => String(chunk._id)));

  return activeExports
    .filter((doc) => pendingChunkIds.has(String(doc.activeChunkId)))
    .map((doc) => String(doc._id));
}

async function countHealthyLeadSavedActiveExports(Model, workspaceId) {
  const [activeExports, pendingCount, strandedIds] = await Promise.all([
    Model.find(buildLeadSavedActiveExportQuery(workspaceId))
      .select('_id')
      .lean(),
    Model.countDocuments({
      workspaceId,
      status: "pending",
      $or: [
        { listStatus: false },
        { listStatus: { $exists: false } },
        { listStatus: null },
      ],
    }),
    getStrandedLeadSavedExportIds(Model, workspaceId),
  ]);

  const healthyActive = strandedIds.length
    ? activeExports.filter((doc) => !new Set(strandedIds).has(String(doc._id))).length
    : activeExports.length;

  return healthyActive + pendingCount;
}

async function countActiveLeadSavedListImports(Model, workspaceId) {
  const count = await Model.countDocuments({
    workspaceId,
    status: { $in: ["inprogress", "pending"] },
    listStatus: true,
  });
  return count;
}

async function countActiveLeadCampaignImports(Model, workspaceId) {
  const count = await Model.countDocuments({
    workspaceId,
    status: { $in: ["inprogress", "pending"] },
  });
  return count;
}

async function getStrandedLeadCampaignImportIds(Model, workspaceId) {
  const cutoff = new Date(Date.now() - Math.max(0, STRANDED_CAMPAIGN_IMPORT_MS));
  const activeImports = await Model.find({
    ...buildLeadCampaignSavedActiveImportQuery(workspaceId),
    activeChunkId: { $exists: true, $ne: null },
    updatedAt: { $lte: cutoff },
  })
    .select('_id activeChunkId updatedAt')
    .lean();

  if (!activeImports.length) {
    return [];
  }

  const chunkIds = activeImports
    .map((doc) => doc.activeChunkId)
    .filter(Boolean);

  if (!chunkIds.length) {
    return [];
  }

  const chunks = await BulkJobChunk.find({
    _id: { $in: chunkIds },
    status: 'pending',
    chunkType: 'search_page',
  })
    .select('_id')
    .lean();

  const pendingChunkIds = new Set(chunks.map((chunk) => String(chunk._id)));

  return activeImports
    .filter((doc) => pendingChunkIds.has(String(doc.activeChunkId)))
    .map((doc) => String(doc._id));
}

async function failStrandedLeadCampaignImportJobs(Model, workspaceId) {
  const strandedIds = await getStrandedLeadCampaignImportIds(Model, workspaceId);
  if (!strandedIds.length) {
    return 0;
  }

  const strandedJobs = await Model.find({
    _id: { $in: strandedIds },
  })
    .select('_id batchId activeChunkId')
    .lean();

  for (const job of strandedJobs) {
    if (job?.activeChunkId) {
      await cancelChunk(
        job.activeChunkId,
        'Campaign import stranded before first processing. Marked as error to unblock queued jobs.'
      );
    }
  }

  await Model.updateMany(
    { _id: { $in: strandedIds } },
    {
      $set: {
        status: 'error',
        workerFailure: true,
        activeChunkId: null,
        errorMessage:
          'Campaign import became stranded before first processing. Marked as error to unblock queued jobs.',
        updatedAt: new Date(),
      },
    }
  );

  logger.warn('[LeadCampaignSavedRecovery] Marked stranded campaign imports as error', {
    workspaceId,
    batchIds: strandedJobs.map((job) => job.batchId),
    parentIds: strandedIds,
  });

  return strandedIds.length;
}

async function recoverStrandedLeadSavedExportJob(Model, queue, workspaceId) {
  const strandedIds = await getStrandedLeadSavedExportIds(Model, workspaceId);
  if (!strandedIds.length) {
    return null;
  }

  const strandedJob = await Model.findOne({
    _id: { $in: strandedIds },
  }).lean();

  if (!strandedJob?.activeChunkId) {
    return null;
  }

  const activeChunk = await BulkJobChunk.findOne({
    _id: strandedJob.activeChunkId,
    status: 'pending',
    chunkType: 'search_page',
  }).lean();

  if (!activeChunk) {
    return null;
  }

  await queue.add(LEAD_EXPORT_QUEUE, {
    batchId: strandedJob.batchId,
    workspaceId: strandedJob.workspaceId,
    queryHash: activeChunk.queryHash || strandedJob.queryHash,
    ...(Array.isArray(activeChunk.searchAfter) && activeChunk.searchAfter.length
      ? { search_after: activeChunk.searchAfter }
      : {}),
    chunkId: activeChunk._id,
  }, createJobOptions());

  await Model.findByIdAndUpdate(strandedJob._id, {
    $set: {
      updatedAt: new Date(),
    },
  });

  logger.info('[LeadSavedRecovery] Requeued stranded lead export chunk', {
    workspaceId,
    batchId: strandedJob.batchId,
    parentId: strandedJob._id,
    chunkId: activeChunk._id,
  });

  return strandedJob;
}

export async function canStartLeadSavedJobImmediately(Model, workspaceId, jobDoc = {}) {
  if (isLeadSavedListImport(jobDoc)) {
    const activeListImportCount = await countActiveLeadSavedListImports(Model, workspaceId);
    return activeListImportCount < Math.max(1, MAX_ACTIVE_LEAD_LIST_IMPORTS_PER_WORKSPACE);
  }

  const activeExportCount = await countHealthyLeadSavedActiveExports(Model, workspaceId);

  return activeExportCount < Math.max(1, MAX_ACTIVE_LEAD_EXPORTS_PER_WORKSPACE);
}

export async function canStartLeadCampaignImportImmediately(Model, workspaceId) {
  await failStrandedLeadCampaignImportJobs(Model, workspaceId);
  const activeCampaignImportCount = await countActiveLeadCampaignImports(Model, workspaceId);
  return activeCampaignImportCount < Math.max(1, MAX_ACTIVE_LEAD_CAMPAIGN_IMPORTS_PER_WORKSPACE);
}

export async function findAndStartNextPendingJob(Model, workspaceId, queueName) {
  try {
    if (Model?.modelName === "LeadSaved" && queueName === LEAD_EXPORT_QUEUE) {
      const pendingJob = await Model.findOne({
        workspaceId,
        status: "pending",
        filteredParams: { $exists: true }
      })
        .sort({ createdAt: 1 })
        .lean();

      if (!pendingJob) {
        return null;
      }

      const canStart = await canStartLeadSavedJobImmediately(Model, workspaceId, pendingJob);
      if (!canStart) {
        return null;
      }

      return Model.findOneAndUpdate(
        {
          _id: pendingJob._id,
          status: "pending",
        },
        { $set: { status: "inprogress" } },
        {
          new: true,
          lean: true,
        }
      );
    }

    if (Model?.modelName === "LeadCampaignSaved" && queueName === CAMPAIGN_IMPORT_QUEUE) {
      const pendingJob = await Model.findOne({
        workspaceId,
        status: "pending",
        filteredParams: { $exists: true }
      })
        .sort({ createdAt: 1 })
        .lean();

      if (!pendingJob) {
        return null;
      }

      const canStart = await canStartLeadCampaignImportImmediately(Model, workspaceId);
      if (!canStart) {
        return null;
      }

      return Model.findOneAndUpdate(
        {
          _id: pendingJob._id,
          status: "pending",
        },
        { $set: { status: "inprogress" } },
        {
          new: true,
          lean: true,
        }
      );
    }

    // First check if there's already an in-progress job
    const inProgressJob = await Model.findOne({ 
      workspaceId, 
      status: "inprogress" 
    }).lean();
    
    if (inProgressJob) {
      return null;
    }

    // Find the oldest pending job (FCFS)
    const pendingJob = await Model.findOneAndUpdate(
      {
        workspaceId,
        status: "pending",
        filteredParams: { $exists: true }
      },
      { $set: { status: "inprogress" } },
      { 
        sort: { createdAt: 1 }, // FCFS ordering
        new: true,
        lean: true
      }
    );
    
    return pendingJob;
  } catch (error) {
    logger.error('Error finding next pending job for workspaceId', {
      workspaceId,
      queueName,
      error: error.message,
    });
    Sentry.captureException(error, {
      tags: { function: 'findAndStartNextPendingJob', workspaceId, queueName },
    });
    return null;
  }
}

export function shouldApplyDelay(filteredParams) {
  return Object.keys(filteredParams).length <= WORKER_CONFIG.MAX_QUERY_KEYS;
}

export function hasSearchAfterChanged(currentSearchAfter, newSearchAfter) {
  return JSON.stringify(currentSearchAfter) !== JSON.stringify(newSearchAfter);
}

export async function handleNoResults(Model, batchId, message = "No new leads found") {
  try {
    await Model.findOneAndUpdate(
      { batchId },
      { $set: { status: message } }
    );
  } catch (error) {
    logger.error('Error handling no results for batchId', {
      batchId,
      message,
      error: error.message,
    });
    Sentry.captureException(error, {
      tags: { function: 'handleNoResults', batchId },
    });
  }
}

export async function applyQueryDelay(filteredParams) {
  if (shouldApplyDelay(filteredParams)) {
    await new Promise(resolve => setTimeout(resolve, WORKER_CONFIG.DELAY_FOR_SMALL_QUERIES));
  }
}

export function createJobOptions(attempts = WORKER_CONFIG.RETRY_ATTEMPTS) {
  return {
    attempts,
    backoff: {
      type: WORKER_CONFIG.WORKER_RETRY_CONFIG.BACKOFF_TYPE,
      delay: WORKER_CONFIG.WORKER_RETRY_CONFIG.BACKOFF_DELAY
    },
    ...WORKER_CONFIG.QUEUE_OPTIONS
  };
}

export function validateJobData(jobData, requiredFields) {
  const missingFields = requiredFields.filter(field => !jobData.hasOwnProperty(field));

  if (missingFields.length > 0) {
    const error = new Error(`Missing required fields: ${missingFields.join(', ')}`);
    logger.error('Job data validation failed', {
      missingFields,
      error: error.message,
    });
    Sentry.captureException(error, {
      tags: { function: 'validateJobData', missingFields: missingFields.join(',') },
    });
    throw error;
  }

  return true;
}

const ENQUEUE_PAYLOAD_GUARD_ENABLED = process.env.ENQUEUE_PAYLOAD_GUARD_ENABLED !== "false";
const ENQUEUE_PAYLOAD_MAX_BYTES = Number(process.env.ENQUEUE_PAYLOAD_MAX_BYTES || 65536);

function getPayloadSizeBytes(payload) {
  try {
    return Buffer.byteLength(JSON.stringify(payload), "utf8");
  } catch (error) {
    return -1;
  }
}

function extractPrimitivePreview(data, allowedKeys = []) {
  if (!data || typeof data !== "object") return {};

  const preview = {};
  for (const key of allowedKeys) {
    const value = data[key];
    if (value == null) continue;
    if (["string", "number", "boolean"].includes(typeof value)) {
      preview[key] = value;
    }
  }
  return preview;
}

export function validateEnqueuePayload({
  queueName,
  jobName,
  data,
  requiredFields = [],
  context = {},
  maxBytes = ENQUEUE_PAYLOAD_MAX_BYTES
}) {
  if (!ENQUEUE_PAYLOAD_GUARD_ENABLED) {
    return { sizeBytes: getPayloadSizeBytes(data), missingFields: [] };
  }

  const missingFields = requiredFields.filter((field) => !Object.prototype.hasOwnProperty.call(data || {}, field));
  const sizeBytes = getPayloadSizeBytes(data);

  if (missingFields.length > 0) {
    const error = new Error(`Enqueue payload missing required fields: ${missingFields.join(", ")}`);
    logger.error("[QueuePayloadGuard] Missing required fields", {
      queueName,
      jobName,
      missingFields,
      sizeBytes,
      context,
      preview: extractPrimitivePreview(data, ["batchId", "workspaceId", "campaignId", "leadSavedId", "attemptCount"])
    });
    Sentry.captureException(error, {
      tags: {
        function: "validateEnqueuePayload",
        queueName,
        jobName,
        reason: "missing_fields"
      }
    });
    throw error;
  }

  if (sizeBytes < 0 || sizeBytes > maxBytes) {
    const error = new Error(`Enqueue payload too large for ${queueName}/${jobName}: ${sizeBytes} bytes`);
    logger.error("[QueuePayloadGuard] Payload size exceeded", {
      queueName,
      jobName,
      sizeBytes,
      maxBytes,
      context,
      preview: extractPrimitivePreview(data, ["batchId", "workspaceId", "campaignId", "leadSavedId", "attemptCount"])
    });
    Sentry.captureException(error, {
      tags: {
        function: "validateEnqueuePayload",
        queueName,
        jobName,
        reason: "payload_size"
      }
    });
    throw error;
  }

  return { sizeBytes, missingFields: [] };
}

export async function handleWorkerError(error, batchId, queueName, Model = null, job = null) {
  const attemptsMade = job?.attemptsMade || 0;
  const maxAttempts = job?.opts?.attempts || WORKER_CONFIG.RETRY_ATTEMPTS;
  const currentAttemptNumber = attemptsMade + 1;
  const isFinalAttempt = currentAttemptNumber >= maxAttempts;

  logger.error(`Error processing ${queueName}`, {
    batchId,
      queueName,
      attemptsMade,
      currentAttemptNumber,
      maxAttempts,
      isFinalAttempt,
      error: error.message,
    errorType: error.name,
  });

  if (isFinalAttempt) {
    // Set Sentry context for the error
    Sentry.setContext("worker_job_error", {
      batchId,
      queueName,
      attemptsMade,
      currentAttemptNumber,
      maxAttempts,
      isFinalAttempt,
      errorType: error.name,
      errorMessage: error.message,
    });

    // Capture exception with Sentry (replaces Rollbar.error)
    Sentry.captureException(error, {
      tags: {
        queue: queueName,
        batchId,
        final_attempt: "true",
        component: "worker",
      },
    });
  } else {
    logger.info(`Job will be retried`, {
      queueName,
      batchId,
      nextAttempt: attemptsMade + 1,
      maxAttempts,
    });
  }

  const isChunkJob = !!job?.data?.chunkId;

  if (Model && batchId && isFinalAttempt) {
    try {
      if (isChunkJob) {
        await Model.findOneAndUpdate(
          { batchId },
          {
            $set: {
              lastError: error.message,
              lastErrorTimestamp: new Date(),
            },
            $inc: { errorCount: 1 },
          }
        );
      } else {
        await Model.findOneAndUpdate(
          { batchId },
          {
            $set: {
              status: "error",
              lastError: error.message,
              lastErrorTimestamp: new Date(),
            },
            $inc: { errorCount: 1 },
          }
        );
      }
    } catch (dbError) {
      logger.error('Failed to update error status for batchId', {
        batchId,
        queueName,
        error: dbError.message,
      });
      Sentry.captureException(dbError, {
        tags: { queue: queueName, context: "db_update_failed" },
      });
    }
  }

  return {
    attemptsMade,
    currentAttemptNumber,
    maxAttempts,
    isFinalAttempt,
  };
}

export function logJobSuccess(queueName, batchId, job) {
  const attemptsMade = job?.attemptsMade || 0;

  if (attemptsMade > 1) {
    logger.info(`Job succeeded after retry`, {
      queueName,
      batchId,
      attemptsMade,
      retriesNeeded: attemptsMade - 1,
    });
  }
}


export async function processJobCompletion(Model, queue, queueName, workspaceId, currentSearchAfter = null) {
  try {
    if (Model?.modelName === 'LeadSaved' && queueName === LEAD_EXPORT_QUEUE) {
      const recoveredJob = await recoverStrandedLeadSavedExportJob(Model, queue, workspaceId);
      if (recoveredJob) {
        return;
      }
    }

    if (Model?.modelName === 'LeadCampaignSaved' && queueName === CAMPAIGN_IMPORT_QUEUE) {
      await failStrandedLeadCampaignImportJobs(Model, workspaceId);
    }

    // Find and start the next pending job
    const nextJob = await findAndStartNextPendingJob(Model, workspaceId, queueName);

    if (nextJob) {
      const promotedChunk = await safeBootstrapChunkForPromotedJob(Model, queueName, nextJob);

      const lightweightJob = (() => {
        switch (queueName) {
          case CAMPAIGN_IMPORT_QUEUE:
            return buildChunkQueuePayload({
              queueName,
              parentDoc: nextJob,
              queryHash: nextJob.queryHash,
              searchAfter: currentSearchAfter || [],
              chunkId: promotedChunk?._id || null,
            });
          case LEAD_EXPORT_QUEUE:
            return buildChunkQueuePayload({
              queueName,
              parentDoc: nextJob,
              queryHash: nextJob.queryHash,
              searchAfter: currentSearchAfter || [],
              chunkId: promotedChunk?._id || null,
            });
          case COMPANY_EXPORT_QUEUE:
            return buildChunkQueuePayload({
              queueName,
              parentDoc: nextJob,
              queryHash: nextJob.queryHash,
              searchAfter: currentSearchAfter || [],
              chunkId: promotedChunk?._id || null,
            });
          default: {
            // Safe JSON parsing helper
            const safeJsonParse = (value) => {
              if (!value) return value;
              if (typeof value === 'object') return value;
              if (typeof value === 'string') {
                try {
                  return JSON.parse(value);
                } catch (e) {
                  return value;
                }
              }
              return value;
            };

            const parsedJob = {
              ...nextJob,
              campagin: safeJsonParse(nextJob.campaignDetails),
              campaignId: nextJob.campaign,
              user: safeJsonParse(nextJob.userDetails) || safeJsonParse(nextJob.user),
              filteredParams: safeJsonParse(nextJob.filteredParams),
            };

            if (currentSearchAfter) {
              parsedJob.search_after = currentSearchAfter;
            }

            return parsedJob;
          }
        }
      })();

      try {
        await queue.add(queueName, lightweightJob, createJobOptions());
      } catch (enqueueError) {
        await Model.findByIdAndUpdate(nextJob._id, {
          $set: {
            status: 'pending',
            activeChunkId: promotedChunk?._id ? null : (nextJob?.activeChunkId || null),
          },
        });

        if (promotedChunk?._id) {
          await cancelChunk(promotedChunk._id, 'Chunk cancelled because promoted job enqueue failed');
          await recomputeParentProgress(Model.modelName, nextJob._id);
        }

        throw enqueueError;
      }
    }
  } catch (error) {
    logger.error('Error in processJobCompletion', {
      queueName,
      workspaceId,
      error: error.message,
    });
    Sentry.captureException(error, {
      tags: { function: 'processJobCompletion', queueName },
    });
  }
}

function getChunkJobTypeForParent(Model, nextJob) {
  if (Model?.modelName === 'LeadSaved') {
    return nextJob?.listStatus ? 'list_import' : 'lead_export';
  }
  if (Model?.modelName === 'LeadCampaignSaved') {
    return 'campaign_import';
  }
  if (Model?.modelName === 'CompanySaved') {
    return 'company_export';
  }
  return null;
}

function getRequestedCountForParent(nextJob) {
  return nextJob?.totalLeads || nextJob?.totalCompanies || 0;
}

async function bootstrapChunkForPromotedJob(Model, queueName, nextJob) {
  const jobType = getChunkJobTypeForParent(Model, nextJob);

  if (!jobType || !isChunkModeEnabledForJobType(jobType) || nextJob?.activeChunkId) {
    return null;
  }

  const chunk = await createBulkJobChunk({
    parentModel: Model.modelName,
    parentId: nextJob._id,
    batchId: nextJob.batchId,
    workspaceId: nextJob.workspaceId,
    jobType,
    queueName,
    chunkIndex: 0,
    chunkType: 'search_page',
    searchAfter: [],
    queryHash: nextJob.queryHash,
    requestedCount: getRequestedCountForParent(nextJob),
    expectedChunkSize: getRequestedCountForParent(nextJob),
  });

  if (!chunk) return null;

  await Model.findByIdAndUpdate(nextJob._id, {
    $set: {
      chunkModeEnabled: true,
      chunkStatsVersion: 1,
      activeChunkId: chunk._id,
    },
  });

  return chunk;
}

async function safeBootstrapChunkForPromotedJob(Model, queueName, nextJob) {
  try {
    return await bootstrapChunkForPromotedJob(Model, queueName, nextJob);
  } catch (error) {
    logger.error('[BulkChunkBootstrap] Failed to initialize chunk for promoted job', {
      parentModel: Model?.modelName,
      queueName,
      batchId: nextJob?.batchId,
      workspaceId: nextJob?.workspaceId,
      parentId: nextJob?._id,
      error: error.message,
    });

    return null;
  }
}

