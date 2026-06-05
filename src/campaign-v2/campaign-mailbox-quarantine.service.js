export const CAMPAIGN_MAILBOX_QUARANTINE_SOURCE = Object.freeze({
  AUTOMATIC: "automatic",
  MANUAL: "manual",
  SYSTEM: "system",
});

function toDateOrNull(value) {
  if (!value) return null;
  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

function normalizeReason(value) {
  const normalized = String(value || "").trim();
  return normalized || null;
}

export function isCampaignMailboxQuarantined(account = {}, now = new Date()) {
  const health = account?.campaignHealth || {};
  if (health?.quarantined !== true) return false;

  const quarantineUntil = toDateOrNull(health?.quarantinedUntil);
  if (!quarantineUntil) {
    return true;
  }

  return quarantineUntil.getTime() > now.getTime();
}

export function getCampaignMailboxQuarantineSnapshot(account = {}, now = new Date()) {
  const health = account?.campaignHealth || {};
  const quarantinedAt = toDateOrNull(health?.quarantinedAt);
  const quarantinedUntil = toDateOrNull(health?.quarantinedUntil);
  const lastReleasedAt = toDateOrNull(health?.lastReleasedAt);
  const lastFailureAt = toDateOrNull(health?.lastFailureAt);
  const failureWindowStartedAt = toDateOrNull(health?.failureWindowStartedAt);
  const active = isCampaignMailboxQuarantined(account, now);

  return {
    active,
    quarantined: health?.quarantined === true,
    quarantineReason: normalizeReason(health?.quarantineReason),
    quarantineFailureClass: normalizeReason(health?.quarantineFailureClass),
    quarantineSource: normalizeReason(health?.quarantineSource),
    quarantinedAt,
    quarantinedUntil,
    lastReleasedAt,
    failureWindowStartedAt,
    failureWindowCount: Number(health?.failureWindowCount || 0),
    lastFailureAt,
    lastFailureReason: normalizeReason(health?.lastFailureReason),
    lastFailureMessage: normalizeReason(health?.lastFailureMessage),
  };
}

export function buildCampaignMailboxQuarantineFilter(now = new Date()) {
  return {
    $or: [
      { "campaignHealth.quarantined": { $exists: false } },
      { "campaignHealth.quarantined": false },
      { "campaignHealth.quarantinedUntil": { $exists: false } },
      { "campaignHealth.quarantinedUntil": null },
      { "campaignHealth.quarantinedUntil": { $lte: now } },
    ],
  };
}

export function buildCampaignMailboxQuarantineProjection() {
  return {
    campaignHealth: 1,
  };
}
