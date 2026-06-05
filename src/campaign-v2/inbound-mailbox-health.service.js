import Account from "../account/models/account.model.js";

function now() {
  return new Date();
}

function resolveAccountFilter(event = {}) {
  const accountHintId = event?.canonical?.accountHintId;
  const accountHintEmail = event?.canonical?.accountHintEmail;

  if (accountHintId) return { _id: accountHintId };
  if (accountHintEmail) return { email: String(accountHintEmail).trim().toLowerCase() };
  return null;
}

async function safeUpdateAccount(filter, update) {
  if (!filter) return;
  try {
    await Account.updateOne(filter, update);
  } catch (error) {
    console.warn("[InboundMailboxHealth] Failed to update account health", {
      filter,
      error: error?.message || String(error),
    });
  }
}

function buildEventHealthSet(event = {}, extras = {}) {
  return {
    "inboundReplyHealth.lastEventReceivedAt": now(),
    "inboundReplyHealth.lastEventSource": event?.source || "unknown",
    "inboundReplyHealth.lastEventType": event?.eventType || "unknown",
    "inboundReplyHealth.lastPrimaryMessageId":
      event?.canonical?.primaryMessageId || null,
    "inboundReplyHealth.lastProviderMessageId":
      event?.canonical?.providerMessageId || null,
    "inboundReplyHealth.lastProviderThreadId":
      event?.canonical?.providerThreadId || null,
    ...extras,
  };
}

export async function markInboundMailboxEventReceived(event = {}) {
  const filter = resolveAccountFilter(event);
  await safeUpdateAccount(filter, {
    $set: buildEventHealthSet(event, {
      eEngineStatus: "connected",
      accountError: "",
      "inboundReplyHealth.mode": "native",
      "inboundReplyHealth.status": "receiving",
      "inboundReplyHealth.statusReason": null,
    }),
  });
}

export async function markInboundMailboxEventProcessed(event = {}) {
  const filter = resolveAccountFilter(event);
  await safeUpdateAccount(filter, {
    $set: buildEventHealthSet(event, {
      eEngineStatus: "connected",
      accountError: "",
      "inboundReplyHealth.mode": "native",
      "inboundReplyHealth.status": "healthy",
      "inboundReplyHealth.statusReason": null,
      "inboundReplyHealth.lastReplyProcessedAt": now(),
    }),
  });
}

export async function markInboundMailboxEventDuplicate(event = {}, stage = "unknown") {
  const filter = resolveAccountFilter(event);
  await safeUpdateAccount(filter, {
    $set: buildEventHealthSet(event, {
      eEngineStatus: "connected",
      accountError: "",
      "inboundReplyHealth.mode": "native",
      "inboundReplyHealth.status": "healthy",
      "inboundReplyHealth.statusReason": null,
      "inboundReplyHealth.lastDuplicateAt": now(),
      "inboundReplyHealth.lastDuplicateStage": stage,
    }),
  });
}

export async function markInboundMailboxEventFailed(
  event = {},
  reason = "unknown",
  errorMessage = null
) {
  const filter = resolveAccountFilter(event);
  await safeUpdateAccount(filter, {
    $set: buildEventHealthSet(event, {
      "inboundReplyHealth.mode": "native",
      "inboundReplyHealth.status": "degraded",
      "inboundReplyHealth.statusReason": reason,
      "inboundReplyHealth.lastFailureAt": now(),
      "inboundReplyHealth.lastFailureReason": reason,
      "inboundReplyHealth.lastFailureMessage": errorMessage || null,
    }),
  });
}

export async function markGmailWatchSetupResult(account, result = {}) {
  const filter = account?._id ? { _id: account._id } : account?.email ? { email: account.email } : null;
  if (!filter) return;

  const success = Boolean(result?.success);
  const isDegradedFailure = !success && Boolean(result?.degraded);
  const updateSet = {
    "inboundReplyHealth.mode": "native",
    "inboundReplyHealth.status": success ? "healthy" : (isDegradedFailure ? "degraded" : "broken"),
    "inboundReplyHealth.statusReason": success ? null : result?.reason || "gmail_watch_failed",
    "inboundReplyHealth.gmailWatch.lastSuccessAt": success ? now() : null,
    "inboundReplyHealth.gmailWatch.lastFailureAt": success ? null : now(),
    "inboundReplyHealth.gmailWatch.lastFailureReason": success ? null : result?.reason || "gmail_watch_failed",
    "inboundReplyHealth.gmailWatch.lastFailureMessage": success ? null : result?.error || null,
  };
  if (success) {
    updateSet.eEngineStatus = "connected";
    updateSet.accountError = "";
  }
  await safeUpdateAccount(filter, {
    $set: updateSet,
  });
}

export async function markOutlookGraphSetupResult(account, result = {}) {
  const filter = account?._id ? { _id: account._id } : account?.email ? { email: account.email } : null;
  if (!filter) return;

  const success = Boolean(result?.success);

  const isConsentRequired =
    result?.suberror === 'consent_required' ||
    String(result?.error || '').includes('AADSTS65001');

  const failureReason = isConsentRequired
    ? 'consent_required'
    : result?.reason || 'ms_graph_subscription_failed';

  const updateSet = {
    "inboundReplyHealth.mode": "native",
    "inboundReplyHealth.status": success ? "healthy" : "broken",
    "inboundReplyHealth.statusReason": success ? null : failureReason,
    "inboundReplyHealth.outlookGraph.lastSuccessAt": success ? now() : null,
    "inboundReplyHealth.outlookGraph.lastFailureAt": success ? null : now(),
    "inboundReplyHealth.outlookGraph.lastFailureReason": success ? null : failureReason,
    "inboundReplyHealth.outlookGraph.lastFailureMessage": success ? null : result?.error || null,
  };
  if (success) {
    updateSet.eEngineStatus = "connected";
    updateSet.accountError = "";
  }
  await safeUpdateAccount(filter, {
    $set: updateSet,
  });
}
