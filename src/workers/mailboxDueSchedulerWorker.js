import logger from "../common/utils/logger.js";
import {
  claimDueMailboxes,
  getMailboxDueSchedulerConfig,
  isMailboxDueSchedulerSendAllowedForWorkspace,
  isMailboxDueSchedulerSendEnabled,
  recordMailboxDueTurnResult,
  releaseMailboxDueLease,
} from "../campaign-v2/mailbox-due-scheduler.service.js";
import {
  planMailboxTurn,
  recordShadowMailboxCampaignServed,
} from "../campaign-v2/mailbox-turn-selector.service.js";
import {
  recordMailboxDueClaim,
  recordMailboxDueSendResult,
  recordMailboxDueTurn,
} from "../campaign-v2/ops-metrics.service.js";
import { executeMailboxTurnSend } from "../campaign-v2/mailbox-turn-send-executor.service.js";
import { getMailboxDueSendSafety } from "../campaign-v2/mailbox-due-send-safety.service.js";

function wait(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

class MailboxDueSchedulerRuntime {
  constructor() {
    this.config = getMailboxDueSchedulerConfig();
    this.running = false;
    this.closed = false;
    this.loopPromise = null;
  }

  start() {
    if (!this.config.active) {
      logger.info("[MailboxDueScheduler] Worker disabled", this.config);
      return this;
    }

    this.running = true;
    this.loopPromise = this.runLoop();
    logger.info("[MailboxDueScheduler] Worker started", this.config);
    return this;
  }

  async close() {
    this.closed = true;
    this.running = false;
    if (this.loopPromise) {
      await Promise.race([this.loopPromise, wait(5000)]);
    }
  }

  async runLoop() {
    while (!this.closed) {
      try {
        await this.processDueBatch();
      } catch (error) {
        logger.error("[MailboxDueScheduler] Batch failed", {
          error: error?.message || error,
        });
      }
      await wait(this.config.pollIntervalMs);
    }
  }

  async processDueBatch() {
    const claim = await claimDueMailboxes({
      batchSize: this.config.batchSize,
      leaseTtlMs: this.config.leaseTtlMs,
    });
    const mailboxIds = claim.mailboxIds || [];
    recordMailboxDueClaim({
      claimed: mailboxIds.length,
      batchSize: this.config.batchSize,
    });

    if (!mailboxIds.length) return;

    for (const mailboxId of mailboxIds) {
      await this.processMailboxTurn(mailboxId, claim.token);
    }
  }

  async processMailboxTurn(mailboxId, token) {
    let plan = null;
    try {
      plan = await planMailboxTurn({ mailboxId });
      recordMailboxDueTurn({
        action: plan?.action || "skipped",
        reason: plan?.reason || "unknown",
        workspaceId: plan?.workspaceId || "unknown",
        mailboxId: plan?.mailboxId || String(mailboxId),
        provider: plan?.provider || "unknown",
        selectedCampaignId: plan?.selectedCampaignId || "unknown",
        candidateSelected: Boolean(plan?.candidateSelected),
        candidateScanCount: plan?.candidateScanCount || 0,
        candidateDurationMs: plan?.candidateDurationMs || 0,
        candidateReasonCounts: plan?.candidateReasonCounts || {},
        dispatchPayloadReady: Boolean(plan?.dispatchPayloadReady),
        dispatchPayloadReason: plan?.dispatchPayloadReason || "unknown",
        dispatchPayloadDurationMs: plan?.dispatchPayloadDurationMs || 0,
        dispatchQuotaBaselineMode: plan?.dispatchQuotaBaselineMode || "unknown",
        dispatchCampaignBaselineCount: plan?.dispatchCampaignBaselineCount || 0,
        dispatchAccountBaselineCount: plan?.dispatchAccountBaselineCount || 0,
        reservationReady: Boolean(plan?.reservationReady),
        reservationReason: plan?.reservationReason || "unknown",
        reservationDurationMs: plan?.reservationDurationMs || 0,
        reservationDuplicateFound: Boolean(plan?.reservationDuplicateFound),
        reservationAccountCapRemaining: plan?.reservationAccountCapRemaining || 0,
        reservationCampaignCapRemaining: plan?.reservationCampaignCapRemaining || 0,
        reservationInflightActive: plan?.reservationInflightActive || 0,
        reservationInflightMax: plan?.reservationInflightMax || 0,
        candidateCount: plan?.candidateCount || 0,
        eligibleCandidateCount: plan?.eligibleCandidateCount || 0,
        readyLeadCount: plan?.readyLeadCount || 0,
        durationMs: plan?.durationMs || 0,
      });

      const readyForSend =
        plan?.candidateSelected &&
        plan?.dispatchPayloadReady &&
        plan?.reservationReady &&
        plan?.selectedCampaignId;
      let sendResult = null;
      const sendEnabled = isMailboxDueSchedulerSendEnabled();
      const sendAllowed = isMailboxDueSchedulerSendAllowedForWorkspace(plan?.workspaceId);
      if (sendEnabled && readyForSend && sendAllowed) {
        const safety = await getMailboxDueSendSafety(plan);
        if (!safety.allowed) {
          sendResult = {
            enqueued: false,
            reason: safety.reason || "mailbox_due_send_safety_blocked",
            scope: safety.scope || "mailbox_safety",
            retryAfterMs: safety.retryAfterMs || 0,
            durationMs: 0,
          };
          logger.warn("[MailboxDueScheduler] Send blocked by final mailbox safety check", {
            mailboxId: String(mailboxId),
            workspaceId: plan?.workspaceId || null,
            campaignId: plan?.selectedCampaignId || null,
            reason: sendResult.reason,
            route: safety.route || null,
            readinessBlockers: safety.readiness?.blockerCodes || [],
          });
        } else {
          sendResult = await executeMailboxTurnSend({
            pipelinePayload: plan?.pipelinePayload,
            provider: safety.provider || plan?.provider || "unknown",
          });
          logger.info("[MailboxDueScheduler] Mailbox turn send result", {
            mailboxId: String(mailboxId),
            campaignId: plan?.selectedCampaignId || null,
            leadId: plan?.selectedLeadId || null,
            enqueued: Boolean(sendResult?.enqueued),
            reason: sendResult?.reason || "unknown",
            traceId: sendResult?.traceId || null,
          });
        }
      } else if (sendEnabled && readyForSend && !sendAllowed) {
        sendResult = {
          enqueued: false,
          reason: "send_workspace_not_allowlisted",
          scope: "workspace",
          durationMs: 0,
        };
        logger.warn("[MailboxDueScheduler] Send mode blocked by workspace allowlist", {
          mailboxId: String(mailboxId),
          workspaceId: plan?.workspaceId || null,
          campaignId: plan?.selectedCampaignId || null,
        });
      }

      if (sendEnabled && readyForSend) {
        recordMailboxDueSendResult({
          enqueued: Boolean(sendResult?.enqueued),
          reason: sendResult?.reason || "unknown",
          scope: sendResult?.scope || "none",
          workspaceId: plan?.workspaceId || "unknown",
          mailboxId: plan?.mailboxId || String(mailboxId),
          campaignId: plan?.selectedCampaignId || "unknown",
          provider: plan?.provider || "unknown",
          sendEnabled,
          sendAllowed,
          retryAfterMs: sendResult?.retryAfterMs || 0,
          durationMs: sendResult?.durationMs || 0,
          releaseFailureCount: sendResult?.releaseFailureCount || 0,
        });
      }

      if (
        readyForSend &&
        (!sendEnabled || sendResult?.enqueued)
      ) {
        await recordShadowMailboxCampaignServed({
          mailboxId,
          campaignId: plan.selectedCampaignId,
        });
      }

      await recordMailboxDueTurnResult({
        mailboxId,
        selectedCampaignId: plan?.selectedCampaignId || null,
        action: plan?.action || "skipped",
        reason:
          sendEnabled && sendResult
            ? sendResult.reason || "mailbox_due_send_not_enqueued"
            : plan?.reason || "unknown",
        delayMs:
          sendEnabled && sendResult?.retryAfterMs
            ? sendResult.retryAfterMs
            : plan?.delayMs || 3 * 60 * 1000,
      });
    } catch (error) {
      logger.error("[MailboxDueScheduler] Mailbox turn failed", {
        mailboxId: String(mailboxId),
        releaseFailureCount: error?.mailboxDueReleaseFailureCount || 0,
        error: error?.message || error,
      });
      if (error?.mailboxDueReleaseFailureCount > 0) {
        recordMailboxDueSendResult({
          enqueued: false,
          reason: "mailbox_due_send_exception",
          scope: "exception",
          mailboxId: String(mailboxId),
          releaseFailureCount: error.mailboxDueReleaseFailureCount,
        });
      }
      await recordMailboxDueTurnResult({
        mailboxId,
        action: "failed",
        reason: "turn_error",
        delayMs: 60 * 1000,
      });
    } finally {
      await releaseMailboxDueLease(mailboxId, token);
    }
  }
}

export const mailboxDueSchedulerRuntime = new MailboxDueSchedulerRuntime().start();
