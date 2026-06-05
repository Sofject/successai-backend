import moment from "moment-timezone";
import Campaign from "../campaigns/models/campaign.model.js";
import CampaignSchedule from "../campaigns/models/campaign-schedule.model.js";
import CampaignLog from "../campaigns/models/campaign-logs.model.js";
import CampaignEmail from "../campaigns/models/campaign-email.model.js";
import LeadsCampaign from "../leads/models/leads-campaign.model.js";
import LeadStatus from "../leads/enum/lead-status.enum.js";
import CampaignStatus from "../campaigns/enum/campaign-status.enum.js";
import Account from "../account/models/account.model.js";
import { getAccountArchitectureHealthSnapshot } from "../account/account-architecture-health.service.js";
import logger from "../common/utils/logger.js";
import {
  buildCampaignLeadRecoveryFields,
  clearCampaignLeadRecoveryFields,
  getCampaignLeadRecoveryDecision,
} from "./campaign-lead-recovery.service.js";
import { reconcileCampaignLeadRecoveryRecord } from "./campaign-lead-recovery-sweep.service.js";
import { getCampaignMailboxQuarantineSnapshot } from "./campaign-mailbox-quarantine.service.js";
import { getCampaignMailboxPoolIsolationSnapshotsForAccounts } from "./campaign-mailbox-pool-isolation.service.js";
import {
  recordCampaignLeadRecoveryEvent,
  recordCampaignRecoveryStateEvent,
} from "./ops-metrics.service.js";

const CAMPAIGN_DEGRADED_MAILBOX_CAPACITY_PREFIX = "Campaign running in reduced mailbox capacity:";

function parsePositiveInt(value, fallback) {
  const parsed = Number.parseInt(value, 10);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : fallback;
}

function normalizeEmailAccounts(campaign) {
  return Array.isArray(campaign?.options?.emailAccounts)
    ? campaign.options.emailAccounts.map((email) => String(email || "").trim().toLowerCase()).filter(Boolean)
    : [];
}

async function createRecoveryCampaignLog(campaignId, logMessage) {
  const log = new CampaignLog({ campaignId, logMessage });
  await log.save();
  return log;
}

async function getCampaignStartOfDay(campaignId) {
  const schedule = await CampaignSchedule.findOne({
    campaign: campaignId,
    isDefault: true,
  }).lean();
  const campaignTimezone = schedule?.timezone?.split(" ")[0] || "UTC";
  return moment.tz(campaignTimezone).startOf("day").utc().format();
}

async function getRecoveryCampaignAccountsDetails(emails, startOfDayInCampaignTZ) {
  const results = [];
  const accountsToUse = await Account.find({ email: { $in: emails } });
  const poolIsolationByAccountId = await getCampaignMailboxPoolIsolationSnapshotsForAccounts(
    accountsToUse
  );

  for (const email of emails) {
    let message = null;
    let accountExhausted = false;
    let isPaused = false;

    const accountToUse = accountsToUse.find((account) => account.email === email);
    if (!accountToUse) {
      results.push({ email, status: false, message: `Account details not found for ${email}`, accountExhausted, isPaused, accountToUse: null });
      continue;
    }

    const health = getAccountArchitectureHealthSnapshot(accountToUse);
    const quarantine = getCampaignMailboxQuarantineSnapshot(accountToUse);
    const poolIsolation =
      poolIsolationByAccountId.get(accountToUse?._id?.toString?.() || "") || null;

    if (accountToUse.status === "paused" || health.connectionHealth === "paused") {
      message = `Account is paused: ${email}`;
      isPaused = true;
      results.push({ email, status: false, message, accountExhausted, isPaused, accountToUse, health, quarantine, poolIsolation });
      continue;
    }

    if (quarantine.active) {
      message = `Account is quarantined for campaign sending: ${email}`;
      results.push({ email, status: false, message, accountExhausted, isPaused, accountToUse, health, quarantine, poolIsolation });
      continue;
    }

    if (poolIsolation?.active) {
      message = `Account pool is isolated for campaign sending: ${email}`;
      results.push({ email, status: false, message, accountExhausted, isPaused, accountToUse, health, quarantine, poolIsolation });
      continue;
    }

    if (!health.isOperationalForCampaigns) {
      message = `Account requires attention: ${email} (${health.reconnectReason || health.connectionHealth})`;
      results.push({ email, status: false, message, accountExhausted, isPaused, accountToUse, health, quarantine, poolIsolation });
      continue;
    }

    const emailSentCount = await CampaignEmail.countDocuments({
      from: accountToUse._id,
      createdAt: { $gte: new Date(startOfDayInCampaignTZ) },
    });

    if (emailSentCount >= accountToUse.campaign.dailyLimit) {
      message = `Account max email send from ${email}`;
      accountExhausted = true;
      results.push({ email, status: false, message, accountExhausted, isPaused, accountToUse, health, quarantine, poolIsolation });
      continue;
    }

    if (accountToUse.campaign.dailyLimit <= 0) {
      message = `Daily limit is less than or equal to 0 for ${email}`;
      results.push({ email, status: false, message, accountExhausted, isPaused, accountToUse, health, quarantine, poolIsolation });
      continue;
    }

    results.push({
      email,
      status: true,
      emailSentCount,
      accountExhausted,
      isPaused,
      accountToUse,
      health,
      quarantine,
      poolIsolation,
    });
  }

  return results;
}

