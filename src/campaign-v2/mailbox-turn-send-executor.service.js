import logger from "../common/utils/logger.js";
import {
  releaseAccountDailyCapSlot,
  releaseCampaignDailyCapSlot,
  reserveAccountDailyCapSlot,
  reserveCampaignDailyCapSlot,
} from "./account-daily-cap.service.js";
import { consumeSendRateQuota } from "./send-rate-governor.service.js";
import { enqueueToStage, isPipelineV2Enabled } from "../workers/pipelineQueue.js";
import {
  acquirePipelineEnqueueLease,
  createPipelineEnqueueLeaseToken,
  isPipelineEnqueueLeaseEnabled,
  releasePipelineEnqueueLease,
} from "../workers/pipeline/enqueueLease.service.js";
import {
  buildLeadStepSendKeyFromPayload,
  findExistingLeadStepSend,
  isLeadStepSendGuardEnabled,
} from "./lead-step-send-guard.service.js";

async function releaseCapReservations(dailyCap = {}) {
  const results = await Promise.allSettled([
    releaseAccountDailyCapSlot({
      accountId: dailyCap.accountId,
      windowKey: dailyCap.accountWindowKey,
    }),
    releaseCampaignDailyCapSlot({
      campaignId: dailyCap.campaignId,
      windowKey: dailyCap.campaignWindowKey,
    }),
  ]);
  const failureCount = results.filter((result) => {
    if (result.status === "rejected") return true;
    return result.value?.released === false;
  }).length;

  return {
    failureCount,
    results,
  };
}

async function releaseEnqueueLease({ idempotencyKey, leaseToken }) {
  if (!idempotencyKey || !leaseToken) return { released: true };
  const released = await releasePipelineEnqueueLease(idempotencyKey, leaseToken);
  return { released };
}

