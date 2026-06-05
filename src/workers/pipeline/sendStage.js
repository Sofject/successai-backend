import { validateStagePayload } from "./payloadValidation.js";
import { enqueueToStage } from "../pipelineQueue.js";
import { routeToDlq, withStageMeta } from "./stageHelpers.js";
import {
  isPipelineRealSendEnabled,
  isPipelineShadowRealSendAllowed,
  sendViaCampaignV2,
} from "./pipelineCampaignAdapter.js";
import {
  releaseAccountDailyCapSlot,
  releaseCampaignDailyCapSlot,
} from "../../campaign-v2/account-daily-cap.service.js";
import { reconcileFairAccountServedOutcome } from "../../campaign-v2/account-fairness.service.js";

async function revertFairnessReservation(payload = {}) {
  if (!payload?.fairness?.tracked || !payload?.traceId) return;

  try {
    await reconcileFairAccountServedOutcome({
      accountId: payload?.fairness?.accountId || payload?.accountId,
      campaignId: payload?.fairness?.campaignId || payload?.campaignId,
      traceId: payload?.traceId,
      outcome: "revert",
      windowKey: payload?.fairness?.windowKey,
    });
  } catch {
    // best-effort only; finalize path also attempts reconciliation when reachable
  }
}

function buildStubSendResult(payload) {
  return payload.sendResult || {
    status: "sent",
    provider: "pipeline_stub",
    route: "pipeline_stub",
    messageId: null,
    providerThreadId: null,
    providerResponseCode: null,
    errorType: null,
    errorMessage: null,
    reasonCode: null,
    retryable: null,
    transient: null,
    durationMs: 0,
  };
}

export async function handleSendJob(job, logger) {
  const payload = job?.data || {};
  try {
    validateStagePayload("send", payload);

    const realSendEnabled = isPipelineRealSendEnabled();
    const allowShadow = isPipelineShadowRealSendAllowed();
    const shouldRunRealSend =
      realSendEnabled && (!payload?.pipelineShadow || allowShadow);

    const sendResult = shouldRunRealSend
      ? await sendViaCampaignV2(payload)
      : buildStubSendResult(payload);

    if (
      (sendResult?.status === "failed" || sendResult?.status === "deferred") &&
      sendResult?.retryable === true
    ) {
      const attemptsMade = Number(job?.attemptsMade || 0);
      const attemptsAllowed = Number(job?.opts?.attempts || 1);
      const retryExhausted = attemptsMade + 1 >= attemptsAllowed;

      if (sendResult?.reasonCode === "idempotency_claim_rejected") {
        const nextPayload = withStageMeta(
          {
            ...payload,
            sendResult: {
              ...sendResult,
              status: "deferred",
              retryable: false,
              transient: true,
            },
            sendMetrics: payload.sendMetrics || {
              durationMs: sendResult?.durationMs || 0,
              retryCount: attemptsMade + 1,
            },
          },
          "send"
        );

        await enqueueToStage("finalize", nextPayload, "pipeline_finalize");
        logger.warn("[Pipeline][send] Idempotency claim rejection forwarded to finalize", {
          traceId: payload?.traceId,
          campaignId: payload?.campaignId,
          leadId: payload?.leadId,
          accountId: payload?.accountId,
          attemptsMade: attemptsMade + 1,
          attemptsAllowed,
        });
        return { status: "forwarded", stage: "send", traceId: payload.traceId };
      }

      if (
        sendResult?.reasonCode === "account_inflight_busy" &&
        retryExhausted
      ) {
        const nextPayload = withStageMeta(
          {
            ...payload,
            sendResult: {
              ...sendResult,
              status: "failed",
              retryable: false,
              transient: true,
              errorMessage:
                sendResult?.errorMessage || "Account inflight guard retries exhausted",
            },
            sendMetrics: payload.sendMetrics || {
              durationMs: sendResult?.durationMs || 0,
              retryCount: attemptsMade + 1,
            },
          },
          "send"
        );

        await enqueueToStage("finalize", nextPayload, "pipeline_finalize");
        logger.warn("[Pipeline][send] Exhausted account-busy retries forwarded to finalize", {
          traceId: payload?.traceId,
          campaignId: payload?.campaignId,
          leadId: payload?.leadId,
          accountId: payload?.accountId,
          attemptsMade: attemptsMade + 1,
          attemptsAllowed,
        });
        return { status: "forwarded", stage: "send", traceId: payload.traceId };
      }

      if (sendResult?.reasonCode === "mailbox_cooldown_active") {
        const nextPayload = withStageMeta(
          {
            ...payload,
            sendResult: {
              ...sendResult,
              status: "deferred",
              retryable: false,
              transient: true,
            },
            sendMetrics: payload.sendMetrics || {
              durationMs: sendResult?.durationMs || 0,
              retryCount: Number(job?.attemptsMade || 0),
            },
          },
          "send"
        );

        await enqueueToStage("finalize", nextPayload, "pipeline_finalize");
        logger.info("[Pipeline][send] Forwarded mailbox cooldown defer to finalize", {
          traceId: payload?.traceId,
          campaignId: payload?.campaignId,
          leadId: payload?.leadId,
          accountId: payload?.accountId,
          retryAfterMs: sendResult?.retryAfterMs || null,
        });
        return { status: "forwarded", stage: "send", traceId: payload.traceId };
      }

      const retryError = new Error(
        sendResult?.errorMessage || "Retryable send failure"
      );
      retryError.name = sendResult?.errorType || "RetryableSendError";
      retryError.reasonCode = sendResult?.reasonCode || "provider_connection_error";
      retryError.retryable = true;
      retryError.transient = sendResult?.transient !== false;
      retryError.details = { sendResult };
      throw retryError;
    }

    const nextPayload = withStageMeta(
      {
        ...payload,
        sendResult,
        sendMetrics: payload.sendMetrics || {
          durationMs: sendResult?.durationMs || 0,
          retryCount: Number(job?.attemptsMade || 0),
        },
      },
      "send"
    );

    await enqueueToStage("finalize", nextPayload, "pipeline_finalize");
    return { status: "forwarded", stage: "send", traceId: payload.traceId };
  } catch (error) {
    if (error?.retryable) {
      throw error;
    }
    await revertFairnessReservation(payload);
    if (payload?.dailyCap) {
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
    await routeToDlq({ failedStage: "q_send", payload, error, attempt: payload?.attempt });
    logger.error("[Pipeline][send] Routed to DLQ", {
      traceId: payload?.traceId,
      reasonCode: error?.reasonCode || "policy_blocked",
      message: error?.message,
    });
    return { status: "dlq", stage: "send", traceId: payload?.traceId };
  }
}