function analyzeEmailAccounts(accountsDetails = []) {
  const available = [];
  const paused = [];
  const quarantined = [];
  const poolIsolated = [];
  const exhausted = [];
  const attention = [];

  for (const account of accountsDetails) {
    if (account?.status === true) {
      available.push(account);
      continue;
    }
    if (account?.isPaused) {
      paused.push(account);
      continue;
    }
    if (account?.quarantine?.active) {
      quarantined.push(account);
      continue;
    }
    if (account?.poolIsolation?.active) {
      poolIsolated.push(account);
      continue;
    }
    if (account?.accountExhausted) {
      exhausted.push(account);
      continue;
    }
    attention.push(account);
  }

  return {
    available,
    paused,
    quarantined,
    poolIsolated,
    exhausted,
    attention,
  };
}

function getDegradedEmailCapacityMessage(analysis, accountsDetails) {
  const parts = [];
  const availableCount = analysis?.available?.length || 0;
  const totalCount = accountsDetails.length;

  if (analysis?.paused?.length) {
    parts.push(`${analysis.paused.length} paused`);
  }
  if (analysis?.quarantined?.length) {
    parts.push(`${analysis.quarantined.length} quarantined`);
  }
  if (analysis?.poolIsolated?.length) {
    parts.push(`${analysis.poolIsolated.length} in isolated pools`);
  }
  if (analysis?.exhausted?.length) {
    parts.push(`${analysis.exhausted.length} exhausted`);
  }
  if (analysis?.attention?.length) {
    parts.push(`${analysis.attention.length} requiring attention`);
  }

  if (!parts.length || availableCount <= 0 || availableCount >= totalCount) {
    return "";
  }

  return `${CAMPAIGN_DEGRADED_MAILBOX_CAPACITY_PREFIX} ${parts.join(", ")}. ${availableCount}/${totalCount} email account(s) still available.`;
}

function isRecoverableCampaignState(campaign) {
  const errorMsg = String(campaign?.errorMsg || "");
  const monthlyCapBlocked =
    errorMsg.includes("Monthly sending limit exhausted") ||
    errorMsg.includes("Monthly sending limit exhausted during processing");
  return (
    (campaign?.status === CampaignStatus.Exhausted && !monthlyCapBlocked) ||
    errorMsg.startsWith(CAMPAIGN_DEGRADED_MAILBOX_CAPACITY_PREFIX) ||
    errorMsg.includes("No valid email accounts available") ||
    errorMsg.includes("email account(s) are paused") ||
    errorMsg.includes("Daily email limit reached for all")
  );
}

