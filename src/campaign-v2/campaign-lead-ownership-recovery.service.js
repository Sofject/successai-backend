import LeadStatus from "../leads/enum/lead-status.enum.js";
import LeadsCampaign from "../leads/models/leads-campaign.model.js";
import { clearCampaignLeadRecoveryFields } from "./campaign-lead-recovery.service.js";

export const CAMPAIGN_LEAD_OWNERSHIP_RELEASE_REASON = Object.freeze({
  MAILBOX_QUARANTINED: "mailbox_quarantined",
  MAILBOX_POOL_ISOLATED: "mailbox_pool_isolated",
  ZERO_PROGRESS: "zero_progress_mailbox_execution",
});

function normalizeLeadIds(leadIds = []) {
  return Array.isArray(leadIds) ? leadIds.filter(Boolean) : [];
}

function buildOwnershipReleaseMessage(reason) {
  switch (reason) {
    case CAMPAIGN_LEAD_OWNERSHIP_RELEASE_REASON.MAILBOX_QUARANTINED:
      return "Fresh lead released from quarantined mailbox ownership";
    case CAMPAIGN_LEAD_OWNERSHIP_RELEASE_REASON.MAILBOX_POOL_ISOLATED:
      return "Fresh lead released from isolated mailbox pool ownership";
    case CAMPAIGN_LEAD_OWNERSHIP_RELEASE_REASON.ZERO_PROGRESS:
      return "Fresh lead mailbox ownership released after zero-progress mailbox execution";
    default:
      return "Fresh lead mailbox ownership released for reassignment";
  }
}

export async function releaseFreshLeadsFromMailboxOwnership({
  campaignId,
  mailboxId,
  leadIds = [],
  reason,
} = {}) {
  const normalizedLeadIds = normalizeLeadIds(leadIds);
  if (!campaignId || !mailboxId || normalizedLeadIds.length === 0) {
    return {
      matchedCount: 0,
      modifiedCount: 0,
      skipped: true,
      reason: "invalid_release_input",
    };
  }

  const update = {
    $unset: {
      assignedMailboxId: "",
      assignmentSource: "",
      lastMailboxAssignmentAt: "",
      dispatchBlockReason: "",
    },
    $set: {
      errorMessage: buildOwnershipReleaseMessage(reason),
      nextEmailDate: null,
      ...clearCampaignLeadRecoveryFields(),
    },
  };

  const result = await LeadsCampaign.updateMany(
    {
      _id: { $in: normalizedLeadIds },
      campaign: campaignId,
      status: LeadStatus.NotContacted,
      currentSequence: 0,
      sentCount: 0,
      isContacted: false,
      isMailSent: false,
      assignedMailboxId: mailboxId,
      assignmentSource: "initial_send",
    },
    update
  );

  return {
    matchedCount: Number(result?.matchedCount || 0),
    modifiedCount: Number(result?.modifiedCount || 0),
    skipped: false,
    reason: reason || null,
  };
}
