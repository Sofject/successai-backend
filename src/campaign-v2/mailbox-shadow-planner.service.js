import CampaignEmail from "../campaigns/models/campaign-email.model.js";
import LeadsCampaign from "../leads/models/leads-campaign.model.js";
import logger from "../common/utils/logger.js";
import { getAccountInflightCounts, getAccountInflightMax } from "./account-inflight-guard.service.js";

const MAILBOX_ASSIGNMENT_SOURCE = Object.freeze({
  INITIAL_SEND: "initial_send",
  FOLLOWUP_CONTINUATION: "followup_continuation",
});

function toIdString(value) {
  if (!value) return null;
  if (typeof value === "string") return value;
  if (typeof value === "object") {
    const objectId = value._id || (typeof value.id === "string" ? value.id : null);
    if (objectId) return String(objectId);
  }
  return value?.toString?.() || null;
}

function getShadowPlannerEnabled() {
  return (process.env.MAILBOX_FIRST_SHADOW_ENABLED || "false").toLowerCase() === "true";
}

function createMailboxBucket(account) {
  const normalizedAccount = account?.accountToUse || account;
  const dailyLimit = Number(normalizedAccount?.campaign?.dailyLimit || 0);
  const baselineSentCount = Number(normalizedAccount?.emailSentCount || 0);
  return {
    mailboxId: toIdString(account?._id || account?.accountToUse?._id),
    email: account?.email || account?.accountToUse?.email || "",
    provider: account?.provider || account?.accountToUse?.provider || "unknown",
    dailyLimit,
    baselineSentCount,
    inflightActive: 0,
    freshLeadIds: [],
    followupLeadIds: [],
  };
}

function getMailboxPressureScore(bucket = {}) {
  const maxInflight = Math.max(1, Number(getAccountInflightMax?.() || 1));
  const inflightRatio = Number(bucket?.inflightActive || 0) / maxInflight;
  const dailyLimit = Number(bucket?.dailyLimit || 0);
  const baselineSentCount = Number(bucket?.baselineSentCount || 0);
  const freshAssignedCount = Number(bucket?.freshLeadIds?.length || 0);
  const projectedDailyUsage = baselineSentCount + freshAssignedCount;
  const dailyPressure =
    dailyLimit > 0 ? projectedDailyUsage / dailyLimit : Number.POSITIVE_INFINITY;

  return inflightRatio * 100 + dailyPressure * 10 + freshAssignedCount;
}

async function resolveHistoricalMailboxMap(campaignId, leadIds = []) {
  if (!campaignId || !Array.isArray(leadIds) || leadIds.length === 0) {
    return new Map();
  }

  const history = await CampaignEmail.aggregate([
    {
      $match: {
        campaign_id: campaignId,
        lead_id: { $in: leadIds },
        fromType: "Account",
        from: { $exists: true, $ne: null },
      },
    },
    { $sort: { createdAt: -1 } },
    {
      $group: {
        _id: "$lead_id",
        mailboxId: { $first: "$from" },
      },
    },
  ]);

  return new Map(
    history.map((entry) => [toIdString(entry?._id), toIdString(entry?.mailboxId)])
  );
}

