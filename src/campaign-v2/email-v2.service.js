import axios from "axios";
import { sendEmailEngineMail } from "../common/utils/emailEngineMail.js";
import Account from "../account/models/account.model.js";
import Provider from "../account/enum/provider.enum.js";
import { determineSendRoute } from "./send-router.service.js";
import { setupGmailWatchForAccount } from "./gmail-watch-setup.service.js";
import { setupOutlookGraphSubscriptionForAccount } from "./outlook-graph-setup.service.js";
import * as googleService from "../common/services/google.service.js";
import * as azureService from "../common/services/azure.service.js";
import { createLead } from "../campaigns/campaign.service.js";
import rollbar from "../common/utils/rollbar.js";
import { isV2EnabledForAccount } from "../common/utils/constants.js";
import {
  recordMetric,
  recordRouteSelected,
  recordDuration,
} from "./idempotency-ops-metrics.service.js";
import {
  isProviderCircuitOpen,
  recordProviderSendResult,
} from "./backpressure.service.js";
import { classifySendFailure } from "./send-error-classifier.service.js";
import { sendSharedEmail } from "../mailer/provider-router/send.service.js";
import {
  buildNormalizedPayload,
  replacePTags,
  inlineQuillClassesToStyles,
  convertToPlainText,
} from "../mailer/provider-router/payload-builder.service.js";
import { sendSmtpDirect } from "../mailer/provider-router/providers/smtp.handler.js";

const LAMBDA_URLS = [
  process.env.V2_LAMBDA_URL_US_EAST_1,
  process.env.V2_LAMBDA_URL_US_WEST_2,
  process.env.V2_LAMBDA_URL_EU_WEST_1,
  process.env.V2_LAMBDA_URL_AP_SOUTHEAST_1,
  process.env.V2_LAMBDA_EMAIL_SENDER_URL,
].filter(Boolean); 

const LAMBDA_API_KEY = process.env.V2_LAMBDA_API_KEY;
const ROUTER_LOG = (process.env.V2_ROUTER_LOG || "false").toLowerCase() === "true";
const AUTO_SETUP_WATCH = (process.env.V2_AUTO_SETUP_WATCH || "true").toLowerCase() === "true";
let currentLambdaUrlIndex = 0;
function getNextLambdaUrl() {
  if (LAMBDA_URLS.length === 0) {
    throw new Error("No Lambda URLs configured. Set at least one V2_LAMBDA_EMAIL_SENDER_URL or V2_LAMBDA_URL_* environment variable.");
  }
  
  const url = LAMBDA_URLS[currentLambdaUrlIndex];
  currentLambdaUrlIndex = (currentLambdaUrlIndex + 1) % LAMBDA_URLS.length;
  return url;
}

function isTransientSendError(error = {}) {
  const statusCode = Number(error?.statusCode || error?.response?.status || 0);
  if (error?.name === "LambdaTimeoutError" || error?.name === "LambdaConnectionError") {
    return true;
  }
  if (error?.name === "CircuitOpenError") {
    return true;
  }
  if (statusCode >= 500 && statusCode < 600) {
    return true;
  }
  return false;
}

