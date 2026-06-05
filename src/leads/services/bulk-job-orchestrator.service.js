import mongoose from "mongoose";
import LeadSaved from "../models/leads.saved.model.js";
import LeadCampaignSaved from "../models/leads.saved.campaign.model.js";
import CompanySaved from "../models/company-saved.js";
import BulkJobChunk from "../models/bulk-job-chunk.model.js";
import {
  CAMPAIGN_IMPORT_QUEUE,
  COMPANY_EXPORT_QUEUE,
  LEAD_EXPORT_QUEUE,
} from "../../workers/leadQueueNames.js";

const PARENT_MODEL_MAP = {
  LeadSaved,
  LeadCampaignSaved,
  CompanySaved,
};

function asBool(value, fallback = false) {
  if (value == null) return fallback;
  return String(value).toLowerCase() === "true";
}

export function getBulkChunkFlags() {
  return {
    enabled: asBool(process.env.BULK_JOB_CHUNKS_ENABLED, false),
    leadExport: asBool(process.env.BULK_JOB_CHUNKS_LEAD_EXPORT, false),
    listImport: asBool(process.env.BULK_JOB_CHUNKS_LIST_IMPORT, false),
    campaignImport: asBool(process.env.BULK_JOB_CHUNKS_CAMPAIGN_IMPORT, false),
    companyExport: asBool(process.env.BULK_JOB_CHUNKS_COMPANY_EXPORT, false),
  };
}

export function isChunkModeEnabledForJobType(jobType) {
  const flags = getBulkChunkFlags();
  if (!flags.enabled) return false;

  switch (jobType) {
    case "lead_export":
      return flags.leadExport;
    case "list_import":
      return flags.listImport;
    case "campaign_import":
      return flags.campaignImport;
    case "company_export":
      return flags.companyExport;
    default:
      return false;
  }
}

function getParentModel(parentModel) {
  const normalizedParentModel =
    typeof parentModel === "string"
      ? parentModel
      : parentModel?.modelName || parentModel?.constructor?.modelName || null;

  const Model = PARENT_MODEL_MAP[normalizedParentModel];
  if (!Model) {
    throw new Error(`Unsupported parentModel "${parentModel}" for bulk job chunk orchestration`);
  }
  return Model;
}

function getChunkJobTypeForParentDoc(parentModel, parentDoc) {
  if (!parentDoc) return null;
  if (parentModel === "LeadCampaignSaved") return "campaign_import";
  if (parentModel === "CompanySaved") return "company_export";
  if (parentModel === "LeadSaved") return parentDoc?.listStatus ? "list_import" : "lead_export";
  return null;
}

