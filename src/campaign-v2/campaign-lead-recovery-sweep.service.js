import LeadsCampaign from "../leads/models/leads-campaign.model.js";
import logger from "../common/utils/logger.js";
import {
  buildCampaignLeadRecoveryFields,
  CAMPAIGN_LEAD_RECOVERY_STATE,
  clearCampaignLeadRecoveryFields,
  getCampaignLeadRecoveryDecision,
} from "./campaign-lead-recovery.service.js";
import {
  FOLLOWUP_CONTINUITY_ACTION,
  FOLLOWUP_CONTINUITY_DISPATCH_BLOCK_REASON,
  resolveFollowupMailboxContinuationDecision,
} from "./campaign-followup-continuity.service.js";
import { getCampaignMailboxContainmentState } from "./campaign-mailbox-containment.service.js";
import { recordCampaignLeadRecoveryEvent } from "./ops-metrics.service.js";

const RECOVERY_SWEEP_TEMPORARY_STATES = Object.freeze([
  CAMPAIGN_LEAD_RECOVERY_STATE.DEFERRED_RETRY,
  CAMPAIGN_LEAD_RECOVERY_STATE.AWAITING_MAILBOX_RECOVERY,
  CAMPAIGN_LEAD_RECOVERY_STATE.AWAITING_POOL_RECOVERY,
]);

export function isCampaignLeadRecoverySweepEnabled() {
  return (process.env.CAMPAIGN_LEAD_RECOVERY_SWEEP_ENABLED || "true").toLowerCase() === "true";
}

export function getCampaignLeadRecoverySweepBatchSize() {
  const parsed = Number.parseInt(process.env.CAMPAIGN_LEAD_RECOVERY_SWEEP_BATCH_SIZE || "100", 10);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : 100;
}

export function getCampaignLeadRecoverySweepMinIntervalMs() {
  const parsed = Number.parseInt(
    process.env.CAMPAIGN_LEAD_RECOVERY_SWEEP_MIN_INTERVAL_MS || "30000",
    10
  );
  return Number.isInteger(parsed) && parsed > 0 ? parsed : 30000;
}

function buildDueRecoveryLeadFilter(now = new Date()) {
  return {
    recoveryTemporary: true,
    recoveryState: { $in: RECOVERY_SWEEP_TEMPORARY_STATES },
    $or: [
      { recoveryEligibleAt: { $lte: now } },
      {
        recoveryEligibleAt: null,
        nextEmailDate: { $lte: now },
      },
    ],
  };
}

function buildRecoveryReentryUpdate() {
  return {
    $set: {
      dispatchBlockReason: null,
      errorMessage: null,
      ...clearCampaignLeadRecoveryFields(),
    },
  };
}

function buildRecoveryDeferredUpdate({ containment, now }) {
  const recoveryFields = buildCampaignLeadRecoveryFields(
    {
      reasonCode: containment?.reasonCode,
      retryAfterMs: containment?.retryAfterMs,
      blockedUntil: containment?.blockedUntil,
    },
    now
  );
  const update = {
    $set: {
      dispatchBlockReason:
        containment?.reasonCode === "mailbox_pool_isolated"
          ? "blocked_pool_isolated"
          : "blocked_mailbox_quarantined",
      errorMessage:
        containment?.reasonCode === "mailbox_pool_isolated"
          ? containment?.reason
            ? `Lead recovery deferred because mailbox pool is still isolated (${containment.reason})`
            : "Lead recovery deferred because mailbox pool is still isolated"
          : containment?.reason
            ? `Lead recovery deferred because mailbox is still quarantined (${containment.reason})`
            : "Lead recovery deferred because mailbox is still quarantined",
      ...recoveryFields,
    },
  };

  if (recoveryFields?.recoveryEligibleAt instanceof Date) {
    update.$set.nextEmailDate = recoveryFields.recoveryEligibleAt;
  }

  return update;
}

function buildFollowupRecoveryDeferredUpdate({ followupDecision }) {
  const update = {
    $set: {
      dispatchBlockReason:
        followupDecision?.dispatchBlockReason || FOLLOWUP_CONTINUITY_DISPATCH_BLOCK_REASON,
      errorMessage:
        followupDecision?.errorMessage || "Lead recovery deferred because original mailbox is still unavailable",
      ...(followupDecision?.recoveryFields || {}),
    },
  };

  if (followupDecision?.recoveryFields?.recoveryEligibleAt instanceof Date) {
    update.$set.nextEmailDate = followupDecision.recoveryFields.recoveryEligibleAt;
  }

  return update;
}