function buildCampaignRecoveryDecision(campaign, accountsDetails = []) {
  const analysis = analyzeEmailAccounts(accountsDetails);
  const totalAccountCount = accountsDetails.length;
  const availableAccountCount = analysis.available.length;
  const degradedMessage = getDegradedEmailCapacityMessage(analysis, accountsDetails);
  const recoverableState = isRecoverableCampaignState(campaign);

  if (totalAccountCount === 0) {
    return {
      action: "skipped",
      reason: "no_email_accounts",
      status: campaign?.status || "unknown",
      analysis,
      availableAccountCount,
      totalAccountCount,
      errorMsg: campaign?.errorMsg || "",
      changed: false,
    };
  }

  if (availableAccountCount === 0) {
    return {
      action: "skipped",
      reason: "no_available_accounts",
      status: campaign?.status || "unknown",
      analysis,
      availableAccountCount,
      totalAccountCount,
      errorMsg: campaign?.errorMsg || "",
      changed: false,
    };
  }

  if (availableAccountCount < totalAccountCount && degradedMessage) {
    const changed =
      campaign?.status !== CampaignStatus.Active || String(campaign?.errorMsg || "") !== degradedMessage;
    return {
      action: "degraded",
      reason: "partial_capacity_recovered",
      status: CampaignStatus.Active,
      analysis,
      availableAccountCount,
      totalAccountCount,
      errorMsg: degradedMessage,
      changed,
    };
  }

  if (
    recoverableState &&
    (campaign?.status !== CampaignStatus.Active || String(campaign?.errorMsg || ""))
  ) {
    return {
      action: "recovered",
      reason: "healthy_capacity_restored",
      status: CampaignStatus.Active,
      analysis,
      availableAccountCount,
      totalAccountCount,
      errorMsg: "",
      changed: true,
    };
  }

  return {
    action: "skipped",
    reason: "already_healthy",
    status: campaign?.status || "unknown",
    analysis,
    availableAccountCount,
    totalAccountCount,
    errorMsg: campaign?.errorMsg || "",
    changed: false,
  };
}

function buildCampaignRecoveryLogMessage(decision, source) {
  if (decision.action === "recovered") {
    return `Campaign automatically re-evaluated after mailbox recovery (${source}) and healthy capacity is available again.`;
  }
  if (decision.action === "degraded") {
    return `Campaign re-evaluated after mailbox recovery (${source}) and remains active with reduced mailbox capacity.`;
  }
  return null;
}

export function isCampaignRecoverySweepEnabled() {
  return (process.env.CAMPAIGN_RECOVERY_SWEEP_ENABLED || "true").toLowerCase() === "true";
}

export function getCampaignRecoverySweepBatchSize() {
  return parsePositiveInt(process.env.CAMPAIGN_RECOVERY_SWEEP_BATCH_SIZE || "25", 25);
}

export function getCampaignRecoverySweepMinIntervalMs() {
  return parsePositiveInt(process.env.CAMPAIGN_RECOVERY_SWEEP_MIN_INTERVAL_MS || "120000", 120000);
}

