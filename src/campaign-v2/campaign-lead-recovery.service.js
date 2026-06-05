export const CAMPAIGN_LEAD_RECOVERY_STATE = Object.freeze({
  DEFERRED_RETRY: "deferred_retry",
  AWAITING_MAILBOX_RECOVERY: "awaiting_mailbox_recovery",
  AWAITING_POOL_RECOVERY: "awaiting_pool_recovery",
  MANUAL_ATTENTION: "manual_attention",
});

export const CAMPAIGN_LEAD_RECOVERY_REASON = Object.freeze({
  MAILBOX_COOLDOWN_ACTIVE: "mailbox_cooldown_active",
  MAILBOX_QUARANTINE_ACTIVE: "mailbox_quarantine_active",
  MAILBOX_POOL_ISOLATED: "mailbox_pool_isolated",
  MAILBOX_FOLLOWUP_CONTINUITY_BLOCKED: "mailbox_followup_continuity_blocked",
  BLOCKED_MAILBOX_REMOVED: "blocked_mailbox_removed",
});

const DISPATCH_BLOCK_REASON_TO_RECOVERY_REASON = Object.freeze({
  blocked_mailbox_quarantined: CAMPAIGN_LEAD_RECOVERY_REASON.MAILBOX_QUARANTINE_ACTIVE,
  blocked_pool_isolated: CAMPAIGN_LEAD_RECOVERY_REASON.MAILBOX_POOL_ISOLATED,
  blocked_followup_mailbox_temporarily_unavailable:
    CAMPAIGN_LEAD_RECOVERY_REASON.MAILBOX_FOLLOWUP_CONTINUITY_BLOCKED,
  blocked_mailbox_removed: CAMPAIGN_LEAD_RECOVERY_REASON.BLOCKED_MAILBOX_REMOVED,
});

const RECOVERY_POLICY_BY_REASON = Object.freeze({
  [CAMPAIGN_LEAD_RECOVERY_REASON.MAILBOX_COOLDOWN_ACTIVE]: {
    state: CAMPAIGN_LEAD_RECOVERY_STATE.DEFERRED_RETRY,
    temporary: true,
    mode: "retry_after",
  },
  [CAMPAIGN_LEAD_RECOVERY_REASON.MAILBOX_QUARANTINE_ACTIVE]: {
    state: CAMPAIGN_LEAD_RECOVERY_STATE.AWAITING_MAILBOX_RECOVERY,
    temporary: true,
    mode: "await_blocker_clear",
  },
  [CAMPAIGN_LEAD_RECOVERY_REASON.MAILBOX_POOL_ISOLATED]: {
    state: CAMPAIGN_LEAD_RECOVERY_STATE.AWAITING_POOL_RECOVERY,
    temporary: true,
    mode: "await_blocker_clear",
  },
  [CAMPAIGN_LEAD_RECOVERY_REASON.MAILBOX_FOLLOWUP_CONTINUITY_BLOCKED]: {
    state: CAMPAIGN_LEAD_RECOVERY_STATE.AWAITING_MAILBOX_RECOVERY,
    temporary: true,
    mode: "await_blocker_clear",
  },
  [CAMPAIGN_LEAD_RECOVERY_REASON.BLOCKED_MAILBOX_REMOVED]: {
    state: CAMPAIGN_LEAD_RECOVERY_STATE.MANUAL_ATTENTION,
    temporary: false,
    mode: "manual_attention",
  },
});

function normalizeReasonCode(value) {
  const normalized = String(value || "").trim();
  return normalized || null;
}

function resolveRecoveryReasonCode({ reasonCode, dispatchBlockReason } = {}) {
  const normalizedReasonCode = normalizeReasonCode(reasonCode);
  if (RECOVERY_POLICY_BY_REASON[normalizedReasonCode]) {
    return normalizedReasonCode;
  }

  const normalizedDispatchBlockReason = normalizeReasonCode(dispatchBlockReason);
  return DISPATCH_BLOCK_REASON_TO_RECOVERY_REASON[normalizedDispatchBlockReason] || null;
}

function resolveBlockedUntil({ blockedUntil, retryAfterMs }, now = new Date()) {
  if (blockedUntil instanceof Date) {
    return blockedUntil;
  }

  const retryMs = Math.max(0, Number(retryAfterMs || 0));
  if (retryMs <= 0) {
    return null;
  }

  return new Date(now.getTime() + retryMs);
}

export function clearCampaignLeadRecoveryFields() {
  return {
    recoveryState: null,
    recoveryReasonCode: null,
    recoveryTemporary: null,
    recoveryEligibleAt: null,
  };
}

export function buildCampaignLeadRecoveryFields(input = {}, now = new Date()) {
  const reasonCode = resolveRecoveryReasonCode(input);
  if (!reasonCode) {
    return clearCampaignLeadRecoveryFields();
  }

  const policy = RECOVERY_POLICY_BY_REASON[reasonCode];
  if (!policy) {
    return clearCampaignLeadRecoveryFields();
  }

  return {
    recoveryState: policy.state,
    recoveryReasonCode: reasonCode,
    recoveryTemporary: policy.temporary,
    recoveryEligibleAt: resolveBlockedUntil(input, now),
  };
}

export function getCampaignLeadRecoveryDecision(input = {}, now = new Date()) {
  const persistedReasonCode = resolveRecoveryReasonCode({
    reasonCode: input?.recoveryReasonCode,
    dispatchBlockReason: input?.dispatchBlockReason,
  });
  const persistedState = normalizeReasonCode(input?.recoveryState);
  const temporary =
    typeof input?.recoveryTemporary === "boolean" ? input.recoveryTemporary : null;
  const recoveryEligibleAt =
    input?.recoveryEligibleAt instanceof Date
      ? input.recoveryEligibleAt
      : input?.recoveryEligibleAt
        ? new Date(input.recoveryEligibleAt)
        : null;
  const nextEmailDate =
    input?.nextEmailDate instanceof Date
      ? input.nextEmailDate
      : input?.nextEmailDate
        ? new Date(input.nextEmailDate)
        : null;

  const effectiveEligibleAt =
    recoveryEligibleAt && nextEmailDate
      ? new Date(Math.max(recoveryEligibleAt.getTime(), nextEmailDate.getTime()))
      : recoveryEligibleAt || nextEmailDate || null;
  const waitMs = effectiveEligibleAt
    ? Math.max(0, effectiveEligibleAt.getTime() - now.getTime())
    : 0;

  return {
    tracked: Boolean(persistedState || persistedReasonCode),
    state: persistedState || null,
    reasonCode: persistedReasonCode,
    temporary,
    manualAttentionRequired:
      persistedState === CAMPAIGN_LEAD_RECOVERY_STATE.MANUAL_ATTENTION || temporary === false,
    eligibleForReentry:
      temporary === true &&
      (!effectiveEligibleAt || effectiveEligibleAt.getTime() <= now.getTime()),
    effectiveEligibleAt,
    waitMs,
  };
}