export async function buildMailboxShadowPlan({
  campaign,
  leadsList = [],
  validAccounts = [],
} = {}) {
  if (!getShadowPlannerEnabled()) {
    return null;
  }

  const startedAt = Date.now();
  const normalizedAccounts = (validAccounts || [])
    .map((entry) => entry?.accountToUse || entry)
    .filter((account) => toIdString(account?._id));

  if (!campaign?._id || normalizedAccounts.length === 0) {
    return {
      enabled: true,
      eligibleLeadCount: 0,
      mailboxCount: normalizedAccounts.length,
      blockedLeadCount: 0,
      blockedReasons: {},
      mailboxBuckets: [],
      durationMs: Date.now() - startedAt,
    };
  }

  const mailboxBuckets = normalizedAccounts.map((account) => createMailboxBucket(account));
  const mailboxBucketMap = new Map(
    mailboxBuckets.map((bucket) => [bucket.mailboxId, bucket])
  );
  const inflightCounts = await getAccountInflightCounts({
    limit: Math.max(normalizedAccounts.length * 2, 50),
  });
  for (const bucket of mailboxBuckets) {
    bucket.inflightActive = Number(inflightCounts?.perAccount?.[bucket.mailboxId] || 0);
  }

  const leadIds = leadsList.map((lead) => lead?._id).filter(Boolean);
  const historicalMailboxMap = await resolveHistoricalMailboxMap(campaign?._id, leadIds);
  let blockedLeadCount = 0;
  const blockedReasons = {};
  const assignments = [];

  for (const lead of leadsList) {
    const leadId = toIdString(lead?._id);
    if (!leadId) continue;

    const continuityMailboxId =
      toIdString(lead?.assignedMailboxId) || historicalMailboxMap.get(leadId) || null;

    if (continuityMailboxId) {
      const existingBucket = mailboxBucketMap.get(continuityMailboxId);
      if (!existingBucket) {
        blockedLeadCount += 1;
        blockedReasons.mailbox_unavailable = (blockedReasons.mailbox_unavailable || 0) + 1;
        assignments.push({
          leadId,
          mailboxId: continuityMailboxId,
          source: MAILBOX_ASSIGNMENT_SOURCE.FOLLOWUP_CONTINUATION,
          action: "blocked",
          reason: "mailbox_unavailable",
        });
        continue;
      }

      existingBucket.followupLeadIds.push(leadId);
      assignments.push({
        leadId,
        mailboxId: continuityMailboxId,
        source: MAILBOX_ASSIGNMENT_SOURCE.FOLLOWUP_CONTINUATION,
        action: "assigned",
        reason: "continuity_reused",
      });
      continue;
    }

    const bucket = [...mailboxBuckets]
      .sort((left, right) => {
        const scoreDifference = getMailboxPressureScore(left) - getMailboxPressureScore(right);
        if (scoreDifference !== 0) return scoreDifference;
        return String(left.mailboxId || "").localeCompare(String(right.mailboxId || ""));
      })[0];
    if (!bucket) {
      blockedLeadCount += 1;
      blockedReasons.no_mailbox_capacity = (blockedReasons.no_mailbox_capacity || 0) + 1;
      assignments.push({
        leadId,
        mailboxId: null,
        source: MAILBOX_ASSIGNMENT_SOURCE.INITIAL_SEND,
        action: "blocked",
        reason: "no_mailbox_capacity",
      });
      continue;
    }
    bucket.freshLeadIds.push(leadId);
    assignments.push({
      leadId,
      mailboxId: bucket.mailboxId,
      source: MAILBOX_ASSIGNMENT_SOURCE.INITIAL_SEND,
      action: "assigned",
      reason: "round_robin_shadow",
    });
  }

  const plan = {
    enabled: true,
    campaignId: toIdString(campaign?._id),
    workspaceId: toIdString(campaign?.workspaceId),
    eligibleLeadCount: assignments.length,
    mailboxCount: mailboxBuckets.length,
    blockedLeadCount,
    blockedReasons,
    mailboxBuckets: mailboxBuckets.map((bucket) => ({
      ...bucket,
      totalLeadCount: bucket.freshLeadIds.length + bucket.followupLeadIds.length,
      pressureScore: getMailboxPressureScore(bucket),
    })),
    assignments,
    durationMs: Date.now() - startedAt,
  };

  logger.info("[MailboxShadowPlanner] Generated shadow mailbox plan", {
    campaignId: plan.campaignId,
    workspaceId: plan.workspaceId,
    mailboxCount: plan.mailboxCount,
    eligibleLeadCount: plan.eligibleLeadCount,
    blockedLeadCount: plan.blockedLeadCount,
  });

  return plan;
}

export async function hydrateLeadMailboxOwnershipFromHistory({
  campaignId,
  leads = [],
} = {}) {
  const missingOwnershipLeadIds = (leads || [])
    .filter((lead) => !lead?.assignedMailboxId)
    .map((lead) => lead?._id)
    .filter(Boolean);

  if (!campaignId || missingOwnershipLeadIds.length === 0) {
    return 0;
  }

  const historicalMailboxMap = await resolveHistoricalMailboxMap(campaignId, missingOwnershipLeadIds);
  const bulkOps = [];

  for (const lead of leads || []) {
    const leadId = toIdString(lead?._id);
    if (!leadId || lead?.assignedMailboxId) continue;

    const mailboxId = historicalMailboxMap.get(leadId);
    if (!mailboxId) continue;

    bulkOps.push({
      updateOne: {
        filter: { _id: lead._id, assignedMailboxId: { $in: [null, undefined] } },
        update: {
          $set: {
            assignedMailboxId: mailboxId,
            assignmentSource: MAILBOX_ASSIGNMENT_SOURCE.FOLLOWUP_CONTINUATION,
            lastMailboxAssignmentAt: new Date(),
          },
        },
      },
    });
  }

  if (bulkOps.length === 0) {
    return 0;
  }

  const result = await LeadsCampaign.bulkWrite(bulkOps, { ordered: false });
  return Number(result?.modifiedCount || 0);
}