async function buildLambdaPayload(account, emailData) {
  const accountConfig = {
    type: account.provider,
    email: account.email,
  };

  // Handle OAuth accounts
  if (account.provider === Provider.Google_OAuth) {
    const { accessToken } = await googleService.getTokenByRefreshToken(
      account.googleRefreshToken
    );
    accountConfig.oauth = {
      clientId: process.env.V2_GOOGLE_OAUTH_CLIENT_ID,
      clientSecret: process.env.V2_GOOGLE_OAUTH_CLIENT_SECRET,
      refreshToken: account.googleRefreshToken,
      accessToken: accessToken,
    };
  } else if (account.provider === Provider.Microsoft_OAuth) {
    console.log('[Campaign V2] Building Outlook OAuth config');
    const tokenResult = await azureService.getTokenByRefreshToken(
      account.microsoftRefreshToken,
      account
    );
    accountConfig.oauth = {
      clientId: process.env.V2_MICROSOFT_OAUTH_CLIENT_ID,
      clientSecret: process.env.V2_MICROSOFT_OAUTH_CLIENT_SECRET,
      refreshToken: account.microsoftRefreshToken,
      accessToken: tokenResult.accessToken,
    };
  } else if (
    account.provider === Provider.Google_Imap_Smtp ||
    account.provider === Provider.Custom_Imap_Smtp
  ) {
    accountConfig.smtp = {
      host: account.smtp.host,
      port: account.smtp.port,
      secure: account.smtp.port === 465,
      username: account.smtp.username,
      password: account.smtp.password,
    };
  } else {
    throw new Error(`Unknown provider type: ${account.provider}`);
  }

  // Prepare email data
  const name = emailData?.name;
  let from =
    name?.first + " " + name?.last + " " + "<" + emailData?.fromEmail + ">";
  if (from.includes("undefined")) {
    from = emailData?.senderName + " " + "<" + emailData?.fromEmail + ">";
  }

  // Process body and attachments
  let body = inlineQuillClassesToStyles(emailData?.body);
  body = replacePTags(body);
  const textType = emailData?.type;
  const plainText = convertToPlainText(body);

  // Process attachments (base64 images)
  const base64ImageRegex = /data:image\/\w+;base64,([A-Za-z0-9+/=]+)/g;
  let attachments = [];
  let imageIndex = 1;

  const matches = [...body.matchAll(base64ImageRegex)];
  for (const match of matches) {
    const base64Image = match[1];
    const cid = `embedded-image-${imageIndex}@nodemailer.com`;
    body = body.replace(match[0], `cid:${cid}`);

    attachments.push({
      filename: `image${imageIndex}.png`,
      content: base64Image,
      encoding: "base64",
      cid: cid,
    });

    imageIndex++;
  }

  body += `<!-- campaign-token:${emailData?.unique_id} -->`;

  // Build headers for threading
  const headers = {};
  if (emailData?.inReplyTo) {
    headers["In-Reply-To"] = emailData.inReplyTo;
  }
  if (emailData?.previousMessage) {
    headers["References"] = emailData.previousMessage;
  }
  if (emailData?.unique_id && process.env.TRACKING_LINK) {
    const unsubUrl = `${process.env.TRACKING_LINK}/api/campaigns/track/unsubscribe/${emailData.unique_id}`;
    headers["List-Unsubscribe"] = `<${unsubUrl}>`;
    headers["List-Unsubscribe-Post"] = "List-Unsubscribe=One-Click";
  }

  // Build replyTo if needed
  let replyTo = null;
  if (emailData?.replyTo) {
    const replyToData = createLead(emailData.replyTo);
    const fullName = `${replyToData?.firstName}${replyToData?.lastName ? " " + replyToData?.lastName : ""}`;
    replyTo = {
      name: fullName,
      address: replyToData?.email,
    };
  }

  return {
    accountConfig,
    from,
    to: emailData?.to,
    subject: emailData?.subject,
    html: textType === "html" ? body : null,
    text: plainText,
    attachments,
    headers,
    replyTo,
    cc: emailData?.cc,
    bcc: emailData?.bcc,
    messageId: emailData?.messageId || null,
    inReplyTo: emailData?.inReplyTo || null,
    references: emailData?.previousMessage || null,
  };
}

