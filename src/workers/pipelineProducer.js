import crypto from "crypto";
import mongoose from "mongoose";
import Campaign from "../campaigns/models/campaign.model.js";
import CampaignStatus from "../campaigns/enum/campaign-status.enum.js";
import CampaignSequence from "../campaigns/models/campaign-sequence.model.js";
import SequenceVariant from "../campaigns/models/sequence-variant.model.js";
import Account from "../account/models/account.model.js";
import LeadsCampaign from "../leads/models/leads-campaign.model.js";
import LeadStatus from "../leads/enum/lead-status.enum.js";
import { enqueueToStage, isPipelineV2Enabled } from "./pipelineQueue.js";
import { logger } from "../common/utils/sentry.js";
import { buildDeterministicIdempotencyKey } from "../common/utils/idempotencyKey.js";
import {
  acquirePipelineEnqueueLease,
  createPipelineEnqueueLeaseToken,
  isPipelineEnqueueLeaseEnabled,
  releasePipelineEnqueueLease,
} from "./pipeline/enqueueLease.service.js";

let dlqSmokeInjected = false;

function parsePositiveInt(value, fallback) {
  const parsed = Number.parseInt(value, 10);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : fallback;
}

function getWorkspaceShardIndex(workspaceId, shardCount) {
  const normalized = String(workspaceId || "");
  if (!normalized || shardCount <= 1) return 0;
  let hash = 0;
  for (let i = 0; i < normalized.length; i += 1) {
    hash = (hash * 31 + normalized.charCodeAt(i)) >>> 0;
  }
  return hash % shardCount;
}

function isIngestShadowEnabled() {
  return (process.env.PIPELINE_V2_INGEST_SHADOW_ENABLED || "false").toLowerCase() === "true";
}

export function isPipelinePrimaryPathEnabled() {
  return (process.env.PIPELINE_V2_PRIMARY_PATH_ENABLED || "false").toLowerCase() === "true";
}

function normalizeEmail(value) {
  if (!value || typeof value !== "string") return null;
  const normalized = value.trim().toLowerCase();
  return normalized.includes("@") ? normalized : null;
}

