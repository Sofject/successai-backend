const RETRYABLE_REASON_CODES = new Set([
  "provider_timeout",
  "provider_connection_error",
  "provider_5xx",
  "provider_rate_limited",
  "circuit_open",
  "account_inflight_busy",
  "mailbox_cooldown_active",
  "idempotency_claim_rejected",
  "queue_backpressure_throttle",
  "temporary_lock_contention",
  "prepare_timeout",
  "reconciliation_pending",
]);

const TERMINAL_REASON_CODES = new Set([
  "invalid_payload",
  "invalid_contract_version",
  "invalid_recipient",
  "recipient_unsubscribed",
  "recipient_bounced_hard",
  "account_not_authorized",
  "account_disabled",
  "provider_mailbox_rejected",
  "mailbox_certificate_error",
  "mailbox_configuration_error",
  "mailbox_quarantine_active",
  "mailbox_pool_isolated",
  "policy_blocked",
  "daily_or_monthly_limit_exhausted",
  "account_missing",
  "missing_account_id",
  "duplicate_prevented_already_sent",
  "reconciliation_confirmed_sent",
  "manual_cancelled",
]);

const CANONICAL_REASON_METADATA = Object.freeze({
  provider_timeout: {
    canonicalFailureClass: "transient_infrastructure",
    mailboxFailureClass: null,
    mailboxRelevant: false,
    quarantineEligible: false,
    poolIsolationEligible: false,
  },
  provider_connection_error: {
    canonicalFailureClass: "transient_infrastructure",
    mailboxFailureClass: null,
    mailboxRelevant: false,
    quarantineEligible: false,
    poolIsolationEligible: false,
  },
  provider_5xx: {
    canonicalFailureClass: "transient_infrastructure",
    mailboxFailureClass: null,
    mailboxRelevant: false,
    quarantineEligible: false,
    poolIsolationEligible: false,
  },
  circuit_open: {
    canonicalFailureClass: "transient_control_plane",
    mailboxFailureClass: null,
    mailboxRelevant: false,
    quarantineEligible: false,
    poolIsolationEligible: false,
  },
  queue_backpressure_throttle: {
    canonicalFailureClass: "transient_control_plane",
    mailboxFailureClass: null,
    mailboxRelevant: false,
    quarantineEligible: false,
    poolIsolationEligible: false,
  },
  temporary_lock_contention: {
    canonicalFailureClass: "transient_control_plane",
    mailboxFailureClass: null,
    mailboxRelevant: false,
    quarantineEligible: false,
    poolIsolationEligible: false,
  },
  prepare_timeout: {
    canonicalFailureClass: "transient_control_plane",
    mailboxFailureClass: null,
    mailboxRelevant: false,
    quarantineEligible: false,
    poolIsolationEligible: false,
  },
  reconciliation_pending: {
    canonicalFailureClass: "transient_control_plane",
    mailboxFailureClass: null,
    mailboxRelevant: false,
    quarantineEligible: false,
    poolIsolationEligible: false,
  },
  account_inflight_busy: {
    canonicalFailureClass: "transient_control_plane",
    mailboxFailureClass: null,
    mailboxRelevant: false,
    quarantineEligible: false,
    poolIsolationEligible: false,
  },
  mailbox_cooldown_active: {
    canonicalFailureClass: "transient_mailbox_backoff",
    mailboxFailureClass: "mailbox_backoff",
    mailboxRelevant: true,
    quarantineEligible: false,
    poolIsolationEligible: false,
  },
  mailbox_quarantine_active: {
    canonicalFailureClass: "transient_mailbox_backoff",
    mailboxFailureClass: "mailbox_quarantine",
    mailboxRelevant: true,
    quarantineEligible: false,
    poolIsolationEligible: false,
  },
  mailbox_pool_isolated: {
    canonicalFailureClass: "transient_control_plane",
    mailboxFailureClass: "mailbox_pool_isolation",
    mailboxRelevant: true,
    quarantineEligible: false,
    poolIsolationEligible: false,
  },
  idempotency_claim_rejected: {
    canonicalFailureClass: "delivery_deduplication",
    mailboxFailureClass: null,
    mailboxRelevant: false,
    quarantineEligible: false,
    poolIsolationEligible: false,
  },
  invalid_recipient: {
    canonicalFailureClass: "recipient_data",
    mailboxFailureClass: null,
    mailboxRelevant: false,
    quarantineEligible: false,
    poolIsolationEligible: false,
  },
  recipient_unsubscribed: {
    canonicalFailureClass: "recipient_opt_out",
    mailboxFailureClass: null,
    mailboxRelevant: false,
    quarantineEligible: false,
    poolIsolationEligible: false,
  },
  recipient_bounced_hard: {
    canonicalFailureClass: "recipient_data",
    mailboxFailureClass: null,
    mailboxRelevant: false,
    quarantineEligible: false,
    poolIsolationEligible: false,
  },
  account_not_authorized: {
    canonicalFailureClass: "mailbox_auth",
    mailboxFailureClass: "mailbox_auth",
    mailboxRelevant: true,
    quarantineEligible: true,
    poolIsolationEligible: false,
  },
  account_disabled: {
    canonicalFailureClass: "mailbox_disabled",
    mailboxFailureClass: "mailbox_disabled",
    mailboxRelevant: true,
    quarantineEligible: true,
    poolIsolationEligible: false,
  },
  provider_mailbox_rejected: {
    canonicalFailureClass: "provider_mailbox_policy",
    mailboxFailureClass: "provider_rejection",
    mailboxRelevant: true,
    quarantineEligible: true,
    poolIsolationEligible: true,
  },
  mailbox_certificate_error: {
    canonicalFailureClass: "mailbox_configuration",
    mailboxFailureClass: "mailbox_certificate",
    mailboxRelevant: true,
    quarantineEligible: true,
    poolIsolationEligible: false,
  },
  mailbox_configuration_error: {
    canonicalFailureClass: "mailbox_configuration",
    mailboxFailureClass: "mailbox_configuration",
    mailboxRelevant: true,
    quarantineEligible: true,
    poolIsolationEligible: false,
  },
  provider_rate_limited: {
    canonicalFailureClass: "provider_capacity",
    mailboxFailureClass: "provider_capacity",
    mailboxRelevant: true,
    quarantineEligible: false,
    poolIsolationEligible: false,
  },
  daily_or_monthly_limit_exhausted: {
    canonicalFailureClass: "provider_capacity",
    mailboxFailureClass: "provider_capacity",
    mailboxRelevant: true,
    quarantineEligible: false,
    poolIsolationEligible: false,
  },
  policy_blocked: {
    canonicalFailureClass: "content_or_policy",
    mailboxFailureClass: null,
    mailboxRelevant: false,
    quarantineEligible: false,
    poolIsolationEligible: false,
  },
  invalid_payload: {
    canonicalFailureClass: "payload_contract",
    mailboxFailureClass: null,
    mailboxRelevant: false,
    quarantineEligible: false,
    poolIsolationEligible: false,
  },
  invalid_contract_version: {
    canonicalFailureClass: "payload_contract",
    mailboxFailureClass: null,
    mailboxRelevant: false,
    quarantineEligible: false,
    poolIsolationEligible: false,
  },
  account_missing: {
    canonicalFailureClass: "account_resolution",
    mailboxFailureClass: null,
    mailboxRelevant: false,
    quarantineEligible: false,
    poolIsolationEligible: false,
  },
  missing_account_id: {
    canonicalFailureClass: "account_resolution",
    mailboxFailureClass: null,
    mailboxRelevant: false,
    quarantineEligible: false,
    poolIsolationEligible: false,
  },
  duplicate_prevented_already_sent: {
    canonicalFailureClass: "delivery_deduplication",
    mailboxFailureClass: null,
    mailboxRelevant: false,
    quarantineEligible: false,
    poolIsolationEligible: false,
  },
  reconciliation_confirmed_sent: {
    canonicalFailureClass: "delivery_deduplication",
    mailboxFailureClass: null,
    mailboxRelevant: false,
    quarantineEligible: false,
    poolIsolationEligible: false,
  },
  manual_cancelled: {
    canonicalFailureClass: "operator_action",
    mailboxFailureClass: null,
    mailboxRelevant: false,
    quarantineEligible: false,
    poolIsolationEligible: false,
  },
});

