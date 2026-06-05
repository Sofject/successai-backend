import nodemailer from "nodemailer";
import CryptoJS from "crypto-js";
import { buildSmtpMailOptions } from "../payload-builder.service.js";

function maybeDecryptSecret(value) {
  if (!value || typeof value !== "string") return value;
  if (!value.startsWith("U2FsdGVkX1")) return value;

  try {
    const decrypted = CryptoJS.AES.decrypt(value, process.env.AES_SECRET).toString(
      CryptoJS.enc.Utf8
    );
    return decrypted || value;
  } catch {
    return value;
  }
}

function buildTransport(account = {}) {
  const smtp = account?.smtp || {};
  const password = maybeDecryptSecret(smtp?.password);
  const accessToken = maybeDecryptSecret(smtp?.accessToken);
  const auth = password
    ? { user: smtp.username, pass: password }
    : { user: smtp.username, accessToken };

  return nodemailer.createTransport({
    host: smtp.host,
    port: smtp.port,
    secure: Number(smtp.port) === 465,
    auth,
  });
}

export async function sendSmtpDirect(account, normalized) {
  const transport = buildTransport(account);
  const info = await transport.sendMail(buildSmtpMailOptions(normalized));

  return {
    messageId: info?.messageId || null,
    providerMessageId: info?.messageId || null,
    providerThreadId: null,
    providerResponseCode: info?.responseCode || null,
  };
}
