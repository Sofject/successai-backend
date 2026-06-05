import AccountStatus from "./enum/account-status.enum.js";
import Provider from "./enum/provider.enum.js";
import {
  getAccountArchitectureHealthSnapshot,
} from "./account-architecture-health.service.js";
import {
  getCampaignMailboxQuarantineSnapshot,
} from "../campaign-v2/campaign-mailbox-quarantine.service.js";
import {
  getCampaignMailboxPoolIsolationSnapshotsForAccounts,
} from "../campaign-v2/campaign-mailbox-pool-isolation.service.js";

export const MAILBOX_READINESS_REASON = Object.freeze({
  PAUSED: "paused",
  DISCONNECTED: "disconnected",
  RECONNECT_REQUIRED: "reconnect_required",
  MISSING_GOOGLE_REFRESH_TOKEN: "missing_google_refresh_token",
  MISSING_MICROSOFT_REFRESH_TOKEN: "missing_microsoft_refresh_token",
  MISSING_SMTP_IMAP_SETTINGS: "missing_smtp_imap_settings",
  ACCOUNT_ERROR: "account_error",
  DNS_AUTH_FAILURE: "dns_auth_failure",
  INBOUND_BROKEN: "inbound_broken",
  INBOUND_DEGRADED: "inbound_degraded",
  NATIVE_SENDING_LIMIT: "native_sending_limit",
  CAMPAIGN_QUARANTINED: "campaign_quarantined",
  POOL_ISOLATED: "pool_isolated",
  WARMUP_DISABLED: "warmup_disabled",
  WARMUP_INVALID: "warmup_invalid",
  PROVIDER_THROTTLED: "provider_throttled",
  RECIPIENT_QUARANTINED: "warmup_recipient_quarantined",
});

export const MAILBOX_READINESS_ACCOUNT_PROJECTION = Object.freeze({
  _id: 1,
  email: 1,
  name: 1,
  status: 1,
  isPaused: 1,
  workspaceId: 1,
  provider: 1,
  sendRoute: 1,
  accountError: 1,
  eEngineStatus: 1,
  emailEngineAccountId: 1,
  googleRefreshToken: 1,
  microsoftRefreshToken: 1,
  gmailWatchExpiration: 1,
  msGraphSubscriptionId: 1,
  msGraphSubscriptionExpiresAt: 1,
  inboundReplyHealth: 1,
  nativeSendingLimitReachedAt: 1,
  campaignHealth: 1,
  smtp: 1,
  imap: 1,
  replyTo: 1,
  signature: 1,
  customDomain: 1,
  "campaign.dailyLimit": 1,
  "warmup.warmupDisable": 1,
  "warmup.warmupInvalid": 1,
  "warmup.recipientFailureQuarantinedUntil": 1,
});

const REASON_MESSAGES = Object.freeze({
  [MAILBOX_READINESS_REASON.PAUSED]: "Account is paused.",
  [MAILBOX_READINESS_REASON.DISCONNECTED]: "Account is not connected.",
  [MAILBOX_READINESS_REASON.RECONNECT_REQUIRED]: "Account requires reconnect.",
  [MAILBOX_READINESS_REASON.MISSING_GOOGLE_REFRESH_TOKEN]: "Google OAuth token is missing. Please reconnect this account.",
  [MAILBOX_READINESS_REASON.MISSING_MICROSOFT_REFRESH_TOKEN]: "Microsoft OAuth token is missing. Please reconnect this account.",
  [MAILBOX_READINESS_REASON.MISSING_SMTP_IMAP_SETTINGS]: "SMTP/IMAP settings are incomplete. Please reconnect or reconfigure this account.",
  [MAILBOX_READINESS_REASON.ACCOUNT_ERROR]: "Account has an active error that must be resolved.",
  [MAILBOX_READINESS_REASON.DNS_AUTH_FAILURE]: "DNS/authentication records are failing. Fix DNS records and re-test the domain.",
  [MAILBOX_READINESS_REASON.INBOUND_BROKEN]: "Inbound/reply tracking is broken for this mailbox.",
  [MAILBOX_READINESS_REASON.INBOUND_DEGRADED]: "Inbound/reply tracking is degraded for this mailbox.",
  [MAILBOX_READINESS_REASON.NATIVE_SENDING_LIMIT]: "Provider sending limit is currently reached.",
  [MAILBOX_READINESS_REASON.CAMPAIGN_QUARANTINED]: "Mailbox is quarantined for campaign sending.",
  [MAILBOX_READINESS_REASON.POOL_ISOLATED]: "Mailbox sending pool is temporarily isolated.",
  [MAILBOX_READINESS_REASON.WARMUP_DISABLED]: "Warmup is disabled for this account.",
  [MAILBOX_READINESS_REASON.WARMUP_INVALID]: "Warmup is invalid for this account.",
  [MAILBOX_READINESS_REASON.PROVIDER_THROTTLED]: "Provider is throttling this mailbox.",
  [MAILBOX_READINESS_REASON.RECIPIENT_QUARANTINED]: "Warmup receiving is temporarily quarantined for this mailbox.",
});

