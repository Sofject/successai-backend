import Account from "../account/models/account.model.js";
import logger from "../common/utils/logger.js";
import {
  CAMPAIGN_MAILBOX_QUARANTINE_SOURCE,
  getCampaignMailboxQuarantineSnapshot,
} from "./campaign-mailbox-quarantine.service.js";
import { recordCampaignMailboxQuarantineEvent } from "./ops-metrics.service.js";

const DEFAULT_FAILURE_THRESHOLD = 3;
const DEFAULT_FAILURE_WINDOW_MINUTES = 30;
const DEFAULT_QUARANTINE_HOURS = 24;

function toPositiveInteger(value, fallback) {
  const parsed = Number.parseInt(value, 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

function getPolicyConfig() {
  return {
    failureThreshold: toPositiveInteger(
      process.env.CAMPAIGN_MAILBOX_QUARANTINE_FAILURE_THRESHOLD,
      DEFAULT_FAILURE_THRESHOLD
    ),
    failureWindowMs:
      toPositiveInteger(
        process.env.CAMPAIGN_MAILBOX_QUARANTINE_WINDOW_MINUTES,
        DEFAULT_FAILURE_WINDOW_MINUTES
      ) * 60 * 1000,
    quarantineMs:
      toPositiveInteger(
        process.env.CAMPAIGN_MAILBOX_QUARANTINE_HOURS,
        DEFAULT_QUARANTINE_HOURS
      ) * 60 * 60 * 1000,
  };
}

function normalizeText(value, fallback = null) {
  const normalized = String(value || "").trim();
  return normalized || fallback;
}

function isFailureWindowExpired(startedAt, now, failureWindowMs) {
  if (!(startedAt instanceof Date)) return true;
  return now.getTime() - startedAt.getTime() >= failureWindowMs;
}

function buildQuarantineReason(sendResult = {}) {
  return (
    normalizeText(sendResult?.reasonCode) ||
    normalizeText(sendResult?.canonicalFailureClass) ||
    normalizeText(sendResult?.mailboxFailureClass) ||
    "unknown"
  );
}

export async function recordCampaignMailboxFailureForQuarantine({
  accountId = null,
  campaignId = null,
  leadId = null,
  traceId = null,
  sendResult = {},
} = {}) {
  if (!accountId) {
    return { applied: false, reason: "missing_account_id" };
  }

  if (sendResult?.mailboxRelevant !== true || sendResult?.quarantineEligible !== true) {
    return { applied: false, reason: "failure_not_quarantine_eligible" };
  }

  const config = getPolicyConfig();
  const now = new Date();
  const account = await Account.findById(accountId, {
    workspaceId: 1,
    provider: 1,
    email: 1,
    campaignHealth: 1,
  }).lean();

  if (!account) {
    return { applied: false, reason: "account_not_found" };
  }

  const snapshot = getCampaignMailboxQuarantineSnapshot(account, now);
  const currentSource = snapshot?.quarantineSource || null;
  const lastFailureReason = buildQuarantineReason(sendResult);
  const baseSet = {
    "campaignHealth.lastFailureAt": now,
    "campaignHealth.lastFailureReason": lastFailureReason,
    "campaignHealth.lastFailureMessage": normalizeText(sendResult?.errorMessage),
  };

  if (snapshot.active) {
    await Account.findByIdAndUpdate(accountId, { $set: baseSet });
    recordCampaignMailboxQuarantineEvent({
      action: "observed_active",
      source: "finalize_failure_policy",
      reason: lastFailureReason,
      workspaceId: String(account?.workspaceId || "unknown"),
      campaignId: String(campaignId || "unknown"),
      accountId: String(account?._id || accountId || "unknown"),
      provider: account?.provider || "unknown",
      active: true,
      leadCount: 1,
      quarantinedUntil: snapshot?.quarantinedUntil || null,
    });
    return {
      applied: true,
      action: "observed_active",
      reason:
        currentSource === CAMPAIGN_MAILBOX_QUARANTINE_SOURCE.AUTOMATIC
          ? "automatic_quarantine_active"
          : "external_quarantine_active",
      thresholdReached: false,
    };
  }

  const windowStartedAt = snapshot?.failureWindowStartedAt;
  const shouldResetWindow =
    Number(snapshot?.failureWindowCount || 0) <= 0 ||
    isFailureWindowExpired(windowStartedAt, now, config.failureWindowMs);
  const nextFailureWindowStartedAt = shouldResetWindow ? now : windowStartedAt;
  const nextFailureWindowCount = shouldResetWindow
    ? 1
    : Number(snapshot?.failureWindowCount || 0) + 1;
  const thresholdReached = nextFailureWindowCount >= config.failureThreshold;
  const update = {
    ...baseSet,
    "campaignHealth.failureWindowStartedAt": nextFailureWindowStartedAt,
    "campaignHealth.failureWindowCount": nextFailureWindowCount,
  };

  if (snapshot?.quarantined === true && snapshot?.active !== true && !thresholdReached) {
    update["campaignHealth.quarantined"] = false;
    update["campaignHealth.quarantineReason"] = null;
    update["campaignHealth.quarantineFailureClass"] = null;
    update["campaignHealth.quarantineSource"] = null;
    update["campaignHealth.quarantinedAt"] = null;
    update["campaignHealth.quarantinedUntil"] = null;
    update["campaignHealth.lastReleasedAt"] = now;
  }

  let action = "window_updated";
  let active = false;
  let quarantinedUntil = null;

  if (thresholdReached) {
    quarantinedUntil = new Date(now.getTime() + config.quarantineMs);
    update["campaignHealth.quarantined"] = true;
    update["campaignHealth.quarantineReason"] = lastFailureReason;
    update["campaignHealth.quarantineFailureClass"] =
      normalizeText(sendResult?.mailboxFailureClass) ||
      normalizeText(sendResult?.canonicalFailureClass);
    update["campaignHealth.quarantineSource"] = CAMPAIGN_MAILBOX_QUARANTINE_SOURCE.AUTOMATIC;
    update["campaignHealth.quarantinedAt"] = now;
    update["campaignHealth.quarantinedUntil"] = quarantinedUntil;
    action = "started";
    active = true;
  }

  await Account.findByIdAndUpdate(accountId, { $set: update });

  recordCampaignMailboxQuarantineEvent({
    action,
    source: "finalize_failure_policy",
    reason: lastFailureReason,
    workspaceId: String(account?.workspaceId || "unknown"),
    campaignId: String(campaignId || "unknown"),
    accountId: String(account?._id || accountId || "unknown"),
    provider: account?.provider || "unknown",
    active,
    leadCount: 1,
    quarantinedUntil,
  });

  if (thresholdReached) {
    logger.warn("[Campaign V2] Mailbox automatically quarantined after repeated failures", {
      traceId: traceId || null,
      campaignId: String(campaignId || ""),
      leadId: String(leadId || ""),
      accountId: String(account?._id || accountId || ""),
      email: account?.email || null,
      provider: account?.provider || null,
      reason: lastFailureReason,
      failureClass:
        normalizeText(sendResult?.mailboxFailureClass) ||
        normalizeText(sendResult?.canonicalFailureClass),
      failureWindowCount: nextFailureWindowCount,
      failureThreshold: config.failureThreshold,
      failureWindowStartedAt: nextFailureWindowStartedAt,
      quarantinedUntil,
    });
  }

  return {
    applied: true,
    action,
    reason: lastFailureReason,
    thresholdReached,
    failureWindowCount: nextFailureWindowCount,
    quarantinedUntil,
  };
}
