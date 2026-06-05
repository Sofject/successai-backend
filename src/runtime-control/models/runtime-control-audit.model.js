import mongoose from "mongoose";

const runtimeControlAuditSchema = new mongoose.Schema(
  {
    action: { type: String, required: true },
    target: { type: String, required: true },
    actorId: { type: mongoose.Schema.Types.ObjectId, default: null },
    actorEmail: { type: String, default: null },
    requestId: { type: String, default: null },
    ip: { type: String, default: null },
    userAgent: { type: String, default: null },
    payload: { type: mongoose.Schema.Types.Mixed, default: {} },
    beforeState: { type: mongoose.Schema.Types.Mixed, default: null },
    afterState: { type: mongoose.Schema.Types.Mixed, default: null },
    result: {
      status: { type: String, enum: ["success", "rejected", "failed"], required: true },
      reason: { type: String, default: null },
      message: { type: String, default: null },
    },
  },
  { timestamps: true }
);

runtimeControlAuditSchema.index({ createdAt: -1 });
runtimeControlAuditSchema.index({ action: 1, createdAt: -1 });
runtimeControlAuditSchema.index({ target: 1, createdAt: -1 });
runtimeControlAuditSchema.index({ actorId: 1, createdAt: -1 });

const RuntimeControlAudit = mongoose.model(
  "RuntimeControlAudit",
  runtimeControlAuditSchema,
  "runtime_control_audit"
);

export default RuntimeControlAudit;

