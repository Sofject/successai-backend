import crypto from "crypto";
import HttpErrors from "http-errors";

const INBOXKIT_SIGNATURE_HEADER = "x-inboxkit-signature";
const INBOXKIT_SIGNATURE_PREFIX = "sha256=";
const SHA256_HEX_LENGTH = 64;

function getSingleHeaderValue(header) {
  if (Array.isArray(header)) {
    return header[0];
  }

  return header;
}

function getRawBodyString(rawBody) {
  if (Buffer.isBuffer(rawBody)) {
    return rawBody.toString("utf8");
  }

  if (typeof rawBody === "string") {
    return rawBody;
  }

  throw new HttpErrors.BadRequest("Webhook payload must be sent as raw JSON");
}

export function verifyInboxKitWebhookSignature({ headers, rawBody, secret }) {
  if (!secret) {
    throw new HttpErrors.InternalServerError("InboxKit webhook secret is not configured");
  }

  const signature = getSingleHeaderValue(headers?.[INBOXKIT_SIGNATURE_HEADER]);

  if (!signature) {
    throw new HttpErrors.Unauthorized("Missing InboxKit signature header");
  }

  if (!signature.startsWith(INBOXKIT_SIGNATURE_PREFIX)) {
    throw new HttpErrors.Unauthorized("Invalid InboxKit signature format");
  }

  const normalizedSignature = signature.slice(INBOXKIT_SIGNATURE_PREFIX.length).toLowerCase();

  if (
    !/^[a-f0-9]+$/.test(normalizedSignature) ||
    normalizedSignature.length !== SHA256_HEX_LENGTH
  ) {
    throw new HttpErrors.Unauthorized("Invalid InboxKit signature format");
  }

  const expectedSignature = crypto
    .createHash("sha256")
    .update(secret)
    .digest("hex");

  const providedSignatureBuffer = Buffer.from(normalizedSignature, "hex");
  const expectedSignatureBuffer = Buffer.from(expectedSignature, "hex");

  if (
    providedSignatureBuffer.length !== expectedSignatureBuffer.length ||
    !crypto.timingSafeEqual(providedSignatureBuffer, expectedSignatureBuffer)
  ) {
    throw new HttpErrors.Unauthorized("Invalid InboxKit signature");
  }

  return getRawBodyString(rawBody);
}

export function parseInboxKitWebhookPayload(rawBody) {
  const rawBodyString = getRawBodyString(rawBody);

  try {
    return JSON.parse(rawBodyString);
  } catch (error) {
    throw new HttpErrors.BadRequest("Invalid InboxKit webhook payload");
  }
}
