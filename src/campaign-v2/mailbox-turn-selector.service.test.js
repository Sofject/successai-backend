import { shouldTryNextCampaignAfterReservationBlock } from "./mailbox-turn-reservation-policy.js";

describe("mailbox turn selector campaign fallback", () => {
  it.each([
    "campaign_daily_cap_unavailable",
    "campaign_email_duplicate_found",
    "queue_campaign_duplicate_found",
  ])("tries another campaign when selected campaign is blocked by %s", (reason) => {
    expect(shouldTryNextCampaignAfterReservationBlock(reason)).toBe(true);
  });

  it.each([
    "account_daily_cap_unavailable",
    "account_inflight_unavailable",
    "dispatch_payload_not_ready",
  ])("does not keep scanning for mailbox-level blocker %s", (reason) => {
    expect(shouldTryNextCampaignAfterReservationBlock(reason)).toBe(false);
  });
});
