import Account from "../account/models/account.model.js";
import { getCampaignMailboxPoolIsolationSnapshotsForAccounts } from "./campaign-mailbox-pool-isolation.service.js";
import { getCampaignMailboxQuarantineSnapshot } from "./campaign-mailbox-quarantine.service.js";

export const CAMPAIGN_MAILBOX_CONTAINMENT_REASON = Object.freeze({
  QUARANTINED: "mailbox_quarantine_active",
  POOL_ISOLATED: "mailbox_pool_isolated",
});

function toRetryAfterMs(blockedUntil, now = new Date()) {
  if (!(blockedUntil instanceof Date)) return 0;
  return Math.max(0, blockedUntil.getTime() - now.getTime());
}

function normalizeText(value) {
  const normalized = String(value || "").trim();
  return normalized || null;
}

export async function getCampaignMailboxContainmentState(accountOrId, now = new Date()) {
  let account = accountOrId;

  if (!accountOrId) {
    return { blocked: false, account: null, reasonCode: null, retryAfterMs: 0 };
  }

  if (
    typeof accountOrId === "string" ||
    typeof accountOrId?.toString === "function" && !accountOrId?._id
  ) {
    account = await Account.findById(accountOrId, {
      workspaceId: 1,
      provider: 1,
      email: 1,
      domain: 1,
      campaignHealth: 1,
    }).lean();
  }

  if (!account?._id) {
    return { blocked: false, account: null, reasonCode: null, retryAfterMs: 0 };
  }

  const quarantine = getCampaignMailboxQuarantineSnapshot(account, now);
  if (quarantine.active) {
    return {
      blocked: true,
      account,
      reasonCode: CAMPAIGN_MAILBOX_CONTAINMENT_REASON.QUARANTINED,
      retryAfterMs: toRetryAfterMs(quarantine.quarantinedUntil, now),
      blockedUntil: quarantine.quarantinedUntil || null,
      quarantine,
      poolIsolation: null,
      reason:
        normalizeText(quarantine.quarantineReason) ||
        normalizeText(quarantine.quarantineFailureClass) ||
        "quarantined",
    };
  }

  const poolIsolation =
    (await getCampaignMailboxPoolIsolationSnapshotsForAccounts([account], now)).get(
      account?._id?.toString?.() || ""
    ) || null;

  if (poolIsolation?.active) {
    const blockedUntil = poolIsolation.earliestBlockedUntil || null;
    return {
      blocked: true,
      account,
      reasonCode: CAMPAIGN_MAILBOX_CONTAINMENT_REASON.POOL_ISOLATED,
      retryAfterMs: toRetryAfterMs(blockedUntil, now),
      blockedUntil,
      quarantine,
      poolIsolation,
      reason: normalizeText(poolIsolation.reason) || "pool_isolated",
    };
  }

  return {
    blocked: false,
    account,
    reasonCode: null,
    retryAfterMs: 0,
    blockedUntil: null,
    quarantine,
    poolIsolation,
    reason: null,
  };
}
