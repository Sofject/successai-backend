import axios from 'axios';
import jwt from 'jsonwebtoken';
import nodemailer from 'nodemailer';
import * as utils from '../utils/utils.js'
import logger from '../utils/logger.js';

const GOOGLE_TOKEN_CACHE = new Map();
const GOOGLE_TOKEN_TTL_MS = parseInt(process.env.GOOGLE_OAUTH_TOKEN_CACHE_TTL_MS || '3300000', 10); // 55 min default
const GOOGLE_OAUTH_CONNECT_DEBUG = process.env.GOOGLE_OAUTH_CONNECT_DEBUG === 'true';
const GOOGLE_OAUTH_CONFIGS = [
  {
    name: 'legacy',
    clientId: process.env.GOOGLE_OAUTH_CLIENT_ID,
    clientSecret: process.env.GOOGLE_OAUTH_CLIENT_SECRET,
    redirectUri: process.env.GOOGLE_OAUTH_REDIRECT_URI,
  },
  {
    name: 'v2',
    clientId: process.env.V2_GOOGLE_OAUTH_CLIENT_ID,
    clientSecret: process.env.V2_GOOGLE_OAUTH_CLIENT_SECRET,
    redirectUri: process.env.V2_REDIRECT_URI,
  },
].filter((config) => config.clientId && config.clientSecret);

function getGoogleOauthConfigs() {
  return GOOGLE_OAUTH_CONFIGS;
}

function getFallbackGoogleOauthConfig() {
  return GOOGLE_OAUTH_CONFIGS[0] || {
    name: 'missing',
    clientId: undefined,
    clientSecret: undefined,
    redirectUri: undefined,
  };
}

function getCachedGoogleToken(refreshToken) {
  const cached = GOOGLE_TOKEN_CACHE.get(refreshToken);
  if (!cached) return null;
  if (cached.expiresAt <= Date.now()) {
    GOOGLE_TOKEN_CACHE.delete(refreshToken);
    return null;
  }
  return cached.accessToken;
}

function setCachedGoogleToken(refreshToken, accessToken, expiresInSec) {
  const ttlMs = Number.isFinite(expiresInSec) && expiresInSec > 0
    ? Math.min(expiresInSec * 1000 - 10000, GOOGLE_TOKEN_TTL_MS)
    : GOOGLE_TOKEN_TTL_MS;
  GOOGLE_TOKEN_CACHE.set(refreshToken, {
    accessToken,
    expiresAt: Date.now() + Math.max(0, ttlMs),
  });
}

export async function getTokenByCode(code, { redirectUri: overrideRedirectUri } = {}) {
  const url = process.env.GMAIL_OAUTH_AUTHORIZATION_URL;
  const config = (overrideRedirectUri && GOOGLE_OAUTH_CONFIGS.find((c) => c.redirectUri === overrideRedirectUri))
    || getFallbackGoogleOauthConfig();
  const redirectUri = overrideRedirectUri || config.redirectUri;
  const data = new URLSearchParams({
    code,
    client_id: config.clientId,
    client_secret: config.clientSecret,
    redirect_uri: redirectUri,
    grant_type: 'authorization_code',
  });
  const headers = { 'Content-Type': 'application/x-www-form-urlencoded' };

  let response;
  try {
    ({ data: response } = await axios.post(url, data, { headers }));
  } catch (error) {
    if (GOOGLE_OAUTH_CONNECT_DEBUG) {
      logger.error('[Google OAuth Connect Debug] token-exchange-failed', {
        status: error?.response?.status,
        responseData: error?.response?.data,
        codeLength: code?.length,
        redirectUri,
        tokenUrl: url,
      });
    }
    throw error;
  }

  const decodedIdToken = jwt.decode(response?.id_token);
  if (GOOGLE_OAUTH_CONNECT_DEBUG) {
    logger.info('[Google OAuth Connect Debug] token-exchange-success', {
      email: decodedIdToken?.email,
      hasAccessToken: Boolean(response?.access_token),
      hasRefreshToken: Boolean(response?.refresh_token),
      hasIdToken: Boolean(response?.id_token),
    });
  }

  return {
    name: decodedIdToken?.name,
    email: decodedIdToken?.email,
    accessToken: response.access_token,
    refreshToken: response.refresh_token,
  };
}