function normalizeDate(value) {
  if (!value) return null;
  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

function isDirectProvider(provider) {
  return provider === Provider.Custom_Imap_Smtp || provider === Provider.Google_Imap_Smtp;
}

function isDnsError(account) {
  return String(account?.accountError || "").includes("DNS check failed");
}

function hasProviderThrottle(account) {
  const err = String(account?.accountError || "").toLowerCase();
  const eEngineStatus = String(account?.eEngineStatus || "").toLowerCase();
  return (
    eEngineStatus.includes("ratelimit") ||
    eEngineStatus.includes("dailylimit") ||
    err.includes("rate limit") ||
    err.includes("too many requests") ||
    err.includes("provider_rate_limited") ||
    err.includes("daily limit")
  );
}

function addReason(target, code, meta = {}) {
  if (!code) return;
  if (target.some((reason) => reason.code === code)) return;
  target.push({
    code,
    message: REASON_MESSAGES[code] || code,
    ...meta,
  });
}

export function getMailboxReadinessSnapshot(account = {}, options = {}) {
  const now = options.now || new Date();
  const health = getAccountArchitectureHealthSnapshot(account);
  const quarantine =
    options.campaignMailboxQuarantine ||
    health.campaignMailboxQuarantine ||
    getCampaignMailboxQuarantineSnapshot(account, now);
  const poolIsolation = options.poolIsolation || null;
  const blockers = [];
  const warnings = [];

  const status = account?.status;
  const isConnected = status === AccountStatus.Connected || status === "active";

  if (status === AccountStatus.Paused || account?.isPaused || health.connectionHealth === "paused") {
    addReason(blockers, MAILBOX_READINESS_REASON.PAUSED);
  }

  if (!isConnected) {
    addReason(
      blockers,
      status === AccountStatus.Reconnect || status === AccountStatus.Disconnected
        ? MAILBOX_READINESS_REASON.RECONNECT_REQUIRED
        : MAILBOX_READINESS_REASON.DISCONNECTED,
      { status }
    );
  }

  if (health.needsReconnect) {
    addReason(
      blockers,
      health.reconnectReason === "account_error"
        ? MAILBOX_READINESS_REASON.ACCOUNT_ERROR
        : health.reconnectReason === "missing_google_refresh_token"
          ? MAILBOX_READINESS_REASON.MISSING_GOOGLE_REFRESH_TOKEN
          : health.reconnectReason === "missing_microsoft_refresh_token"
            ? MAILBOX_READINESS_REASON.MISSING_MICROSOFT_REFRESH_TOKEN
            : health.reconnectReason === "missing_direct_mailbox_settings"
              ? MAILBOX_READINESS_REASON.MISSING_SMTP_IMAP_SETTINGS
              : health.reconnectReason === "native_inbound_broken"
                ? MAILBOX_READINESS_REASON.INBOUND_BROKEN
                : MAILBOX_READINESS_REASON.RECONNECT_REQUIRED,
      { detail: health.reconnectReason || null }
    );
  }

  if (account?.provider === Provider.Google_OAuth && !account?.googleRefreshToken) {
    addReason(blockers, MAILBOX_READINESS_REASON.MISSING_GOOGLE_REFRESH_TOKEN);
  }

  if (account?.provider === Provider.Microsoft_OAuth && !account?.microsoftRefreshToken) {
    addReason(blockers, MAILBOX_READINESS_REASON.MISSING_MICROSOFT_REFRESH_TOKEN);
  }

  if (
    isDirectProvider(account?.provider) &&
    (
      !account?.smtp?.host ||
      !account?.smtp?.port ||
      !account?.smtp?.username ||
      !(account?.smtp?.password || account?.smtp?.accessToken) ||
      !account?.imap?.host ||
      !account?.imap?.port ||
      !account?.imap?.username ||
      !(account?.imap?.password || account?.imap?.accessToken)
    )
  ) {
    addReason(blockers, MAILBOX_READINESS_REASON.MISSING_SMTP_IMAP_SETTINGS);
  }

  if (isDnsError(account)) {
    addReason(blockers, MAILBOX_READINESS_REASON.DNS_AUTH_FAILURE);
  } else if (account?.accountError) {
    addReason(blockers, MAILBOX_READINESS_REASON.ACCOUNT_ERROR, {
      detail: String(account.accountError),
    });
  }

  if (health.hasNativeInboundBroken || account?.inboundReplyHealth?.status === "broken") {
    addReason(blockers, MAILBOX_READINESS_REASON.INBOUND_BROKEN);
  }

  if (health.hasNativeInboundDegraded || account?.inboundReplyHealth?.status === "degraded") {
    addReason(warnings, MAILBOX_READINESS_REASON.INBOUND_DEGRADED);
  }

  if (health.hasDailyLimitWarning) {
    addReason(blockers, MAILBOX_READINESS_REASON.NATIVE_SENDING_LIMIT);
  }

  if (quarantine?.active) {
    addReason(blockers, MAILBOX_READINESS_REASON.CAMPAIGN_QUARANTINED, {
      until: quarantine.quarantinedUntil || null,
      detail: quarantine.quarantineReason || quarantine.quarantineFailureClass || null,
    });
  }

  if (poolIsolation?.active) {
    addReason(blockers, MAILBOX_READINESS_REASON.POOL_ISOLATED, {
      until: poolIsolation.earliestBlockedUntil || null,
      detail: poolIsolation.reason || null,
    });
  }

  if (account?.warmup?.warmupDisable === true) {
    addReason(blockers, MAILBOX_READINESS_REASON.WARMUP_DISABLED);
  }

  if (account?.warmup?.warmupInvalid === true) {
    addReason(blockers, MAILBOX_READINESS_REASON.WARMUP_INVALID);
  }

  if (hasProviderThrottle(account)) {
    addReason(blockers, MAILBOX_READINESS_REASON.PROVIDER_THROTTLED);
  }

  const recipientQuarantinedUntil = normalizeDate(account?.warmup?.recipientFailureQuarantinedUntil);
  if (recipientQuarantinedUntil && recipientQuarantinedUntil > now) {
    addReason(blockers, MAILBOX_READINESS_REASON.RECIPIENT_QUARANTINED, {
      until: recipientQuarantinedUntil,
    });
  }

  const blockerCodes = new Set(blockers.map((reason) => reason.code));
  const warningCodes = new Set(warnings.map((reason) => reason.code));
  const warmupOnlyBlockers = new Set([
    MAILBOX_READINESS_REASON.RECIPIENT_QUARANTINED,
  ]);
  const campaignBlockerCodes = Array.from(blockerCodes).filter(
    (code) => !warmupOnlyBlockers.has(code)
  );
  const baseCanSendWarmup = blockers.length === 0;
  const receiveBlockers = new Set([
    MAILBOX_READINESS_REASON.PAUSED,
    MAILBOX_READINESS_REASON.DISCONNECTED,
    MAILBOX_READINESS_REASON.RECONNECT_REQUIRED,
    MAILBOX_READINESS_REASON.MISSING_GOOGLE_REFRESH_TOKEN,
    MAILBOX_READINESS_REASON.MISSING_MICROSOFT_REFRESH_TOKEN,
    MAILBOX_READINESS_REASON.MISSING_SMTP_IMAP_SETTINGS,
    MAILBOX_READINESS_REASON.ACCOUNT_ERROR,
    MAILBOX_READINESS_REASON.DNS_AUTH_FAILURE,
    MAILBOX_READINESS_REASON.INBOUND_BROKEN,
    MAILBOX_READINESS_REASON.WARMUP_DISABLED,
    MAILBOX_READINESS_REASON.WARMUP_INVALID,
    MAILBOX_READINESS_REASON.RECIPIENT_QUARANTINED,
  ]);

  return {
    canSendCampaign: campaignBlockerCodes.length === 0,
    canSendWarmup: baseCanSendWarmup,
    canReceiveWarmup: !Array.from(blockerCodes).some((code) => receiveBlockers.has(code)),
    canTrackReplies:
      !blockerCodes.has(MAILBOX_READINESS_REASON.INBOUND_BROKEN) &&
      !warningCodes.has(MAILBOX_READINESS_REASON.INBOUND_DEGRADED),
    blockers,
    warnings,
    blockerCodes: Array.from(blockerCodes),
    warningCodes: Array.from(warningCodes),
    health,
    campaignMailboxQuarantine: quarantine,
    poolIsolation,
  };
}

export async function getMailboxReadiness(account = {}, options = {}) {
  let poolIsolation = options.poolIsolation || null;
  if (!poolIsolation && options.includePoolIsolation !== false) {
    const snapshots = await getCampaignMailboxPoolIsolationSnapshotsForAccounts([account], options.now);
    poolIsolation = snapshots.get(account?._id?.toString?.() || "") || null;
  }
  return getMailboxReadinessSnapshot(account, { ...options, poolIsolation });
}

export function getMailboxReadinessPrimaryReason(readiness = null, fallback = "mailbox_not_ready") {
  return readiness?.blockers?.[0]?.code || fallback;
}

export function getMailboxReadinessReasonCounts(readiness = null) {
  return (readiness?.blockers || []).reduce((counts, blocker) => {
    const code = blocker?.code || "mailbox_not_ready";
    counts[code] = Number(counts[code] || 0) + 1;
    return counts;
  }, {});
}

export function getReadinessMessages(readiness = {}) {
  return {
    blockers: (readiness.blockers || []).map((reason) => reason.message),
    warnings: (readiness.warnings || []).map((reason) => reason.message),
  };
}
