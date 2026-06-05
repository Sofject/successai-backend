import axios from "axios";
import nodemailer from "nodemailer";
import { google } from "googleapis";
import * as googleService from "../../../common/services/google.service.js";
import { buildLambdaRequestPayload } from "../payload-builder.service.js";

const LAMBDA_URLS = [
  process.env.V2_LAMBDA_URL_US_EAST_1,
  process.env.V2_LAMBDA_URL_US_WEST_2,
  process.env.V2_LAMBDA_URL_EU_WEST_1,
  process.env.V2_LAMBDA_URL_AP_SOUTHEAST_1,
  process.env.V2_LAMBDA_EMAIL_SENDER_URL,
].filter(Boolean);

const LAMBDA_API_KEY = process.env.V2_LAMBDA_API_KEY;
let currentLambdaUrlIndex = 0;

function getNextLambdaUrl() {
  if (LAMBDA_URLS.length === 0) {
    throw new Error("No Lambda URLs configured for shared sender");
  }

  const url = LAMBDA_URLS[currentLambdaUrlIndex];
  currentLambdaUrlIndex = (currentLambdaUrlIndex + 1) % LAMBDA_URLS.length;
  return url;
}

export async function sendViaLambda(account, normalized) {
  const payload = await buildLambdaRequestPayload(account, normalized);
  const response = await axios.request({
    method: "post",
    url: getNextLambdaUrl(),
    headers: {
      "Content-Type": "application/json",
      ...(LAMBDA_API_KEY ? { "X-API-Key": LAMBDA_API_KEY } : {}),
    },
    data: payload,
    timeout: 30000,
  });

  return {
    messageId: response?.data?.messageId || null,
    providerMessageId: response?.data?.messageId || null,
    providerThreadId: response?.data?.threadId || null,
    providerResponseCode: response?.status || null,
  };
}

export async function sendGoogle(account, normalized) {
  const { accessToken } = await googleService.getTokenByRefreshToken(account?.googleRefreshToken);
  const messageId = normalized?.messageId || `<${Date.now()}.${Math.random().toString(36).slice(2)}@success.ai>`;
  const transport = nodemailer.createTransport({
    streamTransport: true,
    buffer: true,
  });

  const info = await transport.sendMail({
    from: normalized?.from,
    to: normalized?.to,
    subject: normalized?.subject,
    html: normalized?.html || normalized?.text || "",
    text: normalized?.text || "",
    attachments: normalized?.attachments || [],
    cc: normalized?.cc || undefined,
    bcc: normalized?.bcc || undefined,
    replyTo: normalized?.replyTo?.address || undefined,
    inReplyTo: normalized?.inReplyTo || undefined,
    messageId,
    headers:
      normalized?.inReplyTo || normalized?.references || normalized?.listUnsubscribe
        ? {
            ...(normalized?.inReplyTo ? { "In-Reply-To": normalized.inReplyTo } : {}),
            ...(normalized?.references ? { References: normalized.references } : {}),
            ...(normalized?.listUnsubscribe ? { "List-Unsubscribe": normalized.listUnsubscribe } : {}),
          }
        : undefined,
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
    refresh_token: account?.googleRefreshToken,
  });

  const gmail = google.gmail({ version: "v1", auth: oauth2Client });
  const result = await gmail.users.messages.send({
    userId: "me",
    requestBody: { raw },
  });

  return {
    messageId,
    providerMessageId: result?.data?.id || messageId,
    providerThreadId: result?.data?.threadId || null,
    providerResponseCode: result?.status || null,
  };
}
