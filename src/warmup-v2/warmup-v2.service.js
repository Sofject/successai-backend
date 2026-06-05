import nodemailer from "nodemailer";
import { google } from "googleapis";
import Account from "../account/models/account.model.js";
import AccountStatus from "../account/enum/account-status.enum.js";
import WarmupStatus from "../account/enum/warmup-status.enum.js";
import Provider from "../account/enum/provider.enum.js";
import WarmupEmail from "../warmup/models/warmup-email.model.js";
import WarmupEmailTemplates from "../warmup/models/Warmup-email-tamplates.model.js";
import GlobalBlocklist from "../warmup/models/global-blocklist.model.js";
import { warmupSettings } from "../account/warmup.settings.js";
import { markNativeDailyLimitReached, createLogs } from "../account/account.service.js";
import {
  buildWarmupMessageBodies,
  searchEmailInBlocklist,
  processWarmup,
} from "../warmup/warmup.service.js";
import * as googleService from "../common/services/google.service.js";
import * as azureService from "../common/services/azure.service.js";
import emailSubjects from "../warmup/data/email-subjects.json" with { type: "json" };
import emailGreeting from "../warmup/data/email-greeting.json" with { type: "json" };
import { PromisePool } from "@supercharge/promise-pool";
import Handlebars from "handlebars";
import moment from "moment";
import Sentry, { logger } from "../common/utils/sentry.js";
import axios from "axios";
import {
  recordWarmupProviderFailure,
  recordWarmupProviderSuccess,
  recordWarmupSendRoute,
} from "../warmup/warmup-ops-metrics.service.js";
import { isSharedSenderEnabledFor } from "../mailer/provider-router/route.service.js";
import { sendSharedEmail } from "../mailer/provider-router/send.service.js";
import ErrorLog from "../campaigns/models/email-error-logs.model.js";
import {
  resolveMailboxPath,
  searchWarmupMessage,
  moveWarmupMessage,
  addWarmupFlags,
} from "../warmup/warmup-mailbox-adapter.service.js";
import {
  acquireWarmupAccountLease,
  releaseWarmupAccountLease,
  createWarmupAccountLeaseToken,
} from "./warmup-account-lease.service.js";
import {
  reserveWarmupDailyCapSlot,
  releaseWarmupDailyCapSlot,
} from "./warmup-daily-cap.service.js";
import {
  releaseWarmupMailboxPacing,
  reserveWarmupMailboxPacing,
} from "./warmup-mailbox-pacing.service.js";
import {
  getMailboxReadiness,
  getMailboxReadinessSnapshot,
} from "../account/mailbox-readiness.service.js";
import {
  isHardBounceError,
  isSenderOrProviderSideFailure,
  isTemporarySendLimitFailureError,
  isTemporarySendLimitFailureResult,
} from "./warmup-error-classifier.service.js";

const OAUTH_PROVIDERS = [Provider.Google_OAuth, Provider.Microsoft_OAuth];
const SMTP_PROVIDERS = [Provider.Custom_Imap_Smtp, Provider.Google_Imap_Smtp];
const MIN_SEND_GAP_MS = Math.max(
  5000,
  Number.parseInt(process.env.WARMUP_MIN_SEND_GAP_MS || "60000", 10) || 60000
);
const WARMUP_MAX_SENDS_PER_ACCOUNT_PER_RUN = Math.max(
  1,
  Number.parseInt(process.env.WARMUP_MAX_SENDS_PER_ACCOUNT_PER_RUN || "1", 10) || 1
);
const WARMUP_V2_SEND_CONCURRENCY = Math.max(
  1,
  Number.parseInt(process.env.WARMUP_V2_SEND_CONCURRENCY || "50", 10) || 50
);
const WARMUP_MAX_REPLIES_PER_ACCOUNT_PER_RUN = Math.max(
  1,
  Number.parseInt(process.env.WARMUP_MAX_REPLIES_PER_ACCOUNT_PER_RUN || "1", 10) || 1
);
const WARMUP_ACTIONS_MAX_EMAILS_PER_RUN = Math.max(
  1,
  Number.parseInt(process.env.WARMUP_ACTIONS_MAX_EMAILS_PER_RUN || "250", 10) || 250
);
const WARMUP_ACTIONS_MAX_EMAILS_PER_RECIPIENT = Math.max(
  1,
  Number.parseInt(process.env.WARMUP_ACTIONS_MAX_EMAILS_PER_RECIPIENT || "5", 10) || 5
);
const WARMUP_ACTIONS_RECENT_WINDOW_HOURS = Math.max(
  1,
  Number.parseInt(process.env.WARMUP_ACTIONS_RECENT_WINDOW_HOURS || "24", 10) || 24
);
const WARMUP_ACTIONS_RECENT_BATCH_PERCENT = Math.min(
  100,
  Math.max(
    0,
    Number.parseInt(process.env.WARMUP_ACTIONS_RECENT_BATCH_PERCENT || "70", 10) || 70
  )
);
const WARMUP_ACTION_TIMEOUT_MS = Math.max(
  3000,
  Number.parseInt(process.env.WARMUP_ACTION_TIMEOUT_MS || "15000", 10) || 15000
);
const WARMUP_ACTIONS_MAX_RUN_MS = Math.max(
  30000,
  Number.parseInt(process.env.WARMUP_ACTIONS_MAX_RUN_MS || "240000", 10) || 240000
);
const WARMUP_ACTIONS_MAX_RETRIES = Math.max(
  0,
  Number.isNaN(Number.parseInt(process.env.WARMUP_ACTIONS_MAX_RETRIES, 10))
    ? 3
    : Number.parseInt(process.env.WARMUP_ACTIONS_MAX_RETRIES, 10)
);
const WARMUP_V2_ACTIONS_ENABLED = (process.env.WARMUP_V2_ACTIONS_ENABLED || "true").toLowerCase() === "true";
const WARMUP_ALLOW_CROSS_PROVIDER = (process.env.WARMUP_ALLOW_CROSS_PROVIDER || "true").toLowerCase() === "true";
const WARMUP_RECIPIENT_FAILURE_THRESHOLD = Math.max(
  2,
  Number.parseInt(process.env.WARMUP_RECIPIENT_FAILURE_THRESHOLD || "3", 10) || 3
);
const WARMUP_RECIPIENT_FAILURE_QUARANTINE_HOURS = Math.max(
  1,
  Number.parseInt(process.env.WARMUP_RECIPIENT_FAILURE_QUARANTINE_HOURS || "24", 10) || 24
);

function logWarmupReadinessSkip({ account, scope, readiness }) {
  logger.warn("[Warmup V2] Skipped account due to mailbox readiness", {
    accountId: account?._id?.toString?.() || null,
    email: account?.email || null,
    provider: account?.provider || null,
    route: account?.sendRoute || null,
    scope,
    blockers: readiness?.blockerCodes || [],
  });
}

function createWarmupV2SendStats() {
  return {
    matchedAccounts: 0,
    senderBlocklisted: 0,
    senderReadinessBlocked: 0,
    senderNotRouterOrMissingCredentials: 0,
    senderLeaseBlocked: 0,
    senderNoSendBudget: 0,
    recipientSamplesEmpty: 0,
    recipientReadinessBlocked: 0,
    sendAttemptAccounts: 0,
    sentMessages: 0,
    failedAccounts: 0,
  };
}

function shouldLogWarmupV2AccountDetail(account) {
  const target = String(process.env.WARMUP_V2_DEBUG_ACCOUNT_EMAIL || "").trim().toLowerCase();
  return Boolean(target && String(account?.email || "").trim().toLowerCase() === target);
}

function getRandomSubject(data) {
  const subject = emailSubjects[Math.floor(Math.random() * emailSubjects.length)];
  const template = Handlebars.compile(subject);
  return template(data || {});
}

function getRandomGreeting(data) {
  const greeting = emailGreeting[Math.floor(Math.random() * emailGreeting.length)];
  const template = Handlebars.compile(greeting);
  return template(data || {});
}

async function fetchRandomTemplate() {
  const totalCount = await WarmupEmailTemplates.countDocuments();
  if (!totalCount) return { subject: "Hello", body: "Just checking in." };
  const randomIndex = Math.floor(Math.random() * totalCount);
  const template = await WarmupEmailTemplates.findOne().sort({ createdAt: -1 }).skip(randomIndex);
  return template || { subject: "Hello", body: "Just checking in." };
}

async function isEmailBlocked(email) {
  const blocked = await GlobalBlocklist.findOne({
    email: email,
    // Keep `email` as backward-compat while historical rows are migrated.
    listType: { $in: ["warmup_bounce", "email"] },
  }).select("_id").lean();
  return !!blocked;
}

function isOAuthAuthError(error = {}, info = {}) {
  const status = error?.response?.status || error?.statusCode;
  const errMsg = String(error?.message || "").toLowerCase();
  const errCode = String(
    error?.response?.data?.error ||
    error?.details?.responseData?.error ||
    ""
  ).toLowerCase();
  const errorType = String(info?.errorType || "").toLowerCase();
  const providerCode = String(info?.providerResponseCode || "");

  return (
    error?.name === "MicrosoftOAuthTokenError" ||
    status === 401 ||
    (status === 400 && errCode.includes("invalid_grant")) ||
    errorType === "account_not_authorized" ||
    providerCode === "401" ||
    errMsg.includes("unauthorized") ||
    errMsg.includes("invalid_grant")
  );
}

