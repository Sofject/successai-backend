import crypto from "crypto";
import { mapCanonicalInboundEvent } from "./inbound-canonical.mapper.js";

function safeObject(input) {
  return input && typeof input === "object" ? input : {};
}

export function buildStableInboundEventId({ source, eventType, rawPayload }) {
  const payload = safeObject(rawPayload);
  const canonical = mapCanonicalInboundEvent({ source, payload });
  const sourceIds = [
    canonical?.primaryMessageId,
    canonical?.providerMessageId,
    canonical?.providerThreadId,
    canonical?.accountHintId,
    canonical?.accountHintEmail,
    canonical?.eventTimestamp,
    payload?.message?.messageId,
    payload?.message?.publishTime,
    payload?.data?.messageId,
    payload?.data?.queueId,
    payload?.messageId,
    payload?.event,
  ]
    .filter(Boolean)
    .join("|");
  const base = `${source}|${eventType}|${sourceIds || JSON.stringify(payload).slice(0, 250)}`;
  return crypto.createHash("sha1").update(base).digest("hex");
}

export function mapInboundEvent({
  source,
  eventType,
  rawPayload,
  headers = {},
  query = {},
  now = new Date(),
}) {
  const payload = safeObject(rawPayload);
  return {
    eventId: buildStableInboundEventId({ source, eventType, rawPayload: payload }),
    source,
    eventType,
    receivedAt: now.toISOString(),
    payload,
    canonical: mapCanonicalInboundEvent({ source, payload }),
    meta: {
      requestId:
        headers["x-request-id"] ||
        headers["x-amzn-trace-id"] ||
        headers["x-cloud-trace-context"] ||
        null,
      userAgent: headers["user-agent"] || null,
      query: safeObject(query),
    },
  };
}
