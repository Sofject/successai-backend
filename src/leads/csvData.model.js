import mongoose from "mongoose";
import mongoosePaginate from "mongoose-paginate-v2";
import { leadfinderDb } from "../common/startup/db.js";


await leadfinderDb.connect();
// Define the schema
const CsvDataSchema = new mongoose.Schema({
  workspaceId: {
    type: String,
    required: true,
    index: true // Keeping index for faster queries
  },
  batchId: {
    type: String,
    required: true,
    index: true // Keeping index
  },
  createdAt: {
    type: Date,
    default: Date.now,
    index: true // Keeping index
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
    email_status: {
      type: String,
      default: ''
    },
    phone_numbers: {
      type: String
    },
    title: {
      type: String
    },
    location: {
      type: String
    },
    country: {
      type: String
    },
    state: {
      type: String
    },
    city: {
      type: String
    },
    company: {
      type: String
    },
    industry: {
      type: String
    },
    company_location: {
      type: String
    },
    profile_pic: {
      type: String
    },
    linkedin_url: {
      type: String
    },
    validation_status: {
      type: String,
      enum: [
        'PROCESSING',      // Initial state when useBounce=true
        'DELIVERABLE',     // From validation server
        'UNDELIVERABLE',   // From validation server  
        'PENDING',         // From validation server
        'UNKNOWN',         // From validation server
        'FAILED',          // Validation API error
        'NOT_VALIDATED'    // When useBounce=false
      ],
      default: 'NOT_VALIDATED'
    },
    verifyAt: {
      type: Date,
      default: Date.now,
    },
    variables: [
      {
        variableTitle: {
          type: String,
          required: true
        },
        variableValue: {
          type: String,
          default: ''
        }
      }
    ]
  }
}, { strict: false });

CsvDataSchema.plugin(mongoosePaginate);

CsvDataSchema.index({ workspaceId: 1, "data.email": 1 });
CsvDataSchema.index({ workspaceId: 1, list: 1, "data.email": 1 });
CsvDataSchema.index({ list: 1, "data.email": 1 });
CsvDataSchema.index({ batchId: 1, "data.email": 1 });
CsvDataSchema.index({ csvId: 1 });
CsvDataSchema.index({ batchId: 1 });
CsvDataSchema.index({ workspaceId: 1, deleted: 1 });
CsvDataSchema.index({ list: 1, deleted: 1 });


const BatchCsvData = leadfinderDb.connection.model('BatchCsvData', CsvDataSchema);

export default BatchCsvData;