export async function reconcileCampaignLeadRecoveryRecord(
  lead,
  { now = new Date(), source = "recovery_sweep" } = {}
) {
  const decision = getCampaignLeadRecoveryDecision(lead, now);
  if (!decision.tracked || !decision.temporary || !decision.eligibleForReentry) {
    return { action: "skipped", modified: false, decision };
  }

  const reasonCode = decision.reasonCode;
  if (reasonCode === "mailbox_quarantine_active" || reasonCode === "mailbox_pool_isolated") {
    if (!lead?.assignedMailboxId) {
      logger.warn("[CampaignLeadRecovery] Skipping recovery lead with missing mailbox ownership", {
        leadId: lead?._id?.toString?.() || null,
        campaignId: lead?.campaign?.toString?.() || null,
        reasonCode,
        source,
      });
      recordCampaignLeadRecoveryEvent({
        action: "skipped",
        source,
        reason: reasonCode || "missing_mailbox_ownership",
        workspaceId: lead?.workspaceId?.toString?.() || "unknown",
        recoveryState: decision.state || lead?.recoveryState || "unknown",
        campaignId: lead?.campaign?.toString?.() || "unknown",
        leadId: lead?._id?.toString?.() || "unknown",
        accountId: "unknown",
        temporary: decision.temporary,
        recoveryEligibleAt: decision.effectiveEligibleAt || lead?.recoveryEligibleAt || null,
      });
      return { action: "skipped", modified: false, decision };
    }

    const containment = await getCampaignMailboxContainmentState(lead.assignedMailboxId, now);
    if (containment?.blocked) {
      const updateResult = await LeadsCampaign.updateOne(
        { _id: lead._id },
        buildRecoveryDeferredUpdate({ containment, now })
      );
      if (Number(updateResult?.modifiedCount || 0) > 0) {
        recordCampaignLeadRecoveryEvent({
          action: "deferred",
          source,
          reason: containment.reasonCode || reasonCode || "blocked",
          workspaceId: lead?.workspaceId?.toString?.() || "unknown",
          recoveryState: lead?.recoveryState || decision.state || "unknown",
          campaignId: lead?.campaign?.toString?.() || "unknown",
          leadId: lead?._id?.toString?.() || "unknown",
          accountId: lead?.assignedMailboxId?.toString?.() || "unknown",
          temporary: true,
          recoveryEligibleAt:
            containment?.blockedUntil ||
            (Number(containment?.retryAfterMs || 0) > 0
              ? new Date(now.getTime() + Number(containment.retryAfterMs || 0))
              : null),
        });
        return { action: "deferred", modified: true, decision };
      }
      return { action: "skipped", modified: false, decision };
    }
  }

  if (reasonCode === "mailbox_followup_continuity_blocked") {
    const followupDecision = await resolveFollowupMailboxContinuationDecision({
      campaignId: lead?.campaign,
      originalMailboxId: lead?.assignedMailboxId,
      currentAccountRecord: null,
      now,
    });

    if (followupDecision?.action === FOLLOWUP_CONTINUITY_ACTION.DEFER) {
      const updateResult = await LeadsCampaign.updateOne(
        { _id: lead._id },
        buildFollowupRecoveryDeferredUpdate({ followupDecision })
      );
      if (Number(updateResult?.modifiedCount || 0) > 0) {
        recordCampaignLeadRecoveryEvent({
          action: "deferred",
          source,
          reason:
            followupDecision?.recoveryFields?.recoveryReasonCode ||
            reasonCode ||
            "followup_continuity_blocked",
          recoveryState:
            followupDecision?.recoveryFields?.recoveryState ||
            lead?.recoveryState ||
            decision.state ||
            "unknown",
          workspaceId: lead?.workspaceId?.toString?.() || "unknown",
          campaignId: lead?.campaign?.toString?.() || "unknown",
          leadId: lead?._id?.toString?.() || "unknown",
          accountId: lead?.assignedMailboxId?.toString?.() || "unknown",
          temporary: true,
          recoveryEligibleAt:
            followupDecision?.recoveryFields?.recoveryEligibleAt || lead?.recoveryEligibleAt || null,
        });
        return { action: "deferred", modified: true, decision };
      }
      return { action: "skipped", modified: false, decision };
    }

    if (followupDecision?.action === FOLLOWUP_CONTINUITY_ACTION.MANUAL_ATTENTION) {
      const updateResult = await LeadsCampaign.updateOne(
        { _id: lead._id },
        {
          $set: {
            dispatchBlockReason: followupDecision.dispatchBlockReason,
            errorMessage: followupDecision.errorMessage,
            ...(followupDecision.recoveryFields || {}),
          },
        }
      );
      if (Number(updateResult?.modifiedCount || 0) > 0) {
        recordCampaignLeadRecoveryEvent({
          action: "manual_attention",
          source,
          reason:
            followupDecision?.recoveryFields?.recoveryReasonCode ||
            followupDecision?.dispatchBlockReason ||
            "manual_attention",
          recoveryState:
            followupDecision?.recoveryFields?.recoveryState ||
            lead?.recoveryState ||
            "manual_attention",
          workspaceId: lead?.workspaceId?.toString?.() || "unknown",
          campaignId: lead?.campaign?.toString?.() || "unknown",
          leadId: lead?._id?.toString?.() || "unknown",
          accountId: lead?.assignedMailboxId?.toString?.() || "unknown",
          temporary:
            typeof followupDecision?.recoveryFields?.recoveryTemporary === "boolean"
              ? followupDecision.recoveryFields.recoveryTemporary
              : false,
          recoveryEligibleAt:
            followupDecision?.recoveryFields?.recoveryEligibleAt || null,
        });
        return { action: "manual_attention", modified: true, decision };
      }
      return { action: "skipped", modified: false, decision };
    }
  }

  const recoveredResult = await LeadsCampaign.updateOne(
    { _id: lead._id },
    buildRecoveryReentryUpdate()
  );
  if (Number(recoveredResult?.modifiedCount || 0) > 0) {
    recordCampaignLeadRecoveryEvent({
      action: "recovered",
      source,
      reason: reasonCode || "eligible_for_reentry",
      workspaceId: lead?.workspaceId?.toString?.() || "unknown",
      recoveryState: lead?.recoveryState || decision.state || "unknown",
      campaignId: lead?.campaign?.toString?.() || "unknown",
      leadId: lead?._id?.toString?.() || "unknown",
      accountId: lead?.assignedMailboxId?.toString?.() || "unknown",
      temporary: decision.temporary,
      recoveryEligibleAt: decision.effectiveEligibleAt || lead?.recoveryEligibleAt || null,
    });
    return { action: "recovered", modified: true, decision };
  }

  return { action: "skipped", modified: false, decision };
}

