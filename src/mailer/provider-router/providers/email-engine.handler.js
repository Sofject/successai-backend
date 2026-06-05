import { sendEmailEngineMail } from "../../../common/utils/emailEngineMail.js";
import { buildEmailEnginePayload } from "../payload-builder.service.js";

export async function sendViaEmailEngine(account, normalized) {
  if (!account?.emailEngineAccountId) {
    const error = new Error("Email Engine route selected but emailEngineAccountId is missing");
    error.name = "AccountNotFound";
    throw error;
  }

  const result = await sendEmailEngineMail(
    account.emailEngineAccountId,
    buildEmailEnginePayload(normalized)
  );

  return {
    messageId: result?.messageId || null,
    providerMessageId: result?.messageId || null,
    providerThreadId: null,
    providerResponseCode: result?.statusCode || null,
    raw: result,
  };
}
