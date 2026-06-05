import mongoose from "mongoose";
import mongoosePaginate from "mongoose-paginate";

const leadSaved = new mongoose.Schema(
  {
    data: {
      type: Array,
      required: true,
    },
    user: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true,
    },
    workspaceId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "WorkSpace",
      required: true,
    },
    list: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "List",
      required: [true, 'List ID is required'],
      index: true
    },
    name: {
      type: String,
      required: true,
    },
    leadSavedUrl: {
      type: String,
    },
    dataLength: {
      type: Number,
    },
    emptyLead: {
      type: Number,
      default: 0,
    },
    batchId: {
      type: String,
    },
    filteredParams: {
      type: String,
    },
    user: {
      type: String,
    },
    status: {
      type: String,
      enum: ['pending', 'inprogress', 'waiting', 'validating', 'done'],
      default: 'inprogress'
    },
    validationStatus: {
      type: String,
      default: null,
    },
    search_after: {
      type: [String], // This allows storing an array of strings
      default: []
    },
    isOpen: {
      type: Boolean,
      default: false,
    },
    useBounce: {
      type: Boolean,
      default: false,
    },
    leadIds: {
      type: Array,
    },
    skipLeads: {
      type: Number,
    },
    requestIds: {
      type: Array,
    },
    batchIds: {
      type: Array,
    },
    emailBatches: {
      type: Array,
    },
    totalLeads: {
      type: Number,
    },
    totalLeadsAdded: {
      type: Number,
      default: 0,
    },
    totalLeadsProcessed: {
      type: Number,
      default: 0,
    },
    chunkModeEnabled: {
      type: Boolean,
      default: false,
    },
    chunkStatsVersion: {
      type: Number,
      default: 0,
    },
    activeChunkId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "BulkJobChunk",
      default: null,
    },
    phoneNumber: {
      type: Boolean,
      default: false,
    },
    listStatus: {
      type: Boolean,
      default: false,
    },
    migrated: {
      type: Boolean,
      default: false,
    },
    batchDataCount: {
      type: Number,
      default: 0,
    },
    leadCreditDeducted: {
      type: Boolean,
      default: false,
    },
    verifiedCreditDeducted: {
      type: Boolean,
      default: false,
    },
    query: {
      type: mongoose.Schema.Types.Mixed,
      default: {},
    },
    queryHash: {
      type: String,
    },
    indexEpoch: {
      type: String,
      default: null,
    },
    legacySearchAfter: {
      type: [String],
      default: [],
    },
    newLeadsPhase: {
      type: Boolean,
      default: false,
    },
    totalBatchesExpected: {
      type: Number,
      default: 0,
    },
        source: {
      type: String,
      default: "Manual", // fallback if not provided
    },
    totalBatchesCreated: {
      type: Number,
      default: 0,
    },
    totalBatchesCompleted: {
      type: Number,
      default: 0,
    },
    batchCreationComplete: {
      type: Boolean,
      default: false,
    },
    completedBatchIds: {
      type: Array,
      default: [],
    },
    pendingEmails: {
      type: Array,
      default: [],
    },
    workerRetryAttempts: {
      type: Number,
      default: 0,
    },
    errorMessage: {
      type: String,
    },
    workerFailure: {
      type: Boolean,
      default: false,
    },
    skipQuickValidation: {
      type: Boolean,
      default: false,
    },
    targetListIds: {
      type: [mongoose.Schema.Types.ObjectId],
      ref: "List",
      default: []
    },
  },
  {
    timestamps: true,
  }
);

leadSaved.index({ batchId: 1 });
leadSaved.index({ batchIds: 1 });
leadSaved.index({ workspaceId: 1 });
leadSaved.index({ workspaceId: 1, queryHash: 1, status: 1, updatedAt: -1 });
leadSaved.index({ status: 1, updatedAt: 1 });
leadSaved.index( { status: 1, useBounce: 1, updatedAt: 1 }, { partialFilterExpression: { status: { $in: ["inprogress", "validating"] } } });
leadSaved.index({ updatedAt: 1, totalLeadsAdded: 1, totalLeads: 1 }, { partialFilterExpression: { status: "inprogress" } });

leadSaved.plugin(mongoosePaginate);


const LeadSaved = mongoose.model("LeadSaved", leadSaved, "leads_saved");

export default LeadSaved;
