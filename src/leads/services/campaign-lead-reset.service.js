import LeadStatus from "../enum/lead-status.enum.js";

export function resetLeadForFreshCampaignInsert(lead = {}, overrides = {}) {
  const {
    _id,
    id,
    createdAt,
    updatedAt,
    assignedMailboxId,
    assignmentSource,
    dispatchBlockReason,
    recoveryState,
    recoveryReasonCode,
    recoveryTemporary,
    recoveryEligibleAt,
    lastMailboxAssignmentAt,
    nextEmailDate,
    ...rest
  } = lead;

  return {
    ...rest,
    status: LeadStatus.NotContacted,
    currentSequence: 0,
    sentCount: 0,
    errorCount: 0,
    isContacted: false,
    isFailed: false,
    isMailSent: false,
    isRead: false,
    replied: false,
    bounced: false,
    clicked: false,
    opened: false,
    open: false,
    assignedMailboxId: null,
    assignmentSource: null,
    dispatchBlockReason: null,
    recoveryState: null,
    recoveryReasonCode: null,
    recoveryTemporary: null,
    recoveryEligibleAt: null,
    lastMailboxAssignmentAt: null,
    nextEmailDate: null,
    ...overrides,
  };
}

