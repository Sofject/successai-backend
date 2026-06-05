import LeadsCampaign from "../leads/models/leads-campaign.model.js";
import LeadStatus from "../leads/enum/lead-status.enum.js";
import logger from "../common/utils/logger.js";
import {
  buildCampaignLeadRecoveryFields,
  clearCampaignLeadRecoveryFields,
  getCampaignLeadRecoveryDecision,
} from "./campaign-lead-recovery.service.js";
import { reconcileCampaignLeadRecoveryRecord } from "./campaign-lead-recovery-sweep.service.js";
import { recordCampaignLeadRecoveryEvent } from "./ops-metrics.service.js";

function parsePositiveInt(value, fallback) {
  const parsed = Number.parseInt(value, 10);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : fallback;
}

export function isCampaignLeadReconciliationEnabled() {
  return (process.env.CAMPAIGN_LEAD_RECONCILIATION_ENABLED || "true").toLowerCase() === "true";
}

export function getCampaignLeadReconciliationBatchSize() {
  return parsePositiveInt(process.env.CAMPAIGN_LEAD_RECONCILIATION_BATCH_SIZE || "50", 50);
}

export function getCampaignLeadReconciliationMinIntervalMs() {
  return parsePositiveInt(
    process.env.CAMPAIGN_LEAD_RECONCILIATION_MIN_INTERVAL_MS || "120000",
    120000
  );
}

export function getCampaignLeadReconciliationStaleAfterMs() {
  return parsePositiveInt(
    process.env.CAMPAIGN_LEAD_RECONCILIATION_STALE_AFTER_MS || "900000",
    900000
  );
}

function buildStaleRecoveryLeadFilter(now = new Date(), staleAfterMs = getCampaignLeadReconciliationStaleAfterMs()) {
  const staleBefore = new Date(now.getTime() - staleAfterMs);
  return {
    recoveryState: { $exists: true, $ne: null },
    $or: [
      {
        recoveryTemporary: true,
        $or: [
          { recoveryEligibleAt: { $lte: staleBefore } },
          {
            recoveryEligibleAt: null,
            nextEmailDate: { $lte: staleBefore },
          },
        ],
      },
      {
        recoveryTemporary: true,
        assignedMailboxId: null,
        updatedAt: { $lte: staleBefore },
      },
    ],
  };
}

function isFreshInitialLead(lead) {
  return (
    lead?.status === LeadStatus.NotContacted &&
    Number(lead?.currentSequence || 0) === 0 &&
    Number(lead?.sentCount || 0) === 0 &&
    lead?.isContacted !== true &&
    lead?.isMailSent !== true
  );
}

async function reconcileStaleLeadWithMissingOwnership(lead, now = new Date()) {
  const decision = getCampaignLeadRecoveryDecision(lead, now);
  const workspaceId = lead?.workspaceId?.toString?.() || "unknown";
  const campaignId = lead?.campaign?.toString?.() || "unknown";
  const leadId = lead?._id?.toString?.() || "unknown";

  if (isFreshInitialLead(lead)) {
    const updateResult = await LeadsCampaign.updateOne(
      {
        _id: lead._id,
        campaign: lead.campaign,
        assignedMailboxId: null,
      },
      {
        $unset: {
          assignmentSource: "",
          lastMailboxAssignmentAt: "",
        },
        $set: {
          dispatchBlockReason: null,
          errorMessage: null,
          nextEmailDate: null,
          ...clearCampaignLeadRecoveryFields(),
        },
      }
    );
    if (Number(updateResult?.modifiedCount || 0) > 0) {
      recordCampaignLeadRecoveryEvent({
        action: "released",
        source: "stale_reconciliation",
        reason: decision.reasonCode || "stale_missing_mailbox_ownership",
        recoveryState: lead?.recoveryState || decision.state || "unknown",
        workspaceId,
        campaignId,
        leadId,
        accountId: "unknown",
        temporary: true,
        recoveryEligibleAt: lead?.recoveryEligibleAt || null,
      });
      return { action: "released", modified: true };
    }
    return { action: "skipped", modified: false };
  }

  const updateResult = await LeadsCampaign.updateOne(
    { _id: lead._id },
    {
      $set: {
        dispatchBlockReason: "blocked_mailbox_removed",
        errorMessage: "Stale containment state lost mailbox ownership and now requires manual attention",
        nextEmailDate: null,
        ...buildCampaignLeadRecoveryFields({
          dispatchBlockReason: "blocked_mailbox_removed",
        }),
      },
    }
  );

  if (Number(updateResult?.modifiedCount || 0) > 0) {
    logger.warn("[CampaignLeadReconciliation] Escalated stale containment state with missing mailbox ownership", {
      leadId,
      campaignId,
      source: "stale_reconciliation",
    });
    recordCampaignLeadRecoveryEvent({
      action: "manual_attention",
      source: "stale_reconciliation",
      reason: "stale_missing_mailbox_ownership",
      recoveryState: "manual_attention",
      workspaceId,
      campaignId,
      leadId,
      accountId: "unknown",
      temporary: false,
      recoveryEligibleAt: null,
    });
    return { action: "manual_attention", modified: true };
  }

  return { action: "skipped", modified: false };
}

export async function processCampaignLeadReconciliationSweep({
  batchSize,
  now = new Date(),
} = {}) {
  const startedAt = Date.now();
  const effectiveBatchSize =
    Number.isInteger(batchSize) && batchSize > 0
      ? batchSize
      : getCampaignLeadReconciliationBatchSize();

  const staleLeads = await LeadsCampaign.find(
    buildStaleRecoveryLeadFilter(now, getCampaignLeadReconciliationStaleAfterMs())
  )
    .sort({ recoveryEligibleAt: 1, nextEmailDate: 1, updatedAt: 1, _id: 1 })
    .limit(effectiveBatchSize)
    .select(
      "_id campaign workspaceId assignedMailboxId assignmentSource dispatchBlockReason " +
      "recoveryState recoveryReasonCode recoveryTemporary recoveryEligibleAt nextEmailDate " +
      "status currentSequence sentCount isContacted isMailSent updatedAt"
    )
    .lean();

  const summary = {
    scannedCount: staleLeads.length,
    reconciledCount: 0,
    releasedCount: 0,
    deferredCount: 0,
    escalatedCount: 0,
    skippedCount: 0,
    durationMs: 0,
  };

  for (const lead of staleLeads) {
    let result;
    if (!lead?.assignedMailboxId && lead?.recoveryTemporary === true) {
      result = await reconcileStaleLeadWithMissingOwnership(lead, now);
    } else {
      result = await reconcileCampaignLeadRecoveryRecord(lead, {
        now,
        source: "stale_reconciliation",
      });
    }

    if (result?.action === "released") {
      summary.releasedCount += 1;
      summary.reconciledCount += 1;
    } else if (result?.action === "recovered") {
      summary.reconciledCount += 1;
    } else if (result?.action === "deferred") {
      summary.deferredCount += 1;
    } else if (result?.action === "manual_attention") {
      summary.escalatedCount += 1;
    } else {
      summary.skippedCount += 1;
    }
  }

  summary.durationMs = Date.now() - startedAt;

  if (summary.scannedCount > 0) {
    logger.info("[CampaignLeadReconciliation] Pass completed", summary);
  }

  return summary;
}