async function markAccountOAuthBroken(account, errorMessage) {
  account.status = AccountStatus.Reconnect;
  account.accountError = "OAuth authentication failed. Please reconnect your account.";
  account.warmup.warmupDisable = true;
  account.warmup.status = WarmupStatus.Paused;
  account.warmup.error = errorMessage;
  await account.save();
  logger.warn("[Warmup V2] OAuth token invalid — account set to Reconnect", {
    email: account.email,
    provider: account.provider,
    error: errorMessage,
  });
  try {
    await ErrorLog.create({
      from: account.email,
      to: null,
      emailAccount: account._id,
      errorMessage: errorMessage || "OAuth authentication failed",
      type: "OAuthFailure",
      emailType: "warmup",
      errorMeta: {
        origin: "sender",
        errorType: "oauth_token_invalid",
        provider: account.provider,
        bounceType: "Unknown",
      },
    });
    await createLogs({
      createdBy: account.createdBy,
      logMessage: "Account warmup paused — OAuth token expired or revoked. Please reconnect your account.",
      accountId: account._id,
    });
  } catch (logErr) {
    logger.warn("[Warmup V2] Failed to write OAuth broken logs", { email: account.email, error: logErr?.message });
  }
}

function getProviderMetricLabel(provider) {
  if (provider === Provider.Google_OAuth) return "google_oauth";
  if (provider === Provider.Microsoft_OAuth) return "microsoft_oauth";
  if (
    provider === Provider.Custom_Imap_Smtp ||
    provider === Provider.Google_Imap_Smtp
  ) {
    return "smtp";
  }
  return "unknown";
}

function buildActionEligibilityCondition(actionPath, legacyFlag) {
  return {
    $or: [
      { [`${actionPath}.result`]: { $exists: false } },
      { [`${actionPath}.result`]: null },
      { [`${actionPath}.result`]: "pending" },
      {
        [`${actionPath}.result`]: "failed",
        [`${actionPath}.retryCount`]: { $lt: WARMUP_ACTIONS_MAX_RETRIES },
      },
      {
        [legacyFlag]: false,
        $or: [
          { [`${actionPath}.attemptedAt`]: { $exists: false } },
          { [`${actionPath}.attemptedAt`]: null },
        ],
      },
    ],
  };
}

function shouldAttemptWarmupAction(actionState = {}, legacyCompleted = false) {
  if (legacyCompleted) return false;

  const result = actionState?.result;
  if (result === undefined || result === null || result === "pending") return true;

  return result === "failed" && (actionState?.retryCount || 0) < WARMUP_ACTIONS_MAX_RETRIES;
}

function buildWarmupActionEligibilityMatch(eligibleAccountIds) {
  return {
    from: { $in: eligibleAccountIds },
    to: { $in: eligibleAccountIds },
    sentAt: { $gt: moment().subtract(7, "days").toDate() },
    $or: [
      buildActionEligibilityCondition("warmupActions.spamProtect", "isSpamProtect"),
      buildActionEligibilityCondition("warmupActions.open", "isOpen"),
      buildActionEligibilityCondition("warmupActions.markImportant", "isMarkImportant"),
    ],
  };
}

function mergeSentAtMatch(baseSentAt = {}, sentAtCondition = {}) {
  return {
    ...baseSentAt,
    ...sentAtCondition,
  };
}

async function fetchWarmupActionCandidates({
  actionEligibilityMatch,
  sentAtCondition,
  sortBy,
  candidateLimit,
}) {
  if (candidateLimit <= 0) return [];

  return WarmupEmail.aggregate([
    {
      $match: {
        ...actionEligibilityMatch,
        sentAt: mergeSentAtMatch(actionEligibilityMatch.sentAt, sentAtCondition),
      },
    },
    { $sort: { to: 1, ...sortBy } },
    {
      $setWindowFields: {
        partitionBy: "$to",
        sortBy,
        output: {
          recipientActionRank: { $documentNumber: {} },
        },
      },
    },
    {
      $match: {
        recipientActionRank: { $lte: WARMUP_ACTIONS_MAX_EMAILS_PER_RECIPIENT },
      },
    },
    { $sort: { recipientActionRank: 1, ...sortBy } },
    { $limit: candidateLimit },
    { $project: { _id: 1, to: 1, sentAt: 1 } },
  ]).allowDiskUse(true);
}

async function selectWarmupActionCandidateIds(actionEligibilityMatch) {
  const maxPerRun = WARMUP_ACTIONS_MAX_EMAILS_PER_RUN;
  const recentTarget = Math.ceil((maxPerRun * WARMUP_ACTIONS_RECENT_BATCH_PERCENT) / 100);
  const backlogTarget = maxPerRun - recentTarget;
  const recentCutoff = moment().subtract(WARMUP_ACTIONS_RECENT_WINDOW_HOURS, "hours").toDate();
  const overFetchMultiplier = 2;

  const [recentCandidates, backlogCandidates] = await Promise.all([
    fetchWarmupActionCandidates({
      actionEligibilityMatch,
      sentAtCondition: { $gte: recentCutoff },
      sortBy: { sentAt: -1 },
      candidateLimit: Math.max(recentTarget * overFetchMultiplier, recentTarget),
    }),
    fetchWarmupActionCandidates({
      actionEligibilityMatch,
      sentAtCondition: { $lt: recentCutoff },
      sortBy: { sentAt: 1 },
      candidateLimit: Math.max(backlogTarget * overFetchMultiplier, backlogTarget),
    }),
  ]);

  const selected = [];
  const selectedIds = new Set();
  const recipientCounts = new Map();

  const addCandidates = (candidates, targetSize, bucket) => {
    for (const candidate of candidates) {
      if (selected.length >= targetSize || selected.length >= maxPerRun) break;

      const id = candidate._id.toString();
      const recipientId = candidate.to?.toString();
      const recipientCount = recipientCounts.get(recipientId) || 0;
      if (selectedIds.has(id) || recipientCount >= WARMUP_ACTIONS_MAX_EMAILS_PER_RECIPIENT) {
        continue;
      }

      selectedIds.add(id);
      recipientCounts.set(recipientId, recipientCount + 1);
      selected.push({ ...candidate, actionBucket: bucket });
    }
  };

  addCandidates(recentCandidates, recentTarget, "recent");
  addCandidates(backlogCandidates, maxPerRun, "backlog");

  if (selected.length < maxPerRun && recentCandidates.length > recentTarget) {
    addCandidates(recentCandidates.slice(recentTarget), maxPerRun, "recent_fill");
  }

  return {
    selected,
    recentCutoff,
    recentCandidateCount: recentCandidates.length,
    backlogCandidateCount: backlogCandidates.length,
  };
}

function createWarmupActionTimeoutError(context) {
  const err = new Error(`Warmup action timed out after ${WARMUP_ACTION_TIMEOUT_MS}ms`);
  err.code = "WARMUP_ACTION_TIMEOUT";
  err.context = context;
  return err;
}

function withWarmupActionTimeout(promise, context) {
  let timeoutId;
  const timeoutPromise = new Promise((_, reject) => {
    timeoutId = setTimeout(
      () => reject(createWarmupActionTimeoutError(context)),
      WARMUP_ACTION_TIMEOUT_MS
    );
  });

  return Promise.race([promise, timeoutPromise]).finally(() => clearTimeout(timeoutId));
}

function isWarmupActionTimeoutError(err) {
  return err?.code === "WARMUP_ACTION_TIMEOUT" ||
    String(err?.message || "").toLowerCase().includes("warmup action timed out");
}

async function resetWarmupFailureState(account) {
  const currentRejectTotal = account?.warmup?.warmupRejectTotal || 0;
  const currentError = account?.warmup?.error || null;

  if (currentRejectTotal === 0 && currentError === null) {
    return;
  }

  account.warmup.warmupRejectTotal = 0;
  account.warmup.error = null;
  await account.save();
}

async function recordWarmupSendFailure({
  sender,
  recipient,
  errorMessage,
  errorMeta = {},
}) {
  try {
    await ErrorLog.create({
      from: sender.email,
      to: recipient.email,
      emailAccount: sender._id,
      errorMessage: errorMessage || "Unknown send error",
      emailType: "warmup",
      type: "SendError",
      errorMeta: {
        origin: "sender",
        ...errorMeta,
      },
    });
  } catch (logErr) {
    logger.error("[Warmup V2] Failed to write send ErrorLog", { error: logErr?.message });
  }
}

function isTransientRecipientFailureMessage(message = "") {
  const raw = String(message || "").toLowerCase();
  if (!raw) return false;

  return (
    raw.includes("timed out") ||
    raw.includes("timeout") ||
    raw.includes("could not connect") ||
    raw.includes("did not accept our requests to connect") ||
    raw.includes("connection refused") ||
    raw.includes("socket") ||
    raw.includes("econn") ||
    raw.includes("enotfound") ||
    raw.includes("dns") ||
    raw.includes("no such host") ||
    raw.includes("mailbox unavailable")
  );
}

function buildWarmupRecipientAvailabilityFilter(now = new Date()) {
  return {
    "warmup.warmupInvalid": { $ne: true },
    $or: [
      { "warmup.recipientFailureQuarantinedUntil": { $exists: false } },
      { "warmup.recipientFailureQuarantinedUntil": null },
      { "warmup.recipientFailureQuarantinedUntil": { $lte: now } },
    ],
  };
}

async function resetWarmupRecipientFailureState(recipientId) {
  if (!recipientId) return;

  await Account.updateOne(
    {
      _id: recipientId,
      "warmup.warmupInvalid": { $ne: true },
      $or: [
        { "warmup.recipientFailureCount": { $gt: 0 } },
        { "warmup.recipientLastFailureAt": { $ne: null } },
        { "warmup.recipientLastFailureReason": { $ne: null } },
        { "warmup.recipientFailureQuarantinedUntil": { $ne: null } },
      ],
    },
    {
      $set: {
        "warmup.recipientFailureCount": 0,
        "warmup.recipientLastFailureAt": null,
        "warmup.recipientLastFailureReason": null,
        "warmup.recipientFailureQuarantinedUntil": null,
      },
    }
  );
}

