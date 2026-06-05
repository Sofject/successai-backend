import moment from "moment-timezone";
import redisConnection from "../workers/pcronRedis.js";
import logger from "../common/utils/logger.js";
import Account from "../account/models/account.model.js";
import Campaign from "../campaigns/models/campaign.model.js";
import CampaignSchedule from "../campaigns/models/campaign-schedule.model.js";
import CampaignEmail from "../campaigns/models/campaign-email.model.js";
import QueueCampaign from "../campaigns/models/queue-campagin.model.js";
import LeadsCampaign from "../leads/models/leads-campaign.model.js";
import CampaignStatus from "../campaigns/enum/campaign-status.enum.js";
import LeadStatus from "../leads/enum/lead-status.enum.js";
import { SequencesType } from "../campaigns/enum/campaign-sequences-type.enum.js";
import { buildMailboxTurnCandidate } from "./mailbox-turn-candidate.service.js";
import { buildMailboxTurnDispatchPayload } from "./mailbox-turn-dispatch-payload.service.js";
import { buildMailboxTurnReservationPlan } from "./mailbox-turn-reservation-plan.service.js";
import { getFairCampaignOrder } from "./mailbox-turn-fairness-policy.js";
import { shouldTryNextCampaignAfterReservationBlock } from "./mailbox-turn-reservation-policy.js";
import {
  getMailboxReadiness,
  getMailboxReadinessPrimaryReason,
  getMailboxReadinessReasonCounts,
  MAILBOX_READINESS_ACCOUNT_PROJECTION,
} from "../account/mailbox-readiness.service.js";
import { determineSendRoute } from "./send-router.service.js";
import { getMailboxDueBlockedRetryDelayMs } from "./mailbox-due-send-safety.service.js";

const SHADOW_CAMPAIGN_STATE_PREFIX =
  process.env.MAILBOX_DUE_SHADOW_CAMPAIGN_STATE_PREFIX ||
  "campaign:v2:mailbox_due:shadow_campaign_state";

const EMAIL_SEQUENCE_EXCLUSION_FILTER = {
  $or: [
    {
      sequence_type: {
        $nin: [
          SequencesType.LINKEDIN_CONNECT,
          SequencesType.LINKEDIN_MESSAGE,
          SequencesType.LINKEDIN_INMAIL,
        ],
      },
    },
    {
      subject: {
        $nin: ["LINKEDIN INVITE", "LINKEDIN MESSAGE", "LINKEDIN INMAIL"],
      },
    },
  ],
};

function toIdString(value) {
  if (!value) return null;
  if (typeof value === "string") return value;
  if (typeof value === "object") {
    const objectId = value._id || (typeof value.id === "string" ? value.id : null);
    if (objectId) return String(objectId);
  }
  return value?.toString?.() || null;
}

function normalizeEmail(email) {
  if (!email || typeof email !== "string") return null;
  const normalized = email.trim().toLowerCase();
  return normalized || null;
}

function parsePositiveInt(value, fallback) {
  const parsed = Number.parseInt(value, 10);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : fallback;
}

function shadowCampaignStateKey(mailboxId, campaignId) {
  return `${SHADOW_CAMPAIGN_STATE_PREFIX}:${String(mailboxId)}:${String(campaignId)}`;
}

function getCampaignDelayMs(campaign = {}) {
  return parsePositiveInt(campaign?.options?.emailDelay, 3) * 60 * 1000;
}

function isCampaignDateActive(campaign = {}, now = new Date()) {
  if (campaign?.runUntilComplete === true) return true;
  const startsOk = !campaign?.startDate || campaign.startDate <= now;
  const endsOk = !campaign?.endDate || campaign.endDate >= now;
  return startsOk && endsOk;
}