export async function executeMailboxTurnSend({
  pipelinePayload,
  provider = "unknown",
} = {}) {
  const startedAt = Date.now();
  if (!pipelinePayload?.idempotencyKey || !pipelinePayload?.traceId) {
    return {
      enqueued: false,
      reason: "invalid_pipeline_payload",
      durationMs: Date.now() - startedAt,
    };
  }
  if (!isPipelineV2Enabled()) {
    return {
      enqueued: false,
      reason: "pipeline_v2_disabled",
      durationMs: Date.now() - startedAt,
    };
  }

  const sendPayload = {
    ...pipelinePayload,
    pipelineShadow: false,
    mailboxDueScheduler: true,
  };
  const dailyCap = sendPayload.dailyCap || {};
  const leadStepGuardEnabled = isLeadStepSendGuardEnabled();
  const leadStepSendKey = leadStepGuardEnabled
    ? buildLeadStepSendKeyFromPayload(sendPayload)
    : null;

  if (leadStepGuardEnabled) {
    if (!leadStepSendKey) {
      return {
        enqueued: false,
        reason: "missing_lead_step_guard_key",
        scope: "lead_step_guard",
        durationMs: Date.now() - startedAt,
      };
    }

    const existingLeadStepSend = await findExistingLeadStepSend(sendPayload);
    if (existingLeadStepSend) {
      logger.warn("[MailboxDueScheduler] Send blocked by existing lead-step send", {
        traceId: sendPayload.traceId,
        campaignId: sendPayload.campaignId,
        leadId: sendPayload.leadId,
        sequenceId: sendPayload.sequenceId,
        sequenceStep: sendPayload.sequenceStep,
        accountId: sendPayload.accountId,
        existingCampaignEmailId: existingLeadStepSend?._id || null,
        existingMessageId: existingLeadStepSend?.message_id || null,
      });
      return {
        enqueued: false,
        reason: "lead_step_already_sent",
        scope: "lead_step_guard",
        existingCampaignEmailId: existingLeadStepSend?._id
          ? String(existingLeadStepSend._id)
          : null,
        durationMs: Date.now() - startedAt,
      };
    }
  }

  const campaignCapReservation = await reserveCampaignDailyCapSlot({
    campaignId: dailyCap.campaignId,
    windowKey: dailyCap.campaignWindowKey,
    dailyLimit: dailyCap.campaignDailyLimit,
    baselineCount: dailyCap.campaignBaselineCount,
  });
  if (!campaignCapReservation?.allowed) {
    return {
      enqueued: false,
      reason: "campaign_daily_cap_reached",
      scope: "campaign",
      durationMs: Date.now() - startedAt,
    };
  }

  const accountCapReservation = await reserveAccountDailyCapSlot({
    accountId: dailyCap.accountId,
    windowKey: dailyCap.accountWindowKey,
    dailyLimit: dailyCap.accountDailyLimit,
    baselineCount: dailyCap.accountBaselineCount,
  });
  if (!accountCapReservation?.allowed) {
    const releaseResult = await releaseCampaignDailyCapSlot({
      campaignId: dailyCap.campaignId,
      windowKey: dailyCap.campaignWindowKey,
    });
    return {
      enqueued: false,
      reason: "account_daily_cap_reached",
      scope: "account",
      releaseFailureCount: releaseResult?.released === false ? 1 : 0,
      durationMs: Date.now() - startedAt,
    };
  }

  const leaseEnabled = isPipelineEnqueueLeaseEnabled();
  let leaseToken = null;
  if (leaseEnabled) {
    leaseToken = createPipelineEnqueueLeaseToken();
    const lease = await acquirePipelineEnqueueLease(sendPayload.idempotencyKey, leaseToken);
    if (!lease?.acquired) {
      const releaseResult = await releaseCapReservations(dailyCap);
      return {
        enqueued: false,
        reason: "pipeline_enqueue_lease_busy",
        traceId: sendPayload.traceId,
        idempotencyKey: sendPayload.idempotencyKey,
        lockTtlMs: lease?.ttlMs ?? null,
        releaseFailureCount: releaseResult.failureCount,
        durationMs: Date.now() - startedAt,
      };
    }
    sendPayload.enqueueLeaseToken = leaseToken;
  }

  const quotaDecision = await consumeSendRateQuota({
    provider,
    workspaceId: sendPayload.workspaceId,
    accountId: sendPayload.accountId,
    activeProviders: [provider],
  });
  if (!quotaDecision?.allowed) {
    const releaseResult = await releaseCapReservations(dailyCap);
    let leaseReleaseFailureCount = 0;
    if (leaseEnabled && leaseToken) {
      const leaseRelease = await releaseEnqueueLease({
        idempotencyKey: sendPayload.idempotencyKey,
        leaseToken,
      });
      leaseReleaseFailureCount = leaseRelease.released ? 0 : 1;
    }
    return {
      enqueued: false,
      reason: quotaDecision?.reason || "rate_limited",
      scope: quotaDecision?.scope || "unknown",
      retryAfterMs: quotaDecision?.retryAfterMs || 0,
      releaseFailureCount: releaseResult.failureCount + leaseReleaseFailureCount,
      durationMs: Date.now() - startedAt,
    };
  }

  try {
    await enqueueToStage("ingest", sendPayload, "pipeline_ingest_mailbox_due");

    return {
      enqueued: true,
      reason: "mailbox_due_send_enqueued",
      traceId: sendPayload.traceId,
      idempotencyKey: sendPayload.idempotencyKey,
      releaseFailureCount: 0,
      durationMs: Date.now() - startedAt,
    };
  } catch (error) {
    const releaseResult = await releaseCapReservations(dailyCap);
    let leaseReleaseFailureCount = 0;
    if (leaseEnabled && leaseToken) {
      const leaseRelease = await releaseEnqueueLease({
        idempotencyKey: sendPayload.idempotencyKey,
        leaseToken,
      });
      leaseReleaseFailureCount = leaseRelease.released ? 0 : 1;
    }
    logger.error("[MailboxDueScheduler] Failed to enqueue mailbox turn send", {
      traceId: sendPayload.traceId,
      campaignId: sendPayload.campaignId,
      leadId: sendPayload.leadId,
      accountId: sendPayload.accountId,
      releaseFailureCount: releaseResult.failureCount + leaseReleaseFailureCount,
      error: error?.message || error,
    });
    error.mailboxDueReleaseFailureCount =
      releaseResult.failureCount + leaseReleaseFailureCount;
    throw error;
  }
}
