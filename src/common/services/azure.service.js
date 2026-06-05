import axios from 'axios';
import jwt from 'jsonwebtoken';
import nodemailer from 'nodemailer';
import * as utils from '../utils/utils.js';
import Account from '../../account/models/account.model.js';

const MICROSOFT_TOKEN_CACHE = new Map();
const MICROSOFT_TOKEN_TTL_MS = parseInt(process.env.MICROSOFT_OAUTH_TOKEN_CACHE_TTL_MS || '3300000', 10); // 55 min default

const MICROSOFT_OAUTH_CONFIGS = [
  {
    name: 'legacy',
    clientId: process.env.MICROSOFT_OAUTH_CLIENT_ID,
    clientSecret: process.env.MICROSOFT_OAUTH_CLIENT_SECRET,
    redirectUri: process.env.MICROSOFT_OAUTH_REDIRECT_URI,
    scope: process.env.MICROSOFT_OAUTH_SCOPE,
  },
  {
    name: 'v2',
    clientId: process.env.V2_MICROSOFT_OAUTH_CLIENT_ID,
    clientSecret: process.env.V2_MICROSOFT_OAUTH_CLIENT_SECRET,
    redirectUri: process.env.V2_MICROSOFT_OAUTH_REDIRECT_URI,
    scope: process.env.V2_MICROSOFT_OAUTH_SCOPE,
  },
].filter((config) => config.clientId && config.clientSecret);

function getMicrosoftOauthConfigs() {
  return MICROSOFT_OAUTH_CONFIGS;
}

function getMicrosoftOauthConfig() {
  return {
    clientId:
      process.env.V2_MICROSOFT_OAUTH_CLIENT_ID ||
      process.env.MICROSOFT_OAUTH_CLIENT_ID,
    clientSecret:
      process.env.V2_MICROSOFT_OAUTH_CLIENT_SECRET ||
      process.env.MICROSOFT_OAUTH_CLIENT_SECRET,
    redirectUri:
      process.env.V2_MICROSOFT_OAUTH_REDIRECT_URI ||
      process.env.MICROSOFT_OAUTH_REDIRECT_URI,
    scope:
      process.env.V2_MICROSOFT_OAUTH_SCOPE ||
      process.env.MICROSOFT_OAUTH_SCOPE,
  };
}

function getCachedMicrosoftToken(refreshToken) {
  const cached = MICROSOFT_TOKEN_CACHE.get(refreshToken);
  if (!cached) return null;
  if (cached.expiresAt <= Date.now()) {
    MICROSOFT_TOKEN_CACHE.delete(refreshToken);
    return null;
  }
  return cached.accessToken;
}

function setCachedMicrosoftToken(refreshToken, accessToken, expiresInSec) {
  const ttlMs = Number.isFinite(expiresInSec) && expiresInSec > 0
    ? Math.min(expiresInSec * 1000 - 10000, MICROSOFT_TOKEN_TTL_MS)
    : MICROSOFT_TOKEN_TTL_MS;
  MICROSOFT_TOKEN_CACHE.set(refreshToken, {
    accessToken,
    expiresAt: Date.now() + Math.max(0, ttlMs),
  });
}

