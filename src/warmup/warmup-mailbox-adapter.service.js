import { ImapFlow } from "imapflow";

import Provider from "../account/enum/provider.enum.js";
import { MAILBOXES } from "../constants/index.js";
import { getAccountImapSettings } from "../account/account.service.js";

const SMTP_WARMUP_PROVIDERS = new Set([
  Provider.Custom_Imap_Smtp,
  Provider.Google_Imap_Smtp,
  Provider.Google_OAuth,
  Provider.Microsoft_OAuth,
]);

function getMailboxAliases(mailbox) {
  return MAILBOXES[String(mailbox || "").toLowerCase()] || [];
}

export function supportsDirectWarmupMailbox(account) {
  return SMTP_WARMUP_PROVIDERS.has(account?.provider);
}

async function withImapClient(account, fn) {
  const imapConfig = await getAccountImapSettings({ email: account?.email });
  if (!imapConfig) {
    throw new Error(`Missing IMAP config for ${account?.email || "unknown account"}`);
  }

  const client = new ImapFlow({
    ...imapConfig,
    logger: false,
    disableAutoIdle: true,
  });
  let clientError = null;
  const onClientError = (error) => {
    clientError = error || clientError;
  };
  client.on("error", onClientError);

  await client.connect();
  try {
    return await fn(client);
  } finally {
    try {
      client.removeListener("error", onClientError);
      client.close();
    } catch {}
  }
}

export async function resolveMailboxPath(account, mailbox) {
  return withImapClient(account, async (client) => {
    const aliases = new Set(getMailboxAliases(mailbox).map((entry) => String(entry).toLowerCase()));
    const normalizedTarget = String(mailbox || "").toLowerCase();

    for await (const entry of client.list()) {
      const name = String(entry?.name || "").toLowerCase();
      const path = String(entry?.path || "");
      if (aliases.has(name) || aliases.has(path.toLowerCase()) || name === normalizedTarget) {
        return path;
      }
    }

    if (normalizedTarget === "inbox") return "INBOX";
    if (normalizedTarget === "spam") return "[Gmail]/Spam";
    throw new Error(`Mailbox ${mailbox} not found for ${account?.email || "unknown account"}`);
  });
}

function buildSearchCriteria({ to, from, subject, type, messageId = null }) {
  const criteria = {
    header: {},
  };

  if (from) criteria.from = from;
  if (to) criteria.to = to;
  if (subject) criteria.subject = subject;
  if (messageId) criteria.header["Message-ID"] = messageId;
  if (type === "open") criteria.seen = true;
  if (type === "important") criteria.flagged = true;

  if (!Object.keys(criteria.header).length) {
    delete criteria.header;
  }

  return criteria;
}

async function searchInMailbox(client, mailboxPath, params) {
  await client.mailboxOpen(mailboxPath);
  return client.search(buildSearchCriteria(params), { uid: true });
}

export async function searchWarmupMessage(account, mailboxPath, params) {
  return withImapClient(account, async (client) => searchInMailbox(client, mailboxPath, params));
}

export async function addWarmupFlags(account, mailboxPath, params, flags) {
  return withImapClient(account, async (client) => {
    const search = await searchInMailbox(client, mailboxPath, params);
    if (!search?.length) return false;
    await client.messageFlagsAdd(search, flags);
    return true;
  });
}

export async function moveWarmupMessage(account, sourceMailboxPath, targetMailboxPath, params) {
  return withImapClient(account, async (client) => {
    const search = await searchInMailbox(client, sourceMailboxPath, params);
    if (!search?.length) return false;
    await client.messageMove(search, targetMailboxPath);
    return true;
  });
}

export async function ensureWarmupMailbox(account, mailboxPath) {
  return withImapClient(account, async (client) => {
    try {
      await client.mailboxOpen(mailboxPath);
      return true;
    } catch {
      await client.mailboxCreate(mailboxPath);
      return true;
    }
  });
}

export async function countWarmupMessages(account, mailboxPath, params) {
  return withImapClient(account, async (client) => {
    const search = await searchInMailbox(client, mailboxPath, params);
    return Array.isArray(search) ? search.length : 0;
  });
}

export async function getWarmupDkimSelectors(account, searchParam = {}) {
  return withImapClient(account, async (client) => {
    const mailboxes = [];
    try {
      mailboxes.push(await resolveMailboxPath(account, 'Inbox'));
    } catch {}
    try {
      const spamPath = await resolveMailboxPath(account, 'Spam');
      if (!mailboxes.includes(spamPath)) mailboxes.push(spamPath);
    } catch {}

    const selectors = [];
    for (const mailboxPath of mailboxes) {
      await client.mailboxOpen(mailboxPath);
      const uids = await client.search(buildSearchCriteria(searchParam), { uid: true });
      for (const uid of uids || []) {
        const message = await client.fetchOne(uid, {
          uid: true,
          envelope: true,
          headers: true,
          source: true,
        });
        const headerSource =
          message?.headers?.toString?.('utf-8') ||
          message?.source?.toString?.('utf-8') ||
          '';
        const dkimHeaderMatch = headerSource.match(/dkim-signature:[^\r\n]*(?:\r?\n[ \t].*)*/i);
        const dkimHeader = dkimHeaderMatch ? dkimHeaderMatch[0] : '';
        const domainMatch = dkimHeader.match(/d=([^\s;]+)/i);
        const selectorMatch = dkimHeader.match(/s=([^\s;]+)/i);
        if (domainMatch?.[1] && selectorMatch?.[1]) {
          selectors.push({
            domain: domainMatch[1],
            selector: selectorMatch[1],
          });
        }
      }
      if (selectors.length) break;
    }
    return selectors;
  });
}
