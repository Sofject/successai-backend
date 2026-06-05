import Campaign from "../campaigns/models/campaign.model.js";
import Account from "../account/models/account.model.js";
import { getAccountArchitectureHealthSnapshot } from "../account/account-architecture-health.service.js";
import { getCampaignMailboxQuarantineSnapshot } from "./campaign-mailbox-quarantine.service.js";
import { getCampaignMailboxPoolIsolationSnapshotsForAccounts } from "./campaign-mailbox-pool-isolation.service.js";
import { buildCampaignLeadRecoveryFields } from "./campaign-lead-recovery.service.js";

export const FOLLOWUP_CONTINUITY_ACTION = Object.freeze({
  CONTINUE: "continue",
  DEFER: "defer",
  MANUAL_ATTENTION: "manual_attention",
});

export const FOLLOWUP_CONTINUITY_DISPATCH_BLOCK_REASON =
  "blocked_followup_mailbox_temporarily_unavailable";

function normalizeText(value) {
  const normalized = String(value || "").trim();
  return normalized || null;
}

function getFollowupRecoveryRetryMs() {
  const parsed = Number.parseInt(
    process.env.CAMPAIGN_FOLLOWUP_RECOVERY_RECHECK_MS || String(30 * 60 * 1000),
    10
  );
  return Number.isInteger(parsed) && parsed > 0 ? parsed : 30 * 60 * 1000;
}

function buildDeferredDecision({ accountRecord, originalMailboxId, message, reason }, now = new Date()) {
  return {
    action: FOLLOWUP_CONTINUITY_ACTION.DEFER,
    assignedMailboxId:
      accountRecord?.accountToUse?._id || accountRecord?._id || originalMailboxId || null,
    dispatchBlockReason: FOLLOWUP_CONTINUITY_DISPATCH_BLOCK_REASON,
    errorMessage: message,
    recoveryFields: buildCampaignLeadRecoveryFields(
      {
        reasonCode: "mailbox_followup_continuity_blocked",
        blockedUntil: new Date(now.getTime() + getFollowupRecoveryRetryMs()),
      },
      now
    ),
    ownershipReason: reason || "followup_mailbox_temporarily_unavailable",
  };
}

function buildManualAttentionDecision({ accountRecord, originalMailboxId, message, reason }) {
  return {
    action: FOLLOWUP_CONTINUITY_ACTION.MANUAL_ATTENTION,
    assignedMailboxId:
      accountRecord?.accountToUse?._id || accountRecord?._id || originalMailboxId || null,
    dispatchBlockReason: "blocked_mailbox_removed",
    errorMessage: message,
    recoveryFields: buildCampaignLeadRecoveryFields({
      dispatchBlockReason: "blocked_mailbox_removed",
    }),
    ownershipReason: reason || "mailbox_removed_from_campaign",
  };
}

async function loadFollowupMailboxRecord({ campaignId, originalMailboxId }) {
  if (!campaignId || !originalMailboxId) {
    return { campaign: null, accountRecord: null };
  }

  const [campaign, accountToUse] = await Promise.all([
    Campaign.findById(campaignId).select("options.emailAccounts workspaceId").lean(),
    Account.findById(originalMailboxId).lean(),
  ]);

  if (!accountToUse) {
    return { campaign, accountRecord: null };
  }

  const poolIsolation =
    (await getCampaignMailboxPoolIsolationSnapshotsForAccounts([accountToUse])).get(
      accountToUse?._id?.toString?.() || ""
    ) || null;

  return {
    campaign,
    accountRecord: {
      email: accountToUse.email,
      status: true,
      accountExhausted: false,
      isPaused:
        accountToUse.status === "paused" ||
        getAccountArchitectureHealthSnapshot(accountToUse).connectionHealth === "paused",
      accountToUse,
      health: getAccountArchitectureHealthSnapshot(accountToUse),
      quarantine: getCampaignMailboxQuarantineSnapshot(accountToUse),
      poolIsolation,
    },
  };
}