function toNumber(value, fallback = 0) {
  const num = Number(value);
  return Number.isFinite(num) ? num : fallback;
}

function normalizeText(value) {
  return String(value || "").toLowerCase();
}

function getStatusCode(error = {}) {
  return toNumber(error?.statusCode || error?.response?.status || error?.providerResponseCode || 0);
}

function inferReasonCode({ errorType = "", errorMessage = "", statusCode = 0 }) {
  const type = normalizeText(errorType);
  const message = normalizeText(errorMessage);

  if (type.includes("circuitopen") || message.includes("circuit open")) {
    return "circuit_open";
  }
  if (type.includes("timeout") || message.includes("timeout") || statusCode === 408 || statusCode === 504) {
    return "provider_timeout";
  }
  if (
    type.includes("connection") ||
    message.includes("econnrefused") ||
    message.includes("enotfound") ||
    message.includes("connection failed")
  ) {
    return "provider_connection_error";
  }
  if (statusCode === 429 || message.includes("rate limit")) {
    return "provider_rate_limited";
  }
  if (statusCode >= 500 && statusCode < 600) {
    return "provider_5xx";
  }
  if (
    message.includes("certificate") ||
    message.includes("tls") ||
    message.includes("ssl") ||
    message.includes("self signed") ||
    message.includes("hostname/ip does not match certificate") ||
    message.includes("unable to verify the first certificate")
  ) {
    return "mailbox_certificate_error";
  }
  if (
    message.includes("dmarc") ||
    message.includes("spf") ||
    message.includes("dkim") ||
    message.includes("sender verify failed") ||
    message.includes("sender verification failed") ||
    message.includes("not aligned")
  ) {
    return "mailbox_configuration_error";
  }
  if (
    message.includes("address not found") ||
    message.includes("address couldn't be found") ||
    message.includes("recipient address rejected") ||
    message.includes("invalid recipient") ||
    message.includes(" 5.1.1")
  ) {
    return "invalid_recipient";
  }
  if (message.includes("unsubscribed")) {
    return "recipient_unsubscribed";
  }
  if (message.includes("hard bounce") || message.includes("user unknown")) {
    return "recipient_bounced_hard";
  }
  if (
    type.includes("auth") ||
    statusCode === 401 ||
    statusCode === 403 ||
    message.includes("invalid_grant") ||
    message.includes("interaction_required") ||
    message.includes("invalid_client") ||
    message.includes("token refresh failed") ||
    message.includes("oauth") ||
    message.includes("not authorized") ||
    message.includes("authentication failed") ||
    message.includes("auth failed") ||
    message.includes("invalid login") ||
    message.includes("bad credentials")
  ) {
    return "account_not_authorized";
  }
  if (
    message.includes("account disabled") ||
    message.includes("mailbox disabled") ||
    message.includes("account suspended") ||
    message.includes("mailbox suspended") ||
    message.includes("account locked") ||
    message.includes("user disabled")
  ) {
    return "account_disabled";
  }
  if (
    message.includes("suspicious") ||
    message.includes("message rejected") ||
    message.includes("sender blocked") ||
    message.includes("mailbox unavailable") ||
    message.includes("spam") ||
    message.includes("blacklist") ||
    message.includes("block list") ||
    message.includes("reputation") ||
    message.includes(" 5.7.1") ||
    message.includes(" 5.7.26")
  ) {
    return "provider_mailbox_rejected";
  }
  if (
    message.includes("daily limit") ||
    message.includes("monthly limit") ||
    message.includes("quota exceeded") ||
    message.includes("5.4.5")
  ) {
    return "daily_or_monthly_limit_exhausted";
  }

  return statusCode >= 400 ? "policy_blocked" : "provider_connection_error";
}

