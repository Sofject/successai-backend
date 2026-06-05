import LeadStatus from "../leads/enum/lead-status.enum.js";
import {
  buildCampaignLeadRecoveryFields,
  clearCampaignLeadRecoveryFields,
} from "./campaign-lead-recovery.service.js";

function normalizeReasonCode(reasonCode) {
  const value = String(reasonCode || "").trim();
  return value || "provider_error";
}

function normalizeProviderErrorMessage(message) {
  const normalized = String(message || "").replace(/\s+/g, " ").trim();
  if (!normalized) return "";
  return normalized.slice(0, 220);
}

export function buildFinalizeFailureLeadTransition(payload = {}) {
  const reasonCode = normalizeReasonCode(payload?.sendResult?.reasonCode);
  const sendStatus = String(payload?.sendResult?.status || "").toLowerCase();
  const providerErrorMessage = normalizeProviderErrorMessage(
    payload?.sendResult?.errorMessage
  );
  const errorSuffix = providerErrorMessage
    ? `: ${providerErrorMessage}`
    : "";
  const stableErrorMessage =
    sendStatus === "deferred"
      ? `Pipeline deferred (${reasonCode})${errorSuffix}`
      : `Pipeline send failed (${reasonCode})${errorSuffix}`;
  const retryAfterMs = Math.max(0, Number(payload?.sendResult?.retryAfterMs || 0));
  const shouldReleaseInitialMailboxAssignment =
    reasonCode === "account_inflight_busy" &&
    Number(payload?.sequenceStep || 1) === 1;
  const filterOr = [
    { isRead: { $ne: false } },
    { errorMessage: { $ne: stableErrorMessage } },
  ];
  const update = {
    $set: {
      isRead: false,
      errorMessage: stableErrorMessage,
      ...clearCampaignLeadRecoveryFields(),
    },
  };

  const recoveryFields = buildCampaignLeadRecoveryFields({
    reasonCode,
    retryAfterMs,
  });
  if (recoveryFields.recoveryState) {
    Object.assign(update.$set, recoveryFields);
  }
  const targetRecoveryFields = {
    recoveryState: update.$set.recoveryState,
    recoveryReasonCode: update.$set.recoveryReasonCode,
    recoveryTemporary: update.$set.recoveryTemporary,
    recoveryEligibleAt: update.$set.recoveryEligibleAt,
  };
  filterOr.push({ recoveryState: { $ne: targetRecoveryFields.recoveryState } });
  filterOr.push({ recoveryReasonCode: { $ne: targetRecoveryFields.recoveryReasonCode } });
  filterOr.push({ recoveryTemporary: { $ne: targetRecoveryFields.recoveryTemporary } });
  filterOr.push({ recoveryEligibleAt: { $ne: targetRecoveryFields.recoveryEligibleAt } });

  if (reasonCode === "mailbox_cooldown_active" && retryAfterMs > 0) {
    // Add random jitter (0–30 % of retryAfterMs, capped at 60 s) so leads that all
    // hit cooldown at the same moment are spread across a window instead of all
    // becoming ready at the exact same millisecond (thundering herd).
    const jitterMs = Math.floor(Math.random() * Math.min(retryAfterMs * 0.3, 60_000));
    update.$set.nextEmailDate = new Date(Date.now() + retryAfterMs + jitterMs);
    filterOr.push(
      { nextEmailDate: { $exists: false } },
      { nextEmailDate: { $lt: update.$set.nextEmailDate } }
    );
  }

  if (
    (reasonCode === "mailbox_quarantine_active" || reasonCode === "mailbox_pool_isolated") &&
    retryAfterMs > 0
  ) {
    const jitterMs = Math.floor(Math.random() * Math.min(retryAfterMs * 0.3, 60_000));
    update.$set.nextEmailDate = new Date(Date.now() + retryAfterMs + jitterMs);
    filterOr.push(
      { nextEmailDate: { $exists: false } },
      { nextEmailDate: { $lt: update.$set.nextEmailDate } }
    );
  }

  if (shouldReleaseInitialMailboxAssignment) {
    filterOr.push(
      { assignedMailboxId: { $exists: true, $ne: null } },
      { assignmentSource: { $exists: true, $ne: null } },
      { lastMailboxAssignmentAt: { $exists: true } }
    );
    update.$unset = {
      assignedMailboxId: "",
      assignmentSource: "",
      lastMailboxAssignmentAt: "",
      dispatchBlockReason: "",
    };
  }

  return {
    filter: {
      _id: payload?.leadId,
      ...(shouldReleaseInitialMailboxAssignment
        ? { status: LeadStatus.NotContacted }
        : {}),
      $or: filterOr,
    },
    update,
    stableErrorMessage,
  };
}

export function buildFinalizeSentLeadTransition(payload = {}) {
  return {
    filter: {
      _id: payload?.leadId,
      $or: [
        { status: { $ne: LeadStatus.Contacted } },
        { isRead: { $ne: false } },
        { errorMessage: { $ne: null } },
        { recoveryState: { $ne: null } },
        { recoveryReasonCode: { $ne: null } },
        { recoveryTemporary: { $ne: null } },
        { recoveryEligibleAt: { $ne: null } },
      ],
    },
    update: {
      $set: {
        status: LeadStatus.Contacted,
        isRead: false,
        errorMessage: null,
        ...clearCampaignLeadRecoveryFields(),
      },
    },
  };
}
