import * as campaignsService from "./campaign-v2.service.js";
import * as warmupsService from "../warmup/warmup.service.js";
import * as uniboxService from "../unibox/unibox.service.js";
import { inboundEventQueue } from "../workers/inboundEventQueue.js";
import { logger } from "../common/utils/sentry.js";
import rollbar from "../common/utils/rollbar.js";
import {
  isInboundEventProcessed,
  markInboundEventProcessed,
  releaseInboundProcessingLock,
  tryAcquireInboundProcessingLock,
} from "./inbound-idempotency.service.js";
import {
  recordInboundDuplicate,
  recordInboundEnqueued,
  recordInboundFailed,
  recordInboundProcessed,
  recordInboundQueueModeEnabled,
} from "./inbound-ops-metrics.service.js";
import { mapInboundEvent } from "./inbound-event.mapper.js";
import {
  markInboundAuditDuplicate,
  markInboundAuditFailed,
  markInboundAuditProcessed,
  markInboundAuditProcessing,
  upsertInboundAuditEnqueued,
} from "./inbound-audit.service.js";
import {
  markInboundMailboxEventDuplicate,
  markInboundMailboxEventFailed,
  markInboundMailboxEventProcessed,
  markInboundMailboxEventReceived,
} from "./inbound-mailbox-health.service.js";

export const InboundEventSource = Object.freeze({
  GooglePubSub: "google_pubsub",
  OutlookGraph: "outlook_graph",
  EmailEngine: "email_engine",
});

export const InboundEventType = Object.freeze({
  Reply: "reply",
  SendingStatus: "sending_status",
  Rejection: "rejection",
});

const INBOUND_QUEUE_ENABLED =
  (process.env.INBOUND_EVENT_QUEUE_ENABLED || "true").toLowerCase() === "true";

recordInboundQueueModeEnabled(INBOUND_QUEUE_ENABLED);

export function buildInboundEvent({
  source,
  eventType,
  rawPayload,
  headers = {},
  query = {},
}) {
  return mapInboundEvent({ source, eventType, rawPayload, headers, query });
}

async function processEmailEngineSendingStatus(event) {
  const payloadData = event?.payload?.data || event?.payload;
  try {
    await warmupsService.emailSending_webhook(payloadData);
  } catch (error) {
    rollbar.error("InboundEvent warmup emailSending processing failed", {
      source: event?.source,
      eventType: event?.eventType,
      eventId: event?.eventId,
      error: error?.message || error,
    });
  }
  await campaignsService.emailSending_webhook(payloadData);
}

