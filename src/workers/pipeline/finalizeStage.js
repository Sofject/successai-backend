import { validateStagePayload } from "./payloadValidation.js";
import { routeToDlq } from "./stageHelpers.js";
import { resolveFinalizeTransition } from "../../campaign-v2/finalize-transition.service.js";
import {
  applyFinalizePersistence,
  isPipelineFinalizePersistEnabled,
} from "./pipelineCampaignAdapter.js";
import {
  releaseAccountDailyCapSlot,
  releaseCampaignDailyCapSlot,
} from "../../campaign-v2/account-daily-cap.service.js";
import { releasePipelineEnqueueLease } from "./enqueueLease.service.js";

export async function handleFinalizeJob(job, logger) {
  const payload = job?.data || {};
  try {
    validateStagePayload("finalize", payload);
    const persistEnabled = isPipelineFinalizePersistEnabled();
    const transition = resolveFinalizeTransition(payload);
    const finalizeResult = persistEnabled
      ? await applyFinalizePersistence(payload)
      : {
          status: "applied",
          reasonCode:
            transition?.action === "persist_sent"
              ? payload?.sendResult?.reasonCode || null
              : transition?.reasonCode || payload?.sendResult?.reasonCode || null,
          recordsTouched: 0,
        };

    if (transition?.action !== "persist_sent" && payload?.dailyCap) {
      await Promise.allSettled([
        releaseAccountDailyCapSlot({
          accountId: payload?.dailyCap?.accountId,
          windowKey: payload?.dailyCap?.accountWindowKey,
        }),
        releaseCampaignDailyCapSlot({
          campaignId: payload?.dailyCap?.campaignId,
          windowKey: payload?.dailyCap?.campaignWindowKey,
        }),
      ]);
    }

    logger.info("[Pipeline][finalize] Stage completed", {
      traceId: payload.traceId,
      workspaceId: payload.workspaceId,
      campaignId: payload.campaignId,
      leadId: payload.leadId,
      status: payload?.sendResult?.status || "unknown",
      finalizeStatus: finalizeResult?.status,
      finalizeReasonCode: finalizeResult?.reasonCode || null,
    });

    return {
      status: "applied",
      stage: "finalize",
      traceId: payload.traceId,
      finalizeResult,
    };
  } catch (error) {
    if (error?.retryable) {
      throw error;
    }
    await routeToDlq({ failedStage: "q_finalize", payload, error, attempt: payload?.attempt });
    logger.error("[Pipeline][finalize] Routed to DLQ", {
      traceId: payload?.traceId,
      reasonCode: error?.reasonCode || "policy_blocked",
      message: error?.message,
    });
    return { status: "dlq", stage: "finalize", traceId: payload?.traceId };
  } finally {
    if (payload?.idempotencyKey && payload?.enqueueLeaseToken) {
      const released = await releasePipelineEnqueueLease(
        payload.idempotencyKey,
        payload.enqueueLeaseToken
      );
      if (!released) {
        logger.warn("[Pipeline][finalize] Enqueue lease release skipped", {
          traceId: payload?.traceId,
          idempotencyKey: payload?.idempotencyKey,
        });
      }
    }
  }
}