async function recordWarmupRecipientFailure(recipient, reason) {
  if (!recipient?._id) return;

  const latestRecipient = await Account.findById(recipient._id)
    .select("email warmup.warmupInvalid warmup.recipientFailureCount")
    .lean();

  if (!latestRecipient || latestRecipient?.warmup?.warmupInvalid) {
    return;
  }

  const nextFailureCount = (latestRecipient?.warmup?.recipientFailureCount || 0) + 1;
  const now = new Date();
  const quarantineUntil = new Date(
    now.getTime() + WARMUP_RECIPIENT_FAILURE_QUARANTINE_HOURS * 60 * 60 * 1000
  );

  const update = {
    $set: {
      "warmup.recipientFailureCount": nextFailureCount,
      "warmup.recipientLastFailureAt": now,
      "warmup.recipientLastFailureReason": reason,
    },
  };

  if (nextFailureCount >= WARMUP_RECIPIENT_FAILURE_THRESHOLD) {
    update.$set["warmup.recipientFailureQuarantinedUntil"] = quarantineUntil;
    logger.warn("[Warmup V2] Recipient temporarily quarantined after repeated failures", {
      recipient: latestRecipient.email,
      recipientId: recipient._id?.toString(),
      failureCount: nextFailureCount,
      quarantineUntil,
    });
  }

  await Account.updateOne({ _id: recipient._id }, update);
}

function classifyProviderError(err = {}) {
  const raw = String(err?.response?.data?.error?.message || err?.message || "").toLowerCase();
  if (!raw) return "unknown";
  if (raw.includes("timeout")) return "timeout";
  if (raw.includes("rate limit") || raw.includes("429")) return "rate_limited";
  if (raw.includes("auth") || raw.includes("token") || raw.includes("unauthorized")) {
    return "auth_error";
  }
  if (raw.includes("network") || raw.includes("econn") || raw.includes("socket")) {
    return "network_error";
  }
  if (raw.includes("invalid") || raw.includes("recipient") || raw.includes("mailbox")) {
    return "invalid_recipient";
  }
  return "provider_error";
}

function classifyLambdaFallbackReason(err = {}) {
  const status = Number(err?.response?.status || err?.status || err?.statusCode || 0);
  const raw = String(
    err?.response?.data?.error?.message ||
      err?.response?.data?.message ||
      err?.message ||
      ""
  ).toLowerCase();

  if (status === 403 || raw.includes("403") || raw.includes("forbidden")) {
    return "lambda_auth_403";
  }
  if (status >= 500 && status <= 599) {
    return "provider_5xx";
  }
  if (raw.includes("timeout")) {
    return "lambda_timeout";
  }
  if (
    raw.includes("network") ||
    raw.includes("socket") ||
    raw.includes("econn") ||
    raw.includes("enotfound")
  ) {
    return "lambda_connection";
  }
  return "unknown";
}

async function markWarmupInvalid(account, reason) {
  if (!account?._id) return;
  if (isSenderOrProviderSideFailure(reason)) {
    logger.warn("[Warmup V2] Skipped warmup invalid mark for sender/provider failure", {
      recipient: account.email,
      reason,
    });
    return;
  }
  logger.warn("[Warmup V2] Marking warmup recipient invalid", {
    recipient: account.email,
    reason,
  });
  await Account.findByIdAndUpdate(account._id, {
    "warmup.warmupInvalid": true,
    "warmup.warmupInvalidReason": reason,
    "warmup.warmupInvalidAt": new Date(),
    "warmup.recipientFailureCount": 0,
    "warmup.recipientLastFailureAt": null,
    "warmup.recipientLastFailureReason": null,
    "warmup.recipientFailureQuarantinedUntil": null,
  });
  await GlobalBlocklist.updateOne(
    { email: account.email, listType: "warmup_bounce" },
    {
      $setOnInsert: {
        email: account.email,
        listType: "warmup_bounce",
        type: "manual",
      },
    },
    { upsert: true }
  );
}

function buildMessageId() {
  return `<warmup-${Date.now()}-${Math.random().toString(36).slice(2)}@success.ai>`;
}

function isRouterWarmupAccount(account = {}) {
  return account?.sendRoute === "router" || account?.sendRoute === "v2";
}

function hasWarmupV2Credentials(account = {}) {
  if (account?.provider === Provider.Google_OAuth) {
    return Boolean(account?.googleRefreshToken);
  }
  if (account?.provider === Provider.Microsoft_OAuth) {
    return Boolean(account?.microsoftRefreshToken);
  }
  if (SMTP_PROVIDERS.includes(account?.provider)) {
    return Boolean(
      account?.smtp?.host &&
      account?.smtp?.port &&
      account?.smtp?.username &&
      account?.smtp?.password &&
      account?.imap?.host &&
      account?.imap?.port &&
      account?.imap?.username &&
      account?.imap?.password
    );
  }
  return false;
}

function buildWarmupV2EligibilityFilter() {
  return {
    $or: [
      {
        provider: Provider.Google_OAuth,
        googleRefreshToken: { $exists: true, $nin: [null, ""] },
      },
      {
        provider: Provider.Microsoft_OAuth,
        microsoftRefreshToken: { $exists: true, $nin: [null, ""] },
      },
      {
        provider: { $in: SMTP_PROVIDERS },
        "smtp.host": { $exists: true, $nin: [null, ""] },
        "smtp.port": { $exists: true, $ne: null },
        "smtp.username": { $exists: true, $nin: [null, ""] },
        "smtp.password": { $exists: true, $nin: [null, ""] },
        "imap.host": { $exists: true, $nin: [null, ""] },
        "imap.port": { $exists: true, $ne: null },
        "imap.username": { $exists: true, $nin: [null, ""] },
        "imap.password": { $exists: true, $nin: [null, ""] },
      },
    ],
  };
}

export function buildWarmupV2AccountFilter(sendRoutes = ["router", "v2"]) {
  const sendRouteFilter = buildSendRouteFilter(sendRoutes);
  return {
    status: AccountStatus.Connected,
    "warmup.status": WarmupStatus.Enabled,
    "warmup.warmupDisable": { $ne: true },
    "warmup.warmupInvalid": { $ne: true },
    ...sendRouteFilter,
    ...buildWarmupV2EligibilityFilter(),
  };
}

async function sendViaGmailApi(sender, recipientEmail, subject, htmlBody, inReplyTo) {
  const { accessToken } = await googleService.getTokenByRefreshToken(sender.googleRefreshToken);

  const transport = nodemailer.createTransport({
    streamTransport: true,
    buffer: true,
  });

  const messageId = buildMessageId();

  const info = await transport.sendMail({
    from: `${sender.name.first} ${sender.name.last} <${sender.email}>`,
    to: recipientEmail,
    subject,
    html: htmlBody,
    text: htmlBody.replace(/<[^>]*>/g, ""),
    inReplyTo,
    messageId,
    headers: inReplyTo ? { "In-Reply-To": inReplyTo, References: inReplyTo } : undefined,
  });

  const raw = info.message
    .toString("base64")
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");

  const oauth2Client = new google.auth.OAuth2(
    process.env.GOOGLE_OAUTH_CLIENT_ID,
    process.env.GOOGLE_OAUTH_CLIENT_SECRET
  );
  oauth2Client.setCredentials({
    access_token: accessToken,
    refresh_token: sender.googleRefreshToken,
  });

  const gmail = google.gmail({ version: "v1", auth: oauth2Client });
  const sendRes = await gmail.users.messages.send({
    userId: "me",
    requestBody: { raw },
  });

  return { messageId, providerMessageId: sendRes.data.id, threadId: sendRes.data.threadId };
}

async function sendViaGraphApi(sender, recipientEmail, subject, htmlBody, inReplyTo) {
  const messageId = buildMessageId();
  const result = await azureService.sendMailViaGraphAPI(sender, {
    to: recipientEmail,
    subject,
    html: htmlBody,
    text: htmlBody.replace(/<[^>]*>/g, ""),
    inReplyTo,
    references: inReplyTo,
    messageId,
  });
  return { messageId, providerMessageId: result?.messageId || messageId };
}

async function getTodayAlreadySent(account) {
  return WarmupEmail.countDocuments({
    from: account._id,
    inReplyTo: { $exists: false },
    sentAt: {
      $gt: moment().startOf("day"),
      $lt: moment().endOf("day"),
    },
  });
}

async function getTodayAlreadyReplied(account) {
  return WarmupEmail.countDocuments({
    from: account._id,
    inReplyTo: { $exists: true },
    sentAt: {
      $gt: moment().startOf("day"),
      $lt: moment().endOf("day"),
    },
  });
}

async function getTodaysReceived(account) {
  const received = await WarmupEmail.countDocuments({
    to: account._id,
    sentAt: {
      $gt: moment().startOf("day"),
      $lt: moment().endOf("day"),
    },
  });
  return received;
}

async function getTotalSendAndReply(account) {
  const { increasePerDay, limitPerDay, replyRate, slowWarmupDisabled } =
    account.warmup.basicSetting;

  const lastDaySent = await WarmupEmail.countDocuments({
    from: account._id,
    sentAt: {
      $gt: moment().subtract(1, "day").startOf("day"),
      $lt: moment().subtract(1, "day").endOf("day"),
    },
  });

  const todayAlreadySent = await getTodayAlreadySent(account);
  const todayAlreadyReplied = await getTodayAlreadyReplied(account);

  const sendLimit = slowWarmupDisabled ? limitPerDay : lastDaySent + increasePerDay;
  const todaySendLimit = Math.min(sendLimit, limitPerDay);

  const replyLimit = Math.round((todaySendLimit * replyRate) / 100);
  const receivedCount = await getTodaysReceived(account);
  const todayReplyLimit = Math.min(receivedCount, replyLimit);

  const totalSend = Math.max(0, todaySendLimit - todayReplyLimit - todayAlreadySent);
  const totalReply = Math.max(0, todayReplyLimit - todayAlreadyReplied);

  const processTime = await processWarmup(
    todaySendLimit,
    todayAlreadySent + todayAlreadyReplied,
    account
  );
  if (!processTime) {
    return { totalSend: 0, totalReply: 0 };
  }

  return {
    totalSend,
    totalReply,
    // Cap metadata — passed to sendWarmupMail for atomic per-send slot reservation
    capLimit: todaySendLimit - todayReplyLimit,
    capBaseline: todayAlreadySent,
  };
}