function isScheduleWithinWindow(schedule = {}) {
  if (!schedule?.from || !schedule?.to || !schedule?.timezone) return true;

  const timezone = String(schedule.timezone || "UTC").split(" ")[0];
  const day = moment.tz(timezone).format("ddd").toLowerCase();
  if (schedule[day] === false) return false;

  const currentTime = moment(moment.tz(timezone).format("h:mm A"), "hh:mm A");
  const rangeStartTime = moment(schedule.from, "hh:mm A");
  const rangeEndTime = moment(schedule.to, "hh:mm A");
  return currentTime.isBetween(rangeStartTime, rangeEndTime);
}

async function getSentAndQueuedToday({ campaignId, timezone = "UTC" }) {
  const startOfDay = moment.tz(new Date(), timezone).startOf("day").utc().toDate();
  const [sent, queued] = await Promise.all([
    CampaignEmail.countDocuments({
      campaign_id: campaignId,
      createdAt: { $gte: startOfDay },
      ...EMAIL_SEQUENCE_EXCLUSION_FILTER,
    }),
    QueueCampaign.countDocuments({
      campaign_id: campaignId,
      createdAt: { $gte: startOfDay },
      ...EMAIL_SEQUENCE_EXCLUSION_FILTER,
    }),
  ]);
  return Number(sent || 0) + Number(queued || 0);
}

async function countReadyLeads(campaignId) {
  const now = new Date();
  return LeadsCampaign.countDocuments({
    campaign: campaignId,
    status: { $in: [LeadStatus.NotContacted, LeadStatus.Contacted] },
    dispatchBlockReason: { $ne: "blocked_mailbox_removed" },
    recoveryState: null,
    $and: [
      { $or: [{ isRead: { $in: [true, false] } }, { isRead: { $exists: false } }] },
      {
        $or: [
          { nextEmailDate: { $lte: now } },
          { nextEmailDate: { $exists: false } },
          { nextEmailDate: null },
        ],
      },
    ],
  });
}

async function buildCandidate({ mailboxId, campaign }) {
  const campaignId = toIdString(campaign?._id);
  const schedule = await CampaignSchedule.findOne({
    campaign: campaign?._id,
    isDefault: true,
  }).lean();
  const timezone = schedule?.timezone?.split(" ")[0] || "UTC";
  const dailyLimit = parsePositiveInt(campaign?.options?.dailyMaxLimit, 0);
  const [sentAndQueuedToday, readyLeadCount, state] = await Promise.all([
    getSentAndQueuedToday({ campaignId: campaign?._id, timezone }),
    countReadyLeads(campaign?._id),
    redisConnection.hgetall(shadowCampaignStateKey(mailboxId, campaignId)),
  ]);

  const reasons = [];
  if (!isCampaignDateActive(campaign)) reasons.push("campaign_date_inactive");
  if (!isScheduleWithinWindow(schedule || {})) reasons.push("outside_schedule");
  if (dailyLimit > 0 && sentAndQueuedToday >= dailyLimit) reasons.push("campaign_daily_cap_reached");
  if (readyLeadCount <= 0) reasons.push("no_ready_leads");

  return {
    campaignId,
    campaignName: campaign?.name || "",
    campaign,
    delayMs: getCampaignDelayMs(campaign),
    dailyLimit,
    sentAndQueuedToday,
    readyLeadCount,
    lastServedAtMs: Number(state?.lastServedAtMs || 0),
    servedCount: Number(state?.servedCount || 0),
    eligible: reasons.length === 0,
    reasons,
  };
}

function incrementReason(reasonCounts, reason, count = 1) {
  const key = reason || "unknown";
  reasonCounts[key] = Number(reasonCounts[key] || 0) + Number(count || 0);
}

function mergeReasonCounts(reasonCounts, skippedCandidateReasons = {}) {
  for (const [reason, count] of Object.entries(skippedCandidateReasons || {})) {
    incrementReason(reasonCounts, reason, count);
  }
}

