import { validateStagePayload } from "./payloadValidation.js";
import { enqueueToStage } from "../pipelineQueue.js";
import { routeToDlq, withStageMeta } from "./stageHelpers.js";
import { PipelineStageError } from "./payloadValidation.js";
import {
  isPrepareTimeoutFallbackEnabled,
  runPrepareOffload,
  shouldOffloadPreparePayload,
} from "./prepareThreadPool.service.js";
import { validatePipelineRecipientEmail } from "./recipientValidation.js";

function interpolateTemplate(input = "", vars = {}) {
  if (!input) return "";
  return String(input)
    .replace(/\[([a-zA-Z][a-zA-Z0-9_]*)\]/g, (_, key) => {
      const value = vars[key];
      return value === undefined || value === null ? "" : String(value);
    })
    .replace(/\{\{\s*([a-zA-Z][a-zA-Z0-9_]*)\s*\}\}/g, (_, key) => {
      const value = vars[key];
      return value === undefined || value === null ? "" : String(value);
    });
}

export async function handlePrepareJob(job, logger) {
  const payload = job?.data || {};
  try {
    validateStagePayload("prepare", payload);
    const recipientCheck = validatePipelineRecipientEmail(payload?.intent?.leadSnapshot?.email);
    if (!recipientCheck.valid) {
      throw new PipelineStageError(recipientCheck.reason || "Recipient email is invalid", {
        reasonCode: "invalid_recipient",
        details: {
          recipient: recipientCheck.email,
          leadId: payload?.leadId || null,
          campaignId: payload?.campaignId || null,
        },
      });
    }
    const start = Date.now();
    let subject;
    let bodyHtml;
    let threadId = null;
    let offloaded = false;
    let offloadSkippedReason = null;
    const offloadInput = {
      intent: {
        subject: payload?.intent?.subject || "",
        bodyHtml: payload?.intent?.bodyHtml || "",
        leadSnapshot: payload?.intent?.leadSnapshot || {},
        campaignSnapshot: payload?.intent?.campaignSnapshot || {},
      },
    };
    const offloadSize = shouldOffloadPreparePayload(offloadInput);
    try {
      if (!offloadSize.allowed) {
        offloadSkippedReason = offloadSize.reason || "offload_not_allowed";
      } else {
        const result = await runPrepareOffload(offloadInput);
        if (result?.offloaded !== false && (result?.subject != null || result?.bodyHtml != null)) {
          subject = result.subject || "";
          bodyHtml = result.bodyHtml || "";
          threadId = result.threadId || null;
          offloaded = true;
        }
      }
    } catch (error) {
      const timedOut = String(error?.message || "").includes("prepare_thread_timeout");
      if (timedOut && !isPrepareTimeoutFallbackEnabled()) {
        throw error;
      }
      offloadSkippedReason = timedOut ? "thread_timeout_fallback" : "thread_error_fallback";
      logger.warn("[Pipeline][prepare] Thread offload failed, falling back inline", {
        traceId: payload?.traceId,
        message: error?.message || String(error),
      });
    }

    if (!offloaded) {
      const leadVars = payload?.intent?.leadSnapshot || {};
      const templateVars = {
        ...leadVars,
        campaignName: payload?.intent?.campaignSnapshot?.name || "",
      };
      subject = interpolateTemplate(payload?.intent?.subject || "", templateVars);
      bodyHtml = interpolateTemplate(payload?.intent?.bodyHtml || "", templateVars);
    }

    const prepared = payload.prepared || {
      subject,
      bodyHtml,
      bodyText: payload.intent?.bodyText || null,
      tracking: {
        open: true,
        click: false,
        unsubscribe: true,
      },
      attachments: [],
      headers: {},
    };

    const nextPayload = withStageMeta(
      {
        ...payload,
        prepared,
        prepareMetrics: {
          durationMs: Date.now() - start,
          threadId,
          offloaded,
          offloadPayloadBytes: offloadSize.bytes,
          offloadPayloadMaxBytes: offloadSize.maxBytes,
          offloadSkippedReason,
        },
      },
      "prepare"
    );

    await enqueueToStage("send", nextPayload, "pipeline_send");
    return { status: "forwarded", stage: "prepare", traceId: payload.traceId };
  } catch (error) {
    if (error?.retryable) {
      throw error;
    }
    await routeToDlq({ failedStage: "q_prepare", payload, error, attempt: payload?.attempt });
    logger.error("[Pipeline][prepare] Routed to DLQ", {
      traceId: payload?.traceId,
      reasonCode: error?.reasonCode || "policy_blocked",
      message: error?.message,
    });
    return { status: "dlq", stage: "prepare", traceId: payload?.traceId };
  }
}