function getDefaultStageForChunkType(chunkType, jobType) {
  switch (chunkType) {
    case "validation_batch":
      return "validating";
    case "finalization":
      return "finalizing";
    case "search_page":
    default:
      return jobType === "campaign_import" || jobType === "list_import" ? "saving" : "searching";
  }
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

function buildLeadChunkContext(parentDoc) {
  return {
    filteredParams: safeJsonParse(parentDoc?.filteredParams) || {},
    user: safeJsonParse(parentDoc?.userDetails) || safeJsonParse(parentDoc?.user) || null,
    useBounce: typeof parentDoc?.useBounce === "boolean" ? parentDoc.useBounce : false,
    phoneNumber: typeof parentDoc?.phoneNumber === "boolean" ? parentDoc.phoneNumber : false,
    campagin: safeJsonParse(parentDoc?.campaignDetails) || null,
    checkDuplicates: typeof parentDoc?.checkDuplicates === "boolean" ? parentDoc.checkDuplicates : false,
    listId: parentDoc?.list || null,
    listStatus: typeof parentDoc?.listStatus === "boolean" ? parentDoc.listStatus : false,
  };
}

function buildCompanyChunkContext(parentDoc) {
  return {
    filteredParams: safeJsonParse(parentDoc?.filteredParams) || {},
    user: safeJsonParse(parentDoc?.user) || null,
    listId: parentDoc?.list || null,
    listStatus: typeof parentDoc?.listStatus === "boolean" ? parentDoc.listStatus : false,
    allListIds: Array.isArray(parentDoc?.targetListIds) ? parentDoc.targetListIds : [],
  };
}

export function buildChunkQueuePayload({ queueName, parentDoc, searchAfter = [], queryHash = null, chunkId = null }) {
  switch (queueName) {
    case CAMPAIGN_IMPORT_QUEUE:
      return {
        workspaceId: parentDoc?.workspaceId,
        batchId: parentDoc?.batchId,
        leadCampaignSavedId: parentDoc?._id,
        campaignId: parentDoc?.campaign,
        queryHash,
        search_after: searchAfter,
        ...(chunkId ? { chunkId } : {}),
      };
    case LEAD_EXPORT_QUEUE:
      return {
        workspaceId: parentDoc?.workspaceId,
        batchId: parentDoc?.batchId,
        leadSavedId: parentDoc?._id,
        ...buildLeadChunkContext(parentDoc),
        queryHash,
        search_after: searchAfter,
        ...(chunkId ? { chunkId } : {}),
      };
    case COMPANY_EXPORT_QUEUE:
      return {
        workspaceId: parentDoc?.workspaceId,
        batchId: parentDoc?.batchId,
        companySavedId: parentDoc?._id,
        ...buildCompanyChunkContext(parentDoc),
        queryHash,
        search_after: searchAfter,
        ...(chunkId ? { chunkId } : {}),
      };
    default:
      throw new Error(`Unsupported queueName "${queueName}" for chunk payload construction`);
  }
}

export function buildChunkIdempotencyKey({
  parentModel,
  parentId,
  chunkIndex,
  chunkType = "search_page",
  searchAfter = [],
}) {
  const cursor = Array.isArray(searchAfter) && searchAfter.length > 0
    ? JSON.stringify(searchAfter)
    : "initial";
  return `${parentModel}:${parentId}:${chunkType}:${chunkIndex}:${cursor}`;
}

export async function createBulkJobChunk({
  parentModel,
  parentId,
  batchId,
  workspaceId,
  jobType,
  queueName,
  chunkIndex,
  chunkType = "search_page",
  searchAfter = [],
  queryHash = null,
  requestedCount = 0,
  expectedChunkSize = 0,
  stage = null,
}) {
  const idempotencyKey = buildChunkIdempotencyKey({
    parentModel,
    parentId,
    chunkIndex,
    chunkType,
    searchAfter,
  });

  return BulkJobChunk.findOneAndUpdate(
    { idempotencyKey },
    {
      $setOnInsert: {
        parentModel,
        parentId,
        batchId,
        workspaceId,
        jobType,
        queueName,
        chunkType,
        chunkIndex,
        idempotencyKey,
        searchAfter,
        queryHash,
        requestedCount,
        expectedChunkSize,
        status: "pending",
        stage: stage || getDefaultStageForChunkType(chunkType, jobType),
      },
    },
    {
      new: true,
      upsert: true,
    }
  );
}

export async function markChunkInProgress(chunkId, attemptsMade = 0) {
  return BulkJobChunk.findOneAndUpdate(
    {
      _id: chunkId,
      status: { $in: ["pending", "inprogress"] },
    },
    {
      $set: {
        status: "inprogress",
        startedAt: new Date(),
        errorMessage: null,
        workerFailure: false,
      },
      $max: {
        attemptsMade,
      },
    },
    { new: true }
  );
}

export async function cancelChunk(chunkId, errorMessage = "Chunk cancelled before execution") {
  return BulkJobChunk.findByIdAndUpdate(
    chunkId,
    {
      $set: {
        status: "cancelled",
        completedAt: new Date(),
        errorMessage,
        workerFailure: false,
      },
    },
    { new: true }
  );
}

export async function markChunkDone(chunkId, counts = {}) {
  return BulkJobChunk.findByIdAndUpdate(
    chunkId,
    {
      $set: {
        status: "done",
        completedAt: new Date(),
        errorMessage: null,
        workerFailure: false,
        processedCount: counts.processedCount || 0,
        successfulCount: counts.successfulCount || 0,
        failedCount: counts.failedCount || 0,
        skippedCount: counts.skippedCount || 0,
      },
    },
    { new: true }
  );
}

export async function markChunkError(chunkId, error, counts = {}) {
  return BulkJobChunk.findOneAndUpdate(
    {
      _id: chunkId,
      status: { $in: ["pending", "inprogress"] },
    },
    {
      $set: {
        status: "error",
        completedAt: new Date(),
        errorMessage: error?.message || String(error),
        workerFailure: true,
        processedCount: counts.processedCount || 0,
        successfulCount: counts.successfulCount || 0,
        failedCount: counts.failedCount || 0,
        skippedCount: counts.skippedCount || 0,
      },
    },
    { new: true }
  );
}

export async function recomputeParentProgress(parentModel, parentId) {
  const Model = getParentModel(parentModel);

  const [parentDoc, chunkStats] = await Promise.all([
    Model.findById(parentId),
    BulkJobChunk.aggregate([
      {
        $match: {
          parentModel,
          parentId: parentDocId(parentId),
        },
      },
      {
        $group: {
          _id: null,
          totalChunks: { $sum: 1 },
          completedChunks: {
            $sum: {
              $cond: [{ $eq: ["$status", "done"] }, 1, 0],
            },
          },
          erroredChunks: {
            $sum: {
              $cond: [{ $eq: ["$status", "error"] }, 1, 0],
            },
          },
          processedCount: { $sum: "$processedCount" },
          successfulCount: { $sum: "$successfulCount" },
          skippedCount: { $sum: "$skippedCount" },
          failedCount: { $sum: "$failedCount" },
        },
      },
    ]),
  ]);

  if (!parentDoc) return null;

  const stats = chunkStats[0] || {
    totalChunks: 0,
    completedChunks: 0,
    erroredChunks: 0,
    processedCount: 0,
    successfulCount: 0,
    skippedCount: 0,
    failedCount: 0,
  };

  const parentUpdate = {};

  if (parentModel === "LeadSaved") {
    parentUpdate.totalLeadsProcessed = stats.processedCount;
  } else if (parentModel === "LeadCampaignSaved") {
    parentUpdate.totalLeadsProcessed = stats.processedCount;
  } else if (parentModel === "CompanySaved") {
    parentUpdate.totalCompaniesProcessed = stats.processedCount;
  }

  await Model.findByIdAndUpdate(parentId, { $set: parentUpdate });

  return {
    ...stats,
    parentUpdate,
  };
}

export async function summarizeParentChunks(parentModel, parentId) {
  const parentObjectId = parentDocId(parentId);

  const [statsAgg, activeChunk, pendingChunk, latestErroredChunk] = await Promise.all([
    BulkJobChunk.aggregate([
      {
        $match: {
          parentModel,
          parentId: parentObjectId,
        },
      },
      {
        $group: {
          _id: null,
          totalChunks: { $sum: 1 },
          completedChunks: {
            $sum: { $cond: [{ $eq: ["$status", "done"] }, 1, 0] },
          },
          erroredChunks: {
            $sum: { $cond: [{ $eq: ["$status", "error"] }, 1, 0] },
          },
          finalizationChunks: {
            $sum: { $cond: [{ $eq: ["$chunkType", "finalization"] }, 1, 0] },
          },
          completedFinalizationChunks: {
            $sum: {
              $cond: [
                {
                  $and: [
                    { $eq: ["$chunkType", "finalization"] },
                    { $eq: ["$status", "done"] },
                  ],
                },
                1,
                0,
              ],
            },
          },
          pendingChunks: {
            $sum: { $cond: [{ $eq: ["$status", "pending"] }, 1, 0] },
          },
          inprogressChunks: {
            $sum: { $cond: [{ $eq: ["$status", "inprogress"] }, 1, 0] },
          },
          processedCount: { $sum: "$processedCount" },
          successfulCount: { $sum: "$successfulCount" },
          skippedCount: { $sum: "$skippedCount" },
          failedCount: { $sum: "$failedCount" },
        },
      },
    ]),
    BulkJobChunk.findOne({
      parentModel,
      parentId: parentObjectId,
      status: "inprogress",
    })
      .sort({ updatedAt: -1, chunkIndex: 1 })
      .lean(),
    BulkJobChunk.findOne({
      parentModel,
      parentId: parentObjectId,
      status: "pending",
    })
      .sort({ chunkIndex: 1, createdAt: 1 })
      .lean(),
    BulkJobChunk.findOne({
      parentModel,
      parentId: parentObjectId,
      status: "error",
    })
      .sort({ updatedAt: -1, chunkIndex: -1 })
      .lean(),
  ]);

  const stats = statsAgg[0] || {
    totalChunks: 0,
    completedChunks: 0,
    erroredChunks: 0,
    finalizationChunks: 0,
    completedFinalizationChunks: 0,
    pendingChunks: 0,
    inprogressChunks: 0,
    processedCount: 0,
    successfulCount: 0,
    skippedCount: 0,
    failedCount: 0,
  };

  return {
    ...stats,
    activeChunk,
    pendingChunk,
    latestErroredChunk,
    hasFinalizationChunk:
      stats.finalizationChunks > 0 ||
      activeChunk?.chunkType === "finalization" ||
      pendingChunk?.chunkType === "finalization",
    activeStage: activeChunk?.stage || null,
    pendingStage: pendingChunk?.stage || null,
    hasActiveChunks: stats.inprogressChunks > 0,
    hasPendingChunks: stats.pendingChunks > 0,
  };
}

function getParentRequestedCount(parentModel, parentDoc) {
  if (!parentDoc) return 0;
  if (parentModel === "CompanySaved") return parentDoc?.totalCompanies || 0;
  return parentDoc?.totalLeads || 0;
}

function getParentSuccessfulCount(parentModel, parentDoc) {
  if (!parentDoc) return 0;
  if (parentModel === "CompanySaved") return parentDoc?.totalCompaniesAdded || 0;
  return parentDoc?.totalLeadsAdded || 0;
}

function getParentProcessedCount(parentModel, parentDoc, summary) {
  if (summary?.processedCount != null) return summary.processedCount;
  if (!parentDoc) return 0;
  if (parentModel === "CompanySaved") return parentDoc?.totalCompaniesProcessed || 0;
  return parentDoc?.totalLeadsProcessed || 0;
}

export async function resolveChunkDrivenCollectionCompletion({
  parentModel,
  parentDoc,
  exhausted = false,
}) {
  const jobType = getChunkJobTypeForParentDoc(parentModel, parentDoc);
  if (!jobType || !isChunkModeEnabledForJobType(jobType) || !parentDoc?._id) {
    return {
      enabled: false,
      complete: false,
      failed: false,
      summary: null,
    };
  }

  const summary = await summarizeParentChunks(parentModel, parentDoc._id);
  const hasOutstandingChunks = summary.hasActiveChunks || summary.hasPendingChunks;
  const requestedCount = getParentRequestedCount(parentModel, parentDoc);
  const processedCount = getParentProcessedCount(parentModel, parentDoc, summary);

  const chunkCoveredCount = (summary.successfulCount || 0) + (summary.skippedCount || 0) + (summary.failedCount || 0);
  const parentCoveredCount = (parentDoc?.totalLeadsAdded || 0) + (parentDoc?.skipLeads || 0);
  const effectivelyCovered = requestedCount > 0 &&
    (processedCount >= requestedCount || chunkCoveredCount >= requestedCount || parentCoveredCount >= requestedCount);

  const allChunksSettled = !hasOutstandingChunks && summary.totalChunks > 0 &&
    (summary.completedChunks + (summary.erroredChunks || 0)) >= summary.totalChunks;

  const complete = !hasOutstandingChunks && (exhausted || effectivelyCovered || (allChunksSettled && summary.hasFinalizationChunk));
  const failed = !hasOutstandingChunks && summary.erroredChunks > 0 && !complete;

  if (complete || failed) {
    const Model = getParentModel(parentModel);
    const updateFields = { activeChunkId: null };
    if (complete && !["done", "validating"].includes(parentDoc?.status)) {
      updateFields.status = "done";
    }
    await Model.findByIdAndUpdate(parentDoc._id, {
      $set: updateFields,
    });
  }

  return {
    enabled: true,
    complete,
    failed,
    summary,
    requestedCount,
    processedCount,
  };
}

export async function prepareNextChunkDispatch({
  parentModel,
  parentDoc,
  queueName,
  currentChunk,
  requestedCount,
  searchAfter = [],
  queryHash = null,
}) {
  const jobType = getChunkJobTypeForParentDoc(parentModel, parentDoc);
  if (!jobType || !isChunkModeEnabledForJobType(jobType)) {
    return {
      chunk: null,
      payload: buildChunkQueuePayload({
        queueName,
        parentDoc,
        searchAfter,
        queryHash,
        chunkId: null,
      }),
    };
  }

  const Model = getParentModel(parentModel);
  const freshParent = await Model.findById(parentDoc._id).lean();
  const successfulCount = getParentSuccessfulCount(parentModel, freshParent || parentDoc);
  const effectiveRequestedCount = getParentRequestedCount(parentModel, freshParent || parentDoc);
  if (effectiveRequestedCount > 0 && successfulCount >= effectiveRequestedCount) {
    return { chunk: null, payload: null, complete: true };
  }

  let nextChunkIndex = typeof currentChunk?.chunkIndex === "number"
    ? currentChunk.chunkIndex + 1
    : 0;

  if (typeof currentChunk?.chunkIndex !== "number") {
    const lastChunk = await BulkJobChunk.findOne({
      parentModel,
      parentId: parentDocId(parentDoc._id),
    })
      .sort({ chunkIndex: -1 })
      .select("chunkIndex")
      .lean();

    nextChunkIndex = typeof lastChunk?.chunkIndex === "number"
      ? lastChunk.chunkIndex + 1
      : 0;
  }

  const nextChunk = await createBulkJobChunk({
    parentModel,
    parentId: parentDoc._id,
    batchId: parentDoc.batchId,
    workspaceId: parentDoc.workspaceId,
    jobType,
    queueName,
    chunkIndex: nextChunkIndex,
    chunkType: "search_page",
    searchAfter,
    queryHash,
    requestedCount,
    expectedChunkSize: requestedCount,
  });

  if (!nextChunk) {
    return {
      chunk: null,
      payload: buildChunkQueuePayload({
        queueName,
        parentDoc,
        searchAfter,
        queryHash,
        chunkId: null,
      }),
    };
  }

  await Model.findByIdAndUpdate(parentDoc._id, {
    $set: {
      chunkModeEnabled: true,
      chunkStatsVersion: 1,
      activeChunkId: nextChunk._id,
    },
  });

  return {
    chunk: nextChunk,
    payload: buildChunkQueuePayload({
      queueName,
      parentDoc,
      searchAfter,
      queryHash,
      chunkId: nextChunk._id,
    }),
  };
}

export async function beginFinalizationChunk({
  parentModel,
  parentDoc,
  queueName,
}) {
  const jobType = getChunkJobTypeForParentDoc(parentModel, parentDoc);
  if (!jobType || !isChunkModeEnabledForJobType(jobType) || !parentDoc?._id) {
    return null;
  }

  const Model = getParentModel(parentModel);
  const existingChunk = await BulkJobChunk.findOne({
    parentModel,
    parentId: parentDocId(parentDoc._id),
    chunkType: "finalization",
    status: { $in: ["pending", "inprogress"] },
  })
    .sort({ chunkIndex: -1, createdAt: -1 })
    .lean();

  if (existingChunk) {
    const finalizationChunk = await markChunkInProgress(existingChunk._id);
    await Model.findByIdAndUpdate(parentDoc._id, {
      $set: {
        chunkModeEnabled: true,
        chunkStatsVersion: 1,
        batchCreationComplete: true,
        activeChunkId: existingChunk._id,
      },
    });
    await recomputeParentProgress(parentModel, parentDoc._id);
    return finalizationChunk || existingChunk;
  }

  const lastChunk = await BulkJobChunk.findOne({
    parentModel,
    parentId: parentDocId(parentDoc._id),
  })
    .sort({ chunkIndex: -1 })
    .select("chunkIndex")
    .lean();

  const nextChunkIndex = typeof lastChunk?.chunkIndex === "number"
    ? lastChunk.chunkIndex + 1
    : 0;

  const finalizationChunk = await createBulkJobChunk({
    parentModel,
    parentId: parentDoc._id,
    batchId: parentDoc.batchId,
    workspaceId: parentDoc.workspaceId,
    jobType,
    queueName,
    chunkIndex: nextChunkIndex,
    chunkType: "finalization",
    searchAfter: [],
    queryHash: parentDoc?.queryHash || null,
    requestedCount: getParentRequestedCount(parentModel, parentDoc),
    expectedChunkSize: 0,
    stage: "finalizing",
  });

  await Model.findByIdAndUpdate(parentDoc._id, {
    $set: {
      chunkModeEnabled: true,
      chunkStatsVersion: 1,
      batchCreationComplete: true,
      activeChunkId: finalizationChunk._id,
    },
  });

  const startedFinalizationChunk = await markChunkInProgress(finalizationChunk._id);
  await recomputeParentProgress(parentModel, parentDoc._id);
  return startedFinalizationChunk || finalizationChunk;
}

export async function completeFinalizationChunk({
  parentModel,
  parentId,
  chunkId,
  counts = {},
}) {
  if (!chunkId) return null;
  const Model = getParentModel(parentModel);
  await markChunkDone(chunkId, counts);
  await Model.findByIdAndUpdate(parentId, {
    $set: {
      activeChunkId: null,
      batchCreationComplete: true,
    },
  });
  return recomputeParentProgress(parentModel, parentId);
}

export async function failFinalizationChunk({
  parentModel,
  parentId,
  chunkId,
  error,
  counts = {},
}) {
  if (!chunkId) return null;
  const Model = getParentModel(parentModel);
  await markChunkError(chunkId, error, counts);
  await Model.findByIdAndUpdate(parentId, {
    $set: {
      status: "error",
      activeChunkId: null,
      batchCreationComplete: true,
      errorMessage: error?.message || String(error),
    },
  });
  return recomputeParentProgress(parentModel, parentId);
}

export async function rollbackPreparedChunkDispatch({
  parentModel,
  parentId,
  previousActiveChunkId = null,
  chunkId = null,
}) {
  if (!chunkId) return;

  const Model = getParentModel(parentModel);
  await cancelChunk(chunkId, "Chunk cancelled because queue enqueue failed");
  await Model.findByIdAndUpdate(parentId, {
    $set: {
      activeChunkId: previousActiveChunkId || null,
    },
  });
  await recomputeParentProgress(parentModel, parentId);
}

function parentDocId(id) {
  if (id instanceof mongoose.Types.ObjectId) return id;
  if (typeof id === "string" && mongoose.Types.ObjectId.isValid(id)) {
    return new mongoose.Types.ObjectId(id);
  }
  return id;
}