export async function getTokenByRefreshToken(token) {
  const cachedToken = getCachedGoogleToken(token);
  if (cachedToken) {
    return {
      accessToken: cachedToken,
      oauthConfig: getFallbackGoogleOauthConfig(),
    };
  }

  const url = process.env.GMAIL_OAUTH_AUTHORIZATION_URL;
  if (!url) throw new Error('GMAIL_OAUTH_AUTHORIZATION_URL env var is not set');

  const configs = getGoogleOauthConfigs();
  if (configs.length === 0) throw new Error('No Google OAuth credentials configured (GOOGLE_OAUTH_CLIENT_ID / V2_GOOGLE_OAUTH_CLIENT_ID are missing)');

  const headers = { 'Content-Type': 'application/x-www-form-urlencoded' };
  let lastError;

  for (const config of configs) {
    const data = new URLSearchParams({
      client_id: config.clientId,
      client_secret: config.clientSecret,
      refresh_token: token,
      grant_type: 'refresh_token',
    });

    try {
      const { data: response } = await axios.post(url, data, { headers });
      setCachedGoogleToken(token, response.access_token, response.expires_in);
      return { accessToken: response.access_token, oauthConfig: config };
    } catch (error) {
      lastError = error;
    }
  }

  throw lastError;
}

export async function sendMail(
  from,
  to,
  refreshToken,
  { subject, body, inReplyTo }
) {
  const { accessToken, oauthConfig } = await getTokenByRefreshToken(refreshToken);
  const user = await utils.extractEmailsFromString(from)
  const resolvedConfig = oauthConfig || getFallbackGoogleOauthConfig();
  const transport = nodemailer.createTransport({
    service: 'gmail',
    auth: {
      type: 'OAuth2',
      user: user[0],
      accessToken,
      refreshToken,
      clientId: resolvedConfig.clientId,
      clientSecret: resolvedConfig.clientSecret,
    },
  });

  const option = { from, to, subject, text: body, inReplyTo};

  return transport.sendMail(option);
}

export async function watchSpreadsheet({ spreadsheetId, refreshToken, webhookAddress }) {
  const { accessToken } = await getTokenByRefreshToken(refreshToken);

  const channelId = `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;

  const url = `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(spreadsheetId)}/watch`;
  const body = {
    id: channelId,
    type: 'web_hook',
    address: webhookAddress
  };

  const { data } = await axios.post(url, body, {
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json'
    }
  });

  const expiration = data.expiration ? new Date(Number(data.expiration)) : null;

  return {
    channelId: data.id || channelId,
    resourceId: data.resourceId,
    expiration
  };
}

export async function stopSpreadsheetWatch({ channelId, resourceId, refreshToken }) {
  if (!channelId || !resourceId) return { stopped: false };

  const { accessToken } = await getTokenByRefreshToken(refreshToken);
  const url = 'https://www.googleapis.com/drive/v3/channels/stop';

  await axios.post(
    url,
    {
      id: channelId,
      resourceId
    },
    {
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json'
      }
    }
  );

  return { stopped: true };
}

export async function getSpreadsheetValues({ spreadsheetId, range, refreshToken }) {
  const { accessToken } = await getTokenByRefreshToken(refreshToken);

  const encodedRange = encodeURIComponent(range || 'A1:ZZ');
  const url = `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(
    spreadsheetId
  )}/values/${encodedRange}`;

  const { data } = await axios.get(url, {
    headers: {
      Authorization: `Bearer ${accessToken}`
    }
  });

  return data.values || [];
}

export async function getSpreadsheetValuesApiKey({ spreadsheetId, range, apiKey }) {
  const encodedRange = encodeURIComponent(range || 'A1:ZZ');
  const url = `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(
    spreadsheetId
  )}/values/${encodedRange}`;

  const { data } = await axios.get(url, {
    params: {
      key: apiKey
    }
  });

  return data.values || [];
}