async function sendWarmupMail(sender, recipients, capMeta = {}) {
  let warmupMailSent = 0;
  const useSharedSender = isSharedSenderEnabledFor("warmup") || isRouterWarmupAccount(sender);

  for (const recipient of recipients) {
    const recipientReadiness = await getMailboxReadiness(recipient, {
      includePoolIsolation: false,
    });
    if (!recipientReadiness.canReceiveWarmup) {
      logWarmupReadinessSkip({ account: recipient, scope: "recipient_send_loop", readiness: recipientReadiness });
      continue;
    }

    let capReserved = false;
    // Hard cap: atomic Redis slot reservation (second layer after the account lease)
    if (capMeta?.capLimit > 0) {
      const capSlot = await reserveWarmupDailyCapSlot({
        accountId: sender._id,
        dailyLimit: capMeta.capLimit,
        baselineCount: capMeta.capBaseline,
      });
      if (!capSlot.allowed) {
        logger.warn("[Warmup V2] Daily send cap reached — stopping send loop", {
          email: sender.email,
          limit: capSlot.limit,
          current: capSlot.current,
        });
        break;
      }
      capReserved = true;
    }

    const isBlocked = await isEmailBlocked(recipient.email);
    if (isBlocked) {
      if (capReserved) await releaseWarmupDailyCapSlot(sender._id);
      continue;
    }

    if (sender?.warmup?.basicSetting?.alertBlock) {
      const isWorkspaceBlocked = await searchEmailInBlocklist(recipient.email, sender?.workspaceId);
      if (isWorkspaceBlocked) {
        if (capReserved) await releaseWarmupDailyCapSlot(sender._id);
        continue;
      }
    }

    const pacing = await reserveWarmupMailboxPacing({
      accountId: sender._id,
      scope: "send",
      pacingMs: MIN_SEND_GAP_MS,
    });
    if (!pacing.allowed) {
      logger.info("[Warmup V2] Deferred send because mailbox pacing is active", {
        accountId: sender._id?.toString?.() || null,
        email: sender.email,
        retryAfterMs: pacing.retryAfterMs,
      });
      if (capReserved) await releaseWarmupDailyCapSlot(sender._id);
      break;
    }

    const randomTemplate = await fetchRandomTemplate();
    const subject = `${getRandomSubject({ name: recipient.name?.first || "" })} | ${sender.warmup.filterTag}-${recipient.warmup.filterTag}`;
    const greeting = getRandomGreeting({ name: recipient.name?.first || "" });
    const { text: body, html: htmlBody } = buildWarmupMessageBodies({
      greeting,
      templateBody: randomTemplate.body,
      signature: `${sender.name.first} ${sender.name.last}`,
      tags: `${sender.warmup.filterTag}-${recipient.warmup.filterTag}`,
    });

    let providerAccepted = false;
    try {
      let info;
      if (useSharedSender) {
        info = await sendSharedEmail({
          account: sender,
          emailData: {
            type: "text",
            fromEmail: sender.email,
            to: recipient.email,
            subject,
            body,
            unique_id: buildMessageId(),
            name: sender.name,
          },
          context: { module: "warmup", action: "send" },
          featureSource: "warmup",
          allowFallback: true,
          traceId: buildMessageId(),
        });
      } else if (sender.provider === Provider.Google_OAuth) {
        info = await sendViaGmailApi(sender, recipient.email, subject, htmlBody);
      } else if (sender.provider === Provider.Microsoft_OAuth) {
        info = await sendViaGraphApi(sender, recipient.email, subject, body);
      } else {
        if (capReserved) await releaseWarmupDailyCapSlot(sender._id);
        await releaseWarmupMailboxPacing(pacing);
        continue;
      }

      if (info?.messageId) {
        providerAccepted = true;
        await WarmupEmail.create({
          from: sender._id,
          to: recipient._id,
          subject,
          body,
          messageId: info.messageId,
          providerMessageId: info.providerMessageId,
          providerThreadId: info.providerThreadId || info.threadId || null,
          threadId: info.threadId || info.providerThreadId || null,
          provider: sender.provider,
          route: info?.route || "provider_native",
        });
        warmupMailSent += 1;
        logger.info("[Warmup V2] Warmup email sent", {
          sender: sender.email,
          recipient: recipient.email,
          provider: getProviderMetricLabel(sender.provider),
          route: info?.route || "provider_native",
          messageId: info.messageId,
        });
        recordWarmupSendRoute({
          stage: "send",
          provider: getProviderMetricLabel(sender.provider),
          route: info?.route || "provider_native",
          status: "success",
        });
        recordWarmupProviderSuccess({
          provider: getProviderMetricLabel(sender.provider),
          stage: "send",
        });
        await resetWarmupFailureState(sender);
        await resetWarmupRecipientFailureState(recipient._id);
      } else if (info?.status === "failed") {
        if (capReserved) {
          await releaseWarmupDailyCapSlot(sender._id);
          capReserved = false;
        }
        const failureErrorMessage = info?.errorMessage || "Warmup send failed";
        const isTemporaryLimitFailure = isTemporarySendLimitFailureResult(info);
        if (isTemporaryLimitFailure) {
          markNativeDailyLimitReached(sender._id).catch(() => {});
        } else if (isOAuthAuthError({}, info)) {
          await markAccountOAuthBroken(sender, failureErrorMessage);
        } else {
          sender.warmup.error = failureErrorMessage;
          sender.warmup.warmupRejectTotal = (sender.warmup.warmupRejectTotal || 0) + 1;
          if (sender.warmup.warmupRejectTotal >= warmupSettings.sendingErrorCount) {
            sender.warmup.warmupDisable = true;
            sender.warmup.status = WarmupStatus.Paused;
          }
          await sender.save();
        }
        logger.error("[Warmup V2] Send returned failure result", {
          sender: sender.email,
          recipient: recipient.email,
          route: info?.route,
          errorType: info?.errorType,
          errorMessage: info?.errorMessage,
          reasonCode: info?.reasonCode,
          providerResponseCode: info?.providerResponseCode,
        });
        recordWarmupProviderFailure({
          provider: getProviderMetricLabel(sender.provider),
          stage: "send",
          reason: info?.errorType || "provider_failure",
        });
        recordWarmupSendRoute({
          stage: "send",
          provider: getProviderMetricLabel(sender.provider),
          route: info?.route || "shared_sender",
          status: "failed",
        });
        await recordWarmupSendFailure({
          sender,
          recipient,
          errorMessage: failureErrorMessage,
          errorMeta: {
            route: info?.route || "shared_sender",
            errorType: info?.errorType || "provider_failure",
            reasonCode: info?.reasonCode || null,
            providerResponseCode: info?.providerResponseCode || null,
            providerMessage: info?.errorMessage || null,
          },
        });
        if (!isTemporaryLimitFailure && (isHardBounceError(failureErrorMessage) || info?.errorType === "invalid_recipient")) {
          await markWarmupInvalid(recipient, failureErrorMessage);
        } else if (!isTemporaryLimitFailure && isTransientRecipientFailureMessage(failureErrorMessage)) {
          await recordWarmupRecipientFailure(recipient, failureErrorMessage);
        }
      } else {
        if (capReserved) {
          await releaseWarmupDailyCapSlot(sender._id);
          capReserved = false;
        }
        logger.warn("[Warmup V2] Send returned without messageId", {
          sender: sender.email,
          recipient: recipient.email,
          provider: getProviderMetricLabel(sender.provider),
          route: info?.route || (useSharedSender ? "shared_sender" : "provider_native"),
          result: info || null,
        });
      }
    } catch (error) {
      const errMsg = error?.response?.data?.error?.message || error?.message || "";
      if (isTemporarySendLimitFailureError(error, errMsg)) {
        markNativeDailyLimitReached(sender._id).catch(() => {});
        if (capReserved) await releaseWarmupDailyCapSlot(sender._id);
        await releaseWarmupMailboxPacing(pacing);
        return warmupMailSent;
      }

      if (isHardBounceError(errMsg)) {
        await markWarmupInvalid(recipient, errMsg);
      }

      recordWarmupProviderFailure({
        provider: getProviderMetricLabel(sender.provider),
        stage: "send",
        reason: classifyProviderError(error),
      });
      recordWarmupSendRoute({
        stage: "send",
        provider: getProviderMetricLabel(sender.provider),
        route: useSharedSender ? "shared_sender" : "provider_native",
        status: "failed",
        fallbackReason: classifyLambdaFallbackReason(error),
      });
      if (capReserved) {
        await releaseWarmupDailyCapSlot(sender._id);
      }
      if (!providerAccepted) {
        await releaseWarmupMailboxPacing(pacing);
      }

      if (isOAuthAuthError(error)) {
        await markAccountOAuthBroken(sender, errMsg || "OAuth authentication failed");
      } else {
        sender.warmup.warmupRejectTotal = (sender.warmup.warmupRejectTotal || 0) + 1;
        if (sender.warmup.warmupRejectTotal >= warmupSettings.sendingErrorCount) {
          sender.warmup.warmupDisable = true;
          sender.warmup.status = WarmupStatus.Paused;
        }
        await sender.save();
      }
      Sentry.captureException(error, {
        tags: { module: "warmup-v2", stage: "send", provider: getProviderMetricLabel(sender.provider) },
        extra: { sender: sender.email, recipient: recipient.email, error: errMsg },
      });
      logger.error("[Warmup V2] Send failed", {
        sender: sender.email,
        recipient: recipient.email,
        provider: getProviderMetricLabel(sender.provider),
        error: errMsg,
      });
      await recordWarmupSendFailure({
        sender,
        recipient,
        errorMessage: errMsg || "Unknown send error",
        errorMeta: {
          error: error?.message || String(error),
          route: useSharedSender ? "shared_sender" : "provider_native",
          provider: getProviderMetricLabel(sender.provider),
        },
      });
      if (isTransientRecipientFailureMessage(errMsg)) {
        await recordWarmupRecipientFailure(recipient, errMsg);
      }
    }
  }

  return warmupMailSent;
}