function rewriteTrackingIdentifiers(input, traceId) {
  if (!input || typeof input !== "string" || !traceId) return input;

  return input
    .replace(
      /\/api\/campaigns\/track\/clicked\/[^/]+\/([^"' >]+)/g,
      `/api/campaigns/track/clicked/${traceId}/$1`
    )
    .replace(
      /\/api\/campaigns\/track\/unsubscribe\/[^"' >]+/g,
      `/api/campaigns/track/unsubscribe/${traceId}`
    )
    .replace(
      /\/api\/campaigns\/track\/(?!clicked\/|unsubscribe\/)[^/"' >]+/g,
      `/api/campaigns/track/${traceId}`
    );
}

async function resolveCampaignAccount(campaign) {
  const configuredAccounts = Array.isArray(campaign?.options?.emailAccounts)
    ? campaign.options.emailAccounts
    : [];
  if (configuredAccounts.length === 0) return null;

  for (const configured of configuredAccounts) {
    const asString = String(configured || "");
    if (!asString) continue;

    if (mongoose.Types.ObjectId.isValid(asString)) {
      const byId = await Account.findById(asString, { _id: 1, email: 1, emailEngineAccountId: 1 }).lean();
      if (byId) return byId;
      continue;
    }

    const email = normalizeEmail(asString);
    if (!email) continue;
    const byEmail = await Account.findOne({ email }, { _id: 1, email: 1, emailEngineAccountId: 1 }).lean();
    if (byEmail) return byEmail;
  }

  return null;
}

function isDlqSmokeEnabled() {
  return (process.env.PIPELINE_V2_DLQ_SMOKE_TEST_ENABLED || "false").toLowerCase() === "true";
}

async function maybeInjectDlqSmokePayload({ shardIndex, shardCount, queueName }) {
  if (!isDlqSmokeEnabled()) return;
  if (dlqSmokeInjected) return;
  if (shardCount > 1 && shardIndex !== 0) return;

  dlqSmokeInjected = true;
  const traceId = `trc_dlq_smoke_${Date.now()}`;
  const badPayload = {
    version: "v1",
    jobType: "ingest.send_intent",
    traceId,
    workspaceId: "dlq-smoke-workspace",
    campaignId: "dlq-smoke-campaign",
    leadId: "dlq-smoke-lead",
    // Intentionally invalid to force q_ingest validation failure.
    idempotencyKey: "",
    attempt: 1,
    createdAt: new Date().toISOString(),
  };

  await enqueueToStage("ingest", badPayload, "pipeline_ingest_dlq_smoke");
  logger.warn("[Pipeline][producer] DLQ smoke payload injected", {
    queueName,
    shardIndex,
    shardCount,
    traceId,
  });
}

function buildSendIntentPayload({ campaign, lead, sequence, variant, shardIndex, resolvedAccount }) {
  const workspaceId = String(campaign?.workspaceId || "");
  const campaignId = String(campaign?._id || "");
  const leadId = String(lead?._id || "");
  const sequenceId = String(sequence?._id || "");
  const sequenceStep = Number(sequence?.step || 1);
  const channel = "email";
  const accountScope = resolvedAccount?._id ? String(resolvedAccount._id) : "auto";
  const idempotencyKey = buildDeterministicIdempotencyKey({
    workspaceId,
    campaignId,
    leadId,
    sequenceId,
    sequenceStep,
    channel,
    accountScope,
  });
  const traceId = `trc_${crypto.randomUUID().replace(/-/g, "").slice(0, 26)}`;

  return {
    version: "v1",
    jobType: "ingest.send_intent",
    traceId,
    workspaceId,
    campaignId,
    leadId,
    accountId: accountScope === "auto" ? null : accountScope,
    sequenceId,
    sequenceStep,
    variantId: variant?._id ? String(variant._id) : null,
    channel,
    idempotencyKey,
    attempt: 1,
    sourceShard: shardIndex,
    createdAt: new Date().toISOString(),
    intent: {
      type: variant?.type || sequence?.type || "email",
      subject: variant?.subject || sequence?.subject || "",
      bodyHtml: variant?.body || sequence?.body || "",
      bodyText: null,
      fromHint: resolvedAccount?.email || accountScope,
      leadSnapshot: {
        firstName: lead?.firstName || "",
        lastName: lead?.lastName || "",
        email: lead?.email || "",
        companyName: lead?.companyName || "",
        title: lead?.title || "",
      },
      campaignSnapshot: {
        name: campaign?.name || "",
      },
    },
    pipelineShadow: true,
  };
}

export function buildScheduledSendIntentPayload({
  campaign,
  lead,
  scheduledEmail,
  shardIndex = 0,
  pipelineShadow = false,
  fairness = null,
}) {
  const workspaceId = String(campaign?.workspaceId || scheduledEmail?.workspaceId || "");
  const campaignId = String(campaign?._id || scheduledEmail?.campaign_id || "");
  const leadId = String(lead?._id || scheduledEmail?.lead_id || "");
  const sequenceId = String(scheduledEmail?.sequence_id || "");
  const sequenceStep = Number(scheduledEmail?.sequence_step || 1);
  const channel = "email";
  const accountId = scheduledEmail?.from ? String(scheduledEmail.from) : null;
  const accountScope = accountId || "auto";
  const idempotencyKey = buildDeterministicIdempotencyKey({
    workspaceId,
    campaignId,
    leadId,
    sequenceId,
    sequenceStep,
    channel,
    accountScope,
  });
  const traceId = `trc_${crypto.randomUUID().replace(/-/g, "").slice(0, 26)}`;
  const rewrittenBodyHtml = rewriteTrackingIdentifiers(scheduledEmail?.body || "", traceId);

  return {
    version: "v1",
    jobType: "ingest.send_intent",
    traceId,
    workspaceId,
    campaignId,
    leadId,
    accountId,
    sequenceId,
    sequenceStep,
    variantId: scheduledEmail?.variant_id ? String(scheduledEmail.variant_id) : null,
    channel,
    idempotencyKey,
    attempt: 1,
    sourceShard: shardIndex,
    createdAt: new Date().toISOString(),
    intent: {
      type: scheduledEmail?.sequence_type || "email",
      subject: scheduledEmail?.subject || "",
      bodyHtml: rewrittenBodyHtml,
      bodyText: null,
      fromHint: scheduledEmail?.fromEmail || lead?.accountToUse?.email || "",
      linkedInUrl: scheduledEmail?.linkedInUrl || lead?.linkedInUrl || null,
      leadSnapshot: {
        firstName: lead?.firstName || "",
        lastName: lead?.lastName || "",
        email: scheduledEmail?.to || lead?.email || "",
        companyName: lead?.companyName || "",
        title: lead?.title || "",
      },
      campaignSnapshot: {
        name: campaign?.name || scheduledEmail?.campaignName || "",
      },
    },
    dailyCap: scheduledEmail?.dailyCap || null,
    fairness:
      fairness && fairness.tracked
        ? {
            tracked: true,
            accountId: fairness.accountId ? String(fairness.accountId) : null,
            campaignId: fairness.campaignId ? String(fairness.campaignId) : campaignId,
            windowKey:
              fairness.windowKey != null ? String(fairness.windowKey) : null,
          }
        : null,
    pipelineShadow,
  };
}

async function resolveFirstStepTemplate(campaignId) {
  const sequence = await CampaignSequence.findOne({ campaign: campaignId })
    .sort({ step: 1, createdAt: 1 })
    .lean();

  if (!sequence) return { sequence: null, variant: null };

  const variant = await SequenceVariant.findOne({
    sequenceId: sequence._id,
    isActive: true,
  })
    .sort({ updatedAt: -1, createdAt: -1 })
    .lean();

  return { sequence, variant };
}

export async function enqueuePipelineIngestShadow({
  shardIndex = 0,
  shardCount = 1,
  queueName = "unknown",
} = {}) {
  if (!isPipelineV2Enabled() || !isIngestShadowEnabled()) {
    return { enabled: false, queueName, scanned: 0, enqueued: 0 };
  }

  await maybeInjectDlqSmokePayload({ shardIndex, shardCount, queueName });

  const limit = parsePositiveInt(process.env.PIPELINE_V2_INGEST_SHADOW_LIMIT, 25);
  const campaignScanLimit = parsePositiveInt(process.env.PIPELINE_V2_INGEST_SHADOW_CAMPAIGN_SCAN_LIMIT, Math.max(50, limit * 2));

  const activeCampaigns = await Campaign.find(
    { status: CampaignStatus.Active },
    { _id: 1, workspaceId: 1, name: 1, options: 1 }
  )
    .sort({ updatedAt: -1 })
    .limit(campaignScanLimit)
    .lean();

  const selected =
    shardCount > 1
      ? activeCampaigns.filter((campaign) => {
          const workspaceId = String(campaign?.workspaceId || "");
          return getWorkspaceShardIndex(workspaceId, shardCount) === shardIndex;
        })
      : activeCampaigns;

  const toScan = selected.slice(0, campaignScanLimit);
  let enqueued = 0;
  let campaignsWithTemplate = 0;
  let campaignsWithoutTemplate = 0;
  let campaignsWithoutResolvableAccount = 0;
  let campaignsWithoutSendCapableAccount = 0;
  let leadsScanned = 0;

  for (const campaign of toScan) {
    if (enqueued >= limit) break;
    try {
      const resolvedAccount = await resolveCampaignAccount(campaign);
      if (!resolvedAccount) {
        campaignsWithoutResolvableAccount += 1;
        continue;
      }
      if (!resolvedAccount?.emailEngineAccountId) {
        campaignsWithoutSendCapableAccount += 1;
        continue;
      }

      const { sequence, variant } = await resolveFirstStepTemplate(campaign._id);
      if (!sequence) {
        campaignsWithoutTemplate += 1;
        continue;
      }
      campaignsWithTemplate += 1;

      const remaining = Math.max(0, limit - enqueued);
      if (remaining <= 0) break;

      const leads = await LeadsCampaign.find(
        {
          campaign: campaign._id,
          status: LeadStatus.NotContacted,
          isRead: false,
          email: { $exists: true, $ne: "" },
        },
        {
          _id: 1,
          firstName: 1,
          lastName: 1,
          email: 1,
          companyName: 1,
          title: 1,
        }
      )
        .sort({ createdAt: 1 })
        .limit(remaining)
        .lean();

      leadsScanned += leads.length;

      for (const lead of leads) {
        if (enqueued >= limit) break;
        const payload = buildSendIntentPayload({
          campaign,
          lead,
          sequence,
          variant,
          shardIndex,
          resolvedAccount,
        });
        await enqueueToStage("ingest", payload, "pipeline_ingest_shadow");
        enqueued += 1;
      }
    } catch (error) {
      logger.error("[Pipeline][producer] Failed to enqueue shadow ingest job", {
        queueName,
        shardIndex,
        shardCount,
        campaignId: String(campaign?._id || ""),
        error: error?.message || error,
      });
    }
  }

  logger.info("[Pipeline][producer] Shadow ingest enqueue summary", {
    queueName,
    shardIndex,
    shardCount,
    scanned: activeCampaigns.length,
    selectedCampaigns: selected.length,
    campaignsWithTemplate,
    campaignsWithoutTemplate,
    campaignsWithoutResolvableAccount,
    campaignsWithoutSendCapableAccount,
    leadsScanned,
    enqueued,
    limit,
  });

  return { enabled: true, queueName, scanned: activeCampaigns.length, enqueued };
}

export async function enqueueCampaignSendIntent({
  campaign,
  lead,
  scheduledEmail,
  shardIndex = 0,
  pipelineShadow = false,
  fairness = null,
} = {}) {
  if (!isPipelineV2Enabled()) {
    return { enabled: false, enqueued: false };
  }

  const payload = buildScheduledSendIntentPayload({
    campaign,
    lead,
    scheduledEmail,
    shardIndex,
    pipelineShadow,
    fairness,
  });

  return enqueueSendIntentPayload({
    payload,
    jobName: pipelineShadow ? "pipeline_ingest_shadow_primary" : "pipeline_ingest_primary",
  });
}

export async function enqueueSendIntentPayload({
  payload,
  jobName = "pipeline_ingest_primary",
} = {}) {
  if (!isPipelineV2Enabled()) {
    return { enabled: false, enqueued: false };
  }
  if (!payload?.idempotencyKey || !payload?.traceId) {
    return {
      enabled: true,
      enqueued: false,
      reason: "invalid_send_intent_payload",
    };
  }

  const leaseEnabled = isPipelineEnqueueLeaseEnabled();
  let leaseToken = null;
  let leaseAcquired = false;

  if (leaseEnabled && payload.idempotencyKey) {
    leaseToken = createPipelineEnqueueLeaseToken();
    const lease = await acquirePipelineEnqueueLease(payload.idempotencyKey, leaseToken);
    if (!lease?.acquired) {
      return {
        enabled: true,
        enqueued: false,
        traceId: payload.traceId,
        idempotencyKey: payload.idempotencyKey,
        reason: "pipeline_enqueue_lease_busy",
        lockTtlMs: lease?.ttlMs ?? null,
      };
    }
    leaseAcquired = true;
    payload.enqueueLeaseToken = leaseToken;
  }

  try {
    await enqueueToStage("ingest", payload, jobName);
  } catch (error) {
    if (leaseAcquired && leaseToken && payload.idempotencyKey) {
      await releasePipelineEnqueueLease(payload.idempotencyKey, leaseToken);
    }
    throw error;
  }

  return {
    enabled: true,
    enqueued: true,
    traceId: payload.traceId,
    idempotencyKey: payload.idempotencyKey,
  };
}