function inferFailureClass(reasonCode, retryable) {
  if (retryable) return "transient";
  if (TERMINAL_REASON_CODES.has(reasonCode)) return "terminal";
  return "permanent";
}

function inferCanonicalFailureMetadata(reasonCode, { retryable = false, transient = false } = {}) {
  const predefined = CANONICAL_REASON_METADATA[reasonCode];
  if (predefined) {
    return predefined;
  }

  if (retryable || transient) {
    return {
      canonicalFailureClass: "transient_infrastructure",
      mailboxFailureClass: null,
      mailboxRelevant: false,
      quarantineEligible: false,
      poolIsolationEligible: false,
    };
  }

  return {
    canonicalFailureClass: "unknown_permanent",
    mailboxFailureClass: null,
    mailboxRelevant: false,
    quarantineEligible: false,
    poolIsolationEligible: false,
  };
}

export function classifySendFailure(error = {}, overrides = {}) {
  const statusCode = getStatusCode({ ...error, ...overrides });
  const errorType = overrides.errorType || error?.errorType || error?.name || "ProviderSendError";
  const errorMessage = overrides.errorMessage || error?.error || error?.message || "Provider send failed";
  const reasonCode =
    overrides.reasonCode ||
    error?.reasonCode ||
    inferReasonCode({ errorType, errorMessage, statusCode });
  const retryable =
    typeof overrides.retryable === "boolean"
      ? overrides.retryable
      : typeof error?.retryable === "boolean"
        ? error.retryable
      : RETRYABLE_REASON_CODES.has(reasonCode);
  const transient =
    typeof overrides.transient === "boolean"
      ? overrides.transient
      : typeof error?.transient === "boolean"
        ? error.transient
        : retryable;
  const failureClass = overrides.failureClass || inferFailureClass(reasonCode, retryable);
  const canonicalFailure = inferCanonicalFailureMetadata(reasonCode, {
    retryable,
    transient,
  });

  return {
    providerResponseCode: statusCode || null,
    errorType,
    errorMessage,
    reasonCode,
    retryable,
    transient,
    failureClass,
    canonicalFailureClass: canonicalFailure.canonicalFailureClass,
    mailboxFailureClass: canonicalFailure.mailboxFailureClass,
    mailboxRelevant: canonicalFailure.mailboxRelevant,
    quarantineEligible: canonicalFailure.quarantineEligible,
    poolIsolationEligible: canonicalFailure.poolIsolationEligible,
  };
}