async function sendWarmupReplies(sender, mails) {
  const useSharedSender = isSharedSenderEnabledFor("warmup") || isRouterWarmupAccount(sender);
  let repliesSent = 0;
  for (const mail of mails) {
    const recipient = mail.from;
    if (!recipient?._id || !recipient?.email) {
      logger.warn("[Warmup V2] Skipped reply because original sender is missing", {
        warmupId: mail?._id?.toString?.() || null,
        sender: sender?.email || null,
        originalFrom: mail?.from?._id?.toString?.() || null,
      });
      continue;
    }

    const isBlocked = await isEmailBlocked(recipient.email);
    if (isBlocked) continue;

    const recipientAccount = await Account.findById(recipient._id)
      .select("warmup.warmupDisable warmup.status status provider");
    if (
      recipientAccount?.warmup?.warmupDisable ||
      recipientAccount?.warmup?.status === WarmupStatus.Paused ||
      recipientAccount?.status !== AccountStatus.Connected
    ) {
      continue;
    }

    const senderIsSmtp = SMTP_PROVIDERS.includes(sender?.provider);
    const recipientIsSmtp = SMTP_PROVIDERS.includes(recipientAccount?.provider);
    if (!WARMUP_ALLOW_CROSS_PROVIDER && senderIsSmtp !== recipientIsSmtp) {
      continue;
    }

    if (sender?.warmup?.basicSetting?.alertBlock) {
      const isWorkspaceBlocked = await searchEmailInBlocklist(recipient.email, sender?.workspaceId);
      if (isWorkspaceBlocked) continue;
    }

    const pacing = await reserveWarmupMailboxPacing({
      accountId: sender._id,
      scope: "reply",
      pacingMs: MIN_SEND_GAP_MS,
    });
    if (!pacing.allowed) {
      logger.info("[Warmup V2] Deferred reply because mailbox pacing is active", {
        accountId: sender._id?.toString?.() || null,
        email: sender.email,
        retryAfterMs: pacing.retryAfterMs,
      });
      break;
    }

    const randomTemplate = await fetchRandomTemplate();
    const greeting = getRandomGreeting({ name: recipient.name?.first || "" });
    const { text: replyBody, html: replyHtml } = buildWarmupMessageBodies({
      greeting,
      templateBody: randomTemplate.body,
      signature: `${sender.name.first} ${sender.name.last}`,
      tags: `${sender.warmup.filterTag}-${recipient.warmup.filterTag}`,
    });
    const subject = mail.subject;
    const inReplyTo = mail.messageId;

    let providerAccepted = false;
    try {
      let info;
      if (useSharedSender) {
        info = await sendSharedEmail({
          account: sender,
          emailData: {
            type: "text",
            fromEmail: sender.email,
            to: recipient.email,
            subject,
            body: replyBody,
            inReplyTo,
            unique_id: buildMessageId(),
            name: sender.name,
          },
          context: { module: "warmup", action: "reply" },
          previousMessage: inReplyTo,
          featureSource: "warmup",
          allowFallback: true,
          traceId: buildMessageId(),
        });
      } else if (sender.provider === Provider.Google_OAuth) {
        info = await sendViaGmailApi(sender, recipient.email, subject, replyHtml, inReplyTo);
      } else if (sender.provider === Provider.Microsoft_OAuth) {
        info = await sendViaGraphApi(sender, recipient.email, subject, replyBody, inReplyTo);
      } else {
        await releaseWarmupMailboxPacing(pacing);
        continue;
      }

      if (info?.messageId) {
        providerAccepted = true;
        await WarmupEmail.create({
          from: sender._id,
          to: recipient._id,
          subject,
          body: replyBody,
          inReplyTo: mail._id,
          messageId: info.messageId,
          providerMessageId: info.providerMessageId,
          providerThreadId: info.providerThreadId || info.threadId || null,
          threadId: info.threadId || info.providerThreadId || null,
          provider: sender.provider,
          route: info?.route || "provider_native",
        });
        await WarmupEmail.findByIdAndUpdate(mail._id, { isReplied: true });
        recordWarmupSendRoute({
          stage: "reply",
          provider: getProviderMetricLabel(sender.provider),
          route: info?.route || "provider_native",
          status: "success",
        });
        recordWarmupProviderSuccess({
          provider: getProviderMetricLabel(sender.provider),
          stage: "reply",
        });
        repliesSent += 1;
      }
    } catch (error) {
      if (!providerAccepted) {
        await releaseWarmupMailboxPacing(pacing);
      }
      const errMsg = error?.response?.data?.error?.message || error?.message || "";
      recordWarmupProviderFailure({
        provider: getProviderMetricLabel(sender.provider),
        stage: "reply",
        reason: classifyProviderError(error),
      });
      recordWarmupSendRoute({
        stage: "reply",
        provider: getProviderMetricLabel(sender.provider),
        route: useSharedSender ? "shared_sender" : "provider_native",
        status: "failed",
        fallbackReason: classifyLambdaFallbackReason(error),
      });
      Sentry.captureException(error, {
        tags: { module: "warmup-v2", stage: "reply", provider: getProviderMetricLabel(sender.provider) },
        extra: { sender: sender.email, recipient: recipient.email, error: errMsg },
      });
      logger.error("[Warmup V2] Reply send failed", {
        sender: sender.email,
        recipient: recipient.email,
        provider: getProviderMetricLabel(sender.provider),
        error: errMsg,
      });
      try {
        await ErrorLog.create({
          from: sender.email,
          to: recipient.email,
          emailAccount: sender._id,
          errorMessage: errMsg || "Unknown reply error",
          emailType: "warmup",
          type: "ReplyError",
          errorMeta: { error: error?.message || String(error), origin: "sender" },
        });
      } catch (logErr) {
        logger.error("[Warmup V2] Failed to write reply ErrorLog", { error: logErr?.message });
      }
    }
  }

  return repliesSent;
}

export async function processWarmupAccountV2(account, stats = null) {
  if (!isRouterWarmupAccount(account) || !hasWarmupV2Credentials(account)) {
    if (stats) stats.senderNotRouterOrMissingCredentials += 1;
    if (shouldLogWarmupV2AccountDetail(account)) {
      logger.info("[Warmup V2] Skipped sender before send - not router or missing credentials", {
        accountId: account?._id?.toString?.() || null,
        email: account?.email || null,
        provider: account?.provider || null,
        route: account?.sendRoute || null,
      });
    }
    return {
      status: "skipped",
      reason: "not_router_or_missing_credentials",
      sentCount: 0,
    };
  }

  const senderReadiness = await getMailboxReadiness(account);
  if (!senderReadiness.canSendWarmup) {
    if (stats) stats.senderReadinessBlocked += 1;
    logWarmupReadinessSkip({ account, scope: "sender", readiness: senderReadiness });
    return {
      status: "skipped",
      reason: "sender_readiness_blocked",
      sentCount: 0,
      blockers: senderReadiness?.blockerCodes || [],
    };
  }

  // Prevent concurrent workers from processing the same account simultaneously
  const leaseToken = createWarmupAccountLeaseToken();
  const lease = await acquireWarmupAccountLease({ accountId: account._id, leaseToken });
  if (!lease.acquired) {
    if (stats) stats.senderLeaseBlocked += 1;
    logger.warn("[Warmup V2] Skipped account — lease already held by another worker", {
      accountId: account._id?.toString(),
      email: account.email,
      ttlMs: lease.ttlMs ?? null,
    });
    return {
      status: "skipped",
      reason: "sender_lease_blocked",
      sentCount: 0,
      ttlMs: lease.ttlMs ?? null,
    };
  }

  try {
    const { totalSend, capLimit, capBaseline } = await getTotalSendAndReply(account);
    if (totalSend < 1) {
      if (stats) stats.senderNoSendBudget += 1;
      if (shouldLogWarmupV2AccountDetail(account)) {
        logger.info("[Warmup V2] Skipped sender before send - no send budget", {
          accountId: account._id?.toString(),
          email: account.email,
        });
      }
      return {
        status: "skipped",
        reason: "no_send_budget_or_not_due",
        sentCount: 0,
      };
    }
    const sendBudgetForRun = Math.min(totalSend, WARMUP_MAX_SENDS_PER_ACCOUNT_PER_RUN);

    const recipientMatch = {
      status: AccountStatus.Connected,
      "warmup.status": WarmupStatus.Enabled,
      "warmup.warmupDisable": { $ne: true },
      "warmup.filterTag": { $ne: account.warmup.filterTag },
      _id: { $ne: account._id },
      sendRoute: { $in: ["router", "v2"] },
      ...buildWarmupRecipientAvailabilityFilter(),
      ...buildWarmupV2EligibilityFilter(),
    };

    // Provider filtering: allow cross-provider warmup if enabled
    if (!WARMUP_ALLOW_CROSS_PROVIDER) {
      recipientMatch.provider = OAUTH_PROVIDERS.includes(account.provider)
        ? { $in: OAUTH_PROVIDERS }
        : { $in: SMTP_PROVIDERS };
    }
    // If WARMUP_ALLOW_CROSS_PROVIDER is true, OAuth accounts can send to SMTP accounts too

    const sampledRecipients = await Account.aggregate([
      { $match: recipientMatch },
      {
        $lookup: {
          from: "global_blocklist",
          let: { recipientEmail: "$email" },
          pipeline: [
            {
              $match: {
                $expr: {
                  $and: [
                    { $eq: ["$email", "$$recipientEmail"] },
                    { $in: ["$listType", ["warmup_bounce", "email"]] },
                  ],
                },
              },
            },
          ],
          as: "blocked",
        },
      },
      { $match: { blocked: { $size: 0 } } },
      { $sample: { size: sendBudgetForRun } },
    ]);
    logger.info("[Warmup V2] Sender recipient sample completed", {
      accountId: account._id?.toString(),
      email: account.email,
      sendBudgetForRun,
      sampledRecipients: sampledRecipients.length,
      allowCrossProvider: WARMUP_ALLOW_CROSS_PROVIDER,
    });

    const recipients = [];
    for (const recipient of sampledRecipients) {
      const readiness = getMailboxReadinessSnapshot(recipient);
      if (!readiness.canReceiveWarmup) {
        if (stats) stats.recipientReadinessBlocked += 1;
        logWarmupReadinessSkip({ account: recipient, scope: "recipient_sample", readiness });
        continue;
      }
      recipients.push(recipient);
    }

    if (!recipients.length) {
      if (stats) stats.recipientSamplesEmpty += 1;
      logger.warn("[Warmup V2] Skipped sender before send - no ready recipients", {
        accountId: account._id?.toString(),
        email: account.email,
        sendBudgetForRun,
        sampledRecipients: sampledRecipients.length,
      });
      return {
        status: "skipped",
        reason: "no_ready_recipients",
        sentCount: 0,
        sampledRecipients: sampledRecipients.length,
      };
    }
    if (stats) stats.sendAttemptAccounts += 1;
    const sentCount = await sendWarmupMail(account, recipients, { capLimit, capBaseline });
    if (stats) stats.sentMessages += sentCount;
    logger.info("[Warmup V2] Sender send attempt finished", {
      accountId: account._id?.toString(),
      email: account.email,
      sendBudgetForRun,
      recipients: recipients.length,
      sentCount,
    });
    return {
      status: sentCount > 0 ? "sent" : "zero_sent",
      reason: sentCount > 0 ? "sent" : "send_returned_zero",
      sentCount,
      recipients: recipients.length,
    };
  } finally {
    await releaseWarmupAccountLease({ accountId: account._id }, leaseToken);
  }
}