export async function reevaluateCampaignRecoveryState(
  campaignId,
  { source = "scheduler", adminUserId = null } = {}
) {
  const campaign = await Campaign.findById(campaignId).lean();
  if (!campaign) {
    return { skipped: true, reason: "campaign_not_found" };
  }

  const emailAccounts = normalizeEmailAccounts(campaign);
  if (!campaign?.isLaunched || emailAccounts.length === 0) {
    return {
      skipped: true,
      reason: !campaign?.isLaunched ? "campaign_not_launched" : "no_email_accounts",
      campaignId: String(campaign._id),
    };
  }

  const now = moment().toDate();
  const hasStarted = campaign.startImmediately || !campaign.startDate || campaign.startDate <= now;
  const hasNotEnded = campaign.runUntilComplete || !campaign.endDate || campaign.endDate >= now;
  if (!hasStarted || !hasNotEnded) {
    return {
      skipped: true,
      reason: "campaign_outside_active_window",
      campaignId: String(campaign._id),
    };
  }

  const startOfDayInCampaignTZ = await getCampaignStartOfDay(campaign._id);
  const accountsDetails = await getRecoveryCampaignAccountsDetails(emailAccounts, startOfDayInCampaignTZ);
  const decision = buildCampaignRecoveryDecision(campaign, accountsDetails);

  recordCampaignRecoveryStateEvent({
    action: decision.action,
    source,
    workspaceId: campaign?.workspaceId?.toString?.() || "unknown",
    campaignId: String(campaign._id),
    status: decision.status,
    availableAccountCount: decision.availableAccountCount,
    totalAccountCount: decision.totalAccountCount,
  });

  if (!decision.changed) {
    return {
      skipped: true,
      reason: decision.reason,
      campaignId: String(campaign._id),
      decision,
    };
  }

  await Campaign.findByIdAndUpdate(campaign._id, {
    status: decision.status,
    errorMsg: decision.errorMsg,
  });

  const logMessage = buildCampaignRecoveryLogMessage(decision, source);
  if (logMessage) {
    await createRecoveryCampaignLog(campaign._id, logMessage);
  }

  logger.info("[CampaignRecovery] Campaign recovery state re-evaluated", {
    campaignId: String(campaign._id),
    workspaceId: campaign?.workspaceId?.toString?.() || null,
    source,
    action: decision.action,
    status: decision.status,
    availableAccountCount: decision.availableAccountCount,
    totalAccountCount: decision.totalAccountCount,
    adminUserId,
  });

  return {
    skipped: false,
    campaignId: String(campaign._id),
    decision,
  };
}

export async function processCampaignRecoverySweep({ batchSize } = {}) {
  const startedAt = Date.now();
  const effectiveBatchSize =
    Number.isInteger(batchSize) && batchSize > 0
      ? batchSize
      : getCampaignRecoverySweepBatchSize();

  const campaigns = await Campaign.find({
    isLaunched: true,
    status: { $in: [CampaignStatus.Active, CampaignStatus.Error, CampaignStatus.Exhausted] },
    "options.emailAccounts.0": { $exists: true },
    $or: [
      { status: CampaignStatus.Error },
      { status: CampaignStatus.Exhausted },
      { errorMsg: { $regex: `^${CAMPAIGN_DEGRADED_MAILBOX_CAPACITY_PREFIX.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}` } },
      { errorMsg: /No valid email accounts available/i },
      { errorMsg: /email account\(s\) are paused/i },
    ],
  })
    .sort({ updatedAt: 1, _id: 1 })
    .limit(effectiveBatchSize)
    .select("_id workspaceId isLaunched status errorMsg options.emailAccounts startImmediately startDate endDate runUntilComplete")
    .lean();

  const summary = {
    scannedCount: campaigns.length,
    recoveredCount: 0,
    degradedCount: 0,
    skippedCount: 0,
    durationMs: 0,
  };

  for (const campaign of campaigns) {
    const result = await reevaluateCampaignRecoveryState(campaign._id, {
      source: "campaign_recovery_sweep",
    });
    if (result?.skipped) {
      summary.skippedCount += 1;
      continue;
    }
    if (result?.decision?.action === "recovered") {
      summary.recoveredCount += 1;
    } else if (result?.decision?.action === "degraded") {
      summary.degradedCount += 1;
    } else {
      summary.skippedCount += 1;
    }
  }

  summary.durationMs = Date.now() - startedAt;
  if (summary.scannedCount > 0) {
    logger.info("[CampaignRecovery] Sweep completed", summary);
  }
  return summary;
}

function isFreshInitialLead(lead) {
  return (
    lead?.status === LeadStatus.NotContacted &&
    Number(lead?.currentSequence || 0) === 0 &&
    Number(lead?.sentCount || 0) === 0 &&
    lead?.isContacted !== true &&
    lead?.isMailSent !== true
  );
}

