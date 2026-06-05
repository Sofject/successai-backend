import { ImapFlow } from "imapflow";
import mailparser from "mailparser";

import Account from "../account/models/account.model.js";
import Provider from "../account/enum/provider.enum.js";
import AccountStatus from "../account/enum/account-status.enum.js";
import { getAccountImapSettings } from "../account/account.service.js";
import logger from "../common/utils/logger.js";
import rollbar from "../common/utils/rollbar.js";
import { processInboundReplyForAccount } from "./campaign-v2.service.js";

const SMTP_LINKED_PROVIDERS = [
  Provider.Custom_Imap_Smtp,
  Provider.Google_Imap_Smtp,
];

function envFlag(name, fallback = false) {
  const raw = process.env[name];
  if (raw === undefined) return fallback;
  return String(raw).toLowerCase() === "true";
}

function toAddressObject(entry) {
  return {
    name: entry?.name || "",
    address: entry?.address || "",
  };
}

function toAddressList(listLike) {
  const values = Array.isArray(listLike?.value) ? listLike.value : [];
  return values.map(toAddressObject).filter((entry) => entry.address);
}

function normalizeReferences(references) {
  if (!references) return [];
  if (Array.isArray(references)) {
    return references.map((value) => String(value || "").trim()).filter(Boolean);
  }
  return String(references)
    .split(/\s+/)
    .map((value) => value.trim())
    .filter(Boolean);
}

function isLikelyReply(parsed) {
  const subject = String(parsed?.subject || "").toLowerCase();
  const headers = parsed?.headers;
  const autoSubmitted = String(headers?.get?.("auto-submitted") || "").toLowerCase();
  return (
    subject.includes("re:") ||
    Boolean(parsed?.inReplyTo) ||
    normalizeReferences(parsed?.references).length > 0 ||
    autoSubmitted === "auto-replied"
  );
}

function normalizeParsedMessage(parsed, msg) {
  const html =
    typeof parsed?.html === "string"
      ? parsed.html
      : typeof parsed?.textAsHtml === "string"
        ? parsed.textAsHtml
        : "";
  const headers = Array.isArray(parsed?.headerLines)
    ? parsed.headerLines.map((header) => ({
        name: header?.key || "",
        value: header?.line?.split?.(":")?.slice?.(1)?.join?.(":")?.trim?.() || "",
      }))
    : [];

  return {
    subject: parsed?.subject || "",
    from: toAddressObject(parsed?.from?.value?.[0]),
    to: toAddressList(parsed?.to),
    cc: toAddressList(parsed?.cc),
    bcc: toAddressList(parsed?.bcc),
    messageId: parsed?.messageId || null,
    inReplyTo: parsed?.inReplyTo || null,
    references: normalizeReferences(parsed?.references),
    threadId: null,
    graphMessageId: null,
    isAutoReply: String(parsed?.headers?.get?.("auto-submitted") || "").toLowerCase() === "auto-replied",
    messageSpecialUse: "\\Inbox",
    headers,
    text: {
      plain: parsed?.text || "",
      html,
      id: parsed?.messageId || `imap:${msg?.uid || "unknown"}`,
    },
  };
}

async function updatePollHealth(accountId, update) {
  await Account.updateOne({ _id: accountId }, { $set: update });
}

export function isCustomImapReplySyncEnabled() {
  return envFlag("CUSTOM_IMAP_REPLY_SYNC_ENABLED", false);
}

export function getCustomImapReplySyncCronExpression() {
  return process.env.CUSTOM_IMAP_REPLY_SYNC_CRON_EXPRESSION || "*/1 * * * *";
}

function getPollLookbackCount() {
  return Number(process.env.CUSTOM_IMAP_REPLY_SYNC_LOOKBACK || 25);
}

function getPollBatchSize() {
  return Number(process.env.CUSTOM_IMAP_REPLY_SYNC_BATCH_SIZE || 25);
}

function getPollAccountLimit() {
  const parsed = Number(process.env.CUSTOM_IMAP_REPLY_SYNC_ACCOUNT_LIMIT || 25);
  if (!Number.isFinite(parsed) || parsed <= 0) return 25;
  return Math.max(1, Math.floor(parsed));
}

function isImapConnectionDropped(error) {
  const code = String(error?.code || "");
  const message = String(error?.message || "");
  return (
    code === "NoConnection" ||
    code === "EConnectionClosed" ||
    message.includes("Connection not available") ||
    message.includes("Connection closed") ||
    message.includes("Unexpected close")
  );
}

