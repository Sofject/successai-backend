import mongoose from "mongoose";
import mongoosePaginate from "mongoose-paginate";
import { LEADFINDER_QUEUE_NAMES } from "../../workers/leadQueueNames.js";

const bulkJobChunkSchema = new mongoose.Schema(
  {
    parentModel: {
      type: String,
      enum: ["LeadSaved", "LeadCampaignSaved", "CompanySaved"],
      required: true,
    },
    parentId: {
      type: mongoose.Schema.Types.ObjectId,
      required: true,
      index: true,
    },
    batchId: {
      type: String,
      required: true,
      index: true,
    },
    workspaceId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "WorkSpace",
      required: true,
      index: true,
    },
    jobType: {
      type: String,
      enum: ["lead_export", "list_import", "campaign_import", "company_export"],
      required: true,
      index: true,
    },
    queueName: {
      type: String,
      enum: LEADFINDER_QUEUE_NAMES,
      required: true,
    },
    chunkType: {
      type: String,
      enum: ["search_page", "validation_batch", "finalization"],
      default: "search_page",
      index: true,
    },
    chunkIndex: {
      type: Number,
      required: true,
    },
    idempotencyKey: {
      type: String,
      required: true,
      unique: true,
      index: true,
    },
    searchAfter: {
      type: [mongoose.Schema.Types.Mixed],
      default: [],
    },
    queryHash: {
      type: String,
      index: true,
    },
    requestedCount: {
      type: Number,
      default: 0,
    },
    expectedChunkSize: {
      type: Number,
      default: 0,
    },
    status: {
      type: String,
      enum: ["pending", "inprogress", "done", "error", "cancelled"],
      default: "pending",
      index: true,
    },
    stage: {
      type: String,
      enum: ["searching", "saving", "validating", "finalizing"],
      default: "searching",
      index: true,
    },
    attemptsMade: {
      type: Number,
      default: 0,
    },
    errorMessage: {
      type: String,
      default: null,
    },
    workerFailure: {
      type: Boolean,
      default: false,
    },
    processedCount: {
      type: Number,
      default: 0,
    },
    successfulCount: {
      type: Number,
      default: 0,
    },
    failedCount: {
      type: Number,
      default: 0,
    },
    skippedCount: {
      type: Number,
      default: 0,
    },
    startedAt: {
      type: Date,
      default: null,
    },
    completedAt: {
      type: Date,
      default: null,
    },
  },
  {
    timestamps: true,
  }
);

bulkJobChunkSchema.index({ parentModel: 1, parentId: 1, chunkIndex: 1 }, { unique: true });
bulkJobChunkSchema.index({ workspaceId: 1, status: 1, updatedAt: 1 });
bulkJobChunkSchema.index({ batchId: 1, status: 1, chunkIndex: 1 });
bulkJobChunkSchema.index({ jobType: 1, status: 1, updatedAt: 1 });

bulkJobChunkSchema.plugin(mongoosePaginate);

const BulkJobChunk = mongoose.model("BulkJobChunk", bulkJobChunkSchema, "bulk_job_chunks");

export default BulkJobChunk;