function escapeODataString(value = '') {
  return String(value).replace(/'/g, "''");
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function graphMessageMatchesCandidate(message = {}, emailData = {}) {
  const expectedTo = String(emailData?.to || '').trim().toLowerCase();
  const expectedSubject = String(emailData?.subject || '').trim();
  const expectedUniqueId = String(
    emailData?.uniqueId || emailData?.unique_id || ''
  ).trim();

  const recipientAddresses = Array.isArray(message?.toRecipients)
    ? message.toRecipients
        .map((recipient) => recipient?.emailAddress?.address || '')
        .map((address) => String(address).trim().toLowerCase())
    : [];
  const bodyContent = String(message?.body?.content || '');

  if (expectedSubject && message?.subject !== expectedSubject) return false;
  if (expectedTo && !recipientAddresses.includes(expectedTo)) return false;
  if (expectedUniqueId && !bodyContent.includes(expectedUniqueId)) return false;
  return true;
}

async function resolveSentGraphMessage(accessToken, emailData = {}) {
  const expectedSubject = String(emailData?.subject || '').trim();
  if (!expectedSubject) return null;

  const url =
    'https://graph.microsoft.com/v1.0/me/mailFolders/sentitems/messages' +
    '?$top=20' +
    '&$select=id,internetMessageId,conversationId,subject,toRecipients,body,sentDateTime';

  for (let attempt = 0; attempt < 5; attempt += 1) {
    if (attempt > 0) {
      await sleep(1200 * attempt);
    }

    const { data } = await axios.get(url, {
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
      },
    });

    const messages = Array.isArray(data?.value) ? data.value : [];
    const matched = messages.find((message) =>
      graphMessageMatchesCandidate(message, emailData)
    );

    if (matched?.internetMessageId) {
      let fullMessage = matched;
      if ((!matched?.conversationId || !matched?.id) && matched?.id) {
        try {
          const detailUrl =
            `https://graph.microsoft.com/v1.0/me/messages/${encodeURIComponent(matched.id)}` +
            '?$select=id,internetMessageId,conversationId,sentDateTime';
          const { data: detail } = await axios.get(detailUrl, {
            headers: {
              Authorization: `Bearer ${accessToken}`,
              'Content-Type': 'application/json',
            },
          });
          if (detail?.internetMessageId) {
            fullMessage = { ...matched, ...detail };
          }
        } catch (error) {
          // Keep the best available match if detail lookup races with Sent Items indexing.
        }
      }

      return {
        messageId: fullMessage.internetMessageId,
        threadId: fullMessage.conversationId || null,
        graphMessageId: fullMessage.id || null,
        sentDateTime: fullMessage.sentDateTime || null,
      };
    }
  }

  return null;
}

async function resolveGraphMessageByInternetMessageId(accessToken, internetMessageId) {
  const normalizedInternetMessageId = String(internetMessageId || '').trim();
  if (!normalizedInternetMessageId) return null;

  const escapedMessageId = normalizedInternetMessageId.replace(/'/g, "''");
  const url =
    'https://graph.microsoft.com/v1.0/me/messages' +
    `?$filter=internetMessageId eq '${escapedMessageId}'` +
    '&$select=id,internetMessageId,conversationId,sentDateTime';

  const { data } = await axios.get(url, {
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
    },
  });

  const matched = Array.isArray(data?.value) ? data.value[0] : null;
  if (!matched?.id) return null;

  return {
    messageId: matched.internetMessageId || normalizedInternetMessageId,
    threadId: matched.conversationId || null,
    graphMessageId: matched.id,
    sentDateTime: matched.sentDateTime || null,
  };
}

export async function getTokenByCode(code, { redirectUri: overrideRedirectUri } = {}) {
  const url = 'https://login.microsoftonline.com/common/oauth2/v2.0/token';
  const headers = { 'Content-Type': 'application/x-www-form-urlencoded' };
  let lastError;

  for (const config of getMicrosoftOauthConfigs()) {
    const data = {
      code,
      client_id: config.clientId,
      client_secret: config.clientSecret,
      redirect_uri: overrideRedirectUri ||config.redirectUri,
      scope: config.scope,
      grant_type: 'authorization_code',
    };

    try {
      const { data: response } = await axios.post(url, data, { headers });
      const decodedIdToken = jwt.decode(response.id_token);

      return {
        name: decodedIdToken?.name,
        email: decodedIdToken?.email || decodedIdToken?.preferred_username,
        accessToken: response?.access_token,
        refreshToken: response?.refresh_token,
      };
    } catch (error) {
      lastError = error;
    }
  }

  throw lastError;
}

export async function getTokenByRefreshToken(token, account = null) {
  const url = 'https://login.microsoftonline.com/common/oauth2/v2.0/token';
  const oauth = getMicrosoftOauthConfig();
  const data = {
    refresh_token: token,
    client_id: oauth.clientId,
    client_secret: oauth.clientSecret,
    scope: oauth.scope,
    grant_type: 'refresh_token',
  };
  const headers = { 'Content-Type': 'application/x-www-form-urlencoded' };
  let response;
  try {
    const tokenResponse = await axios.post(url, data, { headers });
    response = tokenResponse?.data;
  } catch (error) {
    const providerMessage =
      error?.response?.data?.error_description ||
      error?.response?.data?.error?.message ||
      error?.response?.data?.error ||
      error?.message ||
      "Microsoft token refresh failed";
    const wrapped = new Error(providerMessage);
    wrapped.name = "MicrosoftOAuthTokenError";
    wrapped.statusCode = error?.response?.status || 0;
    wrapped.providerResponseCode = wrapped.statusCode;
    wrapped.details = {
      provider: "microsoft_oauth",
      operation: "token_refresh",
      responseData: error?.response?.data || null,
    };
    throw wrapped;
  }
  
  const result = { accessToken: response.access_token };
  
  // Microsoft returns a new refresh token with every refresh (token rotation)
  // We MUST save it to the database to prevent "Token request failed" errors
  if (response.refresh_token && account && account._id) {
    try {
      await Account.findByIdAndUpdate(account._id, {
        microsoftRefreshToken: response.refresh_token
      });
      result.refreshToken = response.refresh_token;
    } catch (error) {
      console.error('Error updating refresh token in database:', error);
    }
  } else if (response.refresh_token) {
    // If account not provided but new token exists, return it for caller to handle
    result.refreshToken = response.refresh_token;
  }
  
  return result;
}

//  Send email via Microsoft Graph API
export async function sendMailViaGraphAPI(account, emailData) {
  const { accessToken } = await getTokenByRefreshToken(account.microsoftRefreshToken, account);
  
  // Build the message payload for Graph API
  const message = {
    subject: emailData.subject,
    body: {
      contentType: emailData.html ? 'HTML' : 'Text',
      content: emailData.html || emailData.text || ''
    },
    toRecipients: [{
      emailAddress: { address: emailData.to }
    }]
  };

  // Add CC if present
  if (emailData.cc) {
    const ccList = Array.isArray(emailData.cc) ? emailData.cc : [emailData.cc];
    message.ccRecipients = ccList.map(addr => ({
      emailAddress: { address: addr }
    }));
  }

  // Add BCC if present
  if (emailData.bcc) {
    const bccList = Array.isArray(emailData.bcc) ? emailData.bcc : [emailData.bcc];
    message.bccRecipients = bccList.map(addr => ({
      emailAddress: { address: addr }
    }));
  }

  // Add reply-to if present
  if (emailData.replyTo) {
    message.replyTo = [{
      emailAddress: { 
        address: emailData.replyTo.address || emailData.replyTo,
        name: emailData.replyTo.name || ''
      }
    }];
  }

  // Add In-Reply-To header for threading
  if (emailData.inReplyTo) {
    message.internetMessageHeaders = message.internetMessageHeaders || [];
    message.internetMessageHeaders.push({
      name: 'In-Reply-To',
      value: emailData.inReplyTo
    });
  }

  // Add References header for threading
  if (emailData.references) {
    message.internetMessageHeaders = message.internetMessageHeaders || [];
    message.internetMessageHeaders.push({
      name: 'References',
      value: emailData.references
    });
  }

  // Optional Message-Id override (may be ignored by Graph, but keep for parity)
  if (emailData.messageId) {
    message.internetMessageHeaders = message.internetMessageHeaders || [];
    message.internetMessageHeaders.push({
      name: 'Message-Id',
      value: emailData.messageId
    });
  }

  // Graph API does not forward standard headers like List-Unsubscribe to recipients.

  // Handle attachments (including inline images)
  if (emailData.attachments && emailData.attachments.length > 0) {
    message.attachments = emailData.attachments.map(att => ({
      '@odata.type': '#microsoft.graph.fileAttachment',
      name: att.filename,
      contentBytes: att.content, 
      contentType: att.contentType || 'image/png',
      contentId: att.cid || null,
      isInline: !!att.cid
    }));
  }

  try {
    // Send via Graph API - /me/sendMail endpoint
    const response = await axios.post(
      'https://graph.microsoft.com/v1.0/me/sendMail',
      { message, saveToSentItems: true },
      {
        headers: {
          'Authorization': `Bearer ${accessToken}`,
          'Content-Type': 'application/json'
        }
      }
    );
    const resolvedMessage = await resolveSentGraphMessage(accessToken, emailData);
    const fallbackMessageId = `<${Date.now()}.${Math.random().toString(36).substring(2)}@graph.microsoft.com>`;
    
    return {
      success: true,
      messageId: resolvedMessage?.messageId || fallbackMessageId,
      threadId: resolvedMessage?.threadId || null,
      graphMessageId: resolvedMessage?.graphMessageId || null,
      sentDateTime: resolvedMessage?.sentDateTime || null,
      response: response.status
    };
  } catch (error) {
    const providerMessage =
      error?.response?.data?.error?.message ||
      error?.response?.data?.error_description ||
      error?.response?.data?.error ||
      error?.message ||
      "Microsoft Graph send failed";
    const wrapped = new Error(providerMessage);
    wrapped.name = "GraphAPIError";
    wrapped.statusCode = error?.response?.status || error?.statusCode || 0;
    wrapped.providerResponseCode = wrapped.statusCode;
    wrapped.details = {
      provider: "microsoft_oauth",
      operation: "send_mail",
      responseData: error?.response?.data || null,
    };
    throw wrapped;
  }
}

function buildGraphRecipients(addresses = []) {
  return (Array.isArray(addresses) ? addresses : [])
    .filter(Boolean)
    .map((entry) => {
      if (typeof entry === 'string') {
        return { emailAddress: { address: entry } };
      }
      const address = entry?.address || entry?.email || null;
      const name = entry?.name || '';
      if (!address) return null;
      return {
        emailAddress: {
          address,
          ...(name ? { name } : {}),
        },
      };
    })
    .filter(Boolean);
}

export async function sendReplyViaGraphAPI(account, emailData = {}) {
  const { accessToken } = await getTokenByRefreshToken(account.microsoftRefreshToken, account);
  let graphMessageId = emailData?.graphMessageId;

  if (!graphMessageId && emailData?.internetMessageId) {
    const resolvedMessage = await resolveGraphMessageByInternetMessageId(
      accessToken,
      emailData.internetMessageId
    );
    graphMessageId = resolvedMessage?.graphMessageId || null;
  }

  if (!graphMessageId) {
    const error = new Error('Microsoft Graph reply requires graphMessageId');
    error.code = 'GRAPH_REPLY_MESSAGE_ID_MISSING';
    throw error;
  }

  const authHeaders = {
    Authorization: `Bearer ${accessToken}`,
    'Content-Type': 'application/json',
  };

  const createReplyUrl = `https://graph.microsoft.com/v1.0/me/messages/${encodeURIComponent(graphMessageId)}/createReply`;
  const { data: draft } = await axios.post(createReplyUrl, {}, { headers: authHeaders });
  const draftId = draft?.id;

  if (!draftId) {
    throw new Error('Microsoft Graph createReply did not return a draft id');
  }

  const patchBody = {
    body: {
      contentType: emailData?.html ? 'HTML' : 'Text',
      content: emailData?.html || emailData?.text || '',
    },
  };

  const ccRecipients = buildGraphRecipients(emailData?.cc);
  const bccRecipients = buildGraphRecipients(emailData?.bcc);
  if (ccRecipients.length) patchBody.ccRecipients = ccRecipients;
  if (bccRecipients.length) patchBody.bccRecipients = bccRecipients;

  await axios.patch(
    `https://graph.microsoft.com/v1.0/me/messages/${encodeURIComponent(draftId)}`,
    patchBody,
    { headers: authHeaders }
  );

  await axios.post(
    `https://graph.microsoft.com/v1.0/me/messages/${encodeURIComponent(draftId)}/send`,
    {},
    { headers: authHeaders }
  );

  return {
    success: true,
    messageId: draft?.internetMessageId || null,
    threadId: draft?.conversationId || null,
    graphMessageId: draftId,
    sentDateTime: new Date().toISOString(),
    response: 202,
  };
}

// Legacy SMTP-based send (kept for reference, but won't work with Graph API scopes)
export async function sendMail(from, to, refreshToken, { subject, body, inReplyTo }) {
  const { accessToken } = await getTokenByRefreshToken(refreshToken);
  const oauth = getMicrosoftOauthConfig();

  const user = await utils.extractEmailsFromString(from)
  const transport = nodemailer.createTransport({
    service: 'hotmail',
    auth: {
      type: 'OAuth2',
      user : user[0],
      accessToken,
      refreshToken,
      clientId: oauth.clientId,
      clientSecret: oauth.clientSecret,
    },
  });

  const option = { from, to, subject, text: body, inReplyTo };

  return transport.sendMail(option);
}
