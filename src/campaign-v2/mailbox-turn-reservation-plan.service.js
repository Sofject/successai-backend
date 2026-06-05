import CampaignEmail from "../campaigns/models/campaign-email.model.js";
import QueueCampaign from "../campaigns/models/queue-campagin.model.js";
import { getAccountInflightSnapshot as readAccountInflightSnapshot } from "./account-inflight-guard.service.js";
import {
  getAccountDailyCapSlotSnapshot,
  getCampaignDailyCapSlotSnapshot,
} from "./account-daily-cap.service.js";

function toIdString(value) {
  if (!value) return null;
  if (typeof value === "string") return value;
  if (typeof value === "object") {
    const objectId = value._id || (typeof value.id === "string" ? value.id : null);
    if (objectId) return String(objectId);
  }
  return value?.toString?.() || null;
}

function buildStepDuplicateFilter({
  traceId,
  idempotencyKey,
  campaignId,
  leadId,
  sequenceStep,
}) {
  const clauses = [];
  if (idempotencyKey) clauses.push({ idempotency_key: idempotencyKey });
  if (traceId) clauses.push({ unique_id: traceId });
  if (campaignId && leadId && sequenceStep) {
    clauses.push({
      campaign_id: campaignId,
      lead_id: leadId,
      sequence_step: Number(sequenceStep),
    });
  }
  return clauses.length ? { $or: clauses } : null;
}

async function getDuplicateEvidence({ dispatchPayload }) {
  const summary = dispatchPayload?.scheduledEmailSummary || {};
  const filter = buildStepDuplicateFilter({
    traceId: dispatchPayload?.traceId,
    idempotencyKey: dispatchPayload?.idempotencyKey,
    campaignId: summary.campaignId,
    leadId: summary.leadId,
    sequenceStep: summary.sequenceStep,
  });

  if (!filter) {
    return {
      duplicate: false,
      reason: "missing_duplicate_filter_input",
      campaignEmailId: null,
      queueCampaignId: null,
    };
  }

  const queueFilter = { ...filter };
  if (queueFilter.$or) {
    queueFilter.$or = queueFilter.$or.filter((clause) => !clause.idempotency_key);
  }

  const [campaignEmail, queueCampaign] = await Promise.all([
    CampaignEmail.findOne(filter, {
      _id: 1,
      unique_id: 1,
      idempotency_key: 1,
      campaign_id: 1,
      lead_id: 1,
      sequence_step: 1,
      createdAt: 1,
    }).lean(),
    queueFilter.$or?.length
      ? QueueCampaign.findOne(queueFilter, {
          _id: 1,
          unique_id: 1,
          campaign_id: 1,
          lead_id: 1,
          sequence_step: 1,
          createdAt: 1,
        }).lean()
      : Promise.resolve(null),
  ]);

  return {
    duplicate: Boolean(campaignEmail || queueCampaign),
    reason: campaignEmail
      ? "campaign_email_duplicate_found"
      : queueCampaign
        ? "queue_campaign_duplicate_found"
        : "no_duplicate_found",
    campaignEmailId: toIdString(campaignEmail?._id),
    queueCampaignId: toIdString(queueCampaign?._id),
  };
}

async function getCapSnapshots(dailyCap = {}) {
  const [accountCap, campaignCap] = await Promise.all([
    getAccountDailyCapSlotSnapshot({
      accountId: dailyCap.accountId,
      windowKey: dailyCap.accountWindowKey,
      dailyLimit: dailyCap.accountDailyLimit,
      baselineCount: dailyCap.accountBaselineCount,
    }),
    getCampaignDailyCapSlotSnapshot({
      campaignId: dailyCap.campaignId,
      windowKey: dailyCap.campaignWindowKey,
      dailyLimit: dailyCap.campaignDailyLimit,
      baselineCount: dailyCap.campaignBaselineCount,
    }),
  ]);

  return { accountCap, campaignCap };
}

async function getInflightSnapshot(accountId) {
  const snapshot = await readAccountInflightSnapshot(accountId);
  const inflightMax = Math.max(1, Number(snapshot?.max || 1));
  const active = Number(snapshot?.active || 0);

  return {
    active,
    max: inflightMax,
    allowed: active < inflightMax,
    reason: active < inflightMax ? "inflight_available" : "inflight_limit_reached",
  };
}

function firstBlockingReason({
  duplicateEvidence,
  accountCap,
  campaignCap,
  inflight,
}) {
  if (duplicateEvidence?.duplicate) return duplicateEvidence.reason;
  if (!campaignCap?.allowed) return "campaign_daily_cap_unavailable";
  if (!accountCap?.allowed) return "account_daily_cap_unavailable";
  if (!inflight?.allowed) return "account_inflight_unavailable";
  return "reservation_plan_ready";
}

export async function buildMailboxTurnReservationPlan({
  dispatchPayload,
} = {}) {
  const startedAt = Date.now();
  if (!dispatchPayload?.ready) {
    return {
      ready: false,
      reason: "dispatch_payload_not_ready",
      durationMs: Date.now() - startedAt,
    };
  }

  const dailyCap = dispatchPayload?.scheduledEmailSummary?.dailyCap || {};
  const [duplicateEvidence, capSnapshots, inflight] = await Promise.all([
    getDuplicateEvidence({ dispatchPayload }),
    getCapSnapshots(dailyCap),
    getInflightSnapshot(dailyCap.accountId || dispatchPayload?.scheduledEmailSummary?.accountId),
  ]);

  const reason = firstBlockingReason({
    duplicateEvidence,
    accountCap: capSnapshots.accountCap,
    campaignCap: capSnapshots.campaignCap,
    inflight,
  });

  return {
    ready: reason === "reservation_plan_ready",
    reason,
    duplicateEvidence,
    accountCap: capSnapshots.accountCap,
    campaignCap: capSnapshots.campaignCap,
    inflight,
    durationMs: Date.now() - startedAt,
  };
}