export async function planMailboxTurn({ mailboxId } = {}) {
  const startedAt = Date.now();
  if (!mailboxId) {
    return {
      action: "skipped",
      reason: "missing_mailbox_id",
      durationMs: Date.now() - startedAt,
    };
  }

  const account = await Account.findOne(
    {
      _id: mailboxId,
    },
    MAILBOX_READINESS_ACCOUNT_PROJECTION
  ).lean();

  if (!account) {
    return {
      action: "skipped",
      reason: "mailbox_not_operational",
      mailboxId: String(mailboxId),
      delayMs: getMailboxDueBlockedRetryDelayMs("mailbox_not_operational"),
      durationMs: Date.now() - startedAt,
    };
  }

  const readiness = await getMailboxReadiness(account);
  if (!readiness?.canSendCampaign) {
    const reason = getMailboxReadinessPrimaryReason(readiness);
    return {
      action: "skipped",
      reason,
      mailboxId: String(mailboxId),
      workspaceId: toIdString(account?.workspaceId),
      provider: account?.provider || "unknown",
      readiness,
      candidateReasonCounts: getMailboxReadinessReasonCounts(readiness),
      delayMs: getMailboxDueBlockedRetryDelayMs(reason),
      durationMs: Date.now() - startedAt,
    };
  }

  const route = determineSendRoute(account);
  if (!route?.route || route.route === "email_engine" || route.route === "disabled") {
    return {
      action: "skipped",
      reason: "mailbox_due_route_not_supported",
      mailboxId: String(mailboxId),
      workspaceId: toIdString(account?.workspaceId),
      provider: account?.provider || "unknown",
      route,
      delayMs: getMailboxDueBlockedRetryDelayMs("mailbox_due_route_not_supported"),
      durationMs: Date.now() - startedAt,
    };
  }

  const mailboxEmail = normalizeEmail(account?.email);
  const rawMailboxEmail = typeof account?.email === "string" ? account.email.trim() : null;
  const mailboxEmailVariants = Array.from(
    new Set([mailboxEmail, rawMailboxEmail].filter(Boolean))
  );
  const now = new Date();
  const campaigns = await Campaign.find(
    {
      workspaceId: account.workspaceId,
      isLaunched: true,
      status: CampaignStatus.Active,
      "options.emailAccounts": { $in: mailboxEmailVariants },
      activeSchedule: {
        $elemMatch: {
          From: { $lte: now },
          To: { $gte: now },
        },
      },
      $or: [
        { runUntilComplete: true },
        {
          runUntilComplete: { $ne: true },
          startDate: { $lte: now },
          endDate: { $gte: now },
        },
      ],
    },
    {
      _id: 1,
      name: 1,
      workspaceId: 1,
      options: 1,
      startDate: 1,
      endDate: 1,
      runUntilComplete: 1,
    }
  ).lean();

  if (!campaigns.length) {
    return {
      action: "skipped",
      reason: "no_active_campaigns_for_mailbox",
      mailboxId: String(mailboxId),
      workspaceId: toIdString(account?.workspaceId),
      provider: account?.provider || "unknown",
      durationMs: Date.now() - startedAt,
    };
  }

  const candidates = await Promise.all(
    campaigns.map((campaign) => buildCandidate({ mailboxId, campaign }))
  );
  const fairCampaigns = getFairCampaignOrder(candidates);
  if (!fairCampaigns.length) {
    const reasonCounts = {};
    for (const candidate of candidates) {
      for (const reason of candidate.reasons || []) {
        incrementReason(reasonCounts, reason);
      }
    }
    return {
      action: "skipped",
      reason: "no_eligible_campaign_for_mailbox",
      mailboxId: String(mailboxId),
      workspaceId: toIdString(account?.workspaceId),
      provider: account?.provider || "unknown",
      candidateCount: candidates.length,
      eligibleCandidateCount: 0,
      reasonCounts,
      candidateReasonCounts: reasonCounts,
      delayMs: Math.min(...candidates.map((candidate) => candidate.delayMs || 3 * 60 * 1000)),
      durationMs: Date.now() - startedAt,
    };
  }

  const candidateReasonCounts = {};
  let selected = null;
  let selectedTurnCandidate = null;
  let selectedDispatchPayload = null;
  let selectedReservationPlan = null;
  let terminalBlockedSelection = null;

  for (const fairCampaign of fairCampaigns) {
    const turnCandidate = await buildMailboxTurnCandidate({
      mailboxId,
      campaignId: fairCampaign.campaignId,
      account,
      campaign: fairCampaign.campaign,
    });

    if (!turnCandidate?.selected) {
      incrementReason(candidateReasonCounts, turnCandidate?.reason || "candidate_not_selected");
      mergeReasonCounts(candidateReasonCounts, turnCandidate?.skippedCandidateReasons);
      continue;
    }

    const dispatchPayload = await buildMailboxTurnDispatchPayload({
      candidate: turnCandidate,
      account,
      campaign: fairCampaign.campaign,
    });
    if (!dispatchPayload?.ready) {
      const reason = dispatchPayload?.reason || "dispatch_payload_not_ready";
      incrementReason(candidateReasonCounts, reason);
      logger.info("[MailboxTurnSelector] Shadow dispatch payload not ready", {
        mailboxId: String(mailboxId),
        mailboxEmail,
        workspaceId: toIdString(account?.workspaceId),
        campaignId: fairCampaign.campaignId,
        leadId: turnCandidate.leadId,
        reason,
        missingEntities: dispatchPayload?.missingEntities || [],
        missingPayloadFields: dispatchPayload?.missingPayloadFields || [],
      });
      continue;
    }

    const reservationPlan = await buildMailboxTurnReservationPlan({
      dispatchPayload,
    });
    if (!reservationPlan?.ready) {
      const reason = reservationPlan?.reason || "reservation_plan_not_ready";
      incrementReason(candidateReasonCounts, reason);
      logger.info("[MailboxTurnSelector] Shadow reservation plan not ready", {
        mailboxId: String(mailboxId),
        mailboxEmail,
        workspaceId: toIdString(account?.workspaceId),
        campaignId: fairCampaign.campaignId,
        leadId: turnCandidate.leadId,
        reason,
        duplicateReason: reservationPlan?.duplicateEvidence?.reason || null,
        accountCapReason: reservationPlan?.accountCap?.reason || null,
        campaignCapReason: reservationPlan?.campaignCap?.reason || null,
        inflightReason: reservationPlan?.inflight?.reason || null,
      });

      if (shouldTryNextCampaignAfterReservationBlock(reason)) {
        continue;
      }

      terminalBlockedSelection = {
        selected: fairCampaign,
        selectedTurnCandidate: turnCandidate,
        dispatchPayload,
        reservationPlan,
      };
      break;
    }

    selected = fairCampaign;
    selectedTurnCandidate = turnCandidate;
    selectedDispatchPayload = dispatchPayload;
    selectedReservationPlan = reservationPlan;
    break;
  }

  if (!selected && terminalBlockedSelection) {
    selected = terminalBlockedSelection.selected;
    selectedTurnCandidate = terminalBlockedSelection.selectedTurnCandidate;
    selectedDispatchPayload = terminalBlockedSelection.dispatchPayload;
    selectedReservationPlan = terminalBlockedSelection.reservationPlan;
  }

  if (!selected || !selectedTurnCandidate) {
    logger.info("[MailboxTurnSelector] No mailbox candidate found for fair campaigns", {
      mailboxId: String(mailboxId),
      mailboxEmail,
      workspaceId: toIdString(account?.workspaceId),
      candidateCount: candidates.length,
      eligibleCandidateCount: fairCampaigns.length,
      candidateReasonCounts,
    });

    return {
      action: "skipped",
      reason: "no_mailbox_candidate",
      mailboxId: String(mailboxId),
      mailboxEmail,
      workspaceId: toIdString(account?.workspaceId),
      provider: account?.provider || "unknown",
      candidateSelected: false,
      candidateCount: candidates.length,
      eligibleCandidateCount: fairCampaigns.length,
      readyLeadCount: fairCampaigns.reduce(
        (sum, candidate) => sum + Number(candidate.readyLeadCount || 0),
        0
      ),
      candidateReasonCounts,
      delayMs: Math.min(...fairCampaigns.map((candidate) => candidate.delayMs || 3 * 60 * 1000)),
      durationMs: Date.now() - startedAt,
    };
  }

  logger.info("[MailboxTurnSelector] Shadow selected mailbox candidate", {
    mailboxId: String(mailboxId),
    mailboxEmail,
    workspaceId: toIdString(account?.workspaceId),
    campaignId: selected.campaignId,
    campaignName: selected.campaignName,
    leadId: selectedTurnCandidate.leadId,
    sequenceStep: selectedTurnCandidate.sequenceStep,
    candidateSource: selectedTurnCandidate.source,
    candidateCount: candidates.length,
    readyLeadCount: selected.readyLeadCount,
    reservationReady: Boolean(selectedReservationPlan?.ready),
  });

  return {
    action: "shadow_candidate_selected",
    reason: "candidate_selected",
    mailboxId: String(mailboxId),
    mailboxEmail,
    workspaceId: toIdString(account?.workspaceId),
    provider: account?.provider || "unknown",
    candidateSelected: true,
    selectedCampaignId: selected.campaignId,
    selectedCampaignName: selected.campaignName,
    selectedLeadId: selectedTurnCandidate.leadId,
    selectedLeadEmail: selectedTurnCandidate.leadEmail,
    selectedSequenceId: selectedTurnCandidate.sequenceId,
    selectedSequenceStep: selectedTurnCandidate.sequenceStep,
    selectedVariantId: selectedTurnCandidate.variantId,
    candidateSource: selectedTurnCandidate.source,
    candidateScanCount: selectedTurnCandidate.scanCount || 0,
    candidateDurationMs: selectedTurnCandidate.durationMs || 0,
    candidateReasonCounts,
    dispatchPayloadReady: Boolean(selectedDispatchPayload?.ready),
    dispatchPayloadReason: selectedDispatchPayload?.reason || "unknown",
    dispatchPayloadDurationMs: selectedDispatchPayload?.durationMs || 0,
    dispatchQuotaBaselineMode:
      selectedDispatchPayload?.scheduledEmailSummary?.quotaBaselineMode || "unknown",
    dispatchCampaignBaselineCount:
      selectedDispatchPayload?.scheduledEmailSummary?.campaignBaselineCount || 0,
    dispatchAccountBaselineCount:
      selectedDispatchPayload?.scheduledEmailSummary?.accountBaselineCount || 0,
    reservationReady: Boolean(selectedReservationPlan?.ready),
    reservationReason: selectedReservationPlan?.reason || "unknown",
    reservationDurationMs: selectedReservationPlan?.durationMs || 0,
    reservationDuplicateFound: Boolean(selectedReservationPlan?.duplicateEvidence?.duplicate),
    reservationAccountCapRemaining: selectedReservationPlan?.accountCap?.remaining || 0,
    reservationCampaignCapRemaining: selectedReservationPlan?.campaignCap?.remaining || 0,
    reservationInflightActive: selectedReservationPlan?.inflight?.active || 0,
    reservationInflightMax: selectedReservationPlan?.inflight?.max || 0,
    pipelinePayload: selectedDispatchPayload?.pipelinePayload || null,
    candidateCount: candidates.length,
    eligibleCandidateCount: candidates.filter((candidate) => candidate.eligible).length,
    readyLeadCount: selected.readyLeadCount,
    delayMs: selected.delayMs,
    durationMs: Date.now() - startedAt,
  };
}

export async function recordShadowMailboxCampaignServed({ mailboxId, campaignId } = {}) {
  if (!mailboxId || !campaignId) return;
  const nowMs = Date.now();
  await redisConnection
    .multi()
    .hset(shadowCampaignStateKey(mailboxId, campaignId), {
      lastServedAtMs: String(nowMs),
      updatedAtMs: String(nowMs),
      mode: "shadow",
    })
    .hincrby(shadowCampaignStateKey(mailboxId, campaignId), "servedCount", 1)
    .expire(shadowCampaignStateKey(mailboxId, campaignId), 60 * 60 * 24 * 14)
    .exec();
}

export const __testables = {
  shouldTryNextCampaignAfterReservationBlock,
};
