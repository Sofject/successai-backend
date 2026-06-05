import Provider from "../../account/enum/provider.enum.js";
import { isV2EnabledForAccount } from "../../common/utils/constants.js";
import { classifySendFailure } from "../../campaign-v2/send-error-classifier.service.js";
import { markNativeDailyLimitReached } from "../../account/account.service.js";
import {
  determineSharedSendRoute,
  isSharedSenderEmailEngineFallbackEnabled,
  isSharedSenderEnabledFor,
} from "./route.service.js";
import { buildNormalizedPayload } from "./payload-builder.service.js";
import { sendGoogle, sendViaLambda } from "./providers/google.handler.js";
import { sendMicrosoft } from "./providers/microsoft.handler.js";
import { sendSmtpDirect } from "./providers/smtp.handler.js";
import { sendViaEmailEngine } from "./providers/email-engine.handler.js";

function isTransientError(error = {}) {
  const statusCode = Number(error?.statusCode || error?.response?.status || 0);
  return (
    error?.name === "LambdaTimeoutError" ||
    error?.name === "LambdaConnectionError" ||
    error?.code === "ECONNABORTED" ||
    error?.code === "ETIMEDOUT" ||
    error?.code === "ECONNREFUSED" ||
    error?.code === "ENOTFOUND" ||
    (statusCode >= 500 && statusCode < 600)
  );
}

function buildFailureResult(error, provider, route, startedAt) {
  const mapped = classifySendFailure(error, {
    errorType: error?.name || error?.errorType || "ProviderSendError",
    errorMessage: error?.message || error?.errorMessage || "Shared sender failed",
    statusCode:
      error?.statusCode ||
      error?.providerResponseCode ||
      error?.response?.status ||
      0,
  });

  return {
    status: "failed",
    provider,
    route,
    messageId: null,
    providerMessageId: null,
    providerThreadId: null,
    providerResponseCode: mapped.providerResponseCode,
    errorType: mapped.errorType,
    errorMessage: mapped.errorMessage,
    reasonCode: mapped.reasonCode,
    retryable: mapped.retryable,
    transient: mapped.transient,
    failureClass: mapped.failureClass,
    canonicalFailureClass: mapped.canonicalFailureClass,
    mailboxFailureClass: mapped.mailboxFailureClass,
    mailboxRelevant: mapped.mailboxRelevant,
    quarantineEligible: mapped.quarantineEligible,
    poolIsolationEligible: mapped.poolIsolationEligible,
    durationMs: Date.now() - startedAt,
  };
}

function buildSuccessResult(provider, route, sendResult, startedAt) {
  return {
    status: "sent",
    provider,
    route,
    messageId: sendResult?.messageId || null,
    providerMessageId: sendResult?.providerMessageId || sendResult?.messageId || null,
    providerThreadId: sendResult?.providerThreadId || null,
    providerGraphMessageId: sendResult?.providerGraphMessageId || null,
    providerResponseCode: sendResult?.providerResponseCode || null,
    errorType: null,
    errorMessage: null,
    reasonCode: null,
    retryable: false,
    transient: false,
    durationMs: Date.now() - startedAt,
  };
}

async function executeRoute(account, normalized, route) {
  if (route === "gmail_api") {
    return sendGoogle(account, normalized);
  }

  if (route === "lambda") {
    return sendViaLambda(account, normalized);
  }

  if (route === "graph") {
    return sendMicrosoft(account, normalized);
  }

  if (route === "smtp_direct") {
    return sendSmtpDirect(account, normalized);
  }

  if (route === "email_engine") {
    return sendViaEmailEngine(account, normalized);
  }

  const error = new Error(`Unsupported shared sender route: ${route}`);
  error.name = "UnsupportedRoute";
  throw error;
}

function shouldFallbackToEmailEngine(account, route, error, allowFallback) {
  if (!allowFallback || !isSharedSenderEmailEngineFallbackEnabled()) return false;
  if (!account?.emailEngineAccountId) return false;
  if (route === "email_engine") return false;
  if (account.provider === Provider.Google_OAuth) return false;
  if (account.provider === Provider.Microsoft_OAuth) return false;
  return isTransientError(error);
}

export async function sendSharedEmail({
  account,
  emailData = {},
  context = {},
  previousMessage = null,
  messageText = "",
  allowFallback = true,
  featureSource = "unknown",
  traceId = null,
}) {
  const startedAt = Date.now();

  if (!account) {
    return buildFailureResult(
      Object.assign(new Error("Shared sender requires a resolved account"), {
        name: "MissingAccount",
      }),
      null,
      "shared_sender",
      startedAt
    );
  }

  const isRouterModeAccount = account?.sendRoute === "router" || account?.sendRoute === "v2";
  if (!isSharedSenderEnabledFor(featureSource) && !isRouterModeAccount) {
    return buildFailureResult(
      Object.assign(new Error(`Shared sender is disabled for ${featureSource}`), {
        name: "SharedSenderDisabled",
      }),
      account?.provider || null,
      "shared_sender_disabled",
      startedAt
    );
  }

  // Router/v2 accounts always use provider-native routing — skip the v2 ownership check
  // and disable email_engine fallback because production router mailboxes are mailbox-first.
  const v2Enabled = isRouterModeAccount ? true : await isV2EnabledForAccount(account);
  const effectiveAllowFallback = isRouterModeAccount ? false : allowFallback;
  const routeInfo = !v2Enabled && effectiveAllowFallback
    ? { route: "email_engine", reason: "owner_not_v2_enabled" }
    : determineSharedSendRoute(account, { allowFallback: effectiveAllowFallback, featureSource, context });

  const normalized = await buildNormalizedPayload({
    account,
    emailData: {
      ...emailData,
      unique_id: emailData?.unique_id || traceId || emailData?.messageId || null,
    },
    previousMessage,
    messageText,
  });

  try {
    const sendResult = await executeRoute(account, normalized, routeInfo.route);
    if (!sendResult?.messageId) {
      return buildFailureResult(
        Object.assign(new Error("Provider did not return messageId"), {
          name: "ProviderSendError",
          providerResponseCode: sendResult?.providerResponseCode || null,
        }),
        account.provider,
        routeInfo.route,
        startedAt
      );
    }

    return buildSuccessResult(account.provider, routeInfo.route, sendResult, startedAt);
  } catch (error) {
    if (shouldFallbackToEmailEngine(account, routeInfo.route, error, effectiveAllowFallback)) {
      try {
        const fallback = await executeRoute(account, normalized, "email_engine");
        return buildSuccessResult(account.provider, "email_engine_fallback", fallback, startedAt);
      } catch (fallbackError) {
        return buildFailureResult(
          fallbackError,
          account.provider,
          "email_engine_fallback",
          startedAt
        );
      }
    }

    const failureResult = buildFailureResult(error, account.provider, routeInfo.route, startedAt);
    if (
      account?._id &&
      (failureResult.reasonCode === "daily_or_monthly_limit_exhausted" ||
        failureResult.reasonCode === "provider_rate_limited")
    ) {
      markNativeDailyLimitReached(account._id).catch(() => {});
    }
    return failureResult;
  }
}
