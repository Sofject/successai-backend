import { validateStagePayload } from "./payloadValidation.js";

export async function handleDlqJob(job, logger) {
  const payload = job?.data || {};
  try {
    validateStagePayload("dlq", payload);
  } catch (error) {
    logger.error("[Pipeline][dlq] Invalid DLQ payload", {
      traceId: payload?.traceId,
      message: error?.message,
    });
  }

  logger.warn("[Pipeline][dlq] Captured failed job", {
    traceId: payload?.traceId,
    failedStage: payload?.failedStage,
    reasonCode: payload?.reasonCode,
    attempt: payload?.attempt,
    replayEligible: payload?.replayEligible,
  });

  return { status: "recorded", stage: "dlq", traceId: payload?.traceId };
}
