import crypto from "crypto";
import { emailEngineWebhookSecretKey } from "../../common/config.js";

function signaturesMatch(signature, expectedSignature) {
  const signatureBuffer = Buffer.from(signature);
  const expectedBuffer = Buffer.from(expectedSignature);

  if (signatureBuffer.length !== expectedBuffer.length) {
    return false;
  }

  return crypto.timingSafeEqual(signatureBuffer, expectedBuffer);
}

export function validateEmailEngineWebhook(req, res, next) {
  const signature = req.headers["x-ee-wh-signature"];

  if (!emailEngineWebhookSecretKey) {
    return res.status(500).json({
      success: false,
      message: "Email engine webhook secret is not configured",
    });
  }

  if (!signature) {
    return res.status(401).json({
      success: false,
      message: "Missing webhook signature",
    });
  }

  const payload = JSON.stringify(req.body ?? {});
  const expectedSignature = crypto
    .createHmac("sha256", emailEngineWebhookSecretKey)
    .update(payload)
    .digest("base64url");

  if (!signaturesMatch(signature, expectedSignature)) {
    return res.status(401).json({
      success: false,
      message: "Invalid webhook signature",
    });
  }

  next();
}
