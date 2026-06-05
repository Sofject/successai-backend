import { enqueueToStage } from "../pipelineQueue.js";

function isDlqSmokeEnabled() {
  return (process.env.PIPELINE_V2_DLQ_SMOKE_TEST_ENABLED || "false").toLowerCase() === "true";
}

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
  "idempotency_claim_rejected",
  "reconciliation_confirmed_sent",
  "manual_cancelled",
]);

const NON_REPLAYABLE_REASON_CODES = new Set([
  "invalid_contract_version",
  "manual_cancelled",
  "mailbox_quarantine_active",
  "mailbox_pool_isolated",
  "duplicate_prevented_already_sent",
  "reconciliation_confirmed_sent",
]);

function normalizeReasonCode(input) {
  const value = String(input || "").trim();
  if (RETRYABLE_REASON_CODES.has(value) || TERMINAL_REASON_CODES.has(value)) {
    return value;
  }
  return "policy_blocked";
}

export async function routeToDlq({ failedStage, payload, error, attempt }) {
  const providedReasonCode = error?.reasonCode || null;
  const reasonCode = normalizeReasonCode(providedReasonCode);
  const hasIdempotencyKey = Boolean(payload?.idempotencyKey);
  const replayEligible =
    hasIdempotencyKey && !NON_REPLAYABLE_REASON_CODES.has(reasonCode);

  const dlqPayload = {
    ...(payload || {}),
    failedStage,
    reasonCode,
    errorType: error?.name || "PipelineError",
    errorMessage: error?.message || String(error),
    attempt: Number(attempt || payload?.attempt || 1),
    firstFailedAt: payload?.firstFailedAt || new Date().toISOString(),
    lastFailedAt: new Date().toISOString(),
    replayEligible,
    diagnostics: {
      ...(error?.details || {}),
      reasonCodeNormalized: reasonCode !== providedReasonCode,
      originalReasonCode: providedReasonCode,
    },
  };

  const dlqOptions = isDlqSmokeEnabled()
    ? {
        removeOnComplete: false,
        removeOnFail: false,
      }
    : {};

  await enqueueToStage("dlq", dlqPayload, "pipeline_dlq", dlqOptions);
  return dlqPayload;
}

export function withStageMeta(payload = {}, stage) {
  return {
    ...payload,
    stage,
    updatedAt: new Date().toISOString(),
  };
}