export async function pollCustomImapRepliesForAccount(account) {
  const now = new Date();
  await updatePollHealth(account._id, {
    "inboundReplyHealth.mode": "fallback",
    "inboundReplyHealth.customImap.lastPollAt": now,
  });

  const imapConfig = await getAccountImapSettings({ email: account.email });
  if (!imapConfig) {
    await updatePollHealth(account._id, {
      "inboundReplyHealth.mode": "fallback",
      "inboundReplyHealth.status": "broken",
      "inboundReplyHealth.statusReason": "custom_imap_missing_config",
      "inboundReplyHealth.customImap.lastPollFailureAt": now,
      "inboundReplyHealth.customImap.lastFailureReason": "custom_imap_missing_config",
      "inboundReplyHealth.customImap.lastFailureMessage": "IMAP settings could not be resolved",
    });
    return { processed: 0, reason: "missing_imap_config" };
  }

  const client = new ImapFlow({
    ...imapConfig,
    logger: false,
    disableAutoIdle: true,
  });
  let clientError = null;
  const onClientError = (error) => {
    clientError = error || clientError;
    logger.warn("[CustomImapReplySync] IMAP client error", {
      accountId: String(account?._id || ""),
      email: account?.email,
      error: error?.message || String(error),
      code: error?.code || null,
    });
  };
  client.on("error", onClientError);

  let processed = 0;
  let highestUid = Number(account?.inboundReplyHealth?.customImap?.lastSeenUid || 0);
  let lastProcessedMessageId = null;

  try {
    await client.connect();
    const mailbox = await client.mailboxOpen("INBOX");

    const lookbackCount = Math.max(1, getPollLookbackCount());
    const batchSize = Math.max(1, getPollBatchSize());
    const startUid = highestUid > 0 ? highestUid + 1 : Math.max(1, Number(mailbox.uidNext || 1) - lookbackCount);
    const range = `${startUid}:*`;

    let fetched = 0;
    for await (const msg of client.fetch(range, {
      uid: true,
      source: true,
      internalDate: true,
      envelope: true,
    })) {
      fetched += 1;
      highestUid = Math.max(highestUid, Number(msg.uid || 0));
      if (fetched > batchSize || !msg.source) continue;

      const parsed = await mailparser.simpleParser(msg.source);
      if (!isLikelyReply(parsed)) continue;

      const normalized = normalizeParsedMessage(parsed, msg);
      await processInboundReplyForAccount(
        {
          data: normalized,
          date: parsed?.date || msg.internalDate || new Date(),
        },
        account
      );
      processed += 1;
      lastProcessedMessageId = normalized.messageId || lastProcessedMessageId;
    }

    await updatePollHealth(account._id, {
      "inboundReplyHealth.mode": "fallback",
      "inboundReplyHealth.status": "healthy",
      "inboundReplyHealth.statusReason": null,
      "inboundReplyHealth.lastReplyProcessedAt": processed > 0 ? now : account?.inboundReplyHealth?.lastReplyProcessedAt || null,
      "inboundReplyHealth.customImap.lastSeenUid": highestUid || 0,
      "inboundReplyHealth.customImap.lastPollSuccessAt": now,
      "inboundReplyHealth.customImap.lastFailureReason": null,
      "inboundReplyHealth.customImap.lastFailureMessage": null,
      "inboundReplyHealth.customImap.lastProcessedMessageId": lastProcessedMessageId,
    });

    return { processed, highestUid };
  } catch (error) {
    const effectiveError = clientError || error;
    const droppedConnection = isImapConnectionDropped(effectiveError);
    await updatePollHealth(account._id, {
      "inboundReplyHealth.mode": "fallback",
      "inboundReplyHealth.status": "degraded",
      "inboundReplyHealth.statusReason": "custom_imap_poll_failed",
      "inboundReplyHealth.lastFailureAt": now,
      "inboundReplyHealth.lastFailureReason": "custom_imap_poll_failed",
      "inboundReplyHealth.lastFailureMessage":
        effectiveError?.message || String(effectiveError),
      "inboundReplyHealth.customImap.lastPollFailureAt": now,
      "inboundReplyHealth.customImap.lastFailureReason": "custom_imap_poll_failed",
      "inboundReplyHealth.customImap.lastFailureMessage":
        effectiveError?.message || String(effectiveError),
    });

    rollbar.error("[CustomImapReplySync] poll failed", {
      accountId: String(account?._id || ""),
      email: account?.email,
      error: effectiveError?.message || String(effectiveError),
      code: effectiveError?.code || null,
      droppedConnection,
    });
    return {
      processed,
      highestUid,
      degraded: true,
      reason: droppedConnection ? "connection_dropped" : "poll_failed",
      error: effectiveError?.message || String(effectiveError),
    };
  } finally {
    try {
      client.removeListener("error", onClientError);
      client.close();
    } catch {}
  }
}

export async function pollCustomImapRepliesOnce({ limit = getPollAccountLimit() } = {}) {
  if (!isCustomImapReplySyncEnabled()) {
    return { skipped: true, reason: "disabled" };
  }

  const accounts = await Account.find({
    provider: { $in: SMTP_LINKED_PROVIDERS },
    status: AccountStatus.Connected,
    "warmup.status": { $ne: AccountStatus.Paused },
  })
    .sort({
      "inboundReplyHealth.customImap.lastPollAt": 1,
      _id: 1,
    })
    .limit(limit)
    .lean();

  let processedAccounts = 0;
  let processedReplies = 0;
  const failures = [];

  for (const account of accounts) {
    try {
      const result = await pollCustomImapRepliesForAccount(account);
      processedAccounts += 1;
      processedReplies += Number(result?.processed || 0);
    } catch (error) {
      failures.push({
        accountId: String(account._id),
        email: account.email,
        error: error?.message || String(error),
      });
    }
  }

  logger.info("[CustomImapReplySync] poll cycle completed", {
    scannedAccounts: accounts.length,
    processedAccounts,
    processedReplies,
    failures: failures.length,
    limit,
    firstAccount: accounts[0]?.email || null,
    lastAccount: accounts[accounts.length - 1]?.email || null,
  });

  return {
    scannedAccounts: accounts.length,
    processedAccounts,
    processedReplies,
    failures,
  };
}
