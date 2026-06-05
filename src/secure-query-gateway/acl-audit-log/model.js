import mongoose from "mongoose";
import { EntityTypes, ActionTypes } from "./enum/acl-logs.enum.js";

const aclAuditLogSchema = new mongoose.Schema({
  // What action was performed
  action: {
    type: String,
    required: true,
    enum: Object.values(ActionTypes)
  },
  
  // Which entity was affected (user/permission)
  entityType: {
    type: String,
    required: true,
    enum: Object.values(EntityTypes)
  },
  
  // ID of the affected entity (can be null for failed operations)
  entityId: {
    type: mongoose.Schema.Types.ObjectId,
    required: false,
    default: null
  },
  
  // Who performed the action
  performedBy: {
    userId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "AclUsers"
    },
    email: String,
    name: String
  },
  
  // Who/what was affected
  targetUser: {
    userId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "AclUsers"
    },
    email: String,
    name: String
  },
  
  // Details of what changed
  changes: {
    before: mongoose.Schema.Types.Mixed,
    after: mongoose.Schema.Types.Mixed
  },
  
  // Additional metadata
  metadata: {
    ipAddress: String,
    userAgent: String,
    collection: String, // For permission-related logs
    operations: [String], // For permission-related logs
    reason: String, // Optional reason for the action
    filters: Object, // Options/filters used for Fetch operations
    result: Object, // Result data for successful Fetch operations
    error: { // For failed operations
      message: String,
      statusCode: Number,
      name: String
    },
    requestData: mongoose.Schema.Types.Mixed // Original request data for failed operations
  },
  
  // Human-readable description
  description: {
    type: String,
    required: true
  },
  
  // Request details
  requestId: String,
  
  // Timestamp
  timestamp: {
    type: Date,
    default: Date.now,
    index: true
  }
}, {
  timestamps: false // We're using our own timestamp field
});

// Indexes for efficient querying
aclAuditLogSchema.index({ action: 1, timestamp: -1 });
aclAuditLogSchema.index({ "performedBy.userId": 1, timestamp: -1 });
aclAuditLogSchema.index({ "targetUser.userId": 1, timestamp: -1 });
aclAuditLogSchema.index({ entityType: 1, entityId: 1, timestamp: -1 });
aclAuditLogSchema.index({ timestamp: -1 });
aclAuditLogSchema.index({ "metadata.collection": 1, timestamp: -1 });

const AclAuditLogs = mongoose.model("AclAuditLogs", aclAuditLogSchema, "acl_audit_logs");

export default AclAuditLogs;