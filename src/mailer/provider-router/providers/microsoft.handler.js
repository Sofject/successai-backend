import * as azureService from "../../../common/services/azure.service.js";
import { buildGraphPayload } from "../payload-builder.service.js";

export async function sendMicrosoft(account, normalized) {
  const result = await azureService.sendMailViaGraphAPI(
    account,
    buildGraphPayload(normalized)
  );

  return {
    messageId: result?.messageId || null,
    providerMessageId: result?.messageId || null,
    providerThreadId: result?.threadId || null,
    providerGraphMessageId: result?.graphMessageId || null,
    providerResponseCode: result?.response || 202,
  };
}
