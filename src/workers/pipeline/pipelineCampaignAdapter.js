import mongoose from "mongoose";
import Account from "../../account/models/account.model.js";
import MultiChannel from "../../multiChannel/models/multichannel.model.js";
import Campaign from "../../campaigns/models/campaign.model.js";
import CampaignEmail from "../../campaigns/models/campaign-email.model.js";
import CampaignActivity from "../../campaigns/models/campaign-activity.model.js";
import CampaignActivityType from "../../campaigns/enum/campaign-activity-type.enum.js";
import LeadsCampaign from "../../leads/models/leads-campaign.model.js";
import LeadStatus from "../../leads/enum/lead-status.enum.js";
import * as billingService from "../../billing/billing.service.js";
import { addOrUpdateEmailAnalytics } from "../../monitor/monitor.service.js";
import { sendCampaignEmail } from "../../campaign-v2/email-v2.service.js";
import { sendCampaignLinkedin } from "../../campaign-v2/campaign-v2.service.js";
import { SequencesType } from "../../campaigns/enum/campaign-sequences-type.enum.js";
import {
  acquireAccountInflightSlot,
  createInflightToken,
  isAccountInflightGuardEnabled,
  releaseAccountInflightSlot,
} from "../../campaign-v2/account-inflight-guard.service.js";
import { reconcileFairAccountServedOutcome } from "../../campaign-v2/account-fairness.service.js";
import {
  CAMPAIGN_MAILBOX_CONTAINMENT_REASON,
  getCampaignMailboxContainmentState,
} from "../../campaign-v2/campaign-mailbox-containment.service.js";
import {
  acquireSendClaim,
  createClaimToken,
  getSendClaimRenewIntervalMs,
  isFingerprintMarkedSent,
  isSendIdempotencyEnabled,
  markFingerprintSent,
  releaseSendClaim,
  renewSendClaim,
} from "../../campaign-v2/send-idempotency.service.js";
import {
  acquireLeadStepSendGuard,
  buildLeadStepDuplicateFilter,
  buildLeadStepSendKeyFromPayload,
  createLeadStepGuardToken,
  findExistingLeadStepSend,
  isLeadStepSendGuardEnabled,
  markLeadStepSendGuardSent,
  releaseLeadStepSendGuard,
} from "../../campaign-v2/lead-step-send-guard.service.js";
import {
  recordLockHealthEvent,
  recordMetric,
} from "../../campaign-v2/idempotency-ops-metrics.service.js";
import { classifySendFailure } from "../../campaign-v2/send-error-classifier.service.js";
import { isProviderCircuitOpen } from "../../campaign-v2/backpressure.service.js";
import { resolveFinalizeTransition } from "../../campaign-v2/finalize-transition.service.js";
import { recordCampaignMailboxFailureForQuarantine } from "../../campaign-v2/campaign-mailbox-quarantine-policy.service.js";
import {
  buildFinalizeFailureLeadTransition,
  buildFinalizeSentLeadTransition,
} from "../../campaign-v2/leads-transition.service.js";
import { syncLeadStateFromCampaignHistory } from "../../campaign-v2/campaign-lead-state.service.js";
import logger from "../../common/utils/logger.js";
import {
  acquireMailboxCooldownSlot,
  createMailboxCooldownToken,
  finalizeMailboxCooldownSlot,
  getMailboxCooldownLockTtlMs,
  getMailboxCooldownMsForAccount,
  releaseMailboxCooldownSlot,
} from "../../campaign-v2/mailbox-cooldown.service.js";

const PERMANENT_ACCOUNT_ERROR_CODES = new Set([
  "account_not_authorized",
  "account_disabled",
  "mailbox_certificate_error",      // TLS cert invalid — permanent until cert is fixed
  "mailbox_configuration_error",    // DMARC/SPF/DKIM sender rejection — domain DNS issue
]);

function isTrue(value, fallback = false) {
  if (value == null) return fallback;
  return String(value).toLowerCase() === "true";
}

function mapLinkedinLeadStatus(intentType = "") {
  if ([SequencesType.LINKEDIN_CONNECT, "LINKEDIN INVITE"].includes(intentType)) {
    return LeadStatus.linkedinInvitationSent;
  }
  if ([SequencesType.LINKEDIN_MESSAGE, "LINKEDIN MESSAGE"].includes(intentType)) {
    return LeadStatus.linkedinMessageSent;
  }
  if ([SequencesType.LINKEDIN_INMAIL, "LINKEDIN INMAIL"].includes(intentType)) {
    return LeadStatus.linkedinInMailSent;
  }
  return null;
}

function toObjectId(id) {
  if (!id || !mongoose.Types.ObjectId.isValid(id)) return null;
  return new mongoose.Types.ObjectId(id);
}

function normalizeEmail(value) {
  if (!value || typeof value !== "string") return null;
  const normalized = value.trim().toLowerCase();
  return normalized.includes("@") ? normalized : null;
}

function isLinkedInIntentType(intentType = "") {
  return [
    SequencesType.LINKEDIN_CONNECT,
    SequencesType.LINKEDIN_MESSAGE,
    SequencesType.LINKEDIN_INMAIL,
    "LINKEDIN INVITE",
    "LINKEDIN MESSAGE",
    "LINKEDIN INMAIL",
  ].includes(intentType);
}

function normalizeMultiChannelAccount(account = {}) {
  return {
    ...account,
    email: account.account_obj?.email || account.email,
    name: account.account_obj?.name || account.name,
    account_id: account.account_id || account.account_obj?.id || null,
  };
}

