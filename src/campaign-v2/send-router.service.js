import Provider from "../account/enum/provider.enum.js";

const GOOGLE_SEND_MODE = (process.env.V2_GOOGLE_SEND_MODE || "oauth_smtp").toLowerCase();
const MS_SEND_MODE = (process.env.V2_MS_SEND_MODE || "oauth_smtp").toLowerCase();
const CUSTOM_SEND_MODE = (process.env.V2_CUSTOM_SEND_MODE || "email_engine").toLowerCase();
const ROUTER_ENABLED = (process.env.V2_PROVIDER_ROUTER_ENABLED || "true").toLowerCase() === "true";
const EMAILENGINE_FALLBACK = (process.env.V2_EMAILENGINE_FALLBACK || "false").toLowerCase() === "true";
const ROUTER_PERCENT = Math.max(0, Math.min(100, parseInt(process.env.V2_ROUTER_PERCENT || "100", 10) || 0));

function isGmailWatchReady(account) {
  if (!account?.gmailWatchExpiration) return false;
  const expiresAt = new Date(account.gmailWatchExpiration).getTime();
  return Number.isFinite(expiresAt) && expiresAt > Date.now();
}

function isMsGraphSubscriptionReady(account) {
  if (!account?.msGraphSubscriptionId || !account?.msGraphSubscriptionExpiresAt) return false;
  const expiresAt = new Date(account.msGraphSubscriptionExpiresAt).getTime();
  return Number.isFinite(expiresAt) && expiresAt > Date.now();
}

function normalizeMailboxHost(host) {
  return String(host || "").trim().toLowerCase();
}

function isDirectGmailMailboxConfig(account) {
  return (
    normalizeMailboxHost(account?.smtp?.host) === "smtp.gmail.com" &&
    normalizeMailboxHost(account?.imap?.host) === "imap.gmail.com"
  );
}

function hasSmtpCredentials(account = {}) {
  const smtp = account?.smtp || {};
  return Boolean(
    smtp?.host &&
      smtp?.port &&
      smtp?.username &&
      (smtp?.password || smtp?.accessToken)
  );
}

function computeStablePercentBucket(account) {
  const key = String(account?._id || account?.email || "");
  let hash = 0;
  for (let i = 0; i < key.length; i += 1) {
    hash = ((hash << 5) - hash) + key.charCodeAt(i);
    hash |= 0;
  }
  const normalized = Math.abs(hash) % 100;
  return normalized + 1; // 1..100
}

export function determineSendRoute(account) {
  const isRouterMode = account?.sendRoute === "router" || account?.sendRoute === "v2";
  const fallbackRoute = isRouterMode ? "disabled" : "email_engine";

  if (!ROUTER_ENABLED) {
    return { route: fallbackRoute, reason: "router_disabled" };
  }

  if (!account || !account.provider) {
    return { route: fallbackRoute, reason: "no_account_or_provider" };
  }

  if (account.sendRoute === "legacy") {
    return { route: fallbackRoute, reason: "account_sendRoute_legacy" };
  }

  if (account.sendRoute && !isRouterMode) {
    return { route: fallbackRoute, reason: "account_sendRoute_non_router" };
  }

  if (ROUTER_PERCENT < 100) {
    const bucket = computeStablePercentBucket(account);
    if (bucket > ROUTER_PERCENT) {
      return { route: fallbackRoute, reason: `router_percent_${ROUTER_PERCENT}` };
    }
  }

  if (account.provider === Provider.Google_OAuth) {
    if (EMAILENGINE_FALLBACK && !isGmailWatchReady(account)) {
      return { route: "email_engine", reason: "gmail_watch_missing_or_expired" };
    }
    if (GOOGLE_SEND_MODE === "gmail_api" || GOOGLE_SEND_MODE === "oauth_smtp") {
      return { route: "gmail_api", reason: `google_${GOOGLE_SEND_MODE}` };
    }
    return { route: "gmail_api", reason: "google_default" };
  }

  if (account.provider === Provider.Microsoft_OAuth) {
    if (EMAILENGINE_FALLBACK && !isMsGraphSubscriptionReady(account)) {
      return { route: "email_engine", reason: "ms_graph_subscription_missing_or_expired" };
    }
    return { route: "graph", reason: `microsoft_${MS_SEND_MODE}` };
  }

  if (
    account.provider === Provider.Google_Imap_Smtp ||
    account.provider === Provider.Custom_Imap_Smtp
  ) {
    if (isDirectGmailMailboxConfig(account)) {
      return { route: "smtp_direct", reason: "gmail_app_password_direct" };
    }
    if (isRouterMode && hasSmtpCredentials(account)) {
      return { route: "smtp_direct", reason: "router_mode_custom_smtp_direct" };
    }
    if (CUSTOM_SEND_MODE === "smtp_direct") {
      return { route: "smtp_direct", reason: "custom_smtp_direct" };
    }
    return { route: fallbackRoute, reason: "smtp_or_custom_default" };
  }

  return { route: fallbackRoute, reason: "smtp_or_custom" };
}