export async function processInboundEvent(event) {
  const source = event?.source || "unknown";
  const eventType = event?.eventType || "unknown";
  const startedAt = Date.now();

  if (!event?.source || !event?.eventType) {
    logger.warn("[InboundEvent] Skipping invalid event", { event });
    recordInboundFailed({ source, eventType, reason: "invalid_event" });
    await markInboundAuditFailed(event, "invalid_event");
    return;
  }

  if (!event?.eventId) {
    recordInboundFailed({ source, eventType, reason: "missing_event_id" });
    logger.warn("[InboundEvent] Missing eventId", { source, eventType });
    await markInboundAuditFailed(event, "missing_event_id");
    return;
  }

  const alreadyProcessed = await isInboundEventProcessed(event.eventId);
  if (alreadyProcessed) {
    recordInboundDuplicate({ source, eventType, stage: "worker_processed" });
    await markInboundAuditDuplicate(event, "worker_processed");
    await markInboundMailboxEventDuplicate(event, "worker_processed");
    return;
  }

  const lock = await tryAcquireInboundProcessingLock(event.eventId);
  if (!lock.acquired) {
    recordInboundDuplicate({ source, eventType, stage: "worker_lock" });
    await markInboundAuditDuplicate(event, "worker_lock");
    await markInboundMailboxEventDuplicate(event, "worker_lock");
    return;
  }

  try {
    await markInboundAuditProcessing(event);
    if (event.source === InboundEventSource.GooglePubSub && event.eventType === InboundEventType.Reply) {
      await campaignsService.processPubSubEmailReply(event.payload);
      await markInboundEventProcessed(event.eventId);
      const durationMs = Date.now() - startedAt;
      recordInboundProcessed({ source, eventType, durationMs });
      await markInboundAuditProcessed(event, durationMs);
      await markInboundMailboxEventProcessed(event);
      return;
    }

    if (event.source === InboundEventSource.OutlookGraph && event.eventType === InboundEventType.Reply) {
      await campaignsService.processOutlookGraphWebhook(event.payload);
      await markInboundEventProcessed(event.eventId);
      const durationMs = Date.now() - startedAt;
      recordInboundProcessed({ source, eventType, durationMs });
      await markInboundAuditProcessed(event, durationMs);
      await markInboundMailboxEventProcessed(event);
      return;
    }

    if (event.source === InboundEventSource.EmailEngine && event.eventType === InboundEventType.SendingStatus) {
      await processEmailEngineSendingStatus(event);
      await markInboundEventProcessed(event.eventId);
      const durationMs = Date.now() - startedAt;
      recordInboundProcessed({ source, eventType, durationMs });
      await markInboundAuditProcessed(event, durationMs);
      await markInboundMailboxEventProcessed(event);
      return;
    }

    if (event.source === InboundEventSource.EmailEngine && event.eventType === InboundEventType.Rejection) {
      await campaignsService.emailRejection_webhook(event.payload);
      await markInboundEventProcessed(event.eventId);
      const durationMs = Date.now() - startedAt;
      recordInboundProcessed({ source, eventType, durationMs });
      await markInboundAuditProcessed(event, durationMs);
      await markInboundMailboxEventProcessed(event);
      return;
    }

    if (event.source === InboundEventSource.EmailEngine && event.eventType === InboundEventType.Reply) {
      await uniboxService.getEmailUpdated(event.payload);
      await markInboundEventProcessed(event.eventId);
      const durationMs = Date.now() - startedAt;
      recordInboundProcessed({ source, eventType, durationMs });
      await markInboundAuditProcessed(event, durationMs);
      await markInboundMailboxEventProcessed(event);
      return;
    }

    logger.warn("[InboundEvent] Unsupported source/eventType", {
      source: event.source,
      eventType: event.eventType,
      eventId: event.eventId,
    });
    recordInboundFailed({ source, eventType, reason: "unsupported_event_type" });
    await markInboundAuditFailed(event, "unsupported_event_type");
    await markInboundMailboxEventFailed(event, "unsupported_event_type");
  } catch (error) {
    recordInboundFailed({ source, eventType, reason: "processing_error" });
    await markInboundAuditFailed(event, "processing_error", error?.message || String(error));
    await markInboundMailboxEventFailed(
      event,
      "processing_error",
      error?.message || String(error)
    );
    throw error;
  } finally {
    await releaseInboundProcessingLock(event.eventId, lock.token);
  }
}

export async function enqueueInboundEvent({
  source,
  eventType,
  rawPayload,
  headers = {},
  query = {},
}) {
  const event = buildInboundEvent({
    source,
    eventType,
    rawPayload,
    headers,
    query,
  });

  if (!INBOUND_QUEUE_ENABLED) {
    recordInboundEnqueued({ source, eventType, mode: "direct" });
    await upsertInboundAuditEnqueued({ ...event, mode: "direct" }, "direct");
    await markInboundMailboxEventReceived(event);
    await processInboundEvent(event);
    return { queued: false, eventId: event.eventId, mode: "direct" };
  }

  try {
    await inboundEventQueue.add("inbound-event-process", event, {
      jobId: event.eventId,
      attempts: 5,
      backoff: { type: "exponential", delay: 2000 },
      removeOnComplete: { age: 3600, count: 10000 },
      removeOnFail: { age: 86400, count: 10000 },
    });
    recordInboundEnqueued({ source, eventType, mode: "queue" });
    await upsertInboundAuditEnqueued(event, "queue");
    await markInboundMailboxEventReceived(event);
    return { queued: true, eventId: event.eventId, mode: "queue" };
  } catch (error) {
    const message = String(error?.message || "");
    if (message.includes("Job is already waiting") || message.includes("JobId")) {
      recordInboundDuplicate({ source, eventType, stage: "enqueue_jobid" });
      await markInboundAuditDuplicate(event, "enqueue_jobid");
      await markInboundMailboxEventDuplicate(event, "enqueue_jobid");
      return { queued: true, duplicate: true, eventId: event.eventId, mode: "queue" };
    }
    recordInboundFailed({
      source,
      eventType,
      reason: "enqueue_error",
    });
    await markInboundAuditFailed(event, "enqueue_error", message);
    await markInboundMailboxEventFailed(event, "enqueue_error", message);
    throw error;
  }
}
