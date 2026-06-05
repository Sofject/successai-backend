function normalizeSendStatus(sendStatus) {
  const value = String(sendStatus || "").toLowerCase();
  if (value === "sent") return "sent";
  if (value === "failed") return "failed";
  if (value === "deferred") return "deferred";
  return "unknown";
}

export function resolveFinalizeTransition(payload = {}) {
  const status = normalizeSendStatus(payload?.sendResult?.status);
  const shadow = Boolean(payload?.pipelineShadow);

  if (status === "sent") {
    return {
      status,
      action: "persist_sent",
      reasonCode: "sent_finalize_persist",
    };
  }

  if (shadow && (status === "failed" || status === "deferred")) {
    return {
      status,
      action: "skip_shadow_failure",
      reasonCode: "shadow_send_failed_no_persist",
    };
  }

  if (status === "failed" || status === "deferred" || status === "unknown") {
    return {
      status,
      action: "mark_unread_failure",
      reasonCode: "send_failed_marked_unread",
    };
  }

  return {
    status,
    action: "mark_unread_failure",
    reasonCode: "send_failed_marked_unread",
  };
}