export async function resolveFollowupMailboxContinuationDecision({
  campaignId = null,
  originalMailboxId,
  validAccountsMap = null,
  allAccountsMap = null,
  currentAccountRecord = null,
  now = new Date(),
} = {}) {
  const originalMailboxKey = originalMailboxId?.toString?.() || originalMailboxId || null;
  if (!originalMailboxKey) {
    return null;
  }

  const validEntry =
    validAccountsMap instanceof Map ? validAccountsMap.get(originalMailboxKey) || null : null;
  if (validEntry) {
    return {
      action: FOLLOWUP_CONTINUITY_ACTION.CONTINUE,
      accountRecord: validEntry,
      assignedMailboxId: validEntry?.accountToUse?._id || originalMailboxKey,
      ownershipReason: "previous_mailbox_reused",
    };
  }

  let accountRecord =
    currentAccountRecord ||
    (allAccountsMap instanceof Map ? allAccountsMap.get(originalMailboxKey) || null : null);
  let campaignRecord = null;

  if (!accountRecord && campaignId) {
    const loaded = await loadFollowupMailboxRecord({ campaignId, originalMailboxId: originalMailboxKey });
    accountRecord = loaded.accountRecord;
    campaignRecord = loaded.campaign;
  }

  if (!accountRecord?.accountToUse) {
    return buildManualAttentionDecision({
      accountRecord,
      originalMailboxId: originalMailboxKey,
      message: "Original mailbox was removed from the platform",
      reason: "mailbox_removed_from_platform",
    });
  }

  const campaignEmails = Array.isArray(campaignRecord?.options?.emailAccounts)
    ? campaignRecord.options.emailAccounts
    : null;
  if (campaignEmails && !campaignEmails.includes(accountRecord?.accountToUse?.email)) {
    return buildManualAttentionDecision({
      accountRecord,
      originalMailboxId: originalMailboxKey,
      message: "Original mailbox is no longer available in this campaign",
      reason: "mailbox_removed_from_campaign",
    });
  }

  if (accountRecord?.quarantine?.active) {
    return {
      action: FOLLOWUP_CONTINUITY_ACTION.DEFER,
      assignedMailboxId: accountRecord?.accountToUse?._id || originalMailboxKey,
      dispatchBlockReason: "blocked_mailbox_quarantined",
      errorMessage: accountRecord?.quarantine?.quarantineReason
        ? `Original mailbox is temporarily quarantined (${accountRecord.quarantine.quarantineReason})`
        : "Original mailbox is temporarily quarantined",
      recoveryFields: buildCampaignLeadRecoveryFields({
        dispatchBlockReason: "blocked_mailbox_quarantined",
        blockedUntil: accountRecord?.quarantine?.quarantinedUntil || null,
      }),
      ownershipReason: "mailbox_quarantined",
      quarantine: accountRecord.quarantine,
      accountRecord,
    };
  }

  if (accountRecord?.poolIsolation?.active) {
    return {
      action: FOLLOWUP_CONTINUITY_ACTION.DEFER,
      assignedMailboxId: accountRecord?.accountToUse?._id || originalMailboxKey,
      dispatchBlockReason: "blocked_pool_isolated",
      errorMessage: accountRecord?.poolIsolation?.reason
        ? `Original mailbox pool is temporarily isolated (${accountRecord.poolIsolation.reason})`
        : "Original mailbox pool is temporarily isolated",
      recoveryFields: buildCampaignLeadRecoveryFields({
        dispatchBlockReason: "blocked_pool_isolated",
        blockedUntil: accountRecord?.poolIsolation?.earliestBlockedUntil || null,
      }),
      ownershipReason: "mailbox_pool_isolated",
      poolIsolation: accountRecord.poolIsolation,
      accountRecord,
    };
  }

  const health = accountRecord?.health || null;
  const reconnectReason = normalizeText(health?.reconnectReason) || normalizeText(health?.connectionHealth);

  if (accountRecord?.isPaused) {
    return buildDeferredDecision({
      accountRecord,
      originalMailboxId: originalMailboxKey,
      message: "Original mailbox is temporarily paused",
      reason: "followup_mailbox_paused",
    }, now);
  }

  if (accountRecord?.accountExhausted) {
    return buildDeferredDecision({
      accountRecord,
      originalMailboxId: originalMailboxKey,
      message: "Original mailbox has reached sending limit for now",
      reason: "followup_mailbox_exhausted",
    }, now);
  }

  if (health && !health.isOperationalForCampaigns) {
    return buildDeferredDecision({
      accountRecord,
      originalMailboxId: originalMailboxKey,
      message: reconnectReason
        ? `Original mailbox temporarily requires attention (${reconnectReason})`
        : "Original mailbox temporarily requires attention",
      reason: "followup_mailbox_requires_attention",
    }, now);
  }

  return buildManualAttentionDecision({
    accountRecord,
    originalMailboxId: originalMailboxKey,
    message: "Original mailbox is no longer available in this campaign",
    reason: "mailbox_removed_from_campaign",
  });
}
