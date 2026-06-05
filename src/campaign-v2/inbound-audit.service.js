import InboundEventAudit from "./models/inbound-event-audit.model.js";
import { logger } from "../common/utils/sentry.js";

const INBOUND_AUDIT_ENABLED =
  (process.env.V2_INBOUND_AUDIT_ENABLED || "true").toLowerCase() === "true";
const AUDIT_TTL_DAYS = Number(process.env.V2_INBOUND_AUDIT_TTL_DAYS || 7);

function toDate(value, fallback = new Date()) {
  const date = value ? new Date(value) : fallback;
  return Number.isNaN(date.getTime()) ? fallback : date;
}

function getExpiresAt(receivedAt) {
  const base = toDate(receivedAt);
  const days = Number.isFinite(AUDIT_TTL_DAYS) && AUDIT_TTL_DAYS > 0 ? AUDIT_TTL_DAYS : 7;
  return new Date(base.getTime() + days * 24 * 60 * 60 * 1000);
}

function baseSetOnInsert(event, mode = "queue") {
  return {
    eventId: event?.eventId,
    source: event?.source || "unknown",
    eventType: event?.eventType || "unknown",
    receivedAt: toDate(event?.receivedAt),
    mode,
    canonical: {
      provider: event?.canonical?.provider || "unknown",
      primaryMessageId: event?.canonical?.primaryMessageId || null,
      providerMessageId: event?.canonical?.providerMessageId || null,
      providerThreadId: event?.canonical?.providerThreadId || null,
      accountHintEmail: event?.canonical?.accountHintEmail || null,
      accountHintId: event?.canonical?.accountHintId || null,
      historyId: event?.canonical?.historyId || null,
      eventTimestamp: event?.canonical?.eventTimestamp || null,
    },
    meta: {
      requestId: event?.meta?.requestId || null,
      userAgent: event?.meta?.userAgent || null,
    },
    expiresAt: getExpiresAt(event?.receivedAt),
  };
}

async function safeAuditWrite(operation, payload = {}) {
  if (!INBOUND_AUDIT_ENABLED) return;
  try {
    await operation();
  } catch (error) {
    logger.warn("[InboundAudit] Write failed", {
      ...payload,
      error: error?.message || String(error),
    });
  }
}

export async function upsertInboundAuditEnqueued(event, mode = "queue") {
  await safeAuditWrite(
    () =>
      InboundEventAudit.updateOne(
        { eventId: event?.eventId },
        {
          $setOnInsert: baseSetOnInsert(event, mode),
          $set: { status: "enqueued", mode },
        },
        { upsert: true }
      ),
    { eventId: event?.eventId, stage: "enqueue" }
  );
}

export async function markInboundAuditProcessing(event) {
  await safeAuditWrite(
    () =>
      InboundEventAudit.updateOne(
        { eventId: event?.eventId },
        {
          $setOnInsert: baseSetOnInsert(event, event?.mode || "queue"),
          $set: { status: "processing" },
        },
        { upsert: true }
      ),
    { eventId: event?.eventId, stage: "processing" }
  );
}

export async function markInboundAuditProcessed(event, durationMs = 0) {
  await safeAuditWrite(
    () =>
      InboundEventAudit.updateOne(
        { eventId: event?.eventId },
        {
          $setOnInsert: baseSetOnInsert(event, event?.mode || "queue"),
          $set: {
            status: "processed",
            lastProcessedAt: new Date(),
            "processStats.lastDurationMs": Number(durationMs || 0),
          },
          $inc: { "processStats.processedCount": 1 },
        },
        { upsert: true }
      ),
    { eventId: event?.eventId, stage: "processed" }
  );
}

export async function markInboundAuditDuplicate(event, stage = "unknown") {
  await safeAuditWrite(
    () =>
      InboundEventAudit.updateOne(
        { eventId: event?.eventId },
        {
          $setOnInsert: baseSetOnInsert(event, event?.mode || "queue"),
          $set: {
            status: "duplicate",
            "processStats.lastDuplicateStage": stage,
          },
          $inc: { "processStats.duplicateCount": 1 },
        },
        { upsert: true }
      ),
    { eventId: event?.eventId, stage: "duplicate", duplicateStage: stage }
  );
}

export async function markInboundAuditFailed(event, reason = "unknown", errorMessage = null) {
  await safeAuditWrite(
    () =>
      InboundEventAudit.updateOne(
        { eventId: event?.eventId },
        {
          $setOnInsert: baseSetOnInsert(event, event?.mode || "queue"),
          $set: {
            status: "failed",
            "processStats.lastFailureReason": reason,
            "processStats.lastFailureMessage": errorMessage || null,
          },
          $inc: { "processStats.failureCount": 1 },
        },
        { upsert: true }
      ),
    { eventId: event?.eventId, stage: "failed", reason }
  );
}
