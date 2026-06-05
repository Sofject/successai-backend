import { validateStagePayload } from "./payloadValidation.js";
import { enqueueToStage } from "../pipelineQueue.js";
import { routeToDlq, withStageMeta } from "./stageHelpers.js";

export async function handleIngestJob(job, logger) {
  const payload = job?.data || {};
  try {
    validateStagePayload("ingest", payload);
    const nextPayload = withStageMeta(payload, "ingest");
    await enqueueToStage("prepare", nextPayload, "pipeline_prepare");
    return { status: "forwarded", stage: "ingest", traceId: payload.traceId };
  } catch (error) {
    if (error?.retryable) {
      throw error;
    }
    await routeToDlq({ failedStage: "q_ingest", payload, error, attempt: payload?.attempt });
    logger.error("[Pipeline][ingest] Routed to DLQ", {
      traceId: payload?.traceId,
      reasonCode: error?.reasonCode || "policy_blocked",
      message: error?.message,
    });
    return { status: "dlq", stage: "ingest", traceId: payload?.traceId };
  }
}