async function resolveAccountFromPayload(payload = {}) {
  const rawAccountId = payload?.accountId;
  const accountIdObj = toObjectId(rawAccountId);
  const isLinkedInPayload = isLinkedInIntentType(payload?.intent?.type || "");
  const fromHintEmail = normalizeEmail(payload?.intent?.fromHint);

  if (isLinkedInPayload) {
    if (accountIdObj) {
      const byMultiChannel = await MultiChannel.findById(accountIdObj).lean();
      if (byMultiChannel) return normalizeMultiChannelAccount(byMultiChannel);
    }

    if (fromHintEmail) {
      const byMCEmail = await MultiChannel.findOne({ "account_obj.email": fromHintEmail }).lean();
      if (byMCEmail) return normalizeMultiChannelAccount(byMCEmail);
    }
  }

  if (accountIdObj) {
    const byId = await Account.findById(accountIdObj).lean();
    if (byId) return byId;
  }

  if (fromHintEmail) {
    const byHint = await Account.findOne({ email: fromHintEmail }).lean();
    if (byHint) return byHint;
  }

  const rawAsEmail = normalizeEmail(typeof rawAccountId === "string" ? rawAccountId : "");
  if (rawAsEmail) {
    const byEmail = await Account.findOne({ email: rawAsEmail }).lean();
    if (byEmail) return byEmail;
  }

  // Fall back to MultiChannel for LinkedIn accounts (scheduledEmail.from is a MultiChannel _id).
  if (accountIdObj) {
    const byMultiChannel = await MultiChannel.findById(accountIdObj).lean();
    if (byMultiChannel) return normalizeMultiChannelAccount(byMultiChannel);
  }

  if (fromHintEmail) {
    const byMCEmail = await MultiChannel.findOne({ "account_obj.email": fromHintEmail }).lean();
    if (byMCEmail) return normalizeMultiChannelAccount(byMCEmail);
  }

  const campaignId = toObjectId(payload?.campaignId);
  if (campaignId) {
    const campaign = await Campaign.findById(campaignId, { "options.emailAccounts": 1 }).lean();
    const firstEmail = normalizeEmail(campaign?.options?.emailAccounts?.[0]);
    if (firstEmail) {
      const byCampaignEmail = await Account.findOne({ email: firstEmail }).lean();
      if (byCampaignEmail) return byCampaignEmail;
    }
  }

  return null;
}

export function isPipelineRealSendEnabled() {
  return isTrue(process.env.PIPELINE_V2_SEND_REAL_ENABLED, false);
}

export function isPipelineFinalizePersistEnabled() {
  return isTrue(process.env.PIPELINE_V2_FINALIZE_PERSIST_ENABLED, false);
}

export function isPipelineShadowRealSendAllowed() {
  return isTrue(process.env.PIPELINE_V2_SEND_ALLOW_SHADOW, false);
}

function buildSendErrorResult(error, durationMs) {
  const mapped = classifySendFailure(error);
  return {
    status: "failed",
    provider: null,
    route: "campaign_v2_router",
    messageId: null,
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
    durationMs,
  };
}

function buildClaimRejectedResult({ account, claim, durationMs }) {
  const mapped = classifySendFailure(
    {
      errorType: "IdempotencyClaimRejected",
      errorMessage: "Send claim already held for idempotency key",
      statusCode: 0,
    },
    {
      reasonCode: "idempotency_claim_rejected",
      retryable: true,
      transient: true,
    }
  );
  return {
    status: "failed",
    provider: account?.provider || null,
    route: "campaign_v2_router",
    messageId: null,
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
    durationMs,
    idempotency: {
      claimRejected: true,
      lockTtlMs: claim?.ttlMs ?? null,
    },
  };
}

function buildLeadStepGuardBlockedResult({
  account,
  reason = "lead_step_duplicate_blocked",
  existingSend = null,
  guard = null,
  durationMs,
}) {
  const alreadySent = reason === "lead_step_already_sent";
  const inFlight =
    guard?.reason === "lead_step_send_inflight" ||
    guard?.reason === "lead_step_already_sent_marker";

  return {
    status: alreadySent ? "sent" : inFlight ? "deferred" : "failed",
    provider: account?.provider || null,
    route: "campaign_v2_router",
    messageId: existingSend?.message_id || null,
    providerThreadId: null,
    providerResponseCode: null,
    errorType: "LeadStepDuplicateBlocked",
    errorMessage: "Campaign lead step already has a sent or in-flight email",
    reasonCode: reason,
    retryable: inFlight,
    transient: inFlight,
    durationMs,
    idempotency: {
      leadStepGuardBlocked: true,
      lockTtlMs: guard?.ttlMs ?? null,
      existingCampaignEmailId: existingSend?._id ? String(existingSend._id) : null,
    },
  };
}

function buildCircuitDeferredResult({ account, durationMs }) {
  const mapped = classifySendFailure(
    {
      errorType: "CircuitOpenError",
      errorMessage: `Provider circuit open for ${account?.provider || "unknown"}`,
      statusCode: 503,
    },
    {
      reasonCode: "circuit_open",
      retryable: true,
      transient: true,
    }
  );
  return {
    status: "deferred",
    provider: account?.provider || null,
    route: "campaign_v2_router",
    messageId: null,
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
    durationMs,
  };
}

async function applySentEmailUsage(campaign) {
  const workspaceId = campaign?.workspaceId || null;
  if (!workspaceId) return { applied: false, reason: "missing_workspace" };

  const usage = await billingService.findUserPlanUsage(workspaceId);
  const currentMonthlyEmails = Number(usage?.monthlyEmails || 0);
  if (currentMonthlyEmails <= 0) {
    return { applied: false, reason: "monthly_limit_exhausted" };
  }

  await billingService.updateUserUsage(workspaceId, {
    monthlyEmails: currentMonthlyEmails - 1,
  });
  if (campaign?.createdBy) {
    addOrUpdateEmailAnalytics(campaign.createdBy, 1, "Campaign");
  }

  return { applied: true };
}

function buildAccountInflightDeferredResult({ account, slot, durationMs }) {
  const mapped = classifySendFailure(
    {
      errorType: "AccountInflightBusyError",
      errorMessage: `Account already has ${slot?.active || 0} inflight send(s)`,
      statusCode: 429,
    },
    {
      reasonCode: "account_inflight_busy",
      retryable: true,
      transient: true,
    }
  );
  return {
    status: "deferred",
    provider: account?.provider || null,
    route: "campaign_v2_router",
    messageId: null,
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
    durationMs,
  };
}

function buildMailboxCooldownDeferredResult({ account, retryAfterMs, durationMs }) {
  const mapped = classifySendFailure(
    {
      errorType: "MailboxCooldownActiveError",
      errorMessage: `Mailbox cooldown active for ${account?.email || account?._id || "unknown account"}`,
      statusCode: 429,
    },
    {
      reasonCode: "mailbox_cooldown_active",
      retryable: true,
      transient: true,
    }
  );
  return {
    status: "deferred",
    provider: account?.provider || null,
    route: "campaign_v2_router",
    messageId: null,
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
    retryAfterMs: Number(retryAfterMs || 0),
    durationMs,
  };
}

