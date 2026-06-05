import {
  getMailboxReadinessSnapshot,
  getMailboxReadinessPrimaryReason,
  getMailboxReadinessReasonCounts,
  MAILBOX_READINESS_ACCOUNT_PROJECTION,
  MAILBOX_READINESS_REASON,
} from "./mailbox-readiness.service.js";
import AccountStatus from "./enum/account-status.enum.js";
import Provider from "./enum/provider.enum.js";

function baseAccount(overrides = {}) {
  return {
    _id: "account-1",
    email: "sender@example.com",
    provider: Provider.Google_OAuth,
    sendRoute: "router",
    status: AccountStatus.Connected,
    googleRefreshToken: "refresh",
    warmup: {
      status: "enabled",
      warmupDisable: false,
      warmupInvalid: false,
    },
    ...overrides,
  };
}

describe("mailbox readiness", () => {
  it("allows a connected healthy router mailbox", () => {
    const readiness = getMailboxReadinessSnapshot(baseAccount());

    expect(readiness.canSendCampaign).toBe(true);
    expect(readiness.canSendWarmup).toBe(true);
    expect(readiness.canReceiveWarmup).toBe(true);
    expect(readiness.blockerCodes).toEqual([]);
  });

  it("blocks paused and disconnected accounts", () => {
    const paused = getMailboxReadinessSnapshot(baseAccount({ status: AccountStatus.Paused }));
    const disconnected = getMailboxReadinessSnapshot(baseAccount({ status: AccountStatus.Disconnected }));

    expect(paused.blockerCodes).toContain(MAILBOX_READINESS_REASON.PAUSED);
    expect(disconnected.blockerCodes).toContain(MAILBOX_READINESS_REASON.RECONNECT_REQUIRED);
    expect(paused.canSendWarmup).toBe(false);
    expect(disconnected.canSendCampaign).toBe(false);
  });

  it("blocks missing provider credentials", () => {
    const google = getMailboxReadinessSnapshot(baseAccount({ googleRefreshToken: null }));
    const microsoft = getMailboxReadinessSnapshot(baseAccount({
      provider: Provider.Microsoft_OAuth,
      googleRefreshToken: null,
      microsoftRefreshToken: null,
    }));
    const smtp = getMailboxReadinessSnapshot(baseAccount({
      provider: Provider.Custom_Imap_Smtp,
      googleRefreshToken: null,
      smtp: { host: "smtp.example.com" },
      imap: {},
    }));

    expect(google.blockerCodes).toContain(MAILBOX_READINESS_REASON.MISSING_GOOGLE_REFRESH_TOKEN);
    expect(microsoft.blockerCodes).toContain(MAILBOX_READINESS_REASON.MISSING_MICROSOFT_REFRESH_TOKEN);
    expect(smtp.blockerCodes).toContain(MAILBOX_READINESS_REASON.MISSING_SMTP_IMAP_SETTINGS);
  });

  it("blocks DNS, inbound broken, limit, quarantine, isolation, and warmup flags", () => {
    const readiness = getMailboxReadinessSnapshot(
      baseAccount({
        accountError: "DNS check failed: SPF not found",
        inboundReplyHealth: { status: "broken" },
        nativeSendingLimitReachedAt: new Date(),
        warmup: {
          status: "enabled",
          warmupDisable: true,
          warmupInvalid: true,
          recipientFailureQuarantinedUntil: new Date(Date.now() + 60_000),
        },
      }),
      {
        campaignMailboxQuarantine: { active: true, quarantineReason: "provider_mailbox_rejected" },
        poolIsolation: { active: true, reason: "pool_isolated" },
      }
    );

    expect(readiness.blockerCodes).toEqual(expect.arrayContaining([
      MAILBOX_READINESS_REASON.DNS_AUTH_FAILURE,
      MAILBOX_READINESS_REASON.INBOUND_BROKEN,
      MAILBOX_READINESS_REASON.NATIVE_SENDING_LIMIT,
      MAILBOX_READINESS_REASON.CAMPAIGN_QUARANTINED,
      MAILBOX_READINESS_REASON.POOL_ISOLATED,
      MAILBOX_READINESS_REASON.WARMUP_DISABLED,
      MAILBOX_READINESS_REASON.WARMUP_INVALID,
      MAILBOX_READINESS_REASON.RECIPIENT_QUARANTINED,
    ]));
    expect(readiness.canSendCampaign).toBe(false);
    expect(readiness.canSendWarmup).toBe(false);
    expect(readiness.canReceiveWarmup).toBe(false);
  });

  it("blocks campaign sending for warmup invalid and failure-disabled mailboxes", () => {
    const disabled = getMailboxReadinessSnapshot(baseAccount({
      warmup: {
        status: "enabled",
        warmupDisable: true,
        warmupInvalid: false,
      },
    }));
    const invalid = getMailboxReadinessSnapshot(baseAccount({
      warmup: {
        status: "enabled",
        warmupDisable: false,
        warmupInvalid: true,
      },
    }));

    expect(disabled.blockerCodes).toContain(MAILBOX_READINESS_REASON.WARMUP_DISABLED);
    expect(invalid.blockerCodes).toContain(MAILBOX_READINESS_REASON.WARMUP_INVALID);
    expect(disabled.canSendCampaign).toBe(false);
    expect(invalid.canSendCampaign).toBe(false);
    expect(disabled.canSendWarmup).toBe(false);
    expect(invalid.canSendWarmup).toBe(false);
  });

  it("does not treat recipient-only quarantine as a campaign sender blocker", () => {
    const readiness = getMailboxReadinessSnapshot(baseAccount({
      warmup: {
        status: "enabled",
        warmupDisable: false,
        warmupInvalid: false,
        recipientFailureQuarantinedUntil: new Date(Date.now() + 60_000),
      },
    }));

    expect(readiness.blockerCodes).toContain(MAILBOX_READINESS_REASON.RECIPIENT_QUARANTINED);
    expect(readiness.canSendWarmup).toBe(false);
    expect(readiness.canReceiveWarmup).toBe(false);
    expect(readiness.canSendCampaign).toBe(true);
  });

  it("exposes campaign send readiness reasons for mailbox-due scheduling", () => {
    const readiness = getMailboxReadinessSnapshot(baseAccount({
      status: AccountStatus.Disconnected,
      googleRefreshToken: null,
    }));

    expect(getMailboxReadinessPrimaryReason(readiness)).toBe(
      MAILBOX_READINESS_REASON.RECONNECT_REQUIRED
    );
    expect(getMailboxReadinessReasonCounts(readiness)).toEqual(
      expect.objectContaining({
        [MAILBOX_READINESS_REASON.RECONNECT_REQUIRED]: 1,
        [MAILBOX_READINESS_REASON.MISSING_GOOGLE_REFRESH_TOKEN]: 1,
      })
    );
  });

  it("keeps mailbox-due account projection aligned with shared readiness fields", () => {
    expect(MAILBOX_READINESS_ACCOUNT_PROJECTION).toEqual(
      expect.objectContaining({
        sendRoute: 1,
        googleRefreshToken: 1,
        microsoftRefreshToken: 1,
        smtp: 1,
        imap: 1,
        inboundReplyHealth: 1,
        nativeSendingLimitReachedAt: 1,
        campaignHealth: 1,
        eEngineStatus: 1,
        "warmup.warmupDisable": 1,
        "warmup.warmupInvalid": 1,
        "warmup.recipientFailureQuarantinedUntil": 1,
      })
    );
  });
});
