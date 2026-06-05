import AccountStatus from "../account/enum/account-status.enum.js";
import Provider from "../account/enum/provider.enum.js";
import { MAILBOX_READINESS_REASON } from "../account/mailbox-readiness.service.js";
import { buildMailboxTurnCandidate } from "./mailbox-turn-candidate.service.js";

function baseAccount(overrides = {}) {
  return {
    _id: "account-1",
    email: "sender@example.com",
    provider: Provider.Google_OAuth,
    sendRoute: "router",
    status: AccountStatus.Connected,
    googleRefreshToken: "refresh-token",
    warmup: {
      warmupDisable: false,
      warmupInvalid: false,
    },
    ...overrides,
  };
}

const campaign = {
  _id: "campaign-1",
  name: "Mailbox due test campaign",
  options: {
    emailAccounts: ["sender@example.com"],
  },
};

function buildCandidate(account, readinessOptions = { includePoolIsolation: false }) {
  return buildMailboxTurnCandidate({
    mailboxId: "account-1",
    campaignId: "campaign-1",
    account,
    campaign,
    readinessOptions,
  });
}

describe("mailbox turn candidate readiness", () => {
  it.each([
    ["disconnected", baseAccount({ status: AccountStatus.Disconnected }), MAILBOX_READINESS_REASON.RECONNECT_REQUIRED],
    ["paused", baseAccount({ status: AccountStatus.Paused }), MAILBOX_READINESS_REASON.PAUSED],
    ["token missing", baseAccount({ googleRefreshToken: null }), MAILBOX_READINESS_REASON.MISSING_GOOGLE_REFRESH_TOKEN],
    ["smtp settings missing", baseAccount({ provider: Provider.Custom_Imap_Smtp, googleRefreshToken: null, smtp: {}, imap: {} }), MAILBOX_READINESS_REASON.MISSING_SMTP_IMAP_SETTINGS],
    ["inbound broken", baseAccount({ inboundReplyHealth: { status: "broken" } }), MAILBOX_READINESS_REASON.INBOUND_BROKEN],
    ["daily limit", baseAccount({ nativeSendingLimitReachedAt: new Date() }), MAILBOX_READINESS_REASON.NATIVE_SENDING_LIMIT],
    ["quarantined", baseAccount({ campaignHealth: { quarantined: true } }), MAILBOX_READINESS_REASON.CAMPAIGN_QUARANTINED],
    ["warmup disabled", baseAccount({ warmup: { warmupDisable: true } }), MAILBOX_READINESS_REASON.WARMUP_DISABLED],
    ["warmup invalid", baseAccount({ warmup: { warmupInvalid: true } }), MAILBOX_READINESS_REASON.WARMUP_INVALID],
    ["provider throttled", baseAccount({ eEngineStatus: "ratelimit" }), MAILBOX_READINESS_REASON.PROVIDER_THROTTLED],
  ])("filters %s mailboxes before lead selection", async (_label, account, reason) => {
    const candidate = await buildCandidate(account);

    expect(candidate.selected).toBe(false);
    expect(candidate.reason).toBe(reason);
    expect(candidate.skippedCandidateReasons).toEqual(
      expect.objectContaining({ [reason]: 1 })
    );
    expect(candidate.delayMs).toBeGreaterThan(0);
  });

  it("filters pool-isolated mailboxes before lead selection", async () => {
    const candidate = await buildCandidate(baseAccount(), {
      poolIsolation: { active: true, reason: "provider_mailbox_rejected" },
    });

    expect(candidate.selected).toBe(false);
    expect(candidate.reason).toBe(MAILBOX_READINESS_REASON.POOL_ISOLATED);
    expect(candidate.skippedCandidateReasons).toEqual(
      expect.objectContaining({ [MAILBOX_READINESS_REASON.POOL_ISOLATED]: 1 })
    );
  });

  it("filters EmailEngine fallback routes before lead selection", async () => {
    const candidate = await buildCandidate(baseAccount({
      sendRoute: "legacy",
      emailEngineAccountId: "ee-account-1",
    }));

    expect(candidate.selected).toBe(false);
    expect(candidate.reason).toBe("mailbox_due_route_not_supported");
    expect(candidate.route.route).toBe("email_engine");
  });
});
