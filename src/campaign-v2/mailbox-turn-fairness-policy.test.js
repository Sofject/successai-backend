import { getFairCampaignOrder } from "./mailbox-turn-fairness-policy.js";

describe("mailbox turn fairness policy", () => {
  it("prioritizes the eligible campaign with the lowest daily send progress", () => {
    const ordered = getFairCampaignOrder([
      {
        campaignId: "old-campaign",
        eligible: true,
        dailyLimit: 100,
        sentAndQueuedToday: 20,
        lastServedAtMs: 0,
        servedCount: 0,
      },
      {
        campaignId: "new-campaign",
        eligible: true,
        dailyLimit: 20,
        sentAndQueuedToday: 0,
        lastServedAtMs: Date.now(),
        servedCount: 10,
      },
    ]);

    expect(ordered.map((candidate) => candidate.campaignId)).toEqual([
      "new-campaign",
      "old-campaign",
    ]);
  });

  it("uses per-mailbox rotation when daily progress is tied", () => {
    const ordered = getFairCampaignOrder([
      {
        campaignId: "recent",
        eligible: true,
        dailyLimit: 10,
        sentAndQueuedToday: 1,
        lastServedAtMs: 2000,
        servedCount: 0,
      },
      {
        campaignId: "older",
        eligible: true,
        dailyLimit: 10,
        sentAndQueuedToday: 1,
        lastServedAtMs: 1000,
        servedCount: 0,
      },
    ]);

    expect(ordered.map((candidate) => candidate.campaignId)).toEqual(["older", "recent"]);
  });

  it("excludes ineligible campaigns", () => {
    const ordered = getFairCampaignOrder([
      {
        campaignId: "blocked",
        eligible: false,
        dailyLimit: 10,
        sentAndQueuedToday: 0,
      },
      {
        campaignId: "ready",
        eligible: true,
        dailyLimit: 10,
        sentAndQueuedToday: 1,
      },
    ]);

    expect(ordered.map((candidate) => candidate.campaignId)).toEqual(["ready"]);
  });
});