const warmupAccountV2 = processWarmupAccountV2;

function buildSendRouteFilter(sendRoutes = ["router", "v2"]) {
  if (!Array.isArray(sendRoutes) || sendRoutes.length === 0) return {};
  return { sendRoute: { $in: sendRoutes } };
}

export async function startWarmupV2(options = {}) {
  const filter = buildWarmupV2AccountFilter(options?.sendRoutes);

  const day = moment().format("dddd");
  if (day === "Saturday" || day === "Sunday") {
    filter["warmup.advanceSetting.weekdayOnly"] = { $ne: true };
  }

  const accounts = await Account.find(filter).populate("workspaceId", "timezone");
  const stats = createWarmupV2SendStats();
  stats.matchedAccounts = accounts.length;
  logger.info("[Warmup V2] Send batch started", {
    matchedAccounts: accounts.length,
    concurrency: WARMUP_V2_SEND_CONCURRENCY,
    sendRoutes: options?.sendRoutes || ["router", "v2"],
  });
  await PromisePool.withConcurrency(WARMUP_V2_SEND_CONCURRENCY).for(accounts).process(async (account) => {
    const isBlocked = await isEmailBlocked(account.email);
    const readiness = await getMailboxReadiness(account);
    if (isBlocked) {
      stats.senderBlocklisted += 1;
      logger.warn("[Warmup V2] Skipped sender because email is blocklisted", {
        accountId: account?._id?.toString(),
        email: account.email,
      });
      return;
    }
    if (!readiness.canSendWarmup) {
      stats.senderReadinessBlocked += 1;
      logWarmupReadinessSkip({ account, scope: "sender_start", readiness });
      return;
    }
    try {
      await warmupAccountV2(account, stats);
    } catch (error) {
      stats.failedAccounts += 1;
      logger.error("[Warmup V2] Sender processing failed", {
        accountId: account?._id?.toString?.() || null,
        email: account?.email || null,
        error: error?.message || error,
      });
    }
  });
  logger.info("[Warmup V2] Send batch finished", {
    ...stats,
  });
}

export async function startWarmupReplyV2(options = {}) {
  const filter = buildWarmupV2AccountFilter(options?.sendRoutes);

  const accounts = await Account.find(filter);
  for (const account of accounts) {
    const readiness = await getMailboxReadiness(account);
    if (!readiness.canSendWarmup) {
      logWarmupReadinessSkip({ account, scope: "reply_sender", readiness });
      continue;
    }

    const leaseToken = createWarmupAccountLeaseToken();
    const lease = await acquireWarmupAccountLease({ accountId: account._id, leaseToken, scope: "reply" });
    if (!lease.acquired) {
      logger.warn("[Warmup V2] Skipped reply — lease already held by another worker", {
        accountId: account._id?.toString(),
        email: account.email,
        ttlMs: lease.ttlMs ?? null,
      });
      continue;
    }

    try {
      const { totalReply } = await getTotalSendAndReply(account);
      if (totalReply < 1) continue;
      const replyBudgetForRun = Math.min(totalReply, WARMUP_MAX_REPLIES_PER_ACCOUNT_PER_RUN);
      const mails = await WarmupEmail.find({
        to: account._id,
        isReplied: false,
      })
        .populate("from")
        .limit(replyBudgetForRun);
      if (mails.length > 0) {
        await sendWarmupReplies(account, mails);
      }
    } finally {
      await releaseWarmupAccountLease({ accountId: account._id, scope: "reply" }, leaseToken);
    }
  }
}

export async function processWarmupReplyAccountV2(account) {
  if (!isRouterWarmupAccount(account) || !hasWarmupV2Credentials(account)) {
    return {
      status: "skipped",
      reason: "not_router_or_missing_credentials",
      repliedCount: 0,
    };
  }

  const readiness = await getMailboxReadiness(account);
  if (!readiness.canSendWarmup) {
    logWarmupReadinessSkip({ account, scope: "reply_sender", readiness });
    return {
      status: "skipped",
      reason: "sender_readiness_blocked",
      repliedCount: 0,
      blockers: readiness?.blockerCodes || [],
    };
  }

  const leaseToken = createWarmupAccountLeaseToken();
  const lease = await acquireWarmupAccountLease({ accountId: account._id, leaseToken, scope: "reply" });
  if (!lease.acquired) {
    logger.warn("[Warmup V2] Skipped reply - lease already held by another worker", {
      accountId: account._id?.toString(),
      email: account.email,
      ttlMs: lease.ttlMs ?? null,
    });
    return {
      status: "skipped",
      reason: "reply_lease_blocked",
      repliedCount: 0,
      ttlMs: lease.ttlMs ?? null,
    };
  }

  try {
    const { totalReply } = await getTotalSendAndReply(account);
    if (totalReply < 1) {
      return {
        status: "skipped",
        reason: "no_reply_budget_or_not_due",
        repliedCount: 0,
      };
    }

    const replyBudgetForRun = Math.min(totalReply, WARMUP_MAX_REPLIES_PER_ACCOUNT_PER_RUN);
    const mails = await WarmupEmail.find({
      to: account._id,
      isReplied: false,
    })
      .populate("from")
      .limit(replyBudgetForRun);

    if (!mails.length) {
      return {
        status: "skipped",
        reason: "no_unreplied_warmup_mails",
        repliedCount: 0,
      };
    }

    const repliedCount = await sendWarmupReplies(account, mails);
    return {
      status: repliedCount > 0 ? "replied" : "zero_replied",
      reason: repliedCount > 0 ? "replied" : "reply_returned_zero",
      repliedCount,
      candidateMails: mails.length,
    };
  } finally {
    await releaseWarmupAccountLease({ accountId: account._id, scope: "reply" }, leaseToken);
  }
}

async function gmailFindMessageId(account, fromEmail, subject, rfcMessageId = null) {
  const { accessToken } = await googleService.getTokenByRefreshToken(account.googleRefreshToken);
  const oauth2Client = new google.auth.OAuth2(
    process.env.GOOGLE_OAUTH_CLIENT_ID,
    process.env.GOOGLE_OAUTH_CLIENT_SECRET
  );
  oauth2Client.setCredentials({
    access_token: accessToken,
    refresh_token: account.googleRefreshToken,
  });
  const gmail = google.gmail({ version: "v1", auth: oauth2Client });
  const queries = [
    rfcMessageId ? `rfc822msgid:${rfcMessageId}` : null,
    `from:${fromEmail} subject:\"${subject}\" newer_than:7d`,
  ].filter(Boolean);

  for (const q of queries) {
    const listRes = await gmail.users.messages.list({ userId: "me", q, maxResults: 1 });
    const msg = listRes.data.messages?.[0];
    if (msg?.id) return msg.id;
  }
  return null;
}

