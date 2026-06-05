import CampaignSequence from "../campaigns/models/campaign-sequence.model.js";
import CampaignEmail from "../campaigns/models/campaign-email.model.js";
import LeadsCampaign from "../leads/models/leads-campaign.model.js";
import LeadStatus from "../leads/enum/lead-status.enum.js";
import { clearCampaignLeadRecoveryFields } from "./campaign-lead-recovery.service.js";

export async function buildCanonicalLeadStateFromCampaignHistory({
  campaignId,
  leadId,
  fallbackSequenceStep,
  fallbackSentAt,
}) {
  const latestEmail = await CampaignEmail.findOne({
    campaign_id: campaignId,
    lead_id: leadId,
  })
    .sort({ sequence_step: -1, createdAt: -1, _id: -1 })
    .select({ sequence_step: 1, createdAt: 1 })
    .lean();

  const effectiveStep = Number(
    latestEmail?.sequence_step || fallbackSequenceStep || 1
  );
  const effectiveSentAt = latestEmail?.createdAt
    ? new Date(latestEmail.createdAt)
    : new Date(fallbackSentAt || Date.now());
  const sentCount = await CampaignEmail.countDocuments({
    campaign_id: campaignId,
    lead_id: leadId,
  });
  const nextSequence = await CampaignSequence.findOne({
    campaign: campaignId,
    step: effectiveStep + 1,
  })
    .select({ _id: 1, waitDays: 1 })
    .lean();

  return {
    effectiveStep,
    sentCount,
    nextSequence,
    nextEmailDate: nextSequence
      ? new Date(
          effectiveSentAt.getTime() +
            Number(nextSequence?.waitDays || 0) * 24 * 60 * 60 * 1000
        )
      : null,
  };
}

export async function syncLeadStateFromCampaignHistory({
  campaignId,
  leadId,
  fallbackSequenceStep,
  fallbackSentAt,
}) {
  const canonicalLeadState = await buildCanonicalLeadStateFromCampaignHistory({
    campaignId,
    leadId,
    fallbackSequenceStep,
    fallbackSentAt,
  });
  if (!canonicalLeadState?.sentCount) {
    return {
      matchedCount: 0,
      modifiedCount: 0,
      acknowledged: true,
      noOpReason: "no_campaign_email_history",
    };
  }
  const targetLeadStatus = canonicalLeadState?.nextSequence
    ? LeadStatus.Contacted
    : LeadStatus.Completed;

  return LeadsCampaign.updateOne(
    { _id: leadId },
    {
      $set: {
        status: targetLeadStatus,
        currentSequence: canonicalLeadState.effectiveStep,
        isContacted: true,
        isMailSent: true,
        nextEmailDate: canonicalLeadState.nextEmailDate,
        sentCount: canonicalLeadState.sentCount,
        ...clearCampaignLeadRecoveryFields(),
      },
    }
  );
}
