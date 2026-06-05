import mongoose from "mongoose";
import mongoosePaginate from "mongoose-paginate-v2";
import { leadfinderDb } from "../common/startup/db.js";


await leadfinderDb.connect();
const CompanyCsvDataSchema = new mongoose.Schema({
  workspaceId: {
    type: String,
    required: true,
    index: true // index for faster queries
  },
  batchId: {
    type: String,
    required: true,
    index: true // index
  },
  createdAt: {
    type: Date,
    default: Date.now,
    index: true // index
  },
  deleted:{
    type: Boolean,
    default: false
  },
  updatedAt: {
    type: Date,
    default: Date.now
  },
  csvId: {
    type: String,
    required: true,
    index: true
  },
  source: {
    type: String,
    index: true,
    default: undefined
  },
  list: {
    type: mongoose.Schema.Types.ObjectId,
    ref: "List",
    required: [true, 'List ID is required'],
    index: true
  },
  queryHash: {
    type: String,
  },
  data: {
    id: {
      type: String
    },
    name: {
      type: String
    },
    first_name: {
      type: String
    },
    last_name: {
      type: String
    },
    email: {
      type: String,
      index: true // Indexing for fast email lookups
    },
    phone_numbers: {
      type: String
    },
    email_status: {
      type: String,
      default: ''
    },
    title: {
      type: String
    },
    company: {
      type: String
    },
    industry: {
      type: String
    },
    location: {
      type: String
    },
    profile_pic: {
      type: String
    },
    linkedin_url: {
      type: String
    }
  }
}, { strict: false });

CompanyCsvDataSchema.plugin(mongoosePaginate);

CompanyCsvDataSchema.index({ workspaceId: 1, "data.domain": 1 });
CompanyCsvDataSchema.index({ workspaceId: 1, "data.linkedin_url": 1 });
CompanyCsvDataSchema.index({ workspaceId: 1, list: 1, "data.domain": 1 });
CompanyCsvDataSchema.index({ workspaceId: 1, list: 1, "data.linkedin_url": 1 });
CompanyCsvDataSchema.index({ csvId: 1 });
CompanyCsvDataSchema.index({ batchId: 1 });
CompanyCsvDataSchema.index({ workspaceId: 1, deleted: 1 });
CompanyCsvDataSchema.index({ list: 1, batchId: 1 });
CompanyCsvDataSchema.index({ list: 1, csvId: 1 });


const ComapnyBatchCsvData = leadfinderDb.connection.model('ComapnyBatchCsvData', CompanyCsvDataSchema);

export default ComapnyBatchCsvData;
