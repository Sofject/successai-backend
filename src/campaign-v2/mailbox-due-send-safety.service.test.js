import AccountStatus from "../account/enum/account-status.enum.js";
import Provider from "../account/enum/provider.enum.js";
import { MAILBOX_READINESS_REASON } from "../account/mailbox-readiness.service.js";
import {
  getMailboxDueBlockedRetryDelayMs,
  getMailboxDueSendSafety,
} from "./mailbox-due-send-safety.service.js";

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

function safetyFor(account) {
  return getMailboxDueSendSafety(
    {
      mailboxId: "account-1",
      pipelinePayload: { accountId: "account-1" },
    },
    {
      accountResolver: async () => account,
      readinessOptions: { includePoolIsolation: false },
    }
  );
}

describe("mailbox due send safety", () => {
  it("allows healthy router mailboxes", async () => {
    const safety = await safetyFor(baseAccount());

    expect(safety.allowed).toBe(true);
    expect(safety.reason).toBe("mailbox_due_send_safe");
    expect(safety.route.route).toBe("gmail_api");
  });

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
  ])("blocks %s mailboxes before enqueue", async (_label, account, reason) => {
    const safety = await safetyFor(account);

    expect(safety.allowed).toBe(false);
    expect(safety.reason).toBe(reason);
    expect(safety.retryAfterMs).toBeGreaterThan(0);
  });

  it("blocks pool-isolated mailboxes before enqueue", async () => {
    const safety = await getMailboxDueSendSafety(
      {
        mailboxId: "account-1",
        pipelinePayload: { accountId: "account-1" },
      },
      {
        accountResolver: async () => baseAccount(),
        readinessOptions: {
          poolIsolation: { active: true, reason: "provider_mailbox_rejected" },
        },
      }
    );

    expect(safety.allowed).toBe(false);
    expect(safety.reason).toBe(MAILBOX_READINESS_REASON.POOL_ISOLATED);
    expect(safety.retryAfterMs).toBeGreaterThan(0);
  });

  it("blocks EmailEngine fallback routes before enqueue", async () => {
    const safety = await safetyFor(baseAccount({
      sendRoute: "legacy",
      emailEngineAccountId: "ee-account-1",
    }));

    expect(safety.allowed).toBe(false);
    expect(safety.reason).toBe("mailbox_due_route_not_supported");
    expect(safety.route.route).toBe("email_engine");
  });

  it("uses longer retry delays for hard-blocked mailboxes", () => {
    expect(getMailboxDueBlockedRetryDelayMs(MAILBOX_READINESS_REASON.PAUSED)).toBeGreaterThan(
      3 * 60 * 1000
    );
  });
});