async function sendEmailViaLambda(account, emailData) {
  const lambdaUrl = getNextLambdaUrl(); // Get rotated Lambda URL

  try {
    const payload = await buildLambdaPayload(account, emailData);
    const config = {
      method: "post",
      url: lambdaUrl,
      headers: {
        "Content-Type": "application/json",
        ...(LAMBDA_API_KEY && { "X-API-Key": LAMBDA_API_KEY }),
      },
      data: payload,
      timeout: 30000, // 30 second timeout
    };

    const response = await axios.request(config);

    if (response.data && response.data.messageId) {
      return { messageId: response.data.messageId };
    }

    // Handle error response from Lambda
    if (response.data && response.data.error) {
      const error = new Error(response.data.error);
      error.name = "LambdaError";
      error.statusCode = response.status;
      throw error;
    }

    return response.data;
  } catch (error) {
    // Handle timeout
    if (error.code === "ECONNABORTED" || error.code === "ETIMEDOUT") {
      const timeoutError = new Error("Lambda request timeout");
      timeoutError.name = "LambdaTimeoutError";
      timeoutError.statusCode = 504;
      void recordMetric("sent_failed_transient", 1);
      rollbar.error("Lambda email sender timeout", {
        accountId: account._id,
        email: account.email,
        error: error.message,
      });
      throw timeoutError;
    }

    // Handle connection errors
    if (error.code === "ECONNREFUSED" || error.code === "ENOTFOUND") {
      const connError = new Error("Lambda connection failed");
      connError.name = "LambdaConnectionError";
      connError.statusCode = 503;
      void recordMetric("sent_failed_transient", 1);
      rollbar.error("Lambda email sender connection error", {
        accountId: account._id,
        email: account.email,
        error: error.message,
      });
      throw connError;
    }

    // Handle authentication/authorization errors
    if (error.response && error.response.status === 401) {
      const authError = new Error(error.response.data?.error || "Lambda API key authentication failed");
      authError.name = "LambdaAuthError";
      authError.statusCode = 401;
      void recordMetric("sent_failed_permanent", 1);
      rollbar.error("Lambda API key authentication error", {
        accountId: account._id,
        email: account.email,
        provider: account.provider,
        error: error.response.data,
      });
      throw authError;
    }

    // Handle authorization errors (403 - Forbidden, could be Function URL auth or other)
    if (error.response && error.response.status === 403) {
      // For SMTP accounts, 403 might be Lambda authorization issue - fallback to Email Engine
      const isOAuthAccount =
        account.provider === Provider.Google_OAuth ||
        account.provider === Provider.Microsoft_OAuth;
      
      if (!isOAuthAccount) {
        throw error;
      }
      
      const authError = new Error(error.response.data?.error || error.response.data?.Message || "Lambda authorization failed (403 Forbidden)");
      authError.name = "LambdaAuthError";
      authError.statusCode = 403;
      void recordMetric("sent_failed_permanent", 1);
      rollbar.error("Lambda authorization error (403)", {
        accountId: account._id,
        email: account.email,
        provider: account.provider,
        error: error.response.data,
        isOAuthAccount,
      });
      throw authError;
    }

    // Generic error handling
    rollbar.error("Lambda email sender error", {
      accountId: account._id,
      email: account.email,
      provider: account.provider,
      error: error.message,
      response: error.response?.data,
    });

    const genericError = new Error(
      error.response?.data?.error || error.message || "Lambda email sending failed"
    );
    genericError.name = "LambdaError";
    genericError.statusCode = error.response?.status || 500;
    void recordMetric("sent_failed_permanent", 1);
    throw genericError;
  }
}

