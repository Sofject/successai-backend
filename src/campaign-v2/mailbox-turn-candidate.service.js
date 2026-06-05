import Account from "../account/models/account.model.js";
import Campaign from "../campaigns/models/campaign.model.js";
import CampaignEmail from "../campaigns/models/campaign-email.model.js";
import CampaignSequence from "../campaigns/models/campaign-sequence.model.js";
import QueueCampaign from "../campaigns/models/queue-campagin.model.js";
import SequenceVariant from "../campaigns/models/sequence-variant.model.js";
import LeadsCampaign from "../leads/models/leads-campaign.model.js";
import LeadStatus from "../leads/enum/lead-status.enum.js";
import CampaignStatus from "../campaigns/enum/campaign-status.enum.js";
import { SequencesType } from "../campaigns/enum/campaign-sequences-type.enum.js";
import {
  getMailboxReadiness,
  getMailboxReadinessPrimaryReason,
  getMailboxReadinessReasonCounts,
  MAILBOX_READINESS_ACCOUNT_PROJECTION,
} from "../account/mailbox-readiness.service.js";
import { determineSendRoute } from "./send-router.service.js";
import { getMailboxDueBlockedRetryDelayMs } from "./mailbox-due-send-safety.service.js";

const DEFAULT_LEAD_SCAN_LIMIT = 50;
const LINKEDIN_SUBJECTS = new Set([
  "LINKEDIN INVITE",
  "LINKEDIN MESSAGE",
  "LINKEDIN INMAIL",
]);
const LINKEDIN_TYPES = new Set([
  SequencesType.LINKEDIN_CONNECT,
  SequencesType.LINKEDIN_MESSAGE,
  SequencesType.LINKEDIN_INMAIL,
]);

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

function getEmailVariants(email) {
  const raw = typeof email === "string" ? email.trim() : null;
  const normalized = normalizeEmail(email);
  return Array.from(new Set([raw, normalized].filter(Boolean)));
}

function isLinkedInVariant(variant = {}) {
  return LINKEDIN_TYPES.has(variant?.type) || LINKEDIN_SUBJECTS.has(variant?.subject);
}

function getVariantSortTime(variant = {}) {
  return variant?.lastTimeUsed ? new Date(variant.lastTimeUsed).getTime() : 0;
}

function countReason(skipReasons, reason, count = 1) {
  const key = reason || "unknown";
  skipReasons[key] = Number(skipReasons[key] || 0) + Number(count || 0);
}

function buildReadyLeadFilter(campaignId) {
  const now = new Date();
  return {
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
  };
}

function dedupeLeads(leads = []) {
  const seen = new Set();
  const deduped = [];
  for (const lead of leads) {
    const leadId = toIdString(lead?._id);
    if (!leadId || seen.has(leadId)) continue;
    seen.add(leadId);
    deduped.push(lead);
  }
  return deduped;
}

async function getCandidateLeads({ campaignId, mailboxId, limit = DEFAULT_LEAD_SCAN_LIMIT }) {
  const baseFilter = buildReadyLeadFilter(campaignId);
  const ownedFollowupLimit = Math.max(limit, Math.floor(limit * 1.5));
  const contactedLimit = Math.max(limit, Math.floor(limit * 1.5));
  const freshLimit = Math.max(1, limit);

  const [ownedFollowups, contacted, fresh] = await Promise.all([
    LeadsCampaign.find({
      ...baseFilter,
      status: LeadStatus.Contacted,
      assignedMailboxId: mailboxId,
    })
      .sort({ nextEmailDate: 1, updatedAt: 1, _id: 1 })
      .limit(ownedFollowupLimit)
      .lean(),
    LeadsCampaign.find({ ...baseFilter, status: LeadStatus.Contacted })
      .sort({ nextEmailDate: 1, updatedAt: 1, _id: 1 })
      .limit(contactedLimit)
      .lean(),
    LeadsCampaign.find({ ...baseFilter, status: LeadStatus.NotContacted })
      .sort({ nextEmailDate: 1, createdAt: 1, _id: 1 })
      .limit(freshLimit)
      .lean(),
  ]);

  return dedupeLeads([...ownedFollowups, ...contacted, ...fresh]).slice(0, limit * 3);
}

