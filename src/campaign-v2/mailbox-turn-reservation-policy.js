const CAMPAIGN_SCOPED_RESERVATION_BLOCK_REASONS = new Set([
  "campaign_daily_cap_unavailable",
  "campaign_email_duplicate_found",
  "queue_campaign_duplicate_found",
]);

export function shouldTryNextCampaignAfterReservationBlock(reason) {
  return CAMPAIGN_SCOPED_RESERVATION_BLOCK_REASONS.has(reason);
}