export async function sendCampaignEmail({
  emailData = {},
  emailEngineAccountId,
  account: providedAccount = null,
  messageText,
  previousMessage,
  bypassSharedSender = false,
  bypassV2AccessCheck = false,
}) {
  // Allow callers on the BullMQ/V2 path to provide the resolved account directly.
  const account =
    providedAccount ||
    (await Account.findOne({
      emailEngineAccountId: emailEngineAccountId,
    }));
  const sendStart = Date.now();
  void recordMetric("attempts_total", 1);
  void recordMetric("claims_success", 1);

  if (!account) {
    void recordMetric("sent_failed_permanent", 1);
    throw new Error(`Account not found for emailEngineAccountId: ${emailEngineAccountId}`);
  }

  if (isProviderCircuitOpen(account.provider)) {
    const circuitError = classifySendFailure(
      {
        error: `Provider circuit open for ${account.provider}`,
        errorType: "CircuitOpenError",
        statusCode: 503,
      },
      { reasonCode: "circuit_open" }
    );
    const circuitResult = {
      error: `Provider circuit open for ${account.provider}`,
      errorType: "CircuitOpenError",
      statusCode: 503,
      ...circuitError,
    };
    void recordMetric("sent_failed_transient", 1);
    return circuitResult;
  }

  const sharedSenderEnabled =
    process.env.SHARED_SENDER_ENABLED === "true" &&
    process.env.SHARED_SENDER_CAMPAIGN_ENABLED === "true";

  if (sharedSenderEnabled && !bypassSharedSender) {
    const sharedResult = await sendSharedEmail({
      account,
      emailData,
      context: { module: "campaign" },
      previousMessage,
      messageText,
      allowFallback: true,
      featureSource: "campaign",
      traceId: emailData?.unique_id || null,
    });

    if (sharedResult?.messageId) {
      void recordMetric("sent_success", 1);
      void recordDuration("claim_to_send_ms", Date.now() - sendStart);
      recordProviderSendResult({ provider: account.provider, success: true });
      return {
        messageId: sharedResult.messageId,
        providerThreadId: sharedResult.providerThreadId || null,
        providerGraphMessageId: sharedResult.providerGraphMessageId || null,
      };
    }

    if (sharedResult?.retryable || sharedResult?.transient) {
      void recordMetric("sent_failed_transient", 1);
    } else {
      void recordMetric("sent_failed_permanent", 1);
    }
    recordProviderSendResult({
      provider: account.provider,
      success: false,
      transient: sharedResult?.transient,
      errorType: sharedResult?.errorType || "SharedSenderError",
    });

    return {
      error: sharedResult?.errorMessage,
      errorType: sharedResult?.errorType,
      statusCode: sharedResult?.providerResponseCode,
      ...sharedResult,
    };
  }

  const emailDataWithThreading = {
    ...emailData,
    previousMessage: previousMessage,
  };

  // Check if V2 is enabled for this account's OWNER (the user who created the account)
  // If not, use Email Engine instead of Lambda/Graph API
  const v2Enabled = bypassV2AccessCheck ? true : await isV2EnabledForAccount(account);
  if (!v2Enabled) {
    console.log('[Campaign V2] V2 not enabled for account owner, using Email Engine:', account.email);
    if (!emailEngineAccountId) {
      const routeError = classifySendFailure(
        {
          errorType: "AccountNotFound",
          errorMessage: "Email Engine fallback selected but emailEngineAccountId is missing",
          statusCode: 0,
        },
        {
          reasonCode: "account_missing",
          retryable: false,
          transient: false,
        }
      );
      void recordMetric("sent_failed_permanent", 1);
      return {
        error: routeError.errorMessage,
        errorType: routeError.errorType,
        statusCode: routeError.providerResponseCode,
        ...routeError,
      };
    }
    void recordRouteSelected("email_engine");
    const result = await sendEmailEngineMail(emailEngineAccountId, emailDataWithThreading);
    const normalizedFailure = !result?.messageId ? classifySendFailure(result) : null;
    if (result?.messageId) {
      recordProviderSendResult({ provider: account.provider, success: true });
    } else {
      recordProviderSendResult({
        provider: account.provider,
        success: false,
        transient: normalizedFailure?.transient ?? isTransientSendError(result),
        errorType: normalizedFailure?.errorType || result?.errorType || "EmailEngineError",
      });
    }
    return normalizedFailure ? { ...result, ...normalizedFailure } : result;
  }

  const { route, reason } = determineSendRoute(account);
  void recordRouteSelected(route);

  if (ROUTER_LOG) {
    console.log('[Campaign V2] Send route selected', {
      accountId: account._id,
      email: account.email,
      provider: account.provider,
      route,
      reason,
    });
  }

  if (AUTO_SETUP_WATCH && route === "email_engine") {
    try {
      if (account.provider === Provider.Google_OAuth) {
        await setupGmailWatchForAccount(account);
      } else if (account.provider === Provider.Microsoft_OAuth) {
        await setupOutlookGraphSubscriptionForAccount(account);
      }
    } catch (setupErr) {
      rollbar.error("[Campaign V2] Auto-setup watch/subscription failed", {
        accountId: account._id,
        email: account.email,
        provider: account.provider,
        error: setupErr?.message || setupErr,
      });
    }
  }
  if (route === "email_engine") {
    if (!emailEngineAccountId) {
      const routeError = classifySendFailure(
        {
          errorType: "AccountNotFound",
          errorMessage: "Email Engine route selected but emailEngineAccountId is missing",
          statusCode: 0,
        },
        {
          reasonCode: "account_missing",
          retryable: false,
          transient: false,
        }
      );
      void recordMetric("sent_failed_permanent", 1);
      return {
        error: routeError.errorMessage,
        errorType: routeError.errorType,
        statusCode: routeError.providerResponseCode,
        ...routeError,
      };
    }
    const result = await sendEmailEngineMailForCampaign({
      emailData,
      emailEngineAccountId,
      messageText,
      previousMessage,
    });
    const normalizedFailure = !result?.messageId ? classifySendFailure(result) : null;
    if (result?.messageId) {
      recordProviderSendResult({ provider: account.provider, success: true });
    } else {
      recordProviderSendResult({
        provider: account.provider,
        success: false,
        transient: normalizedFailure?.transient ?? isTransientSendError(result),
        errorType: normalizedFailure?.errorType || result?.errorType || "EmailEngineError",
      });
    }
    return normalizedFailure ? { ...result, ...normalizedFailure } : result;
  }

  // For Microsoft OAuth, use Graph API directly (SMTP scopes not compatible with Graph scopes)
  if (route === "graph") {
    try {
      // Process body for Graph API
      const rawBody = emailData?.body || '';
      const normalizedBody = replacePTags(inlineQuillClassesToStyles(rawBody));
      const graphPlainText = convertToPlainText(normalizedBody);
      const bodyWithTracking = `${normalizedBody}<!-- campaign-token:${emailData?.unique_id || ''} -->`;
      let body = bodyWithTracking;

      // Build attachments for Graph API
      const base64ImageRegex = /data:image\/\w+;base64,([A-Za-z0-9+/=]+)/g;
      let attachments = [];
      let imageIndex = 1;
      const matches = [...body.matchAll(base64ImageRegex)];
      for (const match of matches) {
        const base64Image = match[1];
        const cid = `embedded-image-${imageIndex}`;
        body = body.replace(match[0], `cid:${cid}`);
        attachments.push({
          filename: `image${imageIndex}.png`,
          content: base64Image,
          contentType: 'image/png',
          cid: cid,
        });
        imageIndex++;
      }

      const graphUnsubUrl = emailData?.unique_id && process.env.TRACKING_LINK
        ? `<${process.env.TRACKING_LINK}/api/campaigns/track/unsubscribe/${emailData.unique_id}>`
        : null;

      const graphEmailData = {
        to: emailData?.to,
        subject: emailData?.subject,
        html: body,
        text: graphPlainText,
        uniqueId: emailData?.unique_id || null,
        cc: emailData?.cc,
        bcc: emailData?.bcc,
        replyTo: emailData?.replyTo,
        inReplyTo: emailData?.inReplyTo,
        references: previousMessage,
        attachments: attachments,
        listUnsubscribe: graphUnsubUrl,
      };

      const result = await azureService.sendMailViaGraphAPI(account, graphEmailData);
      void recordMetric("sent_success", 1);
      void recordDuration("claim_to_send_ms", Date.now() - sendStart);
      recordProviderSendResult({ provider: account.provider, success: true });
      return result;
    } catch (error) {
      const mapped = classifySendFailure(error, { errorType: "GraphAPIError" });
      if (mapped.retryable) {
        void recordMetric("sent_failed_transient", 1);
      } else {
        void recordMetric("sent_failed_permanent", 1);
      }
      recordProviderSendResult({
        provider: account.provider,
        success: false,
        transient: mapped.transient,
        errorType: mapped.errorType,
      });
      rollbar.error("Campaign V2 Microsoft Graph API email sending failed", {
        campaignId: emailData?.campaign_id,
        accountId: account._id,
        email: account.email,
        to: emailData?.to,
        errorMessage: error.message,
      });
      return {
        error: mapped.errorMessage,
        errorType: mapped.errorType,
        statusCode: mapped.providerResponseCode || error.response?.status || 500,
        ...mapped,
      };
    }
  }

  if (route === "smtp_direct") {
    try {
      const normalized = await buildNormalizedPayload({
        account,
        emailData: {
          ...emailDataWithThreading,
          unique_id:
            emailDataWithThreading?.unique_id || emailDataWithThreading?.messageId || null,
        },
        previousMessage,
        messageText,
      });
      const result = await sendSmtpDirect(account, normalized);
      void recordMetric("sent_success", 1);
      void recordDuration("claim_to_send_ms", Date.now() - sendStart);
      recordProviderSendResult({ provider: account.provider, success: true });
      return result;
    } catch (error) {
      const mapped = classifySendFailure(error, { errorType: "SmtpDirectError" });
      if (mapped.retryable) {
        void recordMetric("sent_failed_transient", 1);
      } else {
        void recordMetric("sent_failed_permanent", 1);
      }
      recordProviderSendResult({
        provider: account.provider,
        success: false,
        transient: mapped.transient,
        errorType: mapped.errorType,
      });
      rollbar.error("Campaign V2 direct SMTP email sending failed", {
        campaignId: emailData?.campaign_id,
        accountId: account._id,
        email: account.email,
        provider: account.provider,
        to: emailData?.to,
        errorMessage: error.message,
      });
      return {
        error: mapped.errorMessage,
        errorType: mapped.errorType,
        statusCode: mapped.providerResponseCode || 500,
        ...mapped,
      };
    }
  }

  // Route other account types to Lambda (Google OAuth and SMTP)
  try {
    const result = await sendEmailViaLambda(account, emailDataWithThreading);
    void recordMetric("sent_success", 1);
    void recordDuration("claim_to_send_ms", Date.now() - sendStart);
    recordProviderSendResult({ provider: account.provider, success: true });
    return result;
  } catch (error) {
    // Log error with campaign context
    rollbar.error("Campaign V2 Lambda email sending failed", {
      campaignId: emailData?.campaign_id,
      accountId: account._id,
      email: account.email,
      provider: account.provider,
      to: emailData?.to,
      errorType: error.name,
      errorMessage: error.message,
      statusCode: error.statusCode,
    });

    // For critical errors, fall back to Email Engine for SMTP accounts
    const isOAuthAccount = 
      account.provider === Provider.Google_OAuth ||
      account.provider === Provider.Microsoft_OAuth;

    // Fallback for SMTP accounts on Lambda failures (timeout, connection, or auth/authorization errors)
    const shouldFallback = !isOAuthAccount && (
      error.name === 'LambdaTimeoutError' || 
      error.name === 'LambdaConnectionError' ||
      (error.name === 'LambdaAuthError' && error.statusCode === 403)
    );

    if (shouldFallback) {
      void recordMetric("sent_failed_transient", 1);
      recordProviderSendResult({
        provider: account.provider,
        success: false,
        transient: true,
        errorType: error.name || "LambdaFallback",
      });
      rollbar.warning("Falling back to Email Engine for SMTP account due to Lambda error", {
        accountId: account._id,
        email: account.email,
        provider: account.provider,
        error: error.message,
      });
      
      const fallbackResult = await sendEmailEngineMailForCampaign({
        emailData,
        emailEngineAccountId,
        messageText,
        previousMessage,
      });
      const normalizedFallback = !fallbackResult?.messageId
        ? classifySendFailure(fallbackResult)
        : null;
      if (fallbackResult?.messageId) {
        recordProviderSendResult({ provider: account.provider, success: true });
      } else {
        recordProviderSendResult({
          provider: account.provider,
          success: false,
          transient: normalizedFallback?.transient ?? isTransientSendError(fallbackResult),
          errorType:
            normalizedFallback?.errorType ||
            fallbackResult?.errorType ||
            "EmailEngineError",
        });
      }
      return normalizedFallback ? { ...fallbackResult, ...normalizedFallback } : fallbackResult;
    }

    const mapped = classifySendFailure(error);
    if (mapped.retryable) {
      void recordMetric("sent_failed_transient", 1);
    } else {
      void recordMetric("sent_failed_permanent", 1);
    }
    recordProviderSendResult({
      provider: account.provider,
      success: false,
      transient: mapped.transient,
      errorType: mapped.errorType,
    });

    // Return error in same format as sendEmailEngineMail for compatibility
    return {
      error: mapped.errorMessage,
      errorType: mapped.errorType,
      statusCode: mapped.providerResponseCode || error.statusCode,
      ...mapped,
    };
  }
}