async function gmailFindSpamMessageId(account, fromEmail, subject, rfcMessageId = null) {
  const { accessToken } = await googleService.getTokenByRefreshToken(account.googleRefreshToken);
  const oauth2Client = new google.auth.OAuth2(
    process.env.GOOGLE_OAUTH_CLIENT_ID,
    process.env.GOOGLE_OAUTH_CLIENT_SECRET
  );
  oauth2Client.setCredentials({
    access_token: accessToken,
    refresh_token: account.googleRefreshToken,
  });
  const gmail = google.gmail({ version: "v1", auth: oauth2Client });
  const queries = [
    rfcMessageId ? `in:spam rfc822msgid:${rfcMessageId}` : null,
    `in:spam from:${fromEmail} subject:\"${subject}\" newer_than:7d`,
  ].filter(Boolean);

  for (const q of queries) {
    const listRes = await gmail.users.messages.list({ userId: "me", q, maxResults: 1 });
    const msg = listRes.data.messages?.[0];
    if (msg?.id) return msg.id;
  }
  return null;
}

async function gmailMarkActions(account, messageId, { markRead, markImportant, moveToInbox }) {
  const { accessToken } = await googleService.getTokenByRefreshToken(account.googleRefreshToken);
  const oauth2Client = new google.auth.OAuth2(
    process.env.GOOGLE_OAUTH_CLIENT_ID,
    process.env.GOOGLE_OAUTH_CLIENT_SECRET
  );
  oauth2Client.setCredentials({
    access_token: accessToken,
    refresh_token: account.googleRefreshToken,
  });
  const gmail = google.gmail({ version: "v1", auth: oauth2Client });

  const removeLabelIds = [];
  const addLabelIds = [];

  if (markRead) removeLabelIds.push("UNREAD");
  if (markImportant) addLabelIds.push("IMPORTANT");
  if (moveToInbox) {
    removeLabelIds.push("SPAM");
    addLabelIds.push("INBOX");
  }

  if (removeLabelIds.length || addLabelIds.length) {
    await gmail.users.messages.modify({
      userId: "me",
      id: messageId,
      requestBody: { removeLabelIds, addLabelIds },
    });
  }
}

async function graphFindMessageId(account, fromEmail, subject) {
  const { accessToken } = await azureService.getTokenByRefreshToken(account.microsoftRefreshToken, account);
  const query = `\"from:${fromEmail} subject:${subject}\"`;
  const resp = await axios.get("https://graph.microsoft.com/v1.0/me/messages?$search=" + encodeURIComponent(query), {
    headers: {
      Authorization: `Bearer ${accessToken}`,
      "Content-Type": "application/json",
      ConsistencyLevel: "eventual",
    },
  });
  const msg = resp.data?.value?.[0];
  return msg?.id || null;
}

async function graphFindSpamMessageId(account, fromEmail, subject) {
  const { accessToken } = await azureService.getTokenByRefreshToken(account.microsoftRefreshToken, account);
  const query = `\"from:${fromEmail} subject:${subject}\"`;
  const resp = await axios.get(
    "https://graph.microsoft.com/v1.0/me/mailFolders/junkemail/messages?$search=" +
      encodeURIComponent(query),
    {
      headers: {
        Authorization: `Bearer ${accessToken}`,
        "Content-Type": "application/json",
        ConsistencyLevel: "eventual",
      },
    }
  );
  const msg = resp.data?.value?.[0];
  return msg?.id || null;
}

async function graphMarkActions(account, messageId, { markRead, markImportant, moveToInbox }) {
  const { accessToken } = await azureService.getTokenByRefreshToken(account.microsoftRefreshToken, account);
  if (markRead || markImportant) {
    await axios.patch(
      `https://graph.microsoft.com/v1.0/me/messages/${encodeURIComponent(messageId)}`,
      {
        ...(markRead ? { isRead: true } : {}),
        ...(markImportant ? { importance: "high" } : {}),
      },
      { headers: { Authorization: `Bearer ${accessToken}`, "Content-Type": "application/json" } }
    );
  }
  if (moveToInbox) {
    await axios.post(
      `https://graph.microsoft.com/v1.0/me/messages/${encodeURIComponent(messageId)}/move`,
      { destinationId: "inbox" },
      { headers: { Authorization: `Bearer ${accessToken}`, "Content-Type": "application/json" } }
    );
  }
}