async function getLeadProgressMap({ campaignId, leadIds }) {
  if (!leadIds.length) return new Map();

  const emails = await CampaignEmail.find(
    {
      campaign_id: campaignId,
      lead_id: { $in: leadIds },
    },
    {
      lead_id: 1,
      from: 1,
      fromType: 1,
      sequence_step: 1,
      createdAt: 1,
    }
  )
    .sort({ lead_id: 1, createdAt: -1 })
    .lean();

  const progressByLeadId = new Map();
  for (const email of emails) {
    const leadId = toIdString(email?.lead_id);
    if (!leadId) continue;

    const progress =
      progressByLeadId.get(leadId) || {
        lastEmail: null,
        lastAccountEmail: null,
        lastMultichannelEmail: null,
      };

    if (email?.fromType !== "Multichannel" && !progress.lastEmail) {
      progress.lastEmail = email;
    }
    if (email?.fromType === "Account" && !progress.lastAccountEmail) {
      progress.lastAccountEmail = email;
    }
    if (email?.fromType === "Multichannel" && !progress.lastMultichannelEmail) {
      progress.lastMultichannelEmail = email;
    }

    progressByLeadId.set(leadId, progress);
  }

  return progressByLeadId;
}

function resolveLeadStep({ mailboxId, progress, sequencesByStep }) {
  const lastEmail = progress?.lastEmail || null;
  const lastAccountEmail = progress?.lastAccountEmail || null;
  const lastMultichannelEmail = progress?.lastMultichannelEmail || null;

  if (!lastEmail && !lastMultichannelEmail) {
    const firstSequence = sequencesByStep.get(1);
    if (!firstSequence) {
      return { eligible: false, reason: "missing_first_sequence" };
    }
    return {
      eligible: true,
      source: "fresh",
      sequence: firstSequence,
      sequenceStep: 1,
    };
  }

  const originalMailboxId = toIdString(lastAccountEmail?.from);
  if (originalMailboxId && originalMailboxId !== String(mailboxId)) {
    return {
      eligible: false,
      reason: "followup_owned_by_other_mailbox",
      owningMailboxId: originalMailboxId,
    };
  }

  const lastProgressEmail = lastEmail || lastMultichannelEmail;
  const nextStep = Number(lastProgressEmail?.sequence_step || 0) + 1;
  const nextSequence = sequencesByStep.get(nextStep);
  if (!nextSequence) {
    return { eligible: false, reason: "sequence_completed" };
  }

  const waitDays = Number(nextSequence?.waitDays || 0);
  if (lastProgressEmail?.createdAt && waitDays > 0) {
    const lastEmailAtMs = new Date(lastProgressEmail.createdAt).getTime();
    const nextEmailAt = new Date(lastEmailAtMs + waitDays * 24 * 60 * 60 * 1000);
    if (new Date() < nextEmailAt) {
      return {
        eligible: false,
        reason: "followup_wait_not_reached",
        nextEmailAt,
      };
    }
  }

  return {
    eligible: true,
    source: lastEmail ? "followup" : "mixed_sequence_after_linkedin",
    sequence: nextSequence,
    sequenceStep: nextStep,
  };
}

async function getQueuedStepKeys({ campaignId, leadSteps }) {
  if (!leadSteps.length) return new Set();
  const leadIds = leadSteps.map((leadStep) => leadStep.leadId).filter(Boolean);
  const steps = Array.from(new Set(leadSteps.map((leadStep) => leadStep.sequenceStep)));
  const queued = await QueueCampaign.find(
    {
      campaign_id: campaignId,
      lead_id: { $in: leadIds },
      sequence_step: { $in: steps },
    },
    {
      lead_id: 1,
      sequence_step: 1,
    }
  ).lean();

  return new Set(
    queued.map((item) => `${toIdString(item?.lead_id)}:${Number(item?.sequence_step || 0)}`)
  );
}

