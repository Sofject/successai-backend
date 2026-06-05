import Provider from "../../account/enum/provider.enum.js";

function isTrue(value, fallback = false) {
  if (value == null) return fallback;
  return String(value).toLowerCase() === "true";
}

const ROUTER_ENABLED = () =>
  isTrue(process.env.V2_PROVIDER_ROUTER_ENABLED, true);

const SHARED_SENDER_ENABLED = () =>
  isTrue(process.env.SHARED_SENDER_ENABLED, false);

const FEATURE_FLAG_BY_SOURCE = {
  campaign: "SHARED_SENDER_CAMPAIGN_ENABLED",
  warmup: "SHARED_SENDER_WARMUP_ENABLED",
  unibox: "SHARED_SENDER_UNIBOX_ENABLED",
};

export function isSharedSenderEnabledFor(featureSource = "unknown") {
  if (!SHARED_SENDER_ENABLED()) return false;
  const key = FEATURE_FLAG_BY_SOURCE[featureSource];
  if (!key) return false;
  return isTrue(process.env[key], false);
}

export function isSharedSenderSmtpDirectEnabled() {
  return isTrue(process.env.SHARED_SENDER_SMTP_DIRECT_ENABLED, true);
}

export function isSharedSenderEmailEngineFallbackEnabled() {
  return isTrue(process.env.SHARED_SENDER_EMAIL_ENGINE_FALLBACK_ENABLED, true);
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

export function determineSharedSendRoute(account, options = {}) {
  const { allowFallback = true } = options;
  const isRouterModeAccount = account?.sendRoute === "router" || account?.sendRoute === "v2";
  const fallbackRoute = isRouterModeAccount ? "disabled" : "email_engine";

  if (!ROUTER_ENABLED()) {
    return {
      route: allowFallback ? fallbackRoute : "disabled",
      reason: "router_disabled",
    };
  }

  if (!account?.provider) {
    return {
      route: allowFallback ? fallbackRoute : "invalid",
      reason: "no_account_or_provider",
    };
  }

  if (account.sendRoute === "legacy") {
    return {
      route: allowFallback ? "email_engine" : "legacy_blocked",
      reason: "account_sendRoute_legacy",
    };
  }

  if (account.provider === Provider.Google_OAuth) {
    return { route: "gmail_api", reason: "google_gmail_api_primary" };
  }

  if (account.provider === Provider.Microsoft_OAuth) {
    return { route: "graph", reason: "microsoft_graph_primary" };
  }

  if (
    account.provider === Provider.Google_Imap_Smtp ||
    account.provider === Provider.Custom_Imap_Smtp
  ) {
    if (isSharedSenderSmtpDirectEnabled() && hasSmtpCredentials(account)) {
      return { route: "smtp_direct", reason: "smtp_direct_primary" };
    }

    return {
      route: allowFallback ? fallbackRoute : "smtp_direct_unavailable",
      reason: "smtp_direct_disabled_or_missing_creds",
    };
  }

  return {
    route: allowFallback ? fallbackRoute : "unsupported",
    reason: "unsupported_provider",
  };
}
