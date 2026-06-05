import Provider from "./enum/provider.enum.js";
import AccountStatus from "./enum/account-status.enum.js";
import {
  getCampaignMailboxQuarantineSnapshot,
} from "../campaign-v2/campaign-mailbox-quarantine.service.js";

export const ACCOUNT_ARCHITECTURE_MODE = Object.freeze({
  LEGACY: "legacy",
  NATIVE_OAUTH: "native_oauth",
  DIRECT_SMTP_IMAP: "direct_smtp_imap",
});

export const ACCOUNT_HEALTH_STATE = Object.freeze({
  HEALTHY: "healthy",
  DEGRADED: "degraded",
  RECONNECT_REQUIRED: "reconnect_required",
  PAUSED: "paused",
  LIMIT_REACHED: "limit_reached",
});

function normalizeMailboxHost(host) {
  return String(host || "").trim().toLowerCase();
}

function isRouterMode(account) {
  return account?.sendRoute === "router" || account?.sendRoute === "v2";
}

function isOAuthProvider(provider) {
  return provider === Provider.Google_OAuth || provider === Provider.Microsoft_OAuth;
}

function isDirectSmtpImapProvider(provider) {
  return (
    provider === Provider.Custom_Imap_Smtp ||
    provider === Provider.Google_Imap_Smtp
  );
}

function hasDirectMailboxCredentials(account) {
  const smtp = account?.smtp || {};
  const imap = account?.imap || {};

  const hasSmtpCreds = Boolean(
    smtp?.host &&
    smtp?.port &&
    smtp?.username &&
    (smtp?.password || smtp?.accessToken)
  );
  const hasImapCreds = Boolean(
    imap?.host &&
    imap?.port &&
    imap?.username &&
    (imap?.password || imap?.accessToken)
  );

  return hasSmtpCreds && hasImapCreds;
}

function isNativeRouterOauthAccount(account) {
  return isOAuthProvider(account?.provider) && isRouterMode(account);
}

function isDirectMailboxFirstSmtpAccount(account) {
  return (
    isDirectSmtpImapProvider(account?.provider) &&
    isRouterMode(account)
  );
}

export function getAccountArchitectureMode(account) {
  if (isNativeRouterOauthAccount(account)) {
    return ACCOUNT_ARCHITECTURE_MODE.NATIVE_OAUTH;
  }

  if (isDirectMailboxFirstSmtpAccount(account)) {
    return ACCOUNT_ARCHITECTURE_MODE.DIRECT_SMTP_IMAP;
  }

  return ACCOUNT_ARCHITECTURE_MODE.LEGACY;
}

export function getAccountArchitectureHealthSnapshot(account) {
  const architectureMode = getAccountArchitectureMode(account);
  const campaignMailboxQuarantine = getCampaignMailboxQuarantineSnapshot(account);
  const isMailboxFirst = architectureMode !== ACCOUNT_ARCHITECTURE_MODE.LEGACY;
  const hasNativeInboundBroken =
    isMailboxFirst && account?.inboundReplyHealth?.status === "broken";
  const hasNativeInboundDegraded =
    isMailboxFirst && account?.inboundReplyHealth?.status === "degraded";
  const nativeLimitActive = (() => {
    if (!account?.nativeSendingLimitReachedAt) return false;
    const elapsed = Date.now() - new Date(account.nativeSendingLimitReachedAt).getTime();
    return elapsed < 24 * 60 * 60 * 1000;
  })();
  const hasDailyLimitWarning = nativeLimitActive;
  const hasReconnectStatus =
    account?.status === AccountStatus.Reconnect ||
    account?.status === AccountStatus.Disconnected;
  // DNS errors need registrar fixes, not reconnect — exclude them from the reconnect trigger
  const hasAccountError =
    Boolean(account?.accountError) &&
    !account.accountError.includes('DNS check failed');

  let needsReconnect = false;
  let reconnectReason = null;
  let healthSource = "legacy";

  if (architectureMode === ACCOUNT_ARCHITECTURE_MODE.NATIVE_OAUTH) {
    healthSource = "native_oauth";
  } else if (architectureMode === ACCOUNT_ARCHITECTURE_MODE.DIRECT_SMTP_IMAP) {
    healthSource = "direct_smtp_imap";
  }

  if (isMailboxFirst) {
    if (hasReconnectStatus) {
      needsReconnect = true;
      reconnectReason = "account_status_reconnect";
    } else if (hasNativeInboundBroken) {
      needsReconnect = true;
      reconnectReason =
        account?.inboundReplyHealth?.statusReason || "native_inbound_broken";
    } else if (hasAccountError) {
      needsReconnect = true;
      reconnectReason = "account_error";
    } else if (
      account?.provider === Provider.Google_OAuth &&
      !account?.googleRefreshToken
    ) {
      needsReconnect = true;
      reconnectReason = "missing_google_refresh_token";
    } else if (
      account?.provider === Provider.Microsoft_OAuth &&
      !account?.microsoftRefreshToken
    ) {
      needsReconnect = true;
      reconnectReason = "missing_microsoft_refresh_token";
    } else if (
      isDirectSmtpImapProvider(account?.provider) &&
      (!account?.smtp?.host || !account?.imap?.host)
    ) {
      needsReconnect = true;
      reconnectReason = "missing_direct_mailbox_settings";
    }
  } else {
    if (hasReconnectStatus) {
      needsReconnect = true;
      reconnectReason = "account_status_reconnect";
    } else if (hasAccountError) {
      needsReconnect = true;
      reconnectReason = "account_error";
    }
  }

  let connectionHealth = ACCOUNT_HEALTH_STATE.HEALTHY;
  if (account?.status === AccountStatus.Paused) {
    connectionHealth = ACCOUNT_HEALTH_STATE.PAUSED;
  } else if (needsReconnect) {
    connectionHealth = ACCOUNT_HEALTH_STATE.RECONNECT_REQUIRED;
  } else if (hasDailyLimitWarning) {
    connectionHealth = ACCOUNT_HEALTH_STATE.LIMIT_REACHED;
  } else if (hasNativeInboundDegraded) {
    connectionHealth = ACCOUNT_HEALTH_STATE.DEGRADED;
  }

  const isOperationalBase =
    (account?.status === AccountStatus.Connected || account?.status === "active") &&
    !account?.isPaused;
  const isOperational = isOperationalBase && !needsReconnect && !hasDailyLimitWarning;

  return {
    architectureMode,
    isMailboxFirst,
    healthSource,
    connectionHealth,
    needsReconnect,
    reconnectReason,
    hasDailyLimitWarning,
    hasNativeInboundBroken,
    hasNativeInboundDegraded,
    campaignMailboxQuarantine,
    isOperational,
    isOperationalForCampaigns: isOperational,
    isOperationalForWarmup: isOperational,
    isOperationalForInbound:
      isOperationalBase && !hasNativeInboundBroken,
  };
}