function buildMailboxContainmentDeferredResult({
  account,
  reasonCode,
  reason,
  retryAfterMs,
  durationMs,
}) {
  const mapped = classifySendFailure(
    {
      errorType:
        reasonCode === CAMPAIGN_MAILBOX_CONTAINMENT_REASON.POOL_ISOLATED
          ? "MailboxPoolIsolationActiveError"
          : "MailboxQuarantineActiveError",
      errorMessage:
        reasonCode === CAMPAIGN_MAILBOX_CONTAINMENT_REASON.POOL_ISOLATED
          ? `Mailbox pool isolated for ${account?.email || account?._id || "unknown account"}`
          : `Mailbox quarantined for ${account?.email || account?._id || "unknown account"}`,
      statusCode: 423,
    },
    {
      reasonCode,
      retryable: false,
      transient: true,
    }
  );
  return {
    status: "deferred",
    provider: account?.provider || null,
    route: "campaign_v2_router",
    messageId: null,
    providerThreadId: null,
    providerResponseCode: mapped.providerResponseCode,
    errorType: mapped.errorType,
    errorMessage: reason || mapped.errorMessage,
    reasonCode: mapped.reasonCode,
    retryable: mapped.retryable,
    transient: mapped.transient,
    failureClass: mapped.failureClass,
    canonicalFailureClass: mapped.canonicalFailureClass,
    mailboxFailureClass: mapped.mailboxFailureClass,
    mailboxRelevant: mapped.mailboxRelevant,
    quarantineEligible: mapped.quarantineEligible,
    poolIsolationEligible: mapped.poolIsolationEligible,
    retryAfterMs: Number(retryAfterMs || 0),
    durationMs,
  };
}

async function releaseDailyCapReservations(payload = {}) {
  if (!payload?.dailyCap) return;

  await Promise.allSettled([
    releaseAccountDailyCapSlot({
      accountId: payload?.dailyCap?.accountId,
      windowKey: payload?.dailyCap?.accountWindowKey,
    }),
    releaseCampaignDailyCapSlot({
      campaignId: payload?.dailyCap?.campaignId,
      windowKey: payload?.dailyCap?.campaignWindowKey,
    }),
  ]);
}

function isUncertainSendResult(result = {}) {
  if (!result || result?.messageId) return false;
  if (result?.transient === true || result?.retryable === true) return true;
  const providerCode = Number(result?.providerResponseCode || 0);
  if (providerCode >= 500 && providerCode < 600) return true;
  const errorType = String(result?.errorType || "").toLowerCase();
  return (
    errorType.includes("timeout") ||
    errorType.includes("connection") ||
    errorType.includes("provider")
  );
}

async function reconcileUncertainSendOutcome({
  payload,
  account,
  idempotencyKey,
  durationMs,
}) {
  await recordMetric("reconcile_checks", 1);

  const evidenceQuery = [{ unique_id: payload?.traceId }];
  if (idempotencyKey) {
    evidenceQuery.push({ idempotency_key: idempotencyKey });
  }
  if (payload?.sendResult?.messageId) {
    evidenceQuery.push({ message_id: payload.sendResult.messageId });
  }

  const persistedSent = await CampaignEmail.findOne({
    $or: evidenceQuery,
    sent_on: { $ne: null },
  })
    .sort({ createdAt: -1 })
    .lean();

  if (persistedSent) {
    await recordMetric("reconcile_confirmed_sent", 1);
    return {
      status: "sent",
      provider: account?.provider || null,
      route: "campaign_v2_router",
      messageId: persistedSent?.message_id || null,
      providerThreadId: null,
      providerResponseCode: null,
      errorType: null,
      errorMessage: null,
      reasonCode: "reconcile_confirmed_sent_db",
      retryable: false,
      transient: false,
      durationMs,
      idempotency: {
        enabled: true,
        reconciled: true,
      },
    };
  }

  if (idempotencyKey) {
    const sentMarked = await isFingerprintMarkedSent(idempotencyKey);
    if (sentMarked) {
      logger.warn("[PipelineSend] Reconcile confirmed prior send marker", {
        traceId: payload?.traceId || null,
        idempotencyKey,
        campaignId: payload?.campaignId || null,
        leadId: payload?.leadId || null,
        accountId: payload?.accountId || null,
      });
      await recordMetric("reconcile_confirmed_sent", 1);
      return {
        status: "sent",
        provider: account?.provider || null,
        route: "campaign_v2_router",
        messageId: null,
        providerThreadId: null,
        providerResponseCode: null,
        errorType: null,
        errorMessage: null,
        reasonCode: "reconcile_confirmed_sent_marker",
        retryable: false,
        transient: false,
        durationMs,
        idempotency: {
          enabled: true,
          reconciled: true,
        },
      };
    }
  }

  return null;
}

