function toObject(input) {
  return input && typeof input === "object" ? input : {};
}

function toStringOrNull(value) {
  if (value === undefined || value === null) return null;
  const str = String(value).trim();
  return str.length ? str : null;
}

function decodePubSubPayload(data) {
  const encoded = toStringOrNull(data);
  if (!encoded) return {};
  try {
    const decoded = Buffer.from(encoded, "base64").toString("utf-8");
    return toObject(JSON.parse(decoded));
  } catch {
    return {};
  }
}

function extractGraphMessageId(notification) {
  if (notification?.resourceData?.id) return String(notification.resourceData.id);
  const resource = toStringOrNull(notification?.resource);
  if (!resource) return null;

  const quoteMatch = resource.match(/messages\('([^']+)'\)/i);
  if (quoteMatch?.[1]) return quoteMatch[1];

  const slashMatch = resource.match(/messages\/([^/?]+)/i);
  if (slashMatch?.[1]) return slashMatch[1];

  return null;
}

function mapGooglePubSubCanonical(payload) {
  const message = toObject(payload?.message);
  const decoded = decodePubSubPayload(message?.data);
  return {
    primaryMessageId: toStringOrNull(message?.messageId),
    providerMessageId: toStringOrNull(message?.messageId),
    providerThreadId: null,
    accountHintEmail: toStringOrNull(decoded?.emailAddress)?.toLowerCase() || null,
    accountHintId: null,
    historyId: toStringOrNull(decoded?.historyId),
    eventTimestamp: toStringOrNull(message?.publishTime),
    provider: "google",
    sourceDetails: {
      subscription: toStringOrNull(payload?.subscription),
    },
  };
}

function mapOutlookGraphCanonical(payload) {
  const notifications = Array.isArray(payload?.value) ? payload.value : [];
  const first = toObject(notifications[0]);
  return {
    primaryMessageId: extractGraphMessageId(first),
    providerMessageId: extractGraphMessageId(first),
    providerThreadId: null,
    accountHintEmail: null,
    accountHintId: toStringOrNull(first?.clientState),
    historyId: null,
    eventTimestamp: toStringOrNull(first?.subscriptionExpirationDateTime),
    provider: "microsoft",
    sourceDetails: {
      notificationCount: notifications.length,
      subscriptionId: toStringOrNull(first?.subscriptionId),
      changeType: toStringOrNull(first?.changeType),
    },
  };
}

function firstAddress(toField) {
  if (!Array.isArray(toField) || !toField.length) return null;
  const first = toField[0];
  if (typeof first === "string") return toStringOrNull(first)?.toLowerCase() || null;
  if (first?.address) return toStringOrNull(first.address)?.toLowerCase() || null;
  return null;
}

function mapEmailEngineCanonical(payload) {
  const data = toObject(payload?.data || payload);
  return {
    primaryMessageId:
      toStringOrNull(data?.messageId) ||
      toStringOrNull(payload?.messageId) ||
      toStringOrNull(data?.queueId),
    providerMessageId:
      toStringOrNull(data?.messageId) ||
      toStringOrNull(payload?.messageId),
    providerThreadId:
      toStringOrNull(data?.threadId) ||
      toStringOrNull(data?.inReplyTo),
    accountHintEmail: toStringOrNull(data?.from?.address || data?.fromEmail)?.toLowerCase() || null,
    accountHintId: toStringOrNull(payload?.account),
    historyId: null,
    eventTimestamp: toStringOrNull(payload?.date || payload?.createdAt),
    provider: "smtp",
    sourceDetails: {
      queueId: toStringOrNull(data?.queueId),
      toAddress: firstAddress(data?.to),
      event: toStringOrNull(payload?.event),
    },
  };
}

export function mapCanonicalInboundEvent({ source, payload }) {
  if (source === "google_pubsub") return mapGooglePubSubCanonical(payload);
  if (source === "outlook_graph") return mapOutlookGraphCanonical(payload);
  if (source === "email_engine") return mapEmailEngineCanonical(payload);

  return {
    primaryMessageId: null,
    providerMessageId: null,
    providerThreadId: null,
    accountHintEmail: null,
    accountHintId: null,
    historyId: null,
    eventTimestamp: null,
    provider: "unknown",
    sourceDetails: {},
  };
}