function chooseEmailVariant(variants = []) {
  return [...variants]
    .filter((variant) => variant?.isActive !== false && !isLinkedInVariant(variant))
    .sort((left, right) => {
      const leftTime = getVariantSortTime(left);
      const rightTime = getVariantSortTime(right);
      if (leftTime !== rightTime) return leftTime - rightTime;
      return String(left?._id || "").localeCompare(String(right?._id || ""));
    })[0] || null;
}

export async function buildMailboxTurnCandidate({
  mailboxId,
  campaignId,
  account: providedAccount = null,
  campaign: providedCampaign = null,
  scanLimit = DEFAULT_LEAD_SCAN_LIMIT,
  readinessOptions = {},
} = {}) {
  const startedAt = Date.now();
  if (!mailboxId || !campaignId) {
    return {
      selected: false,
      reason: "missing_mailbox_or_campaign",
      durationMs: Date.now() - startedAt,
    };
  }

  const [account, campaign] = await Promise.all([
    providedAccount
      ? Promise.resolve(providedAccount)
      : Account.findOne(
          {
            _id: mailboxId,
          },
          MAILBOX_READINESS_ACCOUNT_PROJECTION
        ).lean(),
    providedCampaign
      ? Promise.resolve(providedCampaign)
      : Campaign.findOne(
          {
            _id: campaignId,
            status: CampaignStatus.Active,
            isLaunched: true,
          },
          {
            _id: 1,
            name: 1,
            workspaceId: 1,
            options: 1,
          }
        ).lean(),
  ]);

  if (!account) {
    return {
      selected: false,
      reason: "mailbox_not_operational",
      mailboxId: String(mailboxId),
      campaignId: String(campaignId),
      delayMs: getMailboxDueBlockedRetryDelayMs("mailbox_not_operational"),
      durationMs: Date.now() - startedAt,
    };
  }

  const readiness = await getMailboxReadiness(account, readinessOptions);
  if (!readiness?.canSendCampaign) {
    const reason = getMailboxReadinessPrimaryReason(readiness);
    return {
      selected: false,
      reason,
      mailboxId: String(mailboxId),
      campaignId: String(campaignId),
      readiness,
      skippedCandidateReasons: getMailboxReadinessReasonCounts(readiness),
      delayMs: getMailboxDueBlockedRetryDelayMs(reason),
      durationMs: Date.now() - startedAt,
    };
  }

  const route = determineSendRoute(account);
  if (!route?.route || route.route === "email_engine" || route.route === "disabled") {
    return {
      selected: false,
      reason: "mailbox_due_route_not_supported",
      mailboxId: String(mailboxId),
      campaignId: String(campaignId),
      route,
      delayMs: getMailboxDueBlockedRetryDelayMs("mailbox_due_route_not_supported"),
      durationMs: Date.now() - startedAt,
    };
  }

  if (!campaign) {
    return {
      selected: false,
      reason: "campaign_not_active",
      mailboxId: String(mailboxId),
      campaignId: String(campaignId),
      durationMs: Date.now() - startedAt,
    };
  }

  const campaignEmails = Array.isArray(campaign?.options?.emailAccounts)
    ? campaign.options.emailAccounts.map(normalizeEmail).filter(Boolean)
    : [];
  const mailboxEmails = getEmailVariants(account?.email).map(normalizeEmail).filter(Boolean);
  if (!mailboxEmails.some((email) => campaignEmails.includes(email))) {
    return {
      selected: false,
      reason: "mailbox_not_in_campaign",
      mailboxId: String(mailboxId),
      campaignId: String(campaignId),
      durationMs: Date.now() - startedAt,
    };
  }

  const [sequences, leads] = await Promise.all([
    CampaignSequence.find({ campaign: campaignId }).sort({ step: 1 }).lean(),
    getCandidateLeads({ campaignId, mailboxId, limit: scanLimit }),
  ]);
  if (!sequences.length) {
    return {
      selected: false,
      reason: "no_sequences",
      mailboxId: String(mailboxId),
      campaignId: String(campaignId),
      durationMs: Date.now() - startedAt,
    };
  }
  if (!leads.length) {
    return {
      selected: false,
      reason: "no_ready_leads",
      mailboxId: String(mailboxId),
      campaignId: String(campaignId),
      durationMs: Date.now() - startedAt,
    };
  }

  const sequenceIds = sequences.map((sequence) => sequence._id);
  const variants = await SequenceVariant.find({
    sequenceId: { $in: sequenceIds },
    isActive: true,
  })
    .sort({ lastTimeUsed: 1, _id: 1 })
    .lean();
  const variantsBySequenceId = new Map();
  for (const variant of variants) {
    const sequenceId = toIdString(variant?.sequenceId);
    if (!sequenceId) continue;
    if (!variantsBySequenceId.has(sequenceId)) {
      variantsBySequenceId.set(sequenceId, []);
    }
    variantsBySequenceId.get(sequenceId).push(variant);
  }
  const sequencesByStep = new Map(sequences.map((sequence) => [Number(sequence.step), sequence]));
  const skipReasons = {};
  const leadIds = leads.map((lead) => lead?._id).filter(Boolean);
  const progressByLeadId = await getLeadProgressMap({ campaignId, leadIds });
  const stepDecisions = [];

  for (const lead of leads) {
    const leadId = toIdString(lead?._id);
    const stepDecision = resolveLeadStep({
      mailboxId,
      progress: progressByLeadId.get(leadId) || null,
      sequencesByStep,
    });
    if (!stepDecision.eligible) {
      countReason(skipReasons, stepDecision.reason);
      continue;
    }

    stepDecisions.push({ lead, leadId, stepDecision });
  }

  const queuedStepKeys = await getQueuedStepKeys({
    campaignId,
    leadSteps: stepDecisions.map(({ leadId, stepDecision }) => ({
      leadId,
      sequenceStep: stepDecision.sequenceStep,
    })),
  });

  for (const { lead, leadId, stepDecision } of stepDecisions) {
    const queued = queuedStepKeys.has(`${leadId}:${Number(stepDecision.sequenceStep || 0)}`);
    if (queued) {
      countReason(skipReasons, "step_already_queued");
      continue;
    }

    const sequenceId = toIdString(stepDecision.sequence?._id);
    const variant = chooseEmailVariant(variantsBySequenceId.get(sequenceId) || []);
    if (!variant) {
      countReason(skipReasons, "no_email_variant");
      continue;
    }

    return {
      selected: true,
      reason: "candidate_selected",
      mailboxId: String(mailboxId),
      mailboxEmail: account?.email || "",
      provider: account?.provider || "unknown",
      workspaceId: toIdString(campaign?.workspaceId || account?.workspaceId),
      campaignId: String(campaignId),
      campaignName: campaign?.name || "",
      leadId: toIdString(lead?._id),
      leadEmail: lead?.email || "",
      sequenceId,
      sequenceStep: stepDecision.sequenceStep,
      variantId: toIdString(variant?._id),
      variantType: variant?.type || null,
      subject: variant?.subject || stepDecision.sequence?.subject || "",
      source: stepDecision.source,
      scanCount: leads.length,
      skippedCandidateReasons: skipReasons,
      durationMs: Date.now() - startedAt,
    };
  }

  return {
    selected: false,
    reason: "no_mailbox_candidate",
    mailboxId: String(mailboxId),
    campaignId: String(campaignId),
    scanCount: leads.length,
    skippedCandidateReasons: skipReasons,
    durationMs: Date.now() - startedAt,
  };
}