//  Send email via Email Engine (for SMTP accounts)
async function sendEmailEngineMailForCampaign({
  emailData = {},
  emailEngineAccountId,
  messageText,
  previousMessage,
}) {
  const name = emailData?.name;
  const textType = emailData?.type;
  let replyToData;
  let from =
    name?.first + " " + name?.last + " " + "<" + emailData?.fromEmail + ">";
  if (from.includes("undefined")) {
    from = emailData?.senderName + " " + "<" + emailData?.fromEmail + ">";
  }
  const to = emailData?.to;
  const subject = emailData?.subject;
  let body = inlineQuillClassesToStyles(emailData?.body);
  const inReplyTo = emailData?.inReplyTo;
  const replyTo = emailData?.replyTo;

  const base64ImageRegex = /data:image\/\w+;base64,([A-Za-z0-9+/=]+)/g;
  const reference = {
    message: messageText,
    action: "reply",
    inline: true,
  };
  const mailData = { from, to, subject, inReplyTo };
  body = replacePTags(body);
  if (textType === "html") {
    mailData.html = body;
  }
  if (replyTo) {
    replyToData = createLead(replyTo);
  }

  let attachments = [];
  let imageIndex = 1;

  const matches = [...body.matchAll(base64ImageRegex)];
  for (const match of matches) {
    const base64Image = match[1];
    const cid = `embedded-image-${imageIndex}@nodemailer.com`;
    body = body.replace(match[0], `cid:${cid}`);

    attachments.push({
      filename: `image${imageIndex}.png`,
      content: base64Image,
      encoding: "base64",
      cid: cid,
    });

    imageIndex++;
  }

  const plainTextBeforeDiv = convertToPlainText(body);
  body += `<!-- campaign-token:${emailData?.unique_id} -->`;

  const data = {
    to: [{ address: emailData?.to }],
    subject: subject,
    text: plainTextBeforeDiv,
    html: textType === "html" ? body : null,
    attachments: attachments,
    cc: emailData?.cc,
    bcc: emailData?.bcc,
  };

  if (replyToData) {
    const fullName = `${replyToData?.firstName}${replyToData?.lastName ? " " + replyToData?.lastName : ""}`;
    data["replyTo"] = [
      {
        name: fullName,
        address: replyToData?.email,
      },
    ];
  }

  if (messageText) {
    data.reference = reference;
  }

  // Add threading headers for proper email conversation threading
  if (inReplyTo || previousMessage) {
    data.headers = {};
    if (inReplyTo) {
      data.headers["In-Reply-To"] = inReplyTo;
    }
    if (previousMessage) {
      data.headers["References"] = previousMessage;
    }
  }

  return await sendEmailEngineMail(emailEngineAccountId, data);
}

// plain text derived before tracking div to prevent unique_id leaking into email body