export async function sendViaCampaignV2(payload = {}) {
  const start = Date.now();
  const idempotencyEnabled = isSendIdempotencyEnabled();
  const idempotencyKey = payload?.idempotencyKey || null;
  let claimToken = null;
  let claimAcquired = false;
  let stopClaimRenewLoop = null;
  let inflightToken = null;
  let inflightAcquired = false;
  let inflightAccountId = null;
  let mailboxCooldownToken = null;
  let mailboxCooldownAccountId = null;
  let mailboxCooldownMs = 0;
  const leadStepGuardEnabled = isLeadStepSendGuardEnabled();
  const leadStepSendKey = leadStepGuardEnabled
    ? buildLeadStepSendKeyFromPayload(payload)
    : null;
  let leadStepGuardToken = null;
  let leadStepGuardAcquired = false;
  let leadStepGuardMarkedSent = false;
  let leadStepGuardHoldUntilTtl = false;

  const startClaimRenewLoop = () => {
    const renewEveryMs = getSendClaimRenewIntervalMs();
    const timer = setInterval(async () => {
      const renew = await renewSendClaim(idempotencyKey, claimToken);
      if (renew?.renewed) return;
      await recordMetric("lock_renew_failed", 1);
      await recordLockHealthEvent("lock_renew_failed", {
        queue: "pipeline_q_send",
        jobId: payload?.traceId || null,
        error: renew?.reason || "renew_failed",
      });
    }, renewEveryMs);
    if (typeof timer.unref === "function") timer.unref();
    return () => clearInterval(timer);
  };

  try {
    if (idempotencyEnabled) {
      if (!idempotencyKey) {
        return {
          status: "failed",
          provider: null,
          route: "campaign_v2_router",
          messageId: null,
          providerThreadId: null,
          providerResponseCode: null,
          errorType: "MissingIdempotencyKey",
          errorMessage: "Missing idempotencyKey for idempotent send path",
          reasonCode: "invalid_payload",
          retryable: false,
          transient: false,
          durationMs: Date.now() - start,
        };
      }
    }

    const account = await resolveAccountFromPayload(payload);
    if (!account) {
      return {
        status: "failed",
        provider: null,
        route: "campaign_v2_router",
        messageId: null,
        providerThreadId: null,
        providerResponseCode: null,
        errorType: "MissingAccountId",
        errorMessage: "No resolvable account for pipeline send payload",
        reasonCode: "missing_account_id",
        retryable: false,
        transient: false,
        durationMs: Date.now() - start,
      };
    }

    const intentType = payload?.intent?.type || "";
    const isLinkedIn = isLinkedInIntentType(intentType);
    if (isLinkedIn && !account?.account_id) {
      logger.warn("[PipelineSend] Resolved LinkedIn account is missing account_id", {
        traceId: payload?.traceId || null,
        campaignId: payload?.campaignId || null,
        leadId: payload?.leadId || null,
        payloadAccountId: payload?.accountId || null,
        fromHint: payload?.intent?.fromHint || null,
        resolvedAccountId: account?._id || null,
        resolvedEmail: account?.email || null,
        resolvedProvider: account?.provider || account?.account_type || null,
      });
      return {
        status: "failed",
        provider: account?.provider || null,
        route: "campaign_v2_router",
        messageId: null,
        providerThreadId: null,
        providerResponseCode: null,
        errorType: "MissingLinkedinAccountId",
        errorMessage: "Resolved LinkedIn account is missing account_id",
        reasonCode: "missing_linkedin_account_id",
        retryable: false,
        transient: false,
        durationMs: Date.now() - start,
      };
    }

    if (account.status && account.status !== "connected") {
      void recordMetric("finalize_skipped_account_not_connected", 1);
      logger.warn("[PipelineSend] Skipping send — account is not connected", {
        traceId: payload?.traceId || null,
        accountId: account?._id || null,
        email: account?.email || null,
        status: account.status,
      });
      return {
        status: "failed",
        provider: account?.provider || null,
        route: "campaign_v2_router",
        messageId: null,
        providerThreadId: null,
        providerResponseCode: null,
        errorType: "AccountNotConnected",
        errorMessage: `Account is not connected (status: ${account.status}). Please reconnect the account.`,
        reasonCode: "account_not_connected",
        retryable: false,
        transient: false,
        durationMs: Date.now() - start,
      };
    }

    // Guard against provably broken OAuth state: missing refresh token guarantees send failure.
    // Catch this early to avoid burning a send attempt and to auto-mark the account for reconnect.
    const isMissingGoogleToken =
      account.provider === "google_oauth" && !account.googleRefreshToken;
    const isMissingMicrosoftToken =
      account.provider === "microsoft_oauth" && !account.microsoftRefreshToken;
    if (isMissingGoogleToken || isMissingMicrosoftToken) {
      const providerLabel = isMissingGoogleToken ? "Google" : "Microsoft";
      void recordMetric("finalize_skipped_missing_oauth_token", 1);
      logger.warn("[PipelineSend] Skipping send — OAuth refresh token missing", {
        traceId: payload?.traceId || null,
        accountId: account?._id || null,
        email: account?.email || null,
        provider: account.provider,
      });
      Account.findByIdAndUpdate(account._id, {
        $set: { accountError: `${providerLabel} OAuth token is missing — please reconnect your account.` },
      }).catch(() => {});
      return {
        status: "failed",
        provider: account?.provider || null,
        route: "campaign_v2_router",
        messageId: null,
        providerThreadId: null,
        providerResponseCode: null,
        errorType: "AccountNotAuthorized",
        errorMessage: `${providerLabel} OAuth refresh token is missing. Please reconnect the account.`,
        reasonCode: "account_not_authorized",
        retryable: false,
        transient: false,
        durationMs: Date.now() - start,
      };
    }

    if (account.accountError?.includes("DNS check failed")) {
      void recordMetric("finalize_skipped_dns_error", 1);
      logger.warn("[PipelineSend] Skipping send — account has DNS configuration error", {
        traceId: payload?.traceId || null,
        accountId: account?._id || null,
        email: account?.email || null,
        accountError: account.accountError,
      });
      return {
        status: "failed",
        provider: account?.provider || null,
        route: "campaign_v2_router",
        messageId: null,
        providerThreadId: null,
        providerResponseCode: null,
        errorType: "DnsCheckFailed",
        errorMessage: account.accountError,
        reasonCode: "dns_check_failed",
        retryable: false,
        transient: false,
        durationMs: Date.now() - start,
      };
    }

    const containment = await getCampaignMailboxContainmentState(account);
    if (containment?.blocked) {
      logger.warn("[PipelineSend] Deferred due to mailbox containment", {
        traceId: payload?.traceId || null,
        campaignId: payload?.campaignId || null,
        leadId: payload?.leadId || null,
        accountId: payload?.accountId || account?._id || null,
        provider: account?.provider || null,
        reasonCode: containment.reasonCode,
        reason: containment.reason || null,
        blockedUntil: containment.blockedUntil || null,
        retryAfterMs: containment.retryAfterMs || 0,
      });
      return buildMailboxContainmentDeferredResult({
        account,
        reasonCode: containment.reasonCode,
        reason: containment.reason,
        retryAfterMs: containment.retryAfterMs,
        durationMs: Date.now() - start,
      });
    }

    if (isProviderCircuitOpen(account.provider)) {
      return buildCircuitDeferredResult({
        account,
        durationMs: Date.now() - start,
      });
    }

    if (leadStepGuardEnabled) {
      if (!leadStepSendKey) {
        logger.warn("[PipelineSend] Missing lead-step guard key input", {
          traceId: payload?.traceId || null,
          campaignId: payload?.campaignId || null,
          leadId: payload?.leadId || null,
          sequenceId: payload?.sequenceId || null,
          sequenceStep: payload?.sequenceStep || null,
        });
        return buildLeadStepGuardBlockedResult({
          account,
          reason: "missing_lead_step_guard_key",
          durationMs: Date.now() - start,
        });
      }

      const existingLeadStepSend = await findExistingLeadStepSend(payload);
      if (existingLeadStepSend) {
        await recordMetric("dedupe_blocked", 1);
        await recordMetric("lead_step_duplicate_blocked", 1);
        logger.warn("[PipelineSend] Duplicate send blocked by existing lead-step send", {
          traceId: payload?.traceId || null,
          campaignId: payload?.campaignId || null,
          leadId: payload?.leadId || null,
          sequenceId: payload?.sequenceId || null,
          sequenceStep: payload?.sequenceStep || null,
          accountId: payload?.accountId || account?._id || null,
          existingCampaignEmailId: existingLeadStepSend?._id || null,
          existingMessageId: existingLeadStepSend?.message_id || null,
        });
        return buildLeadStepGuardBlockedResult({
          account,
          reason: "lead_step_already_sent",
          existingSend: existingLeadStepSend,
          durationMs: Date.now() - start,
        });
      }

      leadStepGuardToken = createLeadStepGuardToken();
      const leadStepGuard = await acquireLeadStepSendGuard(
        leadStepSendKey,
        leadStepGuardToken
      );
      if (!leadStepGuard?.acquired) {
        await recordMetric("dedupe_blocked", 1);
        await recordMetric("lead_step_guard_rejected", 1);
        logger.warn("[PipelineSend] Duplicate send blocked by global lead-step guard", {
          traceId: payload?.traceId || null,
          campaignId: payload?.campaignId || null,
          leadId: payload?.leadId || null,
          sequenceId: payload?.sequenceId || null,
          sequenceStep: payload?.sequenceStep || null,
          accountId: payload?.accountId || account?._id || null,
          reason: leadStepGuard?.reason || "lead_step_guard_rejected",
          lockTtlMs: leadStepGuard?.ttlMs ?? null,
        });
        return buildLeadStepGuardBlockedResult({
          account,
          reason: leadStepGuard?.reason || "lead_step_guard_rejected",
          guard: leadStepGuard,
          durationMs: Date.now() - start,
        });
      }
      leadStepGuardAcquired = true;
      await recordMetric("lead_step_guard_acquired", 1);
    }

    if (idempotencyEnabled) {
      await recordMetric("claims_attempted", 1);
      claimToken = createClaimToken();
      const claim = await acquireSendClaim(idempotencyKey, claimToken);
      if (!claim?.acquired) {
        await recordMetric("claims_rejected", 1);
        await recordMetric("dedupe_blocked", 1);
        logger.warn("[PipelineSend] Duplicate send blocked by idempotency claim", {
          traceId: payload?.traceId || null,
          idempotencyKey,
          campaignId: payload?.campaignId || null,
          leadId: payload?.leadId || null,
          accountId: payload?.accountId || null,
          lockTtlMs: claim?.ttlMs ?? null,
          owner: claim?.owner || null,
        });
        return buildClaimRejectedResult({
          account,
          claim,
          durationMs: Date.now() - start,
        });
      }

      claimAcquired = true;
      await recordMetric("claims_acquired", 1);
      await recordMetric("claims_success", 1);
      stopClaimRenewLoop = startClaimRenewLoop();
    }

    if (isAccountInflightGuardEnabled()) {
      inflightToken = createInflightToken();
      inflightAccountId = account?._id || null;
      const slot = await acquireAccountInflightSlot(inflightAccountId, inflightToken);
      if (!slot?.acquired) {
        await recordMetric("account_inflight_throttled", 1);
        logger.warn("[PipelineSend] Deferred due to account inflight guard", {
          traceId: payload?.traceId || null,
          campaignId: payload?.campaignId || null,
          leadId: payload?.leadId || null,
          accountId: payload?.accountId || account?._id || null,
          provider: account?.provider || null,
          activeSlots: slot?.active ?? null,
          maxSlots: slot?.max ?? null,
        });
        return buildAccountInflightDeferredResult({
          account,
          slot,
          durationMs: Date.now() - start,
        });
      }

      inflightAcquired = true;
      await recordMetric("account_inflight_acquired", 1);
    }

    const campaignForCooldown = payload?.campaignId
      ? await Campaign.findById(payload.campaignId, {
          "options.emailDelay": 1,
          "options.randomDelay": 1,
        }).lean()
      : null;
    mailboxCooldownMs = isLinkedIn ? 0 : getMailboxCooldownMsForAccount(account, campaignForCooldown);
    if (mailboxCooldownMs > 0) {
      mailboxCooldownToken = createMailboxCooldownToken();
      mailboxCooldownAccountId = account?._id || null;
      const cooldownSlot = await acquireMailboxCooldownSlot({
        accountId: mailboxCooldownAccountId,
        token: mailboxCooldownToken,
        lockTtlMs: getMailboxCooldownLockTtlMs(mailboxCooldownMs),
      });

      if (!cooldownSlot?.acquired) {
        logger.info("[PipelineSend] Deferred due to mailbox cooldown", {
          traceId: payload?.traceId || null,
          campaignId: payload?.campaignId || null,
          leadId: payload?.leadId || null,
          accountId: mailboxCooldownAccountId || null,
          email: account?.email || null,
          retryAfterMs: cooldownSlot?.ttlMs || mailboxCooldownMs,
        });
        return buildMailboxCooldownDeferredResult({
          account,
          retryAfterMs: cooldownSlot?.ttlMs || mailboxCooldownMs,
          durationMs: Date.now() - start,
        });
      }
    }

    const LINKEDIN_TYPES = [
      SequencesType.LINKEDIN_CONNECT,
      SequencesType.LINKEDIN_MESSAGE,
      SequencesType.LINKEDIN_INMAIL,
      "LINKEDIN INVITE",
      "LINKEDIN MESSAGE",
      "LINKEDIN INMAIL",
    ];
    const isLinkedInSend = LINKEDIN_TYPES.includes(intentType);

    const emailData = {
      to: payload?.intent?.leadSnapshot?.email || "",
      fromEmail: account.email,
      type: "html",
      name: account?.name || {},
      unique_id: payload?.traceId,
      sequence_type: intentType || "email",
      subject: payload?.prepared?.subject || payload?.intent?.subject || "",
      body: payload?.prepared?.bodyHtml || payload?.intent?.bodyHtml || "",
      from: account._id,
      campaign_id: payload?.campaignId,
      lead_id: payload?.leadId,
      sequence_id: payload?.sequenceId,
      sequence_step: payload?.sequenceStep,
      variant_id: payload?.variantId,
      linkedInUrl: payload?.intent?.linkedInUrl || null,
      replyTo: account?.replyTo || null,
    };

    let result;
    try {
      if (isLinkedInSend) {
        result = await sendCampaignLinkedin({ leadData: emailData, linkedinAccount: account });
      } else {
        result = await sendCampaignEmail({
          emailData,
          emailEngineAccountId: account.emailEngineAccountId,
          account,
          messageText: "",
          previousMessage: null,
        });
      }
    } catch (error) {
      result = buildSendErrorResult(error, Date.now() - start);
    }

    if (result?.messageId) {
      if (mailboxCooldownToken && mailboxCooldownAccountId) {
        await finalizeMailboxCooldownSlot({
          accountId: mailboxCooldownAccountId,
          token: mailboxCooldownToken,
          cooldownMs: mailboxCooldownMs,
        });
        mailboxCooldownToken = null;
      }
      if (idempotencyEnabled && idempotencyKey) {
        await markFingerprintSent(idempotencyKey, result.messageId);
      }
      if (leadStepGuardEnabled && leadStepSendKey) {
        await markLeadStepSendGuardSent(leadStepSendKey, {
          messageId: result.messageId,
          traceId: payload?.traceId || null,
          accountId: payload?.accountId || account?._id || null,
        });
        leadStepGuardMarkedSent = true;
      }
      return {
        status: "sent",
        provider: account.provider || null,
        route: "campaign_v2_router",
        messageId: result.messageId,
        providerThreadId: result.providerThreadId || null,
        providerGraphMessageId: result.providerGraphMessageId || null,
        providerResponseCode: null,
        errorType: null,
        errorMessage: null,
        reasonCode: null,
        retryable: null,
        transient: null,
        durationMs: Date.now() - start,
        idempotency: idempotencyEnabled
          ? {
              enabled: true,
              claimAcquired,
            }
          : null,
      };
    }

    if (isUncertainSendResult(result)) {
      const reconciled = await reconcileUncertainSendOutcome({
        payload,
        account,
        idempotencyKey: idempotencyEnabled ? idempotencyKey : null,
        durationMs: Date.now() - start,
      });
      if (reconciled) {
        if (reconciled.status === "sent") {
          if (mailboxCooldownToken && mailboxCooldownAccountId) {
            await finalizeMailboxCooldownSlot({
              accountId: mailboxCooldownAccountId,
              token: mailboxCooldownToken,
              cooldownMs: mailboxCooldownMs,
            });
            mailboxCooldownToken = null;
          }
        }
        if (reconciled.status === "sent" && leadStepGuardEnabled && leadStepSendKey) {
          await markLeadStepSendGuardSent(leadStepSendKey, {
            messageId: reconciled.messageId || null,
            traceId: payload?.traceId || null,
            accountId: payload?.accountId || account?._id || null,
          });
          leadStepGuardMarkedSent = true;
        }
        return reconciled;
      }
      if (mailboxCooldownToken && mailboxCooldownAccountId) {
        await finalizeMailboxCooldownSlot({
          accountId: mailboxCooldownAccountId,
          token: mailboxCooldownToken,
          cooldownMs: mailboxCooldownMs,
        });
        mailboxCooldownToken = null;
      }
      leadStepGuardHoldUntilTtl = true;
    }

    const mapped = classifySendFailure(result, {
      errorType: result?.errorType || "ProviderSendError",
      errorMessage: result?.error || result?.errorMessage || "Provider did not return messageId",
      statusCode: result?.statusCode || result?.providerResponseCode || 0,
    });

    if (PERMANENT_ACCOUNT_ERROR_CODES.has(mapped.reasonCode) && account?._id) {
      Account.findByIdAndUpdate(account._id, {
        $set: { accountError: mapped.errorMessage || "Authentication failed - please reconnect account" },
      }).catch(() => {});
      logger.warn("[PipelineSend] Auto-marked account as errored due to permanent send failure", {
        accountId: String(account._id),
        email: account?.email || null,
        reasonCode: mapped.reasonCode,
        traceId: payload?.traceId || null,
      });
    }

    return {
      ...mapped,
      status: "failed",
      provider: account.provider || null,
      route: "campaign_v2_router",
      messageId: null,
      providerThreadId: null,
      providerResponseCode: mapped.providerResponseCode,
      errorType: mapped.errorType,
      errorMessage: mapped.errorMessage,
      reasonCode: mapped.reasonCode,
      retryable: mapped.retryable,
      transient: mapped.transient,
      durationMs: Date.now() - start,
      idempotency: idempotencyEnabled
        ? {
            enabled: true,
            claimAcquired,
          }
        : null,
    };
  } catch (error) {
    return buildSendErrorResult(error, Date.now() - start);
  } finally {
    if (mailboxCooldownToken && mailboxCooldownAccountId) {
      await releaseMailboxCooldownSlot({
        accountId: mailboxCooldownAccountId,
        token: mailboxCooldownToken,
      });
    }
    if (inflightAcquired && inflightAccountId && inflightToken) {
      const released = await releaseAccountInflightSlot(inflightAccountId, inflightToken);
      if (!released) {
        logger.warn("[PipelineSend] Failed to release account inflight slot", {
          traceId: payload?.traceId || null,
          campaignId: payload?.campaignId || null,
          leadId: payload?.leadId || null,
          accountId: inflightAccountId || null,
        });
      }
    }
    if (typeof stopClaimRenewLoop === "function") {
      stopClaimRenewLoop();
    }
    if (idempotencyEnabled && claimAcquired && claimToken && idempotencyKey) {
      const released = await releaseSendClaim(idempotencyKey, claimToken);
      if (!released) {
        await recordMetric("claim_release_failed", 1);
      }
    }
    if (
      leadStepGuardEnabled &&
      leadStepGuardAcquired &&
      !leadStepGuardMarkedSent &&
      !leadStepGuardHoldUntilTtl &&
      leadStepSendKey &&
      leadStepGuardToken
    ) {
      const released = await releaseLeadStepSendGuard(leadStepSendKey, leadStepGuardToken);
      if (!released) {
        logger.warn("[PipelineSend] Failed to release lead-step send guard", {
          traceId: payload?.traceId || null,
          campaignId: payload?.campaignId || null,
          leadId: payload?.leadId || null,
          sequenceId: payload?.sequenceId || null,
          sequenceStep: payload?.sequenceStep || null,
        });
      }
    }
  }
}

