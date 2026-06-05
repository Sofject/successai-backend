import mongoose from "mongoose";

const inboundEventAuditSchema = new mongoose.Schema(
  {
    eventId: { type: String, required: true, unique: true },
    source: { type: String, required: true, index: true },
    eventType: { type: String, required: true, index: true },
    status: {
      type: String,
      default: "enqueued",
      enum: ["enqueued", "processing", "processed", "duplicate", "failed"],
      index: true,
    },
    mode: { type: String, default: "queue", index: true },
    receivedAt: { type: Date, default: Date.now, index: true },
    lastProcessedAt: { type: Date, default: null },
    canonical: {
      provider: { type: String, default: "unknown", index: true },
      primaryMessageId: { type: String, default: null, index: true },
      providerMessageId: { type: String, default: null },
      providerThreadId: { type: String, default: null },
      accountHintEmail: { type: String, default: null, index: true },
      accountHintId: { type: String, default: null, index: true },
      historyId: { type: String, default: null },
      eventTimestamp: { type: String, default: null },
    },
    meta: {
      requestId: { type: String, default: null, index: true },
      userAgent: { type: String, default: null },
    },
    processStats: {
      processedCount: { type: Number, default: 0 },
      duplicateCount: { type: Number, default: 0 },
      failureCount: { type: Number, default: 0 },
      lastDurationMs: { type: Number, default: null },
      lastFailureReason: { type: String, default: null },
      lastFailureMessage: { type: String, default: null },
      lastDuplicateStage: { type: String, default: null },
    },
    expiresAt: { type: Date, index: true },
  },
  { timestamps: true }
);

inboundEventAuditSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

const InboundEventAudit = mongoose.model(
  "InboundEventAudit",
  inboundEventAuditSchema,
  "inbound_event_audit"
);

export default InboundEventAudit;