export async function processCampaignLeadRecoverySweep({ batchSize, now = new Date() } = {}) {
  const startedAt = Date.now();
  const effectiveBatchSize = Number.isInteger(batchSize) && batchSize > 0
    ? batchSize
    : getCampaignLeadRecoverySweepBatchSize();

  const dueLeads = await LeadsCampaign.find(buildDueRecoveryLeadFilter(now))
    .sort({ recoveryEligibleAt: 1, nextEmailDate: 1, _id: 1 })
    .limit(effectiveBatchSize)
    .select(
      "_id campaign workspaceId assignedMailboxId assignmentSource dispatchBlockReason " +
      "recoveryState recoveryReasonCode recoveryTemporary recoveryEligibleAt " +
      "nextEmailDate status currentSequence sentCount isContacted isMailSent"
    )
    .lean();

  const summary = {
    scannedCount: dueLeads.length,
    recoveredCount: 0,
    deferredCount: 0,
    skippedCount: 0,
    durationMs: 0,
  };

  for (const lead of dueLeads) {
    const result = await reconcileCampaignLeadRecoveryRecord(lead, {
      now,
      source: "recovery_sweep",
    });
    if (result.action === "recovered") {
      summary.recoveredCount += 1;
    } else if (result.action === "deferred" || result.action === "manual_attention") {
      summary.deferredCount += 1;
    } else {
      summary.skippedCount += 1;
    }
  }

  summary.durationMs = Date.now() - startedAt;

  if (summary.scannedCount > 0) {
    logger.info("[CampaignLeadRecoverySweep] Pass completed", summary);
  }

  return summary;
}