function getMissingFinalizeFields(payload = {}) {
  const required = ["campaignId", "leadId", "sequenceId", "variantId", "accountId"];
  return required.filter((field) => !payload?.[field]);
}

function isLeadStepDuplicateGuardReason(reasonCode) {
  return [
    "lead_step_already_sent",
    "lead_step_already_sent_marker",
    "lead_step_duplicate_blocked",
  ].includes(reasonCode);
}

async function settleFairnessOutcome(payload = {}, outcome = "confirm") {
  if (!payload?.fairness?.tracked) return;
  if (!payload?.traceId) return;

  try {
    await reconcileFairAccountServedOutcome({
      accountId: payload?.fairness?.accountId || payload?.accountId,
      campaignId: payload?.fairness?.campaignId || payload?.campaignId,
      traceId: payload?.traceId,
      outcome,
      windowKey: payload?.fairness?.windowKey,
    });
  } catch (error) {
    logger.warn("[Pipeline][finalize] Failed to settle fairness outcome", {
      traceId: payload?.traceId || null,
      campaignId: String(payload?.campaignId || ""),
      leadId: String(payload?.leadId || ""),
      outcome,
      error: error?.message || String(error),
    });
  }
}

export async function applyFinalizePersistence(payload = {}) {
  await recordMetric("finalize_attempted", 1);
  const missing = getMissingFinalizeFields(payload);
  if (missing.length > 0) {
    await settleFairnessOutcome(payload, "revert");
    await releaseDailyCapReservations(payload);
    await recordMetric("finalize_skipped_missing_fields", 1);
    return {
      status: "skipped",
      reasonCode: "missing_finalize_fields",
      recordsTouched: 0,
      missingFields: missing,
    };
  }

  const campaignId = toObjectId(payload.campaignId);
  const leadId = toObjectId(payload.leadId);
  const sequenceId = toObjectId(payload.sequenceId);
  const variantId = toObjectId(payload.variantId);
  const accountId = toObjectId(payload.accountId);
  if (!campaignId || !leadId || !sequenceId || !variantId || !accountId) {
    await settleFairnessOutcome(payload, "revert");
    await releaseDailyCapReservations(payload);
    await recordMetric("finalize_skipped_invalid_object_id", 1);
    return {
      status: "skipped",
      reasonCode: "invalid_object_id",
      recordsTouched: 0,
    };
  }

  const transition = resolveFinalizeTransition(payload);

  if (transition.action !== "persist_sent") {
    if (transition.action === "skip_shadow_failure") {
      await settleFairnessOutcome(payload, "revert");
      await releaseDailyCapReservations(payload);
      await recordMetric("finalize_skipped_shadow_send_failed", 1);
      return {
        status: "skipped",
        reasonCode: transition.reasonCode,
        recordsTouched: 0,
      };
    }

    const failureTransition = buildFinalizeFailureLeadTransition({
      ...payload,
      leadId,
    });
    const leadFailUpdate = await LeadsCampaign.updateOne(
      failureTransition.filter,
      failureTransition.update
    );
    try {
      await recordCampaignMailboxFailureForQuarantine({
        accountId,
        campaignId,
        leadId,
        traceId: payload?.traceId || null,
        sendResult: payload?.sendResult || {},
      });
    } catch (error) {
      logger.warn("[Pipeline][finalize] Failed to apply mailbox quarantine policy", {
        traceId: payload?.traceId || null,
        campaignId: String(payload?.campaignId || ""),
        leadId: String(payload?.leadId || ""),
        accountId: String(payload?.accountId || ""),
        error: error?.message || String(error),
      });
    }
    await settleFairnessOutcome(payload, "revert");
    await releaseDailyCapReservations(payload);
    await recordMetric("finalize_send_failed_marked_unread", 1);
    return {
      status: "applied",
      reasonCode: transition.reasonCode,
      recordsTouched: leadFailUpdate?.modifiedCount || 0,
    };
  }

  const sentAt = new Date();
  const leadStepDuplicateFilter = buildLeadStepDuplicateFilter({
    ...payload,
    campaignId,
    leadId,
    sequenceId,
  });
  const existingLeadStepEmail = leadStepDuplicateFilter
    ? await CampaignEmail.findOne(leadStepDuplicateFilter, {
        _id: 1,
        unique_id: 1,
        idempotency_key: 1,
        message_id: 1,
        graphMessageId: 1,
        threadId: 1,
        campaign_id: 1,
        lead_id: 1,
        sequence_id: 1,
        sequence_step: 1,
        sent_on: 1,
      }).lean()
    : null;
  const emailUpsertFilter =
    existingLeadStepEmail?._id
      ? { _id: existingLeadStepEmail._id }
      : leadStepDuplicateFilter || (
          payload?.idempotencyKey
            ? { idempotency_key: payload.idempotencyKey }
            : { unique_id: payload.traceId }
        );
  const emailUpsertUpdate = {
    $setOnInsert: {
      idempotency_key: payload?.idempotencyKey || undefined,
      unique_id: payload.traceId,
      subject: payload?.prepared?.subject || payload?.intent?.subject || "",
      body: payload?.prepared?.bodyHtml || payload?.intent?.bodyHtml || "",
      from: accountId,
      fromType: "Account",
      campaign_id: campaignId,
      lead_id: leadId,
      sequence_id: sequenceId,
      sequence_step: payload?.sequenceStep || 1,
      variant_id: variantId,
      sent_on: sentAt,
      ...(payload?.sendResult?.messageId ? { message_id: payload.sendResult.messageId } : {}),
      ...(payload?.sendResult?.providerThreadId ? { threadId: payload.sendResult.providerThreadId } : {}),
      ...(payload?.sendResult?.providerGraphMessageId
        ? { graphMessageId: payload.sendResult.providerGraphMessageId }
        : {}),
    },
  };

  let upsertResult;
  try {
    if (existingLeadStepEmail?._id) {
      if (
        payload?.sendResult?.messageId &&
        existingLeadStepEmail?.message_id &&
        payload.sendResult.messageId !== existingLeadStepEmail.message_id
      ) {
        await recordMetric("finalize_duplicate_message_id_mismatch", 1);
        logger.warn("[Pipeline][finalize] Existing lead-step send kept; message id mismatch ignored", {
          traceId: payload?.traceId || null,
          campaignId: String(campaignId || ""),
          leadId: String(leadId || ""),
          sequenceId: String(sequenceId || ""),
          sequenceStep: payload?.sequenceStep || 1,
          existingCampaignEmailId: String(existingLeadStepEmail._id),
          existingMessageId: existingLeadStepEmail.message_id,
          incomingMessageId: payload.sendResult.messageId,
        });
      }
      upsertResult = {
        value: existingLeadStepEmail,
        lastErrorObject: { updatedExisting: true },
      };
    } else {
      upsertResult = await CampaignEmail.findOneAndUpdate(
        emailUpsertFilter,
        emailUpsertUpdate,
        {
          upsert: true,
          new: true,
          rawResult: true,
        }
      );
    }
  } catch (error) {
    // Concurrent upsert conflict is expected under retry races; read canonical row.
    if (error?.code === 11000) {
      upsertResult = {
        value: await CampaignEmail.findOne(emailUpsertFilter).lean(),
        lastErrorObject: { updatedExisting: true },
      };
    } else {
      throw error;
    }
  }

  const upsertedEmail =
    upsertResult?.value || (await CampaignEmail.findOne(emailUpsertFilter).lean()) || null;
  let campaignEmailId = upsertedEmail?._id || null;
  if (!campaignEmailId) {
    await settleFairnessOutcome(payload, "revert");
    await releaseDailyCapReservations(payload);
    await recordMetric("finalize_skipped_invalid_object_id", 1);
    return {
      status: "skipped",
      reasonCode: "invalid_object_id",
      recordsTouched: 0,
    };
  }
  const created = Boolean(upsertResult?.lastErrorObject?.upserted);
  let recordsTouched = created ? 1 : 0;
  const finalizeLeadStepSendKey = buildLeadStepSendKeyFromPayload(payload);
  if (finalizeLeadStepSendKey) {
    await markLeadStepSendGuardSent(finalizeLeadStepSendKey, {
      messageId: upsertedEmail?.message_id || payload?.sendResult?.messageId || null,
      traceId: payload?.traceId || null,
      accountId: payload?.accountId || null,
    });
  }

  if (
    existingLeadStepEmail?._id &&
    isLeadStepDuplicateGuardReason(payload?.sendResult?.reasonCode)
  ) {
    await settleFairnessOutcome(payload, "revert");
    await releaseDailyCapReservations(payload);
    await recordMetric("finalize_duplicate_prevented", 1);
    return {
      status: "skipped",
      reasonCode: "lead_step_duplicate_prevented",
      recordsTouched: 0,
      existingCampaignEmailId: String(existingLeadStepEmail._id),
    };
  }

  const sentActivityFilter = {
    campaign_email_id: campaignEmailId,
    type: CampaignActivityType.Sent,
  };
  const sentActivityUpdate = {
    $setOnInsert: {
      campaign_id: campaignId,
      sequence_id: sequenceId,
      variant_id: variantId,
      lead_id: leadId,
      type: CampaignActivityType.Sent,
      account_id: accountId,
      sequence_step: payload?.sequenceStep || 1,
      campaign_email_id: campaignEmailId,
    },
  };
  let activityUpsertResult;
  try {
    activityUpsertResult = await CampaignActivity.findOneAndUpdate(
      sentActivityFilter,
      sentActivityUpdate,
      {
        upsert: true,
        new: true,
        rawResult: true,
      }
    );
  } catch (error) {
    if (error?.code === 11000) {
      activityUpsertResult = {
        value: await CampaignActivity.findOne(sentActivityFilter).lean(),
        lastErrorObject: { updatedExisting: true },
      };
    } else {
      throw error;
    }
  }
  const sentActivityCreated = Boolean(activityUpsertResult?.lastErrorObject?.upserted);
  if (sentActivityCreated) {
    recordsTouched += 1;
  }

  const sentLeadTransition = buildFinalizeSentLeadTransition({
    ...payload,
    leadId,
  });
  const leadUpdate = await LeadsCampaign.updateOne(
    sentLeadTransition.filter,
    sentLeadTransition.update
  );
  recordsTouched += leadUpdate?.modifiedCount || 0;

  const linkedinLeadStatus = mapLinkedinLeadStatus(payload?.intent?.type || "");
  if (linkedinLeadStatus) {
    const linkedinStatusEntry = payload?.accountId
      ? [linkedinLeadStatus, String(payload.accountId)]
      : [linkedinLeadStatus];
    const linkedinStatusUpdate = await LeadsCampaign.updateOne(
      { _id: leadId },
      { $push: { linkedinStatus: linkedinStatusEntry } }
    );
    recordsTouched += linkedinStatusUpdate?.modifiedCount || 0;
  }

  const leadStateResult = await syncLeadStateFromCampaignHistory({
    campaignId,
    leadId,
    fallbackSequenceStep: payload?.sequenceStep,
    fallbackSentAt: sentAt,
  });
  recordsTouched += leadStateResult?.modifiedCount || 0;

  const campaignUpdate = await Campaign.updateOne(
    {
      _id: campaignId,
      $or: [{ lastEmailSent: { $exists: false } }, { lastEmailSent: { $lt: sentAt } }],
    },
    {
      $set: { lastEmailSent: sentAt },
    }
  );
  recordsTouched += campaignUpdate?.modifiedCount || 0;

  if (created) {
    try {
      const campaignDoc =
        (await Campaign.findById(campaignId, { createdBy: 1, workspaceId: 1 }).lean()) || null;
      if (campaignDoc) {
        await applySentEmailUsage(campaignDoc);
      }
    } catch (error) {
      logger.warn("[Pipeline][finalize] Failed to apply sent email usage", {
        traceId: payload?.traceId || null,
        campaignId: String(campaignId || ""),
        leadId: String(leadId || ""),
        error: error?.message || String(error),
      });
    }
  }

  if (created) {
    await recordMetric("finalize_applied_created", 1);
  } else if (sentActivityCreated) {
    await recordMetric("finalize_recovered_partial", 1);
  } else {
    await recordMetric("finalize_duplicate_prevented", 1);
    await recordMetric("finalize_applied_existing", 1);
  }

  await settleFairnessOutcome(payload, "confirm");

  return {
    status: "applied",
    reasonCode: created ? "created" : sentActivityCreated ? "recovered_partial_finalize" : "already_exists",
    recordsTouched,
  };
}
