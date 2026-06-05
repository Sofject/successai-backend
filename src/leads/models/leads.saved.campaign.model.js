import mongoose from 'mongoose';
import mongoosePaginate from "mongoose-paginate";

const leadCampaignSaved = new mongoose.Schema(
  {
    data: {
      type: Array,
      required: true,
    },
    user: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
    },
    workspaceId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'WorkSpace',
      required: true,
    },
    name: {
      type: String,
      required: true,
    },
    campaign : {
        type: mongoose.Schema.Types.ObjectId,
        ref: "Campaign",
        required: true,
    },
    batchId : {
      type: String,
    },
    userDetails: {
      type: String,
    },
    filteredParams: {
      type: String,
    },
    batchCreated:{
    type: Date,
    },
    campaignDetails:{
      type: String,
    },
    useBounce: {
      type: Boolean,
      default: false,
    },
    batchDuplicates: {
      type:Number,
    },
    batchQuantity: {
      type:Number,
    },
    batchStatus: {
      type : String,
    },
    status : {
      type : String,
    },
    validationStatus: {
      type: String,
    },
    leadIds: {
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
    phoneNumber: {
      type: Boolean,
      default: false,
    },
    list: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "List",
      required: [true, 'List ID is required'],
      index: true
    },
    checkDuplicates: {
      type: Boolean,
      default: false,
    },
    batchDataCount: {
      type: Number,
      default: 0,
    },
    processedEmails: {
      type: [String],
      default: []
    },
    query: {
      type: mongoose.Schema.Types.Mixed,
      default: {},
    },
    queryHash: {
      type: String,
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
    totalVerifyLeadsAdded: {
      type: Number,
      default: 0,
    },
    search_after: {
      type: [String],
      default: []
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
  },
  {
    timestamps: true,
  }
);

leadCampaignSaved.index({ workspaceId: 1 });
leadCampaignSaved.index({ user: 1 });
leadCampaignSaved.index({ batchId: 1 });
leadCampaignSaved.index({ batchIds: 1 });
leadCampaignSaved.index({ campaign: 1, _id: -1 });
leadCampaignSaved.index({ workspaceId: 1, status: 1 });
leadCampaignSaved.index({ leadIds: 1 });
leadCampaignSaved.index({ status: 1, useBounce: 1, updatedAt: 1 }, { partialFilterExpression: { status: { $in: ["inprogress", "validating"] } } });

leadCampaignSaved.plugin(mongoosePaginate);

const LeadCampaignSaved = mongoose.model(
  'LeadCampaignSaved',
  leadCampaignSaved,
  'lead_Campaign_Saved',
);

export default LeadCampaignSaved;
