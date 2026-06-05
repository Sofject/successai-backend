import mongoose from "mongoose";
import mongoosePaginate from "mongoose-paginate";

const companySaved = new mongoose.Schema(
  {
    data: { type: Array, required: true },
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
    name: { type: String, required: true },
    companySavedUrl: { type: String },
    dataLength: { type: Number },
    emptyCompany: { type: Number, default: 0 },
    batchId: { type: String },
    filteredParams: { type: String },
    user: { type: String },
    status: { type: String },
    search_after: { type: [String], default: [] },
    isOpen: { type: Boolean, default: false },
    companyIds: { type: Array },
    totalCompanies: { type: Number },
    totalCompaniesAdded: { type: Number, default: 0 },
    totalCompaniesProcessed: { type: Number, default: 0 },
    chunkModeEnabled: { type: Boolean, default: false },
    chunkStatsVersion: { type: Number, default: 0 },
    activeChunkId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "BulkJobChunk",
      default: null,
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
    listStatus: { type: Boolean, default: false },
    migrated: { type: Boolean, default: false },
    batchDataCount: { type: Number, default: 0 },
    query: { type: mongoose.Schema.Types.Mixed, default: {} },
    queryHash: { type: String },
    indexEpoch: { type: String, default: null },
    legacySearchAfter: { type: [String], default: [] },
    newLeadsPhase: { type: Boolean, default: false },
    targetListIds: {
    type: [mongoose.Schema.Types.ObjectId],
    ref: "List",
    default: []
},

  },
  { timestamps: true }
);

// Add indexes
companySaved.index({ workspaceId: 1 });
companySaved.index({ batchId: 1 });
companySaved.index({ status: 1, updatedAt: 1 });
companySaved.index({ status: 1, createdAt: 1 });
companySaved.index({ workspaceId: 1, status: 1 });
companySaved.index(
  { updatedAt: 1, totalCompaniesAdded: 1, totalCompanies: 1 },
  { partialFilterExpression: { status: "inprogress" } }
);


companySaved.plugin(mongoosePaginate);

const CompanySaved = mongoose.model("CompanySaved", companySaved, "companies_saved");

export default CompanySaved;