export async function manuallyReconcileCampaignLeadRecovery(
  leadId,
  { adminUserId = null, source = "admin_manual_recovery" } = {}
) {
  const lead = await LeadsCampaign.findById(leadId)
    .select(
      "_id campaign workspaceId email assignedMailboxId assignmentSource dispatchBlockReason " +
      "recoveryState recoveryReasonCode recoveryTemporary recoveryEligibleAt nextEmailDate " +
      "status currentSequence sentCount isContacted isMailSent"
    )
    .lean();

  if (!lead) {
    return { skipped: true, reason: "lead_not_found" };
  }

  const decision = getCampaignLeadRecoveryDecision(lead, new Date());
  if (!decision.tracked) {
    return { skipped: true, reason: "lead_has_no_recovery_state", leadId: String(lead._id) };
  }

  if (!lead?.assignedMailboxId && lead?.recoveryTemporary === true && isFreshInitialLead(lead)) {
    const updateResult = await LeadsCampaign.updateOne(
      { _id: lead._id },
      {
        $unset: {
          assignmentSource: "",
          lastMailboxAssignmentAt: "",
        },
        $set: {
          dispatchBlockReason: null,
          errorMessage: null,
          nextEmailDate: null,
          ...clearCampaignLeadRecoveryFields(),
        },
      }
    );

    if (Number(updateResult?.modifiedCount || 0) > 0) {
      await createRecoveryCampaignLog(
        lead.campaign,
        `Admin manually released fresh lead ${lead.email || String(lead._id)} from stale recovery state.`
      );
      recordCampaignLeadRecoveryEvent({
        action: "released",
        source,
        reason: "manual_fresh_release",
        recoveryState: lead?.recoveryState || decision.state || "unknown",
        workspaceId: lead?.workspaceId?.toString?.() || "unknown",
        campaignId: lead?.campaign?.toString?.() || "unknown",
        leadId: lead?._id?.toString?.() || "unknown",
        accountId: "unknown",
        temporary: true,
        recoveryEligibleAt: lead?.recoveryEligibleAt || null,
      });
      logger.info("[CampaignRecovery] Admin manually released fresh lead from recovery state", {
        leadId: String(lead._id),
        campaignId: lead?.campaign?.toString?.() || null,
        adminUserId,
      });
      return { skipped: false, action: "released", leadId: String(lead._id) };
    }

    return { skipped: true, reason: "manual_release_not_applied", leadId: String(lead._id) };
  }

  if (!lead?.assignedMailboxId && lead?.recoveryTemporary === true) {
    const updateResult = await LeadsCampaign.updateOne(
      { _id: lead._id },
      {
        $set: {
          dispatchBlockReason: "blocked_mailbox_removed",
          errorMessage: "Manual recovery found missing mailbox ownership and requires operator attention",
          nextEmailDate: null,
          ...buildCampaignLeadRecoveryFields({
            dispatchBlockReason: "blocked_mailbox_removed",
          }),
        },
      }
    );

    if (Number(updateResult?.modifiedCount || 0) > 0) {
      await createRecoveryCampaignLog(
        lead.campaign,
        `Admin manually escalated lead ${lead.email || String(lead._id)} to manual attention after missing mailbox ownership was confirmed.`
      );
      recordCampaignLeadRecoveryEvent({
        action: "manual_attention",
        source,
        reason: "manual_missing_mailbox_escalation",
        recoveryState: "manual_attention",
        workspaceId: lead?.workspaceId?.toString?.() || "unknown",
        campaignId: lead?.campaign?.toString?.() || "unknown",
        leadId: lead?._id?.toString?.() || "unknown",
        accountId: "unknown",
        temporary: false,
        recoveryEligibleAt: null,
      });
      return { skipped: false, action: "manual_attention", leadId: String(lead._id) };
    }
  }

  const result = await reconcileCampaignLeadRecoveryRecord(lead, {
    now: new Date(),
    source,
  });

  if (result?.action && result.action !== "skipped") {
    await createRecoveryCampaignLog(
      lead.campaign,
      `Admin manually reconciled lead ${lead.email || String(lead._id)} recovery state: ${result.action}.`
    );
    logger.info("[CampaignRecovery] Admin manually reconciled lead recovery state", {
      leadId: String(lead._id),
      campaignId: lead?.campaign?.toString?.() || null,
      action: result.action,
      adminUserId,
    });
    return { skipped: false, action: result.action, leadId: String(lead._id) };
  }

  return {
    skipped: true,
    reason: "lead_not_currently_eligible_for_manual_recovery",
    leadId: String(lead._id),
  };
}
