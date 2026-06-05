import Account from "../account/models/account.model.js";
import {
  getMailboxReadiness,
  getMailboxReadinessPrimaryReason,
  MAILBOX_READINESS_ACCOUNT_PROJECTION,
  MAILBOX_READINESS_REASON,
} from "../account/mailbox-readiness.service.js";
import { determineSendRoute } from "./send-router.service.js";

const DEFAULT_BLOCKED_RETRY_MS = 30 * 60 * 1000;
const DEFAULT_THROTTLED_RETRY_MS = 15 * 60 * 1000;
const DEFAULT_LIMIT_RETRY_MS = 60 * 60 * 1000;

function parsePositiveInt(value, fallback) {
  const parsed = Number.parseInt(value, 10);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : fallback;
}

export function getMailboxDueBlockedRetryDelayMs(reason = "mailbox_not_ready") {
  const blockedRetryMs = parsePositiveInt(
    process.env.MAILBOX_DUE_SCHEDULER_BLOCKED_RETRY_MS,
    DEFAULT_BLOCKED_RETRY_MS
  );
  const throttledRetryMs = parsePositiveInt(
    process.env.MAILBOX_DUE_SCHEDULER_THROTTLED_RETRY_MS,
    DEFAULT_THROTTLED_RETRY_MS
  );
  const limitRetryMs = parsePositiveInt(
    process.env.MAILBOX_DUE_SCHEDULER_LIMIT_RETRY_MS,
    DEFAULT_LIMIT_RETRY_MS
  );

  if (reason === MAILBOX_READINESS_REASON.PROVIDER_THROTTLED) return throttledRetryMs;
  if (reason === MAILBOX_READINESS_REASON.NATIVE_SENDING_LIMIT) return limitRetryMs;
  return blockedRetryMs;
}

async function findAccountById(accountId) {
  return Account.findById(accountId, MAILBOX_READINESS_ACCOUNT_PROJECTION).lean();
}

export async function getMailboxDueSendSafety(plan = {}, options = {}) {
  const accountId = plan?.pipelinePayload?.accountId || plan?.mailboxId;
  if (!accountId) {
    return {
      allowed: false,
      reason: "missing_mailbox_id",
      scope: "mailbox",
      retryAfterMs: getMailboxDueBlockedRetryDelayMs("missing_mailbox_id"),
    };
  }

  const accountResolver = options.accountResolver || findAccountById;
  const account = await accountResolver(accountId);
  if (!account) {
    return {
      allowed: false,
      reason: "mailbox_not_found",
      scope: "mailbox",
      retryAfterMs: getMailboxDueBlockedRetryDelayMs("mailbox_not_found"),
    };
  }

  const readiness = await getMailboxReadiness(account, options.readinessOptions || {});
  if (!readiness?.canSendCampaign) {
    const reason = getMailboxReadinessPrimaryReason(readiness);
    return {
      allowed: false,
      reason,
      scope: "mailbox_readiness",
      readiness,
      provider: account?.provider || "unknown",
      retryAfterMs: getMailboxDueBlockedRetryDelayMs(reason),
    };
  }

  const route = determineSendRoute(account);
  if (!route?.route || route.route === "email_engine" || route.route === "disabled") {
    return {
      allowed: false,
      reason: "mailbox_due_route_not_supported",
      scope: "mailbox_route",
      route,
      provider: account?.provider || "unknown",
      retryAfterMs: getMailboxDueBlockedRetryDelayMs("mailbox_due_route_not_supported"),
    };
  }

  return {
    allowed: true,
    reason: "mailbox_due_send_safe",
    provider: account?.provider || "unknown",
    route,
    retryAfterMs: 0,
  };
}