export async function startWarmupActionsV2(options = {}) {
  if (!WARMUP_V2_ACTIONS_ENABLED) return;

  const startedAt = Date.now();
  const eligibleAccounts = await Account.find(
    buildWarmupV2AccountFilter(options?.sendRoutes),
    { _id: 1 }
  ).lean();
  const eligibleAccountIds = eligibleAccounts.map((account) => account._id);

  if (!eligibleAccountIds.length) {
    logger.info("[Warmup V2] Actions skipped because no eligible accounts matched", {
      durationMs: Date.now() - startedAt,
    });
    return;
  }

  const actionEligibilityMatch = buildWarmupActionEligibilityMatch(eligibleAccountIds);
  const {
    selected: selectedCandidates,
    recentCutoff,
    recentCandidateCount,
    backlogCandidateCount,
  } = await selectWarmupActionCandidateIds(actionEligibilityMatch);
  const candidateBucketById = new Map(
    selectedCandidates.map((row) => [row._id.toString(), row.actionBucket])
  );
  const pendingIdOrder = selectedCandidates.map((row) => row._id);
  const pendingById = pendingIdOrder.length
    ? await WarmupEmail.find({ _id: { $in: pendingIdOrder } }).populate("to from")
    : [];
  const pendingMap = new Map(
    pendingById.map((warmupEmail) => [warmupEmail._id.toString(), warmupEmail])
  );
  const pending = pendingIdOrder
    .map((id) => pendingMap.get(id.toString()))
    .filter(Boolean);

  const stats = {
    eligibleAccounts: eligibleAccountIds.length,
    selected: pending.length,
    recentCandidates: recentCandidateCount,
    backlogCandidates: backlogCandidateCount,
    recentCutoff,
    processed: 0,
    succeeded: 0,
    failed: 0,
    timedOut: 0,
    skippedMissingAccount: 0,
    skippedNoEligibleAction: 0,
    stoppedDueToRunBudget: false,
    buckets: {},
  };

  logger.info("[Warmup V2] Actions batch selected", {
    count: pending.length,
    limit: WARMUP_ACTIONS_MAX_EMAILS_PER_RUN,
    maxPerRecipient: WARMUP_ACTIONS_MAX_EMAILS_PER_RECIPIENT,
    recentWindowHours: WARMUP_ACTIONS_RECENT_WINDOW_HOURS,
    recentBatchPercent: WARMUP_ACTIONS_RECENT_BATCH_PERCENT,
    actionTimeoutMs: WARMUP_ACTION_TIMEOUT_MS,
    maxRunMs: WARMUP_ACTIONS_MAX_RUN_MS,
    recentCandidates: recentCandidateCount,
    backlogCandidates: backlogCandidateCount,
    recentCutoff,
    maxRetries: WARMUP_ACTIONS_MAX_RETRIES,
  });

  for (const warmupEmail of pending) {
    if (Date.now() - startedAt >= WARMUP_ACTIONS_MAX_RUN_MS) {
      stats.stoppedDueToRunBudget = true;
      logger.warn("[Warmup V2] Actions batch stopped due to run budget", {
        durationMs: Date.now() - startedAt,
        maxRunMs: WARMUP_ACTIONS_MAX_RUN_MS,
        processed: stats.processed,
        selected: stats.selected,
      });
      break;
    }

    const recipient = warmupEmail.to;
    const sender = warmupEmail.from;
    const actionBucket = candidateBucketById.get(warmupEmail._id.toString()) || "unknown";
    stats.buckets[actionBucket] = (stats.buckets[actionBucket] || 0) + 1;
    if (!recipient || !sender) {
      stats.skippedMissingAccount += 1;
      continue;
    }

    const { openRate, spamProtectionRate, markImportantRate } =
      recipient.warmup?.advanceSetting || {};

    const spamProtectEligible = shouldAttemptWarmupAction(
      warmupEmail.warmupActions?.spamProtect,
      warmupEmail.isSpamProtect === true || warmupEmail.isSpamRescued === true
    );
    const openEligible = shouldAttemptWarmupAction(
      warmupEmail.warmupActions?.open,
      warmupEmail.isOpen === true
    );
    const importantEligible = shouldAttemptWarmupAction(
      warmupEmail.warmupActions?.markImportant,
      warmupEmail.isMarkImportant === true
    );

    if (!spamProtectEligible && !openEligible && !importantEligible) {
      stats.skippedNoEligibleAction += 1;
      continue;
    }

    const shouldOpen = openEligible && Math.random() * 100 < (openRate ?? 100);
    const shouldSpamProtect = spamProtectEligible && Math.random() * 100 < (spamProtectionRate ?? 100);
    const shouldImportant = importantEligible && Math.random() * 100 < (markImportantRate ?? 100);

    let messageId = null;
    let spamMessageId = null;
    let rescuedFromSpam = false;
    let openApplied = false;
    let importantApplied = false;
    const actionAttemptedAt = new Date();
    try {
      stats.processed += 1;
      if (recipient.provider === Provider.Google_OAuth) {
        if (shouldOpen || shouldImportant) {
          messageId = await withWarmupActionTimeout(
            gmailFindMessageId(recipient, sender.email, warmupEmail.subject, warmupEmail.messageId),
            { action: "gmail_find_message", warmupId: warmupEmail._id?.toString(), recipient: recipient.email }
          );
        }
        if (shouldSpamProtect) {
          spamMessageId = await withWarmupActionTimeout(
            gmailFindSpamMessageId(recipient, sender.email, warmupEmail.subject, warmupEmail.messageId),
            { action: "gmail_find_spam_message", warmupId: warmupEmail._id?.toString(), recipient: recipient.email }
          );
          if (spamMessageId) {
            await withWarmupActionTimeout(
              gmailMarkActions(recipient, spamMessageId, {
                markRead: false,
                markImportant: false,
                moveToInbox: true,
              }),
              { action: "gmail_move_spam_to_inbox", warmupId: warmupEmail._id?.toString(), recipient: recipient.email }
            );
            rescuedFromSpam = true;
          }
        }
        if (messageId && (shouldOpen || shouldImportant)) {
          await withWarmupActionTimeout(
            gmailMarkActions(recipient, messageId, {
              markRead: shouldOpen,
              markImportant: shouldImportant,
              moveToInbox: false,
            }),
            { action: "gmail_mark_message", warmupId: warmupEmail._id?.toString(), recipient: recipient.email }
          );
          openApplied = shouldOpen;
          importantApplied = shouldImportant;
        }
      } else if (recipient.provider === Provider.Microsoft_OAuth) {
        if (shouldOpen || shouldImportant) {
          messageId = await withWarmupActionTimeout(
            graphFindMessageId(recipient, sender.email, warmupEmail.subject),
            { action: "graph_find_message", warmupId: warmupEmail._id?.toString(), recipient: recipient.email }
          );
        }
        if (shouldSpamProtect) {
          spamMessageId = await withWarmupActionTimeout(
            graphFindSpamMessageId(recipient, sender.email, warmupEmail.subject),
            { action: "graph_find_spam_message", warmupId: warmupEmail._id?.toString(), recipient: recipient.email }
          );
          if (spamMessageId) {
            await withWarmupActionTimeout(
              graphMarkActions(recipient, spamMessageId, {
                markRead: false,
                markImportant: false,
                moveToInbox: true,
              }),
              { action: "graph_move_spam_to_inbox", warmupId: warmupEmail._id?.toString(), recipient: recipient.email }
            );
            rescuedFromSpam = true;
          }
        }
        if (messageId && (shouldOpen || shouldImportant)) {
          await withWarmupActionTimeout(
            graphMarkActions(recipient, messageId, {
              markRead: shouldOpen,
              markImportant: shouldImportant,
              moveToInbox: false,
            }),
            { action: "graph_mark_message", warmupId: warmupEmail._id?.toString(), recipient: recipient.email }
          );
          openApplied = shouldOpen;
          importantApplied = shouldImportant;
        }
      } else if (SMTP_PROVIDERS.includes(recipient.provider)) {
        const searchParams = { from: sender.email, subject: warmupEmail.subject };
        if (shouldSpamProtect) {
          try {
            const spamPath = await withWarmupActionTimeout(
              resolveMailboxPath(recipient, "spam"),
              { action: "smtp_resolve_spam_path", warmupId: warmupEmail._id?.toString(), recipient: recipient.email }
            );
            const spamUids = await withWarmupActionTimeout(
              searchWarmupMessage(recipient, spamPath, searchParams),
              { action: "smtp_search_spam_message", warmupId: warmupEmail._id?.toString(), recipient: recipient.email }
            );
            if (spamUids?.length) {
              const inboxPath = await withWarmupActionTimeout(
                resolveMailboxPath(recipient, "inbox"),
                { action: "smtp_resolve_inbox_path", warmupId: warmupEmail._id?.toString(), recipient: recipient.email }
              );
              await withWarmupActionTimeout(
                moveWarmupMessage(recipient, spamPath, inboxPath, searchParams),
                { action: "smtp_move_spam_to_inbox", warmupId: warmupEmail._id?.toString(), recipient: recipient.email }
              );
              rescuedFromSpam = true;
            }
          } catch (spamErr) {
            if (isWarmupActionTimeoutError(spamErr)) {
              throw spamErr;
            }
            logger.warn("[Warmup V2] SMTP spam check failed", {
              recipient: recipient.email,
              error: spamErr?.message,
            });
          }
        }
        if (!rescuedFromSpam && (shouldOpen || shouldImportant)) {
          try {
            const inboxPath = await withWarmupActionTimeout(
              resolveMailboxPath(recipient, "inbox"),
              { action: "smtp_resolve_inbox_path", warmupId: warmupEmail._id?.toString(), recipient: recipient.email }
            );
            const flags = [
              ...(shouldOpen ? ["\\Seen"] : []),
              ...(shouldImportant ? ["\\Flagged"] : []),
            ];
            if (flags.length) {
              await withWarmupActionTimeout(
                addWarmupFlags(recipient, inboxPath, searchParams, flags),
                { action: "smtp_add_flags", warmupId: warmupEmail._id?.toString(), recipient: recipient.email }
              );
              messageId = "smtp_actioned";
              openApplied = shouldOpen;
              importantApplied = shouldImportant;
            }
          } catch (flagErr) {
            if (isWarmupActionTimeoutError(flagErr)) {
              throw flagErr;
            }
            logger.warn("[Warmup V2] SMTP flag action failed", {
              recipient: recipient.email,
              error: flagErr?.message,
            });
          }
        }
      }

      const setUpdates = {
        ...(spamProtectEligible
          ? {
              "warmupActions.spamProtect.attemptedAt": actionAttemptedAt,
              "warmupActions.spamProtect.result": shouldSpamProtect
                ? rescuedFromSpam
                  ? "moved"
                  : spamMessageId
                    ? "failed"
                    : "not_found"
                : "skipped",
              "warmupActions.spamProtect.lastError": null,
              "warmupActions.spamProtect.messageId": spamMessageId || null,
            }
          : {}),
        ...(openEligible
          ? {
              "warmupActions.open.attemptedAt": actionAttemptedAt,
              "warmupActions.open.result": shouldOpen
                ? openApplied
                  ? "found"
                  : "not_found"
                : "skipped",
              "warmupActions.open.lastError": null,
              "warmupActions.open.messageId": messageId || null,
            }
          : {}),
        ...(importantEligible
          ? {
              "warmupActions.markImportant.attemptedAt": actionAttemptedAt,
              "warmupActions.markImportant.result": shouldImportant
                ? importantApplied
                  ? "found"
                  : "not_found"
                : "skipped",
              "warmupActions.markImportant.lastError": null,
              "warmupActions.markImportant.messageId": messageId || null,
            }
          : {}),
        ...(openApplied ? { isOpen: true } : {}),
        ...(rescuedFromSpam
          ? {
              isSpamProtect: true,
              isSpamRescued: true,
              spamRescuedAt: new Date(),
            }
          : {}),
        ...(importantApplied ? { isMarkImportant: true } : {}),
      };

      await WarmupEmail.findByIdAndUpdate(warmupEmail._id, {
        $set: setUpdates,
        ...(shouldSpamProtect && !rescuedFromSpam ? { $inc: { "warmupActions.spamProtect.retryCount": 1 } } : {}),
      });
      stats.succeeded += 1;

      logger.info("[Warmup V2] Action result", {
        warmupId: warmupEmail._id?.toString(),
        recipient: recipient?.email,
        sender: sender?.email,
        provider: recipient?.provider,
        bucket: actionBucket,
        spamProtect: setUpdates["warmupActions.spamProtect.result"],
        open: setUpdates["warmupActions.open.result"],
        markImportant: setUpdates["warmupActions.markImportant.result"],
        messageFound: Boolean(messageId),
        spamMessageFound: Boolean(spamMessageId),
      });

      if (messageId || rescuedFromSpam) {
        recordWarmupProviderSuccess({
          provider: getProviderMetricLabel(recipient.provider),
          stage: "actions",
        });
      }
    } catch (err) {
      stats.failed += 1;
      if (isWarmupActionTimeoutError(err)) {
        stats.timedOut += 1;
      }
      const errorMessage = err?.message || String(err);
      const failedActionUpdates = {
        ...(spamProtectEligible
          ? {
              "warmupActions.spamProtect.attemptedAt": actionAttemptedAt,
              "warmupActions.spamProtect.result": shouldSpamProtect ? "failed" : "skipped",
              "warmupActions.spamProtect.lastError": shouldSpamProtect ? errorMessage : null,
              "warmupActions.spamProtect.messageId": spamMessageId || null,
            }
          : {}),
        ...(openEligible
          ? {
              "warmupActions.open.attemptedAt": actionAttemptedAt,
              "warmupActions.open.result": shouldOpen ? "failed" : "skipped",
              "warmupActions.open.lastError": shouldOpen ? errorMessage : null,
              "warmupActions.open.messageId": messageId || null,
            }
          : {}),
        ...(importantEligible
          ? {
              "warmupActions.markImportant.attemptedAt": actionAttemptedAt,
              "warmupActions.markImportant.result": shouldImportant ? "failed" : "skipped",
              "warmupActions.markImportant.lastError": shouldImportant ? errorMessage : null,
              "warmupActions.markImportant.messageId": messageId || null,
            }
          : {}),
      };
      const failedActionIncrements = {
        ...(shouldSpamProtect ? { "warmupActions.spamProtect.retryCount": 1 } : {}),
        ...(shouldOpen ? { "warmupActions.open.retryCount": 1 } : {}),
        ...(shouldImportant ? { "warmupActions.markImportant.retryCount": 1 } : {}),
      };
      await WarmupEmail.findByIdAndUpdate(warmupEmail._id, {
        $set: failedActionUpdates,
        ...(Object.keys(failedActionIncrements).length ? { $inc: failedActionIncrements } : {}),
      });
      recordWarmupProviderFailure({
        provider: getProviderMetricLabel(recipient.provider),
        stage: "actions",
        reason: classifyProviderError(err),
      });
      logger.error("[Warmup V2] Actions failed", {
        error: err?.message || err,
        code: err?.code,
        context: err?.context,
        warmupId: warmupEmail._id,
        recipient: recipient?.email,
      });
    }
  }

  logger.info("[Warmup V2] Actions batch finished", {
    ...stats,
    durationMs: Date.now() - startedAt,
  });
}

