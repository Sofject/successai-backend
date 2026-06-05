import CampaignSchedule from "../campaigns/models/campaign-schedule.model.js";
import CampaignSequence from "../campaigns/models/campaign-sequence.model.js";
import CampaignActivity from "../campaigns/models/campaign-activity.model.js";
import LinkedinUserCache from "../multiChannel/models/linkedinUserCache.model.js"
import Campaign from "../campaigns/models/campaign.model.js";
import Template from "../campaigns/models/templates.models.js";
import HttpErrors from "http-errors";
import * as billingService from "../billing/billing.service.js";
import { getOpenTrack as getFilteredOpenTrack } from "../campaigns/campaign.service.js";
import * as openaiService from "../common/services/openai.service.js";
import * as leadsService from "../leads/leads.service.js";
import Variables from "../campaigns/enum/campaign-variables.js";
import LeadsCampaign from "../leads/models/leads-campaign.model.js";
import * as utils from "../common/utils/utils.js";
import CampaignStatus from "../campaigns/enum/campaign-status.enum.js";
import CampaignActivityType from "../campaigns/enum/campaign-activity-type.enum.js";
import CampaignEmail from "../campaigns/models/campaign-email.model.js";
import CampaignReply from "../campaigns/models/campaign-reply.model.js";
import ReplyMappingFailure from "../campaigns/models/reply-mapping-failure.model.js";
import moment from "moment-timezone";
import Linkedin from "../common/services/unipile/linkedin.js";
import LinkTrack from "../campaigns/models/campaign-link-track.models.js";
import * as accountService from "../account/account.service.js";
import * as googleService from "../common/services/google.service.js";
import { google } from "googleapis";
import { v4 as uuidv4 } from "uuid";
import {
  sendCampaignEmail,
} from "./email-v2.service.js";
import {
  checkEmailConfig,
  sendTestEmail,
} from "../common/services/smtp.service.js";
import {
  inlineQuillClassesToStyles,
  replacePTags,
  convertToPlainText,
} from "../mailer/provider-router/payload-builder.service.js";
import jsdom from "jsdom";
import { ImapFlow } from "imapflow";
import mailparser from "mailparser";
import LeadStatus from "../leads/enum/lead-status.enum.js";
import { resetLeadForFreshCampaignInsert } from "../leads/services/campaign-lead-reset.service.js";
import logger from "../common/utils/logger.js";
import mongoose from "mongoose";
import Account from "../account/models/account.model.js";
import * as warmupService from "../warmup/warmup.service.js";
import * as uniboxService from "../unibox/unibox.service.js";
import * as mailerService from "../mailer/mailer.service.js";
import _ from "lodash";
import Provider from "../account/enum/provider.enum.js";
import CampaignEmailLabel from "../campaigns/models/campaign-email-label.model.js";
import User from "../user/models/user.model.js";
import { addOrUpdateEmailAnalytics } from "../monitor/monitor.service.js";
import WarmupEmail from "../warmup/models/warmup-email.model.js";
import QueueCampaign from "../campaigns/models/queue-campagin.model.js";
import ErrorLog from "../campaigns/models/email-error-logs.model.js";
import QueuedWarmup from "../warmup/models/queued-warmup-email.model.js";
import { Mutex } from "async-mutex";
import * as crypto from "crypto";
import { pingSite24x7 } from "../common/utils/cronMonitorSite24x7.js";
import Constants, { isV2EnabledForAccount } from "../common/utils/constants.js";
import rollbar from "../common/utils/rollbar.js";
// import Constants from "../common/utils/constants.js";
// import { generateIntercomEvent } from "../common/utils/intercom.js";
import handleIncomingWebhook from "../common/utils/handleIncomingWebhook.js";
import EventOptions from "../integration/enum/webhook-inegration.enum.js";
import Event from "../integration/models/Intergration-webhook.model.js";
import * as workspaceService from "../workSpaces/workSpace.service.js";
import handleWebhook from "../integration/integrationEvents.js";
const { JSDOM } = jsdom;
import { PromisePool } from "@supercharge/promise-pool";
import { parseGmailMessageToEmailEngineFormat } from "./gmail-reply-parser.js";
import { createLog } from "../account/account.controller.js";
import WorkSpace from "../workSpaces/models/workSpace.model.js";
import AccountStatus from "../account/enum/account-status.enum.js";
import WarmupStatus from "../account/enum/warmup-status.enum.js";
import eEngineStatus from "../account/enum/eEngine-Status.js";
import {
  acquireMailboxDispatchLease,
  createMailboxDispatchLeaseToken,
  getMailboxDispatchLeaseRenewIntervalMs,
  isMailboxDispatchLeaseEnabled,
  releaseMailboxDispatchLease,
  renewMailboxDispatchLease,
} from "./mailbox-dispatch-lease.service.js";
import { getAccountInflightCounts, getAccountInflightMax } from "./account-inflight-guard.service.js";
import {
  releaseAccountDailyCapSlot,
  releaseCampaignDailyCapSlot,
  reserveAccountDailyCapSlot,
  reserveCampaignDailyCapSlot,
} from "./account-daily-cap.service.js";
import {
  acquireMailboxCooldownSlot,
  createMailboxCooldownToken,
  finalizeMailboxCooldownSlot,
  getMailboxCooldownLockTtlMs,
  getMailboxCooldownMsForAccount,
  releaseMailboxCooldownSlot,
} from "./mailbox-cooldown.service.js";
import { syncLeadStateFromCampaignHistory } from "./campaign-lead-state.service.js";
import { getAccountArchitectureHealthSnapshot } from "../account/account-architecture-health.service.js";
import * as azureService from "../common/services/azure.service.js";

const NON_ACTIONABLE_REPLY_LABELS = new Set(["Other"]);
const SCHEDULE_WEEKDAY_NAMES = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

const escapeReplyLabelRegex = (value = "") => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

async function getV2CampaignCreatedByFilter() {
  const v2UserIds = await User.find({ v2CampaignAccess: true }).distinct("_id");
  if (v2UserIds.length === 0) return null; // no V2 users — skip tick
  return { createdBy: { $in: v2UserIds } };
}

async function resolveReplyLabelByName(labelName) {
  if (!labelName || typeof labelName !== "string") return null;

  const normalizedLabelName = labelName.trim();
  if (!normalizedLabelName) return null;

  return CampaignEmailLabel.findOne({
    name: { $regex: `^\\s*${escapeReplyLabelRegex(normalizedLabelName)}\\s*$`, $options: "i" },
    workspaceId: { $exists: false }
  }).lean();
}

async function shouldApplyReplyLabel({ campaignEmail, nextLabel }) {
  if (!nextLabel?._id) {
    return { apply: false, reason: "missing_resolved_label", currentLabelName: null };
  }

  if (!campaignEmail?.label) {
    return { apply: true, reason: "no_existing_label", currentLabelName: null };
  }

  const currentLabel = await CampaignEmailLabel.findById(campaignEmail.label).select("name").lean();
  const currentLabelName = currentLabel?.name?.trim() || null;
  const nextLabelName = nextLabel?.name?.trim() || null;

  if (!currentLabelName) {
    return { apply: true, reason: "existing_label_not_found", currentLabelName };
  }

  if (String(campaignEmail.label) === String(nextLabel._id)) {
    return { apply: false, reason: "same_label", currentLabelName };
  }

  if (
    nextLabelName &&
    NON_ACTIONABLE_REPLY_LABELS.has(nextLabelName) &&
    currentLabelName &&
    !NON_ACTIONABLE_REPLY_LABELS.has(currentLabelName)
  ) {
    return { apply: false, reason: "prevent_non_actionable_downgrade", currentLabelName };
  }

  return { apply: true, reason: "label_changed", currentLabelName };
}
import { addToCampaignVerificationLookupQueue } from "../workers/leadQueues.js";
import MultiChannel from "../multiChannel/models/multichannel.model.js";
import { updateOnboardingAttributes } from "../common/utils/intercom.js";
import WorkspacePlan from "../billing/models/workspace-plan.model.js";
import SequenceVariant from "../campaigns/models/sequence-variant.model.js";
import HubspotSettings from "../integration/models/hubspotSetting.model.js";
import { autoDealCreateAtHubspot } from '../integration/hubspot/controller.js';
import { updateContactLabelAtHubspotSide } from '../integration/hubspot/service.js';
import { deleteImagesFromS3, duplicateImageAndReplaceUrl, uploadImage, cleanImageUrlsInBody } from "../common/utils/uploadImg.js";
import CampaignLog from "../campaigns/models/campaign-logs.model.js";
import { getChangeSummary } from "../common/utils/log-helper.js";
import LinkedinLimits from "../multiChannel/models/linkedinLimits.model.js";
import { getEmailErrorDetails } from "../common/utils/emailErrorCodes.js";
import blocklistImportType from "../warmup/enum/blocklist-import-type.enum.js";
import WarmupBlocklist from "../warmup/models/warmup-blocklist.model.js";
import sanitizeHtml from "sanitize-html";
import { SequencesType } from "../campaigns/enum/campaign-sequences-type.enum.js";
import CampaignErrorLog from "../campaigns/models/campaign-error-log.models.js";
import Integrations from "../integration/models/Integration.model.js";
import { applyMailboxPolicy } from "./mailbox-policy.service.js";
import {
  recordCampaignTickMetrics,
  recordCampaignLeadRecoveryEvent,
  recordCampaignLeadReconciliationSweep,
  recordCampaignRecoverySweep,
  recordCampaignLeadRecoverySweep,
  recordCampaignMailboxPoolIsolationEvent,
  recordAccountFairnessDecision,
  recordCampaignMailboxQuarantineEvent,
  recordCampaignDeliverabilityReadinessEvent,
  recordMailboxDispatchLifecycle,
  recordMailboxDueRegistration,
  recordMailboxOwnershipDecision,
  recordMailboxPolicyDecision,
  recordMailboxShadowBucket,
  recordMailboxShadowPlan,
  recordPrimaryDispatchDecision,
  recordSendRateLimitDecision,
} from "./ops-metrics.service.js";
import {
  consumeSendRateQuota,
  getPrimaryDispatchQueueDepth,
  normalizeDispatchProvider,
  shouldRefreshPrimaryDispatchQueueState,
} from "./send-rate-governor.service.js";
import { recordDuration, recordMetric } from "./idempotency-ops-metrics.service.js";
import {
  enqueueCampaignSendIntent,
  isPipelinePrimaryPathEnabled,
} from "../workers/pipelineProducer.js";
import {
  getAccountFairnessWindowKey,
  isAccountFairnessEnabled,
  recordFairAccountServed,
  tryClaimFairAccountTurn,
} from "./account-fairness.service.js";
import {
  buildMailboxShadowPlan,
  hydrateLeadMailboxOwnershipFromHistory,
} from "./mailbox-shadow-planner.service.js";
import {
  enqueueMailboxDispatchJob,
  enqueueMailboxDispatchShadow,
  isMailboxFirstExecutionEnabled,
  isMailboxDispatchShadowQueueEnabled,
} from "../workers/mailboxDispatchQueue.js";
import {
  registerCampaignMailboxesForDueScheduler,
} from "./mailbox-due-scheduler.service.js";
import { getMailboxCooldownState } from "./mailbox-cooldown.service.js";
import {
  buildCampaignMailboxQuarantineFilter,
  getCampaignMailboxQuarantineSnapshot,
} from "./campaign-mailbox-quarantine.service.js";
import { getCampaignMailboxContainmentState } from "./campaign-mailbox-containment.service.js";
import {
  buildCampaignLeadRecoveryFields,
  clearCampaignLeadRecoveryFields,
} from "./campaign-lead-recovery.service.js";
import {
  buildCampaignLaunchReadinessSummary,
  buildInlineContentRiskAdvisories,
  getCampaignDeliverabilityReadinessForCampaign,
  shouldBlockCampaignLaunchFromDeliverability,
  summarizeTopCampaignDeliverabilityIssues,
} from "./campaign-deliverability-readiness.service.js";
import {
  CAMPAIGN_LEAD_OWNERSHIP_RELEASE_REASON,
  releaseFreshLeadsFromMailboxOwnership,
} from "./campaign-lead-ownership-recovery.service.js";
import {
  FOLLOWUP_CONTINUITY_ACTION,
  FOLLOWUP_CONTINUITY_DISPATCH_BLOCK_REASON,
  resolveFollowupMailboxContinuationDecision,
} from "./campaign-followup-continuity.service.js";
import {
  getCampaignLeadRecoverySweepBatchSize,
  getCampaignLeadRecoverySweepMinIntervalMs,
  isCampaignLeadRecoverySweepEnabled,
  processCampaignLeadRecoverySweep,
} from "./campaign-lead-recovery-sweep.service.js";
import {
  getCampaignLeadReconciliationBatchSize,
  getCampaignLeadReconciliationMinIntervalMs,
  isCampaignLeadReconciliationEnabled,
  processCampaignLeadReconciliationSweep,
} from "./campaign-lead-reconciliation.service.js";
import {
  getCampaignRecoverySweepBatchSize,
  getCampaignRecoverySweepMinIntervalMs,
  isCampaignRecoverySweepEnabled,
  processCampaignRecoverySweep,
} from "./campaign-recovery.service.js";
import { getCampaignMailboxPoolIsolationSnapshotsForAccounts } from "./campaign-mailbox-pool-isolation.service.js";
import {
  recordLinkedinAccountCapacity,
  recordLinkedinLifecycle,
} from "../linkedin/linkedin-ops-metrics.service.js";

const linkedinService = new Linkedin();
const MAILBOX_ASSIGNMENT_SOURCE = Object.freeze({
  INITIAL_SEND: "initial_send",
  FOLLOWUP_CONTINUATION: "followup_continuation",
});
const DISPATCH_BLOCK_REASON = Object.freeze({
  MAILBOX_REMOVED: "blocked_mailbox_removed",
  MAILBOX_QUARANTINED: "blocked_mailbox_quarantined",
  POOL_ISOLATED: "blocked_pool_isolated",
  FOLLOWUP_MAILBOX_TEMPORARILY_UNAVAILABLE: FOLLOWUP_CONTINUITY_DISPATCH_BLOCK_REASON,
});
const CAMPAIGN_DEGRADED_MAILBOX_CAPACITY_PREFIX = "Campaign running in reduced mailbox capacity:";
let campaignLeadRecoverySweepInFlight = false;
let campaignLeadRecoverySweepLastStartedAt = 0;
let campaignLeadReconciliationInFlight = false;
let campaignLeadReconciliationLastStartedAt = 0;
let campaignRecoverySweepInFlight = false;
let campaignRecoverySweepLastStartedAt = 0;

const workspaceMutexes = new Map();
const mailboxMutexes = new Map();
const isPipelinePrimaryDispatchEnabled = () =>
  isPipelinePrimaryPathEnabled() &&
  (process.env.PIPELINE_V2_ENABLED || "false").toLowerCase() === "true";

function normalizeCampaignAccountEmail(value) {
  if (!value || typeof value !== "string") return null;
  const normalized = value.trim().toLowerCase();
  return normalized.includes("@") ? normalized : null;
}

function getDispatchAccountIdentity(account = {}) {
  const accountObj = account?.account_obj || account;
  return {
    accountId: account?._id || accountObj?._id || null,
    workspaceId: account?.workspaceId || accountObj?.workspaceId || null,
    provider: normalizeDispatchProvider(account?.provider || accountObj?.provider),
    email: accountObj?.email || account?.email || null,
  };
}

async function buildWorkspacePrimaryDispatchContexts(campaignsByWorkspace = {}) {
  const workspaceEmails = new Map();
  for (const [workspaceId, campaigns] of Object.entries(campaignsByWorkspace || {})) {
    const emailSet = new Set();
    for (const campaign of campaigns || []) {
      const configuredEmails = Array.isArray(campaign?.options?.emailAccounts)
        ? campaign.options.emailAccounts
        : [];
      for (const email of configuredEmails) {
        const normalized = normalizeCampaignAccountEmail(email);
        if (normalized) emailSet.add(normalized);
      }
    }
    workspaceEmails.set(workspaceId, emailSet);
  }

  const workspaceIds = Array.from(workspaceEmails.keys())
    .filter((workspaceId) => mongoose.Types.ObjectId.isValid(workspaceId))
    .map((workspaceId) => new mongoose.Types.ObjectId(workspaceId));
  const allEmails = Array.from(
    new Set(
      Array.from(workspaceEmails.values()).flatMap((emailSet) => Array.from(emailSet.values()))
    )
  );

  if (!workspaceIds.length || !allEmails.length) {
    return {};
  }

  const accounts = await Account.find(
    {
      workspaceId: { $in: workspaceIds },
      email: { $in: allEmails },
      status: AccountStatus.Connected,
      isPaused: false,
      "campaign.dailyLimit": { $gt: 0 },
      ...buildCampaignMailboxQuarantineFilter(),
      $or: [
        { accountError: { $exists: false } },
        { accountError: null },
        { accountError: "" },
      ],
    },
    {
      workspaceId: 1,
      email: 1,
      provider: 1,
    }
  ).lean();

  const providerByWorkspaceAndEmail = new Map();
  for (const account of accounts) {
    const workspaceId = String(account?.workspaceId || "");
    const email = normalizeCampaignAccountEmail(account?.email);
    if (!workspaceId || !email) continue;
    providerByWorkspaceAndEmail.set(
      `${workspaceId}:${email}`,
      normalizeDispatchProvider(account?.provider)
    );
  }

  const result = {};
  for (const [workspaceId, emailSet] of workspaceEmails.entries()) {
    const providers = new Set();
    for (const email of emailSet.values()) {
      const provider = providerByWorkspaceAndEmail.get(`${workspaceId}:${email}`);
      if (provider) providers.add(provider);
    }
    result[workspaceId] = {
      activeProviders: Array.from(providers),
    };
  }

  return result;
}

async function checkCampaignCanSend(campaign) {
  try {
    // Check 1: Schedule window
    const scheduleList = await getCanonicalDefaultCampaignSchedule(campaign?._id, { repair: false });

    if (scheduleList?.from && scheduleList?.to && scheduleList?.timezone) {
      const timezone = scheduleList.timezone.split(" ")[0];
      const day = moment.tz(timezone).format("ddd");
      const currentTime = moment(moment.tz(timezone).format("h:mm A"), "hh:mm A");
      const rangeStartTime = moment(scheduleList.from, "hh:mm A");
      const rangeEndTime = moment(scheduleList.to, "hh:mm A");
      const isWithinRange = currentTime.isBetween(rangeStartTime, rangeEndTime);

      if (!scheduleList[day.toLowerCase()]) {
        return false; // Outside schedule day
      }
      if (!isWithinRange) {
        return false; // Outside schedule time
      }
    }

    // Check 2: Daily send limit
    const campaignTimezone = scheduleList?.timezone?.split(" ")[0] || "UTC";
    const startOfDayInCampaignTZ = moment
      .tz(campaignTimezone)
      .startOf("day")
      .utc()
      .format();

    const [alreadySentToday, alreadyInQueue] = await Promise.all([
      CampaignEmail.countDocuments({
        campaign_id: campaign?._id,
        createdAt: { $gte: new Date(startOfDayInCampaignTZ) },
        $or: [
          { sequence_type: { $nin: [SequencesType.LINKEDIN_CONNECT, SequencesType.LINKEDIN_MESSAGE, SequencesType.LINKEDIN_INMAIL] } },
          { subject: { $nin: ["LINKEDIN INVITE", "LINKEDIN MESSAGE", "LINKEDIN INMAIL"] } }
        ]
      }),
      QueueCampaign.countDocuments({
        campaign_id: campaign?._id,
        createdAt: { $gte: new Date(startOfDayInCampaignTZ) },
        $or: [
          { sequence_type: { $nin: [SequencesType.LINKEDIN_CONNECT, SequencesType.LINKEDIN_MESSAGE, SequencesType.LINKEDIN_INMAIL] } },
          { subject: { $nin: ["LINKEDIN INVITE", "LINKEDIN MESSAGE", "LINKEDIN INMAIL"] } }
        ]
      }),
    ]);

    const totalAlreadySentCount = (alreadySentToday ?? 0) + (alreadyInQueue ?? 0);
    const dailyLimit = parseInt(campaign?.options?.dailyMaxLimit || 0, 10);

    if (dailyLimit > 0 && totalAlreadySentCount >= dailyLimit) {
      return false; // Daily limit reached
    }

    return true; // Can send
  } catch (err) {
    logger.error('[checkCampaignCanSend] Check failed', {
      campaignId: campaign?._id,
      error: err.message,
    });
    return true; // On error, allow to prevent blocking
  }
}

async function buildWorkspaceAccountCompetitionIndex(campaignsByWorkspace = {}) {
  const workspaceIndexes = {};

  for (const [workspaceId, campaigns] of Object.entries(campaignsByWorkspace || {})) {
    const accountCampaignMap = new Map();

    for (const campaign of campaigns) {
      const campaignId = campaign?._id?.toString?.();
      if (!campaignId) continue;

      const configuredEmails = Array.isArray(campaign?.options?.emailAccounts)
        ? campaign.options.emailAccounts
        : [];

      for (const configuredEmail of configuredEmails) {
        const normalizedEmail = normalizeCampaignAccountEmail(configuredEmail);
        if (!normalizedEmail) continue;

        if (!accountCampaignMap.has(normalizedEmail)) {
          accountCampaignMap.set(normalizedEmail, new Set());
        }
        accountCampaignMap.get(normalizedEmail).add(campaignId);
      }
    }

    workspaceIndexes[workspaceId] = Object.fromEntries(
      Array.from(accountCampaignMap.entries()).map(([email, campaignIds]) => [
        email,
        Array.from(campaignIds).sort(),
      ])
    );
  }

  return workspaceIndexes;
}

function getWorkspaceMutex(workspaceId) {
  if (!workspaceMutexes.has(workspaceId)) {
    workspaceMutexes.set(workspaceId, new Mutex());
  }
  return workspaceMutexes.get(workspaceId);
}

function getMailboxMutex(mailboxId) {
  if (!mailboxMutexes.has(mailboxId)) {
    mailboxMutexes.set(mailboxId, new Mutex());
  }
  return mailboxMutexes.get(mailboxId);
}

export async function createCampaign(name, user, tz, tzFormat, workspaceId) {
  const lowercaseName = name.toLowerCase();
  const userCampaigns = await Campaign.find({
    createdBy: user._id,
    workspaceId: workspaceId,
  });

  const checkDuplicateCampaign = userCampaigns.find(
    (campaign) => campaign.name.toLowerCase() === lowercaseName
  );
  if (checkDuplicateCampaign) {
    throw new HttpErrors.Conflict("Campaign with same name already exists");
  }
  const options = {
    emailAccounts: [],
    dailyMaxLimit: "20",
    stopOnReply: true,
    stopOnAutoReply: true,
    trackOpen: true,
    trackClickedLink: false,
    textOnly: false,
  };

  // Default: Start now and run until complete (no end date)
  const startDate = moment.tz(new Date(), tz).startOf("day").toDate();
  const campaign = await Campaign.create({
    name,
    options,
    createdBy: user,
    startDate,
    startImmediately: true,
    endDate: null,
    workspaceId,
    isCampaignTimezone: true,
    // By default campaigns start now and run until complete with no end date.
    // Users can customize this on the schedule screen.
    runUntilComplete: true,
  });
  await createSchedule(
    {
      name: "Default",
      isDefault: true,
      from: "9:00 AM",
      to: "6:00 PM",
      timezone: tzFormat,
    },
    campaign,
    user,
  );
  await populateCampaignSchedule(campaign);
  return campaign;
}

export async function duplicateCampaign(name, keepSchedule, includeLeads, campaignId, workspaceId) {
  const lowercaseName = name.toLowerCase().trim();

  const userCampaigns = await Campaign.find({
    workspaceId: workspaceId,
  });

  const existingCampaign = userCampaigns.find(
    (campaign) => campaign?.name.toLowerCase() === lowercaseName
  );

  if (existingCampaign) {
    throw new Error("Campaign with the same name already exists");
  }

  const originalCampaign = await Campaign.findById(campaignId)
    .populate("schedules")
    .populate({ path: "sequences", populate: { path: "variants" } });

  if (!originalCampaign) {
    throw new Error("Original campaign not found");
  }

  // Get timezone from the original campaign's default schedule, fallback to America/New_York
  let tz = "America/New_York";
  if (originalCampaign.schedules && originalCampaign.schedules.length > 0) {
    const defaultSchedule = originalCampaign.schedules.find(s => s.isDefault) || originalCampaign.schedules[0];
    if (defaultSchedule?.timezone) {
      tz = defaultSchedule.timezone.split(" ")[0];
    }
  }

  const options =
    originalCampaign.options || {
      emailAccounts: [],
      dailyMaxLimit: "20",
      stopOnReply: true,
      stopOnAutoReply: true,
      trackOpen: true,
      trackClickedLink: false,
      textOnly: false,
    };

  const startDate = !keepSchedule
    ? moment.tz(new Date(), tz).startOf("day").toDate()
    : originalCampaign?.startDate;
  const endDate = !keepSchedule
    ? moment.tz(new Date(), tz).add(1, "days").endOf("day").toDate()
    : originalCampaign?.endDate;

  const newCampaign = await Campaign.create({
    name,
    options,
    createdBy: originalCampaign?.createdBy,
    workspaceId: originalCampaign?.workspaceId,
    startDate,
    endDate,
    runUntilComplete: originalCampaign?.runUntilComplete || false,
    startImmediately: originalCampaign?.startImmediately ?? true,
    isCampaignTimezone: originalCampaign?.isCampaignTimezone || false,
  });

  if (keepSchedule) {
    await createSchedules(originalCampaign?.schedules || [], newCampaign);
  } else {
    await createSchedule(
      {
        name: "Default",
        isDefault: true,
        from: "9:00 AM",
        to: "6:00 PM",
        timezone: "America/New_York (GMT-05:00)",
      },
      newCampaign,
      newCampaign?.createdBy
    );
  }

  await populateCampaignSchedule(newCampaign);

  if (includeLeads) {
    await duplicateLeads(originalCampaign?._id, newCampaign?._id);
  }

  await createSequences(originalCampaign.sequences || [], newCampaign);

  return newCampaign;
}

export async function createSequences(originalSequences, newCampaign) {
  const sequencePromises = originalSequences.map(async (origSequence) => {
    const newSequenceData = {
      step: origSequence?.step,
      waitDays: origSequence?.waitDays,
      accountId: origSequence?.accountId,
      campaign: newCampaign?._id,
      createdBy: origSequence?.createdBy,
    };

    const newSequence = await CampaignSequence.create(newSequenceData);

    let variants = [];
    if (origSequence?.variants && origSequence?.variants.length > 0) {
      variants = origSequence.variants;
    } else {
      variants = await SequenceVariant.find({ sequenceId: origSequence?._id });
    }

    const variantPromises = variants.map((variant) => {
      const newVariantData = {
        name: variant?.name,
        subject: variant?.subject,
        body: variant?.body,
        type: variant?.type,
        isActive: variant?.isActive,
        sendMessageImmediately: variant?.sendMessageImmediately || false,
        sequenceId: newSequence?._id,
        accountId: variant?.accountId,
      };
      return SequenceVariant.create(newVariantData);
    });
    await Promise.all(variantPromises);
  });

  await Promise.all(sequencePromises);
}

export async function createSchedules(schedules, newCampaign) {
  const schedulePromises = schedules.map((schedule) => {
    return createSchedule(
      {
        name: schedule.name,
        isDefault: schedule.isDefault,
        from: schedule.from,
        to: schedule.to,
        timezone: schedule.timezone,
        sun: schedule.sun,
        mon: schedule.mon,
        tue: schedule.tue,
        wed: schedule.wed,
        thu: schedule.thu,
        fri: schedule.fri,
        sat: schedule.sat,
      },
      newCampaign,
      newCampaign?.createdBy
    );
  });
  await Promise.all(schedulePromises);
}

export async function duplicateLeads(originalCampaignId, newCampaignId) {
  const leads = await LeadsCampaign.find({ campaign: originalCampaignId }).lean();

  if (!leads?.length) {
    return;
  }

  const leadsData = leads.map((lead) =>
    resetLeadForFreshCampaignInsert(lead, {
      campaign: newCampaignId,
    })
  );

  await LeadsCampaign.insertMany(leadsData);
}

// export async function getCampaignById(id,workspace) {
//   return Campaign.findById({ _id : id, workspaceId : workspace._id }).populate("schedules").populate("sequences");
// }
export async function getCampaignById(id, workspace) {
  return Campaign.findOne({ _id: id, workspaceId: workspace._id })
    .populate("schedules")
    .populate({
      path: "sequences",
      populate: {
        path: "variants",
      },
    });
}

export function getCampaign(filter) {
  return Campaign.findOne(filter);
}

export function getCampaignNames(workspace) {
  return Campaign.find({ workspaceId: workspace }).select("name").sort({ createdAt: -1 });
}

export function getAllCampaign(query, options) {
  return Campaign.find(query).sort({ createdAt: -1 });
}

export function getAllCampaignById(query, email) {
  return Campaign.find({
    ...query,
    "options.emailAccounts": email,
  }).sort({ createdAt: -1 });
}

export async function getAccountAnalytics(start, end, filter, workspaceId) {
  const workspace = await WorkSpace.findById(workspaceId);
  const timezone = workspace?.timezone?.split(" ")[0];

  const startDate = moment
    .tz(parseInt(start), timezone)
    .startOf("day")
    .toDate();
  const endDate = moment.tz(parseInt(end), timezone).endOf("day").toDate();
  const query = {};

  query.workspaceId = workspaceId;

  switch (filter) {
    case CampaignStatus.Paused:
      query.status = CampaignStatus.Paused;
      break;

    case CampaignStatus.Completed:
      query.status = CampaignStatus.Completed;
      break;

    case CampaignStatus.Active:
      query.status = CampaignStatus.Active;
      break;
  }

  const campaigns = await Campaign.find(query).select("_id");
  const campaginIds = campaigns.map((campaign) => campaign?._id)
  const totalInterestedCount = await uniboxService.getInterestedReplyCount(startDate, endDate, campaginIds);
  const totalEngagedCount = await uniboxService.getEngagedReplyCount(startDate, endDate, campaginIds);

  // const graph = await CampaignActivity.aggregate([
  //   {
  //     $match: {
  //       campaign_id: { $in: campaigns.map((campaign) => campaign._id) },
  //       createdAt: { $gte: startDate, $lte: endDate },
  //     },
  //   },
  //   {
  //     $group: {
  //       _id: {
  //         $dateToString: {
  //           format: "%Y-%m-%d",
  //           date: "$createdAt",
  //           timezone: timezone,
  //         },
  //       },
  //       sent: {
  //         $sum: { $cond: { if: { $eq: ["$type", "sent"] }, then: 1, else: 0 } },
  //       },
  //       open: {
  //         $sum: { $cond: { if: { $eq: ["$type", "open"] }, then: 1, else: 0 } },
  //       },
  //       uniqueOpen: {
  //         $sum: {
  //           $cond: { if: { $eq: ["$type", "unique_open"] }, then: 1, else: 0 },
  //         },
  //       },
  //       reply: {
  //         $sum: {
  //           $cond: { if: { $eq: ["$type", "reply"] }, then: 1, else: 0 },
  //         },
  //       },
  //       click: {
  //         $sum: {
  //           $cond: { if: { $eq: ["$type", "click"] }, then: 1, else: 0 },
  //         },
  //       },
  //       uniqueClick: {
  //         $sum: {
  //           $cond: { if: { $eq: ["$type", "unique_click"] }, then: 1, else: 0 },
  //         },
  //       },
  //     },
  //   },
  // ]);

  const graph = await CampaignActivity.aggregate([
    {
      $match: {
        campaign_id: { $in: campaigns.map((c) => c._id) },
        createdAt: { $gte: startDate, $lte: endDate },
      },
    },
    {
      $facet: {
        allStats: [
          {
            $group: {
              _id: {
                $dateToString: {
                  format: "%Y-%m-%d",
                  date: "$createdAt",
                  timezone: timezone,
                },
              },
              sent: {
                $sum: { $cond: [{ $eq: ["$type", "sent"] }, 1, 0] },
              },
              open: {
                $sum: { $cond: [{ $eq: ["$type", "open"] }, 1, 0] },
              },
              reply: {
                $sum: { $cond: [{ $eq: ["$type", "reply"] }, 1, 0] },
              },
              click: {
                $sum: { $cond: [{ $eq: ["$type", "click"] }, 1, 0] },
              },
              uniqueClick: {
                $sum: { $cond: [{ $eq: ["$type", "unique_click"] }, 1, 0] },
              },
            },
          },
        ],
        uniqueOpen: [
          { $match: { type: "open" } },
          {
            $addFields: {
              openDate: {
                $dateToString: {
                  format: "%Y-%m-%d",
                  date: "$createdAt",
                  timezone: timezone,
                },
              },
            },
          },
          { $sort: { createdAt: 1 } },
          {
            $group: {
              _id: "$lead_id",
              firstOpenDate: { $first: "$openDate" },
            },
          },
          {
            $group: {
              _id: "$firstOpenDate",
              uniqueOpen: { $sum: 1 },
            },
          },
        ],
      },
    },
    {
      $project: {
        merged: {
          $map: {
            input: "$allStats",
            as: "stat",
            in: {
              $mergeObjects: [
                "$$stat",
                {
                  uniqueOpen: {
                    $let: {
                      vars: {
                        match: {
                          $arrayElemAt: [
                            {
                              $filter: {
                                input: "$uniqueOpen",
                                as: "uo",
                                cond: { $eq: ["$$uo._id", "$$stat._id"] },
                              },
                            },
                            0,
                          ],
                        },
                      },
                      in: { $ifNull: ["$$match.uniqueOpen", 0] },
                    },
                  },
                },
              ],
            },
          },
        },
      },
    },
    { $unwind: "$merged" },
    { $replaceRoot: { newRoot: "$merged" } },
    { $sort: { _id: 1 } },
  ]);  

  const total = await CampaignActivity.aggregate([
    {
      $match: {
        campaign_id: { $in: campaigns.map((campaign) => campaign._id) },
        createdAt: { $gte: startDate, $lte: endDate },
      },
    },
    {
      $group: {
        _id: null,
        sent: {
          $sum: { $cond: { if: { $eq: ["$type", "sent"] }, then: 1, else: 0 } },
        },
        open: {
          $sum: { $cond: { if: { $eq: ["$type", "open"] }, then: 1, else: 0 } },
        },
        reply: {
          $sum: {
            $cond: { if: { $eq: ["$type", "reply"] }, then: 1, else: 0 },
          },
        },
        click: {
          $sum: {
            $cond: { if: { $eq: ["$type", "click"] }, then: 1, else: 0 },
          },
        },
        opportunities: {
          $addToSet: {
            $cond: {
              if: { $eq: ["$type", "reply"] },
              then: "$lead_id",
              else: "$$REMOVE",
            },
          },
        },
      },
    },
    {
      $addFields: {
        opportunities: totalInterestedCount,
        engaged: totalEngagedCount,
      },
    },
  ]);

  return { graph, total: total[0] };
}

export async function getCampaignAnalyticsGraphData(
  id,
  start,
  end,
  userTimezone,
  allData = false
) {
  const contactedCount = await LeadsCampaign.countDocuments({
    campaign: id,
    status: { $in: ["contacted", "completed"] },
  });
  const campaign = await Campaign.findById({ _id: id });
  const campaignTimeZone = await resolveCampaignTimezone(campaign, { allData, repair: true });
  let startDate = utils.convertTimestampToTimezone(start, campaignTimeZone);
  let endDate = utils.convertTimestampToTimezone(end, campaignTimeZone);
  startDate = startDate.startOf("day").toDate();
  endDate = endDate.endOf("day").toDate();
  const totalInterestedCount = await uniboxService.getInterestedReplyCount(startDate, endDate, id);
  // const graph = await CampaignActivity.aggregate([
  //   {
  //     $match: {
  //       campaign_id: new mongoose.Types.ObjectId(id),
  //       createdAt: { $gte: startDate, $lte: endDate },
  //     },
  //   },
  //   {
  //     $group: {
  //       _id: {
  //         $dateToString: {
  //           format: "%Y-%m-%d",
  //           date: "$createdAt",
  //           timezone: campaignTimeZone,
  //         },
  //       },
  //       sent: {
  //         $sum: { $cond: { if: { $eq: ["$type", "sent"] }, then: 1, else: 0 } },
  //       },
  //       bounce: {
  //         $sum: {
  //           $cond: { if: { $eq: ["$type", "bounce"] }, then: 1, else: 0 },
  //         },
  //       },
  //       open: {
  //         $sum: { $cond: { if: { $eq: ["$type", "open"] }, then: 1, else: 0 } },
  //       },
  //       uniqueOpen: {
  //         $sum: {
  //           $cond: { if: { $eq: ["$type", "unique_open"] }, then: 1, else: 0 },
  //         },
  //       },
  //       reply: {
  //         $sum: {
  //           $cond: { if: { $eq: ["$type", "reply"] }, then: 1, else: 0 },
  //         },
  //       },
  //       click: {
  //         $sum: {
  //           $cond: { if: { $eq: ["$type", "click"] }, then: 1, else: 0 },
  //         },
  //       },
  //       uniqueClick: {
  //         $sum: {
  //           $cond: { if: { $eq: ["$type", "unique_click"] }, then: 1, else: 0 },
  //         },
  //       },
  //       linkedinInviteSent: {
  //         $sum: {
  //           $cond: {
  //             if: { $eq: ["$type", "Linkedin Invite Sent"] },
  //             then: 1,
  //             else: 0,
  //           }
  //         }
  //       },
  //       linkedinMessageSent: {
  //         $sum: {
  //           $cond: {
  //             if: { $eq: ["$type", "Linkedin Message Sent"] },
  //             then: 1,
  //             else: 0,
  //           }
  //         }
  //       },
  //     },
  //   },
  // ]);

  const graph = await CampaignActivity.aggregate([
    {
      $match: {
        campaign_id: new mongoose.Types.ObjectId(id),
        createdAt: { $gte: startDate, $lte: endDate },
      },
    },
    {
      $facet: {
        allStats: [
          {
            $group: {
              _id: {
                $dateToString: {
                  format: "%Y-%m-%d",
                  date: "$createdAt",
                  timezone: campaignTimeZone,
                },
              },
              sent: {
                $sum: { $cond: [{ $eq: ["$type", "sent"] }, 1, 0] },
              },
              bounce: {
                $sum: { $cond: [{ $eq: ["$type", "bounce"] }, 1, 0] },
              },
              open: {
                $sum: { $cond: [{ $eq: ["$type", "open"] }, 1, 0] },
              },
              reply: {
                $sum: { $cond: [{ $eq: ["$type", "reply"] }, 1, 0] },
              },
              click: {
                $sum: { $cond: [{ $eq: ["$type", "click"] }, 1, 0] },
              },
              uniqueClick: {
                $sum: { $cond: [{ $eq: ["$type", "unique_click"] }, 1, 0] },
              },
              linkedinInviteSent: {
                $sum: { $cond: [{ $eq: ["$type", "Linkedin Invite Sent"] }, 1, 0] },
              },
              linkedinMessageSent: {
                $sum: { $cond: [{ $eq: ["$type", "Linkedin Message Sent"] }, 1, 0] },
              },
              linkedinInMailSent: {
                $sum: { $cond: [{ $eq: ["$type", "Linkedin InMail Sent"] }, 1, 0] },
              },
            },
          },
        ],
        uniqueOpen: [
          { $match: { type: "open" } },
          {
            $addFields: {
              openDate: {
                $dateToString: {
                  format: "%Y-%m-%d",
                  date: "$createdAt",
                  timezone: campaignTimeZone,
                },
              },
            },
          },
          {
            $sort: { createdAt: 1 },
          },
          {
            $group: {
              _id: "$lead_id",
              firstOpenDate: { $first: "$openDate" },
            },
          },
          {
            $group: {
              _id: "$firstOpenDate",
              uniqueOpen: { $sum: 1 },
            },
          }
        ]
      },
    },
    {
      $project: {
        merged: {
          $map: {
            input: "$allStats",
            as: "stat",
            in: {
              $mergeObjects: [
                "$$stat",
                {
                  uniqueOpen: {
                    $let: {
                      vars: {
                        match: {
                          $arrayElemAt: [
                            {
                              $filter: {
                                input: "$uniqueOpen",
                                as: "uo",
                                cond: { $eq: ["$$uo._id", "$$stat._id"] },
                              },
                            },
                            0,
                          ],
                        },
                      },
                      in: { $ifNull: ["$$match.uniqueOpen", 0] },
                    },
                  },
                },
              ],
            },
          },
        },
      },
    },
    { $unwind: "$merged" },
    { $replaceRoot: { newRoot: "$merged" } },
    { $sort: { _id: 1 } }
  ]);
  const total = await CampaignActivity.aggregate([
    {
      $match: {
        campaign_id: new mongoose.Types.ObjectId(id),
        createdAt: { $gte: startDate, $lte: endDate },
      },
    },
    {
      $group: {
        _id: null,
        sent: {
          $sum: { $cond: { if: { $eq: ["$type", "sent"] }, then: 1, else: 0 } },
        },
        bounce: {
          $sum: {
            $cond: { if: { $eq: ["$type", "bounce"] }, then: 1, else: 0 },
          },
        },
        open: {
          $sum: { $cond: { if: { $eq: ["$type", "open"] }, then: 1, else: 0 } },
        },
        reply: {
          $sum: {
            $cond: { if: { $eq: ["$type", "reply"] }, then: 1, else: 0 },
          },
        },
        click: {
          $sum: {
            $cond: { if: { $eq: ["$type", "click"] }, then: 1, else: 0 },
          },
        },
        opportunities: {
          $addToSet: {
            $cond: {
              if: { $eq: ["$type", "reply"] },
              then: "$lead_id",
              else: "$$REMOVE",
            },
          },
        },
        linkedinInviteSent: {
          $sum: {
            $cond: {
              if: { $eq: ["$type", "Linkedin Invite Sent"] },
              then: 1,
              else: 0,
            }
          }
        },
        linkedinMessageSent: {
          $sum: {
            $cond: {
              if: { $eq: ["$type", "Linkedin Message Sent"] },
              then: 1,
              else: 0,
            }
          }
        },
        linkedinInMailSent: {
          $sum: {
            $cond: {
              if: { $eq: ["$type", "Linkedin InMail Sent"] },
              then: 1,
              else: 0,
            }
          }
        }
      },
    },
    {
      $addFields: {
        opportunities: totalInterestedCount,
      },
    },
  ]);

  return {
    start,
    end,
    graph,
    total: total[0],
    contactedCount,
    campaignTimeZone,
  };
}

export function getCampaignsPaginated(query, options) {
  return Campaign.paginate(query, options);
}

export async function getCampaignStats(campaign) {
  let sent = 0;
  let open = 0;
  let replied = 0;
  const campaignEmail = await CampaignEmail.find({
    campaign,
  });

  if (campaignEmail.length <= 0)
    return {
      sent,
      open,
      replied,
    };

  sent = campaignEmail.length;
  const totalOpen = campaignEmail.filter((item) => item.email_opened === true);
  //const totalReply = campaignEmail.filter(item => item.replies.length > 1)

  return {
    sent,
    open: totalOpen.length,
    replied: replied,
  };
}

export async function updateCampaign(id, update, runCampaign = true) {
  //console.log("updating campaign", update);
  const beforeUpdateCampaign = await Campaign.findById(id)
  // if (update?.startDate)
  //   update.startDate = moment
  //     .tz(update?.startDate, update?.tz.split(" ")[0])
  //     .startOf("day")
  //     .toDate();

  // if (update?.endDate)
  //   update.endDate = moment
  //     .tz(update?.endDate, update?.tz.split(" ")[0])
  //     .endOf("day")
  //     .toDate();
  // console.log("Start Date:", update.startDate);
  // console.log("End Date:", update.endDate);
  // console.log("updating campaign..........", id);
  const campaign = await Campaign.findByIdAndUpdate(id, update, { new: true });
  if (campaign.status != CampaignStatus.Error) {
    campaign.campainErrorEmailSent = false;
    campaign.save();
  }
  if (!campaign) throw new HttpErrors.NotFound("Campaign not found");
  if (!runCampaign) {
    await populateCampaignSchedule(campaign);
  }

  const message = getChangeSummary({
    old: beforeUpdateCampaign,
    updated: campaign,
    fieldsToMatch: [
      'name',
      'startDate',
      'endDate',
      'runUntilComplete',
      'isLaunched',
      'status',
      'options.emailAccounts',
      'options.stopOnReply',
      'options.stopOnAutoReply',
      'options.trackOpen',
      'options.trackClickedLink',
      'options.dailyMaxLimit',
      'options.emailDelay',
      'options.randomDelay',
      'options.textOnly',
      'options.prioritizeLeads',
      'options.winningMetric',
      'options.skipStep',
      'options.dailyConnectionLimit',
      'options.dailyMessageLimit',
      'options.dailyInMailLimit',
      'options.sendMessageImmediately',
      'options.messageScheduleTime',
      'options.stopOnMultichannelReply',
    ],
  })


  await createCampaignLog({
    campaignId: id,
    logMessage: `"${campaign.name}" campaign updated. ${message}`
  });

  return campaign;
}

export async function updateCampaignForAccounts(id, update) {
  try {
    // console.log("updating campaign for accounts..........", id);
    await Campaign.findByIdAndUpdate(id, update, { new: true });
  } catch (err) {
    throw err;
  }
}
export async function updateCampaignforStatus(id, update) {
  // console.log("updating campaign..........", id);
  const campaign = await Campaign.findByIdAndUpdate(id, update, { new: true });
  if (!campaign) throw new HttpErrors.NotFound("Campaign not found");
  return campaign;
}

export async function updateTest(id, update) {
  const testEmailAccounts = update?.testOptions?.testEmailAccounts;

  if (testEmailAccounts !== undefined) {
    // console.log("updates test campaign..........", id);
    const campaign = await Campaign.findByIdAndUpdate(
      id,
      { $set: { "test.testEmailAccounts": testEmailAccounts } },
      { new: true }
    );

    if (!campaign) throw new HttpErrors.NotFound("Campaign not found");
    return campaign;
  } else {
    throw new HttpErrors.BadRequest(
      "testEmailAccounts field is required for update"
    );
  }
}

export async function deleteCampaign(id) {
  const campaign = await Campaign.findByIdAndDelete(id);
  if (!campaign) throw new HttpErrors.NotFound("Campaign not found");
  await CampaignSchedule.deleteMany({ campaign });
  await CampaignSequence.deleteMany({ campaign });
  await LeadsCampaign.deleteMany({ campaign });
  await CampaignActivity.deleteMany({ campaign_id: campaign });
  return campaign;
}

export async function createLeads(data, campaign, user) {
  let { leads, workspaceId, verifyLeads, checkDuplicates, bounceCheck } = data
  const value = data.value;
  let blockedLeads = 0;
  let bounceLeads = 0;
  let globalBlockedleads = 0;
  let leadWorker = false;
  const campaignData = await Campaign.findById(campaign);
  const campaignSchedule =
    campaignData.activeSchedule[campaignData?.activeSchedule.length - 1];
  const currentDate = moment().toDate();
  if (
    currentDate <= campaignSchedule?.To &&
    campaignData?.status === "completed"
  ) {
    try {
      await updateCampaign(campaignData?._id, {
        status: CampaignStatus?.Active,
      });
    } catch (error) {
      // console.log("Error while updating campaign status", error);
    }
  }

  const uniqueEmailMap = new Map();
  leads.forEach((lead) => {
    const email = lead?.email?.toLowerCase();
    if (email) uniqueEmailMap.set(email, lead);
  });
  const uniqueLeads = Array.from(uniqueEmailMap.values());
  const uniqueEmails = uniqueLeads.map((l) => l?.email);

  const existingLeads = await LeadsCampaign.find({
    email: { $in: uniqueEmails },
    campaign,
  }).select("email");

  const existingEmailsSet = new Set(existingLeads.map((l) => l?.email));
  const originalDomains = uniqueEmails?.map((data) => data?.email?.split("@")[1]);

  const results = await Promise.allSettled([
    warmupService.getBlockedEmails(workspaceId, uniqueEmails),
    warmupService.getBlockedGlobalEmails(uniqueEmails),
    warmupService.getBlockedDomains(workspaceId, originalDomains),
    warmupService.getBlockedGlobalDomains(originalDomains),
  ]);

  const [blockedEmailsResult, globalBlockedEmailsResult, blockedDomainsResult, globalBlockedDomainsResult] = results;
  const blockedEmailSet = blockedEmailsResult?.status === 'fulfilled' ? new Set(blockedEmailsResult?.value) : new Set();
  const globalBlockedEmailSet = globalBlockedEmailsResult?.status === 'fulfilled' ? new Set(globalBlockedEmailsResult?.value) : new Set();
  const blockedDomainSet = blockedDomainsResult?.status === 'fulfilled' ? new Set(blockedDomainsResult?.value) : new Set();
  const globalBlockedDomainSet = globalBlockedDomainsResult?.status === 'fulfilled' ? new Set(globalBlockedDomainsResult?.value) : new Set();

  const filterLeads = _.compact(
    uniqueLeads.map((data) => {
      const leadEmail = data?.email;
      const leadEmailDomain = leadEmail?.split("@")[1];

      if (blockedDomainSet?.has(leadEmailDomain)) {
        blockedLeads++;
        return null;
      }

      if (blockedEmailSet?.has(leadEmail)) {
        blockedLeads++;
        return null;
      }

      if (bounceCheck) {
        if (globalBlockedDomainSet?.has(leadEmailDomain)) {
          globalBlockedleads++;
          return null;
        }

        if (globalBlockedEmailSet?.has(leadEmail)) {
          globalBlockedleads++;
          return null;
        }
      }

      if (existingEmailsSet.has(leadEmail)) {
        return null;
      }

      const leadData = {
        ...data,
        campaign,
        createdBy: user,
        workspaceId: workspaceId,
      };

      if (value === true) {
        leadData.test = true;
      }

      if (data?.remainingData) {
        const remainingDataVariables = data?.remainingData.map(
          ({ variableTitle, variableValue, type, textType, textValue }) => ({
            variableTitle,
            variableValue,
            type,
            textType,
            textValue,
          })
        );

        leadData.variables = leadData?.variables
          ? leadData.variables.concat(remainingDataVariables)
          : remainingDataVariables;
      }

      return leadData;
    })
  );

  const totalLeadsToAdded = filterLeads.length;
  const workspace = await WorkSpace.findOne({ _id: user?.currentWorkspace });
  await checkActiveLeadsCount(user, totalLeadsToAdded, workspace);
  let leadsResponse;

  (async () => {
    try {
      const isPartnerUser = user?.isPartner || user?.partnerAccountId
      await updateOnboardingAttributes(user?.email, 'contacts_added', true, isPartnerUser);
    } catch (error) {
      // console.error('Error updating onboarding attributes:', error);
    }
  })();

  if (!verifyLeads) {
    leadsResponse = await LeadsCampaign.insertMany(
      filterLeads.map((lead) => resetLeadForFreshCampaignInsert(lead))
    );
  } else {
    const fetchedUser = await User.findById({ _id: user?._id });
    const userObj = fetchedUser.toObject();
    const jobsData = filterLeads.map((filterLead) => ({
      name: "apolloLookUpJob",
      data: {
        filterLead: filterLead,
        checkDuplicates,
        workspaceId: null,
        id: null,
        verifyLeads: null,
        user: { ...userObj },
      },
      opts: {
        attempts: 1,
        removeOnComplete: {
          age: 3600,
          count: 10,
        },
        removeOnFail: {
          age: 24 * 3600,
        },
      },
    }));
    leadWorker = true;
    await addToCampaignVerificationLookupQueue.addBulk(jobsData, {
      attempts: 1,
    });
    return {
      leadsResponse: filterLeads,
      blockLeadsCount: blockedLeads,
      bouncedLeadsCount: bounceLeads,
      globalBlockedLeadsCount: globalBlockedleads,
      leadWorker: leadWorker,
      verifyLeads
    };
  }
  return {
    leadsResponse,
    blockLeadsCount: blockedLeads,
    bouncedLeadsCount: bounceLeads,
    globalBlockedLeadsCount: globalBlockedleads,
    leadWorker: leadWorker,
    verifyLeads
  };
}

export async function duplicateCheck(data, campaign, user) {
  const { leads: leadsData, checkDuplicates, stats, workspaceId } = data;
  const emails = leadsData.map((lead) => lead.email);

  let filteredLeads;
  let invalidEmailCount = 0;
  if (checkDuplicates) {
    const campaigns = await Campaign.find({ workspaceId: workspaceId });
    const campaignIds = campaigns.map((campaign) => campaign._id);
    const existingLeads = await LeadsCampaign.find({
      email: { $in: emails },
      campaign: { $in: campaignIds },
      createdBy: user,
      workspaceId: workspaceId,
    }).select("email");

    filteredLeads = leadsData.filter(
      (lead) =>
        !existingLeads.some((existingLead) => existingLead.email === lead.email)
    );
  } else {
    const existingLeads = await LeadsCampaign.find({
      email: { $in: emails },
      campaign,
    }).select("email");

    filteredLeads = leadsData.filter(
      (lead) =>
        !existingLeads.some((existingLead) => existingLead.email === lead.email)
    );
  }
  //To calculate unique emails accross all campaigns
  const uniqueEmails1 = new Set(filteredLeads.map((obj) => obj.email));
  const emailsNotInSecondArray = emails.filter(
    (email) => !uniqueEmails1.has(email)
  );
  const emailCampaignCount = new Set(emailsNotInSecondArray).size;

  // Create a Set to store unique emails
  const duplicateEmailsCount = Object.values(
    emails.reduce((counts, email) => {
      counts[email] = (counts[email] || 0) + 1;
      return counts;
    }, {})
  ).reduce((total, count) => {
    if (count > 1) {
      total += count - 1;
    }
    return total;
  }, 0);

  const emailRegex = /^(([^<>()[\]\\.,;:\s@"]+(\.[^<>()[\]\\.,;:\s@"]+)*)|(".+"))@((\[[0-9]{1,3}\.[0-9]{1,3}\.[0-9]{1,3}\.[0-9]{1,3}\])|(([a-zA-Z\-0-9]+\.)+[a-zA-Z]{2,}))$/;
  let leads = _.compact(
    filteredLeads.map((data) => {
      if (data?.email) {
        if (emailRegex.test(data?.email)) {
          return {
            ...data,
            campaign,
            createdBy: user,
            workspaceId: workspaceId,
          };
        } else {
          invalidEmailCount++;
          return null;
        }
      }
      return null;
    })
  );

  leads = Array.from(new Map(leads.map((lead) => [lead.email, lead])).values());
  const uploadedCount = leads.length;
  return { emailCampaignCount, duplicateEmailsCount, invalidEmailCount, uploadedCount, leads };
}

export async function checkActiveLeadsCount(user, addedLeads, workspace) {
  const { activeLeads } = await billingService.findUserPlanUsage(workspace);
  const usedActiveLeads = await uniboxService.getUserLeadsCount({ workspace });
  const totalLeads = usedActiveLeads + addedLeads;
  if (totalLeads > activeLeads) {
    throw new HttpErrors.BadRequest("Insufficient active leads credit balance");
  }
}

export async function getLeadsPaginated(query, options, selection) {
  const paginatedLeads = await LeadsCampaign.paginate(query, { ...options, lean: true });
  const leads = paginatedLeads?.docs;
  const leadIds = leads?.map((lead) => lead?._id);

  if (!leadIds?.length) {
    return {
      docs: [],
      total: paginatedLeads?.total,
      limit: options.limit,
      offset: options.offset,
      filteredLeads: paginatedLeads?.total,
    };
  }

  if (selection) {
    return {
      docs: paginatedLeads?.docs,
      total: paginatedLeads?.total,
      limit: options.limit,
      offset: options.offset,
      filteredLeads: paginatedLeads?.total,
    };
  }

  // Fetch all campaign emails for all leads in one query
  const allCampaignEmails = await CampaignEmail.find({
    campaign_id: query.campaign,
    lead_id: { $in: leadIds },
  })
    .select(["lead_id", "sequence_id", "sequence_step", "from", "variant_id", "subject", "createdAt"])
    .sort({ createdAt: -1 })
    .lean();

  // Separate emails by type and organize by lead_id
  const emailMap = new Map();
  const leadEmailsMap = new Map();
  
  allCampaignEmails.forEach(email => {
    const leadId = email.lead_id.toString();
    
    // For the merged data at the end
    if (!emailMap.has(leadId)) {
      emailMap.set(leadId, email);
    }
    
    // Group all emails by lead
    if (!leadEmailsMap.has(leadId)) {
      leadEmailsMap.set(leadId, { regular: [], linkedin: [] });
    }
    
    const leadEmails = leadEmailsMap.get(leadId);
    if (["LINKEDIN INVITE", "LINKEDIN MESSAGE", "LINKEDIN INMAIL"].includes(email.subject)) {
      leadEmails.linkedin.push(email);
    } else {
      leadEmails.regular.push(email);
    }
  });

  // Get all unique from IDs and variant IDs across all leads
  const allFromIds = new Set();
  const allVariantIds = new Set();
  const allLinkedInFromIds = new Set();
  const allLinkedInVariantIds = new Set();

  leadEmailsMap.forEach((emails) => {
    emails.regular.forEach(email => {
      if (email.from) allFromIds.add(email.from.toString());
      if (email.variant_id) allVariantIds.add(email.variant_id.toString());
    });
    emails.linkedin.forEach(email => {
      if (email.from) allLinkedInFromIds.add(email.from.toString());
      if (email.variant_id) allLinkedInVariantIds.add(email.variant_id.toString());
    });
  });

  // Fetch all related data in parallel
  const [accounts, variants, linkedInAccounts, linkedInVariants] = await Promise.all([
    allFromIds.size > 0 ? Account.find({ _id: { $in: Array.from(allFromIds) } }).select("email").lean() : [],
    allVariantIds.size > 0 ? SequenceVariant.find({ _id: { $in: Array.from(allVariantIds) } }).lean() : [],
    allLinkedInFromIds.size > 0 ? MultiChannel.find({ _id: { $in: Array.from(allLinkedInFromIds) } }).select("account_obj.email").lean() : [],
    allLinkedInVariantIds.size > 0 ? SequenceVariant.find({ _id: { $in: Array.from(allLinkedInVariantIds) } }).lean() : []
  ]);

  // Create lookup maps
  const accountMap = new Map(accounts.map(acc => [acc._id.toString(), acc]));
  const variantMap = new Map(variants.map(v => [v._id.toString(), v]));
  const linkedInAccountMap = new Map(linkedInAccounts.map(acc => [acc._id.toString(), acc]));
  const linkedInVariantMap = new Map(linkedInVariants.map(v => [v._id.toString(), v]));

  // Process each lead
  leads.forEach(lead => {
    const leadId = lead._id.toString();
    const leadEmails = leadEmailsMap.get(leadId) || { regular: [], linkedin: [] };
    
    const leadData = {
      sendFrom: [],
      variantStepDetails: []
    };

    // Process regular emails
    if (leadEmails.regular.length > 0) {
      const regularAccounts = Array.from(
        new Set(leadEmails.regular.map(email => email.from?.toString()).filter(Boolean))
      ).map(fromId => accountMap.get(fromId)).filter(Boolean);

      const variantStepDetails = leadEmails.regular
        .filter(email => email.variant_id)
        .map(email => ({
          step: email.sequence_step,
          variant: variantMap.get(email.variant_id?.toString()) || null,
          sentAt: email.createdAt
        }));

      // Remove duplicates
      const uniqueVariantSteps = Array.from(
        new Map(
          variantStepDetails.map(v => [`${v.step}-${v.variant?._id}`, v])
        ).values()
      );

      leadData.sendFrom.push(...regularAccounts);
      leadData.variantStepDetails.push(...uniqueVariantSteps);
    }

    // Process LinkedIn emails
    if (leadEmails.linkedin.length > 0) {
      const linkedInAccounts = Array.from(
        new Set(leadEmails.linkedin.map(email => email.from?.toString()).filter(Boolean))
      ).map(fromId => ({
        _id: fromId,
        email: linkedInAccountMap.get(fromId)?.account_obj?.email || null
      })).filter(acc => acc.email);

      const variantStepDetails = leadEmails.linkedin
        .filter(email => email.variant_id)
        .map(email => ({
          step: email.sequence_step,
          variant: linkedInVariantMap.get(email.variant_id?.toString()) || null,
          sentAt: email.createdAt
        }));

      // Remove duplicates
      const uniqueVariantSteps = Array.from(
        new Map(
          variantStepDetails.map(v => [`${v.step}-${v.variant?._id}`, v])
        ).values()
      );

      leadData.sendFrom.push(...linkedInAccounts);
      leadData.variantStepDetails.push(...uniqueVariantSteps);
    }

    // Remove duplicate sendFrom accounts
    leadData.sendFrom = Array.from(
      new Map(leadData.sendFrom.map(acc => [acc._id?.toString() || acc.email, acc])).values()
    );

    Object.assign(lead, leadData);
  });

  // Create merged data for response
  const mergedData = leads.map((lead) => {
    const email = emailMap.get(lead._id.toString());
    if (email) {
      return {
        ...lead,
        sequence_id: email.sequence_id,
        sequence_step: email.sequence_step,
        emailCreatedAt: email.createdAt,
      };
    }
    return lead;
  });

  return {
    docs: mergedData,
    total: paginatedLeads?.total,
    limit: options.limit,
    offset: options.offset,
    filteredLeads: paginatedLeads?.total,
  };
}

export async function createSequence(data, campaign, user, authUser) {

  const step = (await CampaignSequence.countDocuments({ campaign })) + 1;

    const sequenceIds = await CampaignSequence.find({ campaign }, { _id: 1 }).lean();
    const ids = sequenceIds.map(doc => doc._id);

  // Check if a LinkedIn Connect step already exists in the campaign
  if (data.type === SequencesType.LINKEDIN_CONNECT || data.subject === "LINKEDIN INVITE" ) {
    const existingVariant = await SequenceVariant.findOne({
      sequenceId: { $in: ids },
      $or: [
        { type: SequencesType.LINKEDIN_CONNECT },
        { subject: "LINKEDIN INVITE" }
      ]
    }).lean();

    if (existingVariant) {
      return {
        success: false,
        message: "A LinkedIn Invitation connection step has already been added to this campaign.",
      };
    }
  }else if (data.type === SequencesType.LINKEDIN_MESSAGE || data.subject === "LINKEDIN MESSAGE") {
    const campaginData = await Campaign.findById(campaign).select('options');
    if (campaginData?.options?.sendMessageImmediately) {
      const existingVariant = await SequenceVariant.findOne({
      sequenceId: { $in: ids },
      $or: [
        { type: SequencesType.LINKEDIN_MESSAGE },
        { subject: "LINKEDIN MESSAGE" }
      ]
    }).lean();
    if (!existingVariant) {
        data.sendMessageImmediately = true;
    }
    }
  }
 
  const base64ImageRegex = /data:image\/\w+;base64,([A-Za-z0-9+/=]+)/g;

  (async () => {
    try {
      const isPartnerUser = authUser?.isPartner || authUser?.partnerAccountId
      await updateOnboardingAttributes(authUser?.email, 'sequences_created', true, isPartnerUser);
    } catch (error) {
      // console.error('Error updating onboarding attributes:', error);
    }
  })();

  const sequence = await CampaignSequence.create({ step, campaign, createdBy: user });
  if (sequence) {
    const name = 'A';
    const matches = [...data?.body.matchAll(base64ImageRegex)];
    if (matches.length > 0) {
      const updatedBody = await uploadImage(matches, data?.body);
      data.body = updatedBody;
    }
    await SequenceVariant.create({ ...data, sequenceId: sequence, name });
  }
   return { success: true, message: "Sequence created successfully.", step, sequence, campaign };
}

export async function createVariant(data, sequenceId) {
  const base64ImageRegex = /data:image\/\w+;base64,([A-Za-z0-9+/=]+)/g;
  const alphabetLabels = [...Array(26)].map((_, i) => String.fromCharCode(65 + i));

  const sequence = await CampaignSequence.findById({ _id: sequenceId });
  if (!sequence) {
    throw new Error(`Sequence with ID ${sequenceId} not found.`);
  }

  const matches = [...data?.body.matchAll(base64ImageRegex)];
  if (matches.length > 0) {
    const updatedBody = await uploadImage(matches, data?.body);
    data.body = updatedBody;
  }

  const existingVariantsCount = await SequenceVariant.countDocuments({ sequenceId });
  const variantLabel = alphabetLabels[existingVariantsCount % 26];
  await SequenceVariant.create({
    ...data,
    sequenceId,
    name: variantLabel,
  });

  await createCampaignLog({
    campaignId: sequence.campaign,
    logMessage: `Step ${sequence.step} sequence, variant ${variantLabel} added.`
  });
  return sequence;
}

export async function copySequence(id) {
  const sequence = await CampaignSequence.findById(id);
  if (!sequence) throw new HttpErrors.NotFound("Sequence not found");

  const copy = await CampaignSequence.create({
    step: sequence.step + 1,
    subject: sequence.subject,
    body: sequence.body,
    waitDays: sequence.waitDays,
    campaign: sequence.campaign,
    createdBy: sequence.createdBy,
  });

  // update steps
  await CampaignSequence.updateMany(
    {
      _id: { $ne: copy._id },
      step: { $gte: copy.step },
      campaign: copy.campaign,
    },
    {
      $inc: { step: 1 },
    }
  );

  return copy;
}

export async function copyVariant(id) {
  const variant = await SequenceVariant.findById(id);
  let sequence = null;
  if (!variant) throw new HttpErrors.NotFound("variant not found");

  const variantCount = await SequenceVariant.countDocuments({ sequenceId: variant.sequenceId });
  if (variantCount >= 26) {
    const message = "You've hit the limits of AZ testing because those are all the letters in the English alphabet. ¯\\_(ツ)_/¯"
    return { message, sequence }
  }

  const alphabetLabels = [...Array(26)].map((_, i) => String.fromCharCode(65 + i));
  const nextLabel = alphabetLabels[variantCount];


  const base64ImageRegex = /<img src="([^"]+)"[^>]*>/g;
  const matches = [...variant?.body.matchAll(base64ImageRegex)];

  if (matches.length > 0) {
    const updatedBody = await duplicateImageAndReplaceUrl(matches, variant.body);
    variant.body = updatedBody;
  }



  await SequenceVariant.create({
    subject: variant.subject,
    body: variant.body,
    sequenceId: variant.sequenceId,
    name: nextLabel
  });

  sequence = await CampaignSequence.findById({ _id: variant?.sequenceId });
  return { message: "Variant copied", sequence };
}

export function getSequence(filter) {
  return CampaignSequence.findOne(filter);
}

export function getLastSequence(filter) {
  return CampaignSequence.findOne(filter, { step: 1 }).sort({ step: -1 });
}

export async function updateSequence(id, update) {
  const oldSequence = await CampaignSequence.findById(id);
  if (!oldSequence) {
    throw new HttpErrors.NotFound("Sequence not found");
  }

  const newSequence = await CampaignSequence.findByIdAndUpdate(id, update, {
    new: true,
  });

  let logMessage = `Step ${newSequence.step} sequence updated.`;
  if (oldSequence.waitDays !== newSequence.waitDays) {
    logMessage += ` waitDays changed from ${oldSequence.waitDays} to ${newSequence.waitDays}.`;
  }

  await createCampaignLog({
    campaignId: oldSequence.campaign,
    logMessage,
  });
  return newSequence;
}

export async function updateVariant(id, update) {
  const existingVariant = await SequenceVariant.findById(id).select("body subject type");
  if (!existingVariant) throw new HttpErrors.NotFound("variant not found");

  const isContentUpdateRequested =
    Object.prototype.hasOwnProperty.call(update || {}, "subject") ||
    Object.prototype.hasOwnProperty.call(update || {}, "body") ||
    Object.prototype.hasOwnProperty.call(update || {}, "type");

  const isContentActuallyChanged =
    (Object.prototype.hasOwnProperty.call(update || {}, "subject") &&
      update.subject !== existingVariant.subject) ||
    (Object.prototype.hasOwnProperty.call(update || {}, "body") &&
      update.body !== existingVariant.body) ||
    (Object.prototype.hasOwnProperty.call(update || {}, "type") &&
      update.type !== existingVariant.type);

  if (update?.body) {
    const base64ImageRegex = /data:image\/\w+;base64,([A-Za-z0-9+/=]+)/g;
    const matches = [...update?.body?.matchAll(base64ImageRegex)];
    const previousBody = existingVariant.body;

    const imagesToBeDeleted = compareBodies(previousBody, update?.body);

    if (imagesToBeDeleted.length > 0) {
      await deleteImagesFromS3(imagesToBeDeleted);
    }

    if (matches.length > 0) {
      const updatedBody = await uploadImage(matches, update?.body);
      update.body = updatedBody;
    }
  }

  let updateDoc;
  const usesOperatorUpdate = Object.keys(update || {}).some((key) => key.startsWith("$"));
  if (usesOperatorUpdate) {
    updateDoc = { ...update };
    if (isContentUpdateRequested && isContentActuallyChanged) {
      updateDoc.$inc = { ...(updateDoc.$inc || {}), contentVersion: 1 };
    }
  } else {
    updateDoc = { ...update };
    if (isContentUpdateRequested && isContentActuallyChanged) {
      updateDoc.$inc = { contentVersion: 1 };
    }
  }

  const variant = await SequenceVariant.findByIdAndUpdate(id, updateDoc, {
    new: true,
  });
  const sequence = await CampaignSequence.findById({ _id: variant?.sequenceId });

  const { isActive } = update;
  const statusMessage = isActive === undefined ? 'updated' : isActive ? 'enabled' : 'disabled';
  const logMessage = `Step ${sequence.step}: Sequence variant "${variant.name}" ${statusMessage}.`;
  await createCampaignLog({
    campaignId: sequence.campaign,
    logMessage,
  });
  return sequence;
}

export async function updateSequenceOrder(campaign, { fromStep, toStep }) {
  if (fromStep === toStep) {
    throw new HttpErrors.BadRequest("From and to step must be different");
  }

  const sequenceCount = await CampaignSequence.countDocuments({ campaign });
  if (fromStep > sequenceCount || toStep > sequenceCount) {
    throw new HttpErrors.BadRequest("Invalid from and to step");
  }

  const sequence = await CampaignSequence.findOne({ step: fromStep, campaign });
  if (!sequence) throw new HttpErrors.NotFound("Sequence not found");

  const campaignData = await Campaign.findById(campaign);

  if (campaignData.status === CampaignStatus.Active)
    throw new HttpErrors.BadRequest(
      "Unable to update order for Active campaigns"
    );

  if (fromStep < toStep) {
    await CampaignSequence.updateMany(
      {
        step: { $gt: fromStep, $lte: toStep },
        campaign,
      },
      {
        $inc: { step: -1 },
      }
    );
  }

  if (fromStep > toStep) {
    await CampaignSequence.updateMany(
      {
        step: { $gte: toStep, $lt: fromStep },
        campaign,
      },
      {
        $inc: { step: 1 },
      }
    );
  }

  sequence.step = toStep;
  return await sequence.save();
}

export async function deleteSequence(id) {
  const sequence = await CampaignSequence.findByIdAndDelete(id);
  if (!sequence) throw new HttpErrors.NotFound("Sequence not found");
  const sequenceVariants = await SequenceVariant.find({ sequenceId: id });
  const bodies = sequenceVariants.map(variant => variant.body);
  const imgSrcs = extractImageSrcsFromMultipleBodies(bodies);
  await deleteImagesFromS3(imgSrcs);

  await SequenceVariant.deleteMany({ sequenceId: id });

  await CampaignSequence.updateMany(
    {
      step: { $gt: sequence.step },
      campaign: sequence.campaign,
    },
    {
      $inc: { step: -1 },
    }
  );

// Fetch updated campaign steps
  const campaignSteps = await getSequenceStepsByCampaign(sequence.campaign);

  // Check if deleted sequence was a LinkedIn message step
  const deletedMessageVariant = sequenceVariants.find(
    (v) => v.type === SequencesType.LINKEDIN_MESSAGE
  );

  if (deletedMessageVariant && deletedMessageVariant.sendMessageImmediately) {
    // Find next message step (sorted by createdAt)
    const messageVariants = campaignSteps
      .flatMap((step) =>
        step.variants.filter(
          (v) =>
            v.type === SequencesType.LINKEDIN_MESSAGE ||
            ["LINKEDIN MESSAGE"].includes(v.subject)
        )
      )
      .sort((a, b) => new Date(a.createdAt) - new Date(b.createdAt));

    if (messageVariants.length > 0) {
      // First one in the sorted list is now the "next" message
      const nextMessage = messageVariants[0];

      await SequenceVariant.updateOne(
        { _id: new mongoose.Types.ObjectId(nextMessage._id)},
        { $set: { sendMessageImmediately: true } }
      );
    }else {
      // No message step exists anymore -> set campaign flag to false
      await Campaign.updateOne(
        { _id: new mongoose.Types.ObjectId(sequence.campaign) },
        { $set: { "options.sendMessageImmediately": false } }
      );

      var warningMSG = "No LinkedIn message steps left. 'Send Message Immediately' option disabled for this campaign.";
    }
  }

  return {sequence , warningMSG: warningMSG ?? "" };
}

export async function deleteVariant(id) {
  const { body: bodyWithImages, name: variantName } = await SequenceVariant.findById({ _id: id });
  const imagesToBeDeleted = extractImageSrcs(bodyWithImages);
  await deleteImagesFromS3(imagesToBeDeleted);

  const variant = await SequenceVariant.findByIdAndDelete({ _id: id });
  if (!variant) throw new HttpErrors.NotFound("Variant not found");



  const { sequenceId } = variant;
  const variants = await SequenceVariant.find({ sequenceId }).sort({ name: 1 });
  const alphabetLabels = [...Array(26)].map((_, i) => String.fromCharCode(65 + i));

  const updatePromises = variants.map((v, i) =>
    SequenceVariant.updateOne({ _id: v?._id }, { name: alphabetLabels[i] })
  );
  await Promise.all(updatePromises);

  const sequence = await CampaignSequence.findById({ _id: variant?.sequenceId });

  await createCampaignLog({
    campaignId: sequence.campaign,
    logMessage: `Step ${sequence.step} sequence, variant ${variantName} deleted.`,
  });
  return sequence;
}

export async function createSchedule(data, campaign, user, authUser) {

  (async () => {
    try {
      const isPartnerUser = (authUser?.isPartner || authUser?.partnerAccountId) || (user?.isPartner || user?.partnerAccountId)
      await updateOnboardingAttributes(authUser?.email ?? user?.email, 'sending_schedule_created', true, isPartnerUser);
    } catch (error) {
      // console.error('Error updating onboarding attributes:', error);
    }
  })();

  const createdSchedule = await CampaignSchedule.create({
    ...data,
    campaign,
    createdBy: user,
  });

  if (createdSchedule?.isDefault) {
    await CampaignSchedule.updateMany(
      {
        _id: { $ne: createdSchedule._id },
        campaign: createdSchedule.campaign,
        isDefault: true,
      },
      { isDefault: false },
      { new: true }
    );

    await Campaign.findByIdAndUpdate(createdSchedule.campaign, {
      $set: { isCampaignTimezone: true },
    });
  }

  const campaignDoc = await Campaign.findById(createdSchedule.campaign);
  if (campaignDoc) {
    await populateCampaignSchedule(campaignDoc);
  }

  return createdSchedule;
}

export function getSchedule(filter) {
  return CampaignSchedule.findOne(filter);
}

function isUsableCampaignSchedule(schedule) {
  return Boolean(schedule?.from && schedule?.to && schedule?.timezone);
}

async function getCanonicalDefaultCampaignSchedule(campaignId, { repair = false } = {}) {
  if (!campaignId) return null;

  const defaultSchedules = await CampaignSchedule.find({
    campaign: campaignId,
    isDefault: true,
  }).sort({ updatedAt: -1, createdAt: -1 });

  let canonicalSchedule =
    defaultSchedules.find(isUsableCampaignSchedule) ||
    defaultSchedules[0] ||
    null;

  if (!canonicalSchedule) {
    canonicalSchedule = await CampaignSchedule.findOne({
      campaign: campaignId,
    }).sort({ isDefault: -1, updatedAt: -1, createdAt: -1 });
  }

  if (repair && canonicalSchedule?._id && defaultSchedules.length > 1) {
    await CampaignSchedule.updateMany(
      {
        campaign: campaignId,
        isDefault: true,
        _id: { $ne: canonicalSchedule._id },
      },
      { $set: { isDefault: false } }
    );
  }

  return canonicalSchedule;
}

export async function resolveCampaignTimezone(campaignOrId, { allData = false, repair = false } = {}) {
  const campaign =
    typeof campaignOrId === "object" && campaignOrId !== null
      ? campaignOrId
      : await Campaign.findById({ _id: campaignOrId }).select("workspaceId").lean();

  if (!campaign) {
    return "UTC";
  }

  if (!allData) {
    const schedule = await getCanonicalDefaultCampaignSchedule(campaign._id, { repair });
    const scheduleTimezone = schedule?.timezone?.split(" ")[0];
    if (scheduleTimezone) {
      return scheduleTimezone;
    }
  }

  const workspace = await WorkSpace.findById({ _id: campaign.workspaceId })
    .select("timezone")
    .lean();

  return workspace?.timezone?.split(" ")[0] || "UTC";
}

export async function updateSchedule(id, update, user) {
  const schedule = await CampaignSchedule.findById(id);
  if (!schedule) throw new HttpErrors.NotFound("Schedule not found");

  const updatedSchedule = await CampaignSchedule.findByIdAndUpdate(id, update, {
    new: true,
  });

  (async () => {
    try {
      const isPartnerUser = user.isPartner || user.partnerAccountId
      await updateOnboardingAttributes(user.email, 'sending_schedule_created', true, isPartnerUser);
    } catch (error) {
      // console.error('Error updating onboarding attributes:', error);
    }
  })();

  await CampaignSchedule.updateMany(
    {
      _id: { $ne: updatedSchedule._id },
      campaign: updatedSchedule.campaign,
      isDefault: true,
    },
    { isDefault: false },
    { new: true }
  );

  if (updatedSchedule?.isDefault) {
    await Campaign.findByIdAndUpdate(updatedSchedule.campaign, {
      $set: { isCampaignTimezone: true },
    });
  }

  await getCanonicalDefaultCampaignSchedule(updatedSchedule.campaign, { repair: true });
  const campaign = await Campaign.findById({ _id: updatedSchedule?.campaign });
  await populateCampaignSchedule(campaign);

  const message = getChangeSummary({
    old: schedule,
    updated: updatedSchedule,
    fieldsToMatch: ["isDefault", "name", "from", "to", "timezone", "sun", "mon", "tue", "wed", "thu", "fri", "sat"]
  });

  await createCampaignLog({
    campaignId: updatedSchedule.campaign,
    logMessage: `"${updatedSchedule.name}" schedule updated. ${message}`
  });

  return updatedSchedule;
}

export async function deleteSchedule(id) {
  const isActive = await CampaignSchedule.findById(id);

  if (!isActive?.isDefault) {
    const schedule = await CampaignSchedule.findByIdAndDelete(id);
    if (!schedule) throw new HttpErrors.NotFound("Schedule not found");

    const campaign = await Campaign.findById({ _id: schedule?.campaign });
    await populateCampaignSchedule(campaign);
    return schedule;
  } else {
    return { message: "Cannot delete an active schedule" };
  }
}

export async function getTemplates() {
  const template = await Template.find();
  return template;
}

export async function setOptions(campaignID, options) {
  const campaignSteps = await getSequenceStepsByCampaign(campaignID);

  if (options) {
    const messageVariants = campaignSteps.flatMap(step =>
      step.variants.filter(v =>
        v.type === SequencesType.LINKEDIN_MESSAGE ||
        ['LINKEDIN MESSAGE'].includes(v.subject)
      )
    ).sort((a, b) => new Date(a.createdAt) - new Date(b.createdAt));

    if (messageVariants.length !== 0) {
      await SequenceVariant.updateOne(
        {
          _id: new mongoose.Types.ObjectId(messageVariants[0]._id),
          $or: [
            { type: SequencesType.LINKEDIN_MESSAGE },
            { subject: 'LINKEDIN MESSAGE' }
          ]
        },
        { sendMessageImmediately: options.sendMessageImmediately || false }
      );
    } else if (options.sendMessageImmediately) {
      throw new HttpErrors.BadRequest("This Campaign has no LinkedIn message steps. The 'Send Message Immediately' option cannot be applied.");
    }
  }

  const noAccountErrors = [
    "Selected email account(s) has error(s)",
    "No LinkedIn account(s) selected",
    "Please connect an email account to run this campaign",
    "Please connect a LinkedIn account to run this campaign",
    "Please connect an email account and a LinkedIn account to run this campaign",
  ];

  const campaign = await Campaign.findById(campaignID).select("status errorMsg isLaunched");
  if (
    campaign?.isLaunched &&
    campaign?.status === CampaignStatus.Error &&
    noAccountErrors.includes(campaign?.errorMsg)
  ) {
    const needsEmail = !hasAllLinkedinSequenceSteps({ sequences: campaignSteps });
    const needsLinkedin = hasLinkedinSubject({ sequences: campaignSteps });
    const emailOk = !needsEmail || (options?.emailAccounts?.length > 0);
    const linkedinOk = !needsLinkedin || (options?.linkedinAccounts?.length > 0);
    if (emailOk && linkedinOk) {
      await Campaign.findByIdAndUpdate(campaignID, {
        $set: { status: CampaignStatus.Active, errorMsg: "" },
      });
    }
  }

  return updateCampaign(campaignID, {
    options,
  });
}

export async function setOptionsForAccounts(campaignID, options) {
  return updateCampaignForAccounts(campaignID, {
    options,
  });
}

export async function setTestptions(campaignID, testOptions) {
  return updateTest(campaignID, {
    testOptions,
  });
}

export async function getSequenceStepsByCampaign(campaignId) {
  try {
    const sequences = await CampaignSequence.aggregate([
      {
        $match: { campaign: new mongoose.Types.ObjectId(campaignId) }
      },
      {
        $lookup: {
          from: "sequence_variants",
          localField: "_id",
          foreignField: "sequenceId",
          as: "variants"
        }
      },
      {
        $sort: { step: 1 }
      },
      {
        $project: {
          _id: 1,
          step: 1,
          waitDays: 1,
          createdBy: 1,
          createdAt: 1,
          updatedAt: 1,
          variants: 1
        }
      }
    ]).exec() // This ensures Mongoose returns a resolved Promise with results
    
    // Clean up any malformed image URLs in variant bodies
    sequences.forEach(sequence => {
      if (sequence.variants && Array.isArray(sequence.variants)) {
        sequence.variants.forEach(variant => {
          if (variant.body) {
            variant.body = cleanImageUrlsInBody(variant.body);
          }
        });
      }
    });
    
    return sequences
  } catch (error) {
    throw error;
  }
}


export async function getSingleCampaign(id) {
  try {
    const campaign = await Campaign.findOne({ _id: id });
    return campaign;
  } catch (error) {
    throw error;
  }
}

export async function getStatsOfCampaign(id) {
  try {
    const campaign = await Campaign.findOne({ _id: id }).populate(
      "sequences schedules"
    );
    if (!campaign) throw new Error("Campaign not found");
    const currentDate = moment().toDate();
    const endDate = campaign?.endDate;

    const isExpired = endDate ? moment(currentDate).isAfter(moment(endDate), 'day') : false;
    if (isExpired) return;

    const { options, schedules, sequences } = campaign;
    const { emailAccounts, emailDelay, randomDelay, dailyMaxLimit } = options;

    const accounts = await Account.find(
      { email: { $in: emailAccounts } },
      { "campaign.dailyLimit": 1 }
    );

    const totalDailyLimitAccounts = accounts.reduce((total, account) => {
      return total + (account?.campaign?.dailyLimit || 0);
    }, 0);

    const scheduleList = schedules.find((schedule) => schedule?.isDefault);
    if (!scheduleList) {
      return {
        campaign,
        totalRequiredDays: 0,
        totalForWeekdays: 0,
        oneDayTotalEmails: 0,
        dailyEmailCount: new Array(7).fill(0),
        dayLabels: SCHEDULE_WEEKDAY_NAMES,
        message: "",
        schedules,
      };
    }
    const rangeStartTime = moment(scheduleList?.from, "hh:mm A");
    const rangeEndTime = moment(scheduleList?.to, "hh:mm A");
    const numberOfHours = rangeEndTime.diff(rangeStartTime, "hours");
    const effectiveDelay = Number(emailDelay || 0) + Number(randomDelay || 0);
    const totalRunInOneHour = effectiveDelay > 0 ? 60 / effectiveDelay : 0;
    const campaginDailyLimit = parseInt(dailyMaxLimit, 10) || 0;
    const totalSequenceSteps = sequences?.length;

    const leads = await LeadsCampaign.find({
      campaign: campaign?._id,
      status: { $ne: LeadStatus.Completed },
    }, { _id: 1 });

    const sentCounts = await Promise.all(
      leads.map((lead) =>
        CampaignEmail.countDocuments({
          campaign_id: campaign?._id,
          lead_id: lead?._id,
        })
      )
    );

    const totalRemainingSteps = sentCounts.reduce((sum, sentStepsCount) => {
      return sum + (totalSequenceSteps - sentStepsCount);
    }, 0);

    let oneDayTotalEmails = Math.min(
      totalDailyLimitAccounts,
      campaginDailyLimit,
      leads?.length
    );
    oneDayTotalEmails = Math.min(
      oneDayTotalEmails,
      totalRunInOneHour * numberOfHours * emailAccounts.length
    );

    if (!Number.isFinite(oneDayTotalEmails) || oneDayTotalEmails <= 0) {
      const { baseDate, daysDifference } = buildCampaignScheduleWindow({
        campaign,
        scheduleList,
        currentDate,
        endDate,
      });
      return {
        campaign,
        totalRequiredDays: 0,
        totalForWeekdays: 0,
        oneDayTotalEmails: 0,
        dailyEmailCount: new Array(daysDifference).fill(0),
        dayLabels: Array.from({ length: daysDifference }, (_, index) =>
          baseDate.clone().add(index, "day").format("dddd")
        ),
        message: "",
        schedules,
      };
    }

    let totalRequiredDays = totalRemainingSteps / oneDayTotalEmails;

    if (sequences?.length > 1) {
      for (const sequence of sequences) {
        totalRequiredDays += sequence?.waitDays || 0;
      }
    }

    totalRequiredDays = Math.ceil(totalRequiredDays);
    let totalForWeekdays = 0;
    if (!scheduleList.sun && !scheduleList.sat) {
      totalForWeekdays = totalRequiredDays;
      const totalWeeks = Math.ceil(totalRequiredDays / 7);
      totalForWeekdays += totalWeeks * 2;
    }

    const { baseDate, daysDifference } = buildCampaignScheduleWindow({
      campaign,
      scheduleList,
      currentDate,
      endDate,
    });
    const scheduleDays = [];
    const dayLabels = [];
    let currentDay = baseDate.clone();

    for (let i = 0; i < daysDifference; i++) {
      const dayName = currentDay.format("ddd").toLowerCase();
      scheduleDays.push(dayName);
      dayLabels.push(currentDay.format("dddd"));
      currentDay.add(1, "day");
    }

    const dailyEmailCount = new Array(daysDifference).fill(0);
    let remainingLeads = totalRemainingSteps;

    for (let i = 0; i < daysDifference; i++) {
      const dayName = scheduleDays[i];
      if (scheduleList[dayName]) {
        const emailCount = Math.min(oneDayTotalEmails, remainingLeads);
        dailyEmailCount[i] = emailCount;
        remainingLeads -= emailCount;
      } else {
        dailyEmailCount[i] = 0;
      }
    }
    const isScheduleIncomplete = Object.keys(scheduleList).some(
      (day) =>
        !scheduleList[day] &&
        ["sun", "mon", "tue", "wed", "thu", "fri", "sat"].includes(day)
    );
    const message =
      dailyEmailCount.length < totalRequiredDays ||
        (dailyEmailCount.length < totalForWeekdays && !isScheduleIncomplete)
        ? "Your defined schedule may not contact all leads"
        : "";

    return {
      campaign,
      totalRequiredDays,
      totalForWeekdays,
      oneDayTotalEmails,
      dailyEmailCount,
      dayLabels,
      message,
      schedules,
    };
  } catch (error) {
    console.error("Error in getSingleCampaign:", error);
    rollbar.error("Error in getSingleCampaign:", error);
    throw error;
  }
}

export async function getEmailBody(prompt, workspace) {
  const { aiWriterCredits } = await billingService.findUserPlanUsage(workspace);
  if (aiWriterCredits < 1)
    throw new HttpErrors.BadRequest("Insufficient ai credit left");

  const imgTags = [];
  const sanitizedPrompt = prompt.replace(/<img[^>]*>/g, (match, index) => {
    imgTags.push({ tag: match, isStart: index });
    return '';
  });

  let body = await openaiService.generateEmail(sanitizedPrompt);
  body = formatGeneratedPlaceholders(body);

  imgTags.forEach(({ tag, isStart }) => {
    if (isStart < 1000) {
      body = `${tag}${body}`;
    } else {
      body = `${body}${tag}`;
    }
  });

  await billingService.updateUserUsage(workspace, {
    aiWriterCredits: aiWriterCredits - 1,
  });
  return body;
}

const VARIABLE_PLACEHOLDER_REGEX = /\[([a-zA-Z][a-zA-Z0-9_]*)\]/g;

function formatGeneratedPlaceholders(body) {
  if (typeof body !== "string" || body.length === 0) {
    return body;
  }

  return body.replace(VARIABLE_PLACEHOLDER_REGEX, (match, variable) => {
    if (!variable || variable.length <= 1) {
      return match;
    }

    const normalized =
      variable.charAt(0).toLowerCase() + variable.slice(1);

    return `{{${normalized}}}`;
  });
}

export async function optimizeEmailBody(email, workspace) {
  const { aiWriterCredits } = await billingService.findUserPlanUsage(workspace);
  if (aiWriterCredits < 1)
    throw new HttpErrors.BadRequest("Insufficient ai credit left");
  const imgTags = [];
  const sanitizedEmail = email.replace(/<img[^>]*>/g, (match, index) => {
    imgTags.push({ tag: match, isStart: index });
    return '';
  });

  let body = await openaiService.optimizeEmail(sanitizedEmail);

  imgTags.forEach(({ tag, isStart }) => {
    if (isStart < 1000) {
      body = `${tag}${body}`;
    } else {
      body = `${body}${tag}`;
    }
  });

  await billingService.updateUserUsage(workspace, {
    aiWriterCredits: aiWriterCredits - 1,
  });
  return {
    body,
    validation: openaiService.validateEmailContent("", body),
  };
}

export async function checkEmailBody({ subject = "", body = "" } = {}) {
  const advisory = buildInlineContentRiskAdvisories({ subject, body });
  return {
    ...(advisory?.validation || {}),
    readiness: advisory?.readiness || null,
  };
}

export async function getVariables(id) {
  const leads = await leadsService.getLeads(id);
  // add customfield in campaign variable
  const customVariablesSet = new Set();

  leads.forEach((item) => {
    (item.variables || []).forEach((vari) => {
      customVariablesSet.add(vari.variableTitle);
    });
  });

  const uniqueCustomVariables = Array.from(customVariablesSet);

  uniqueCustomVariables.forEach((variable, index) => {
    const isLast = index === uniqueCustomVariables.length - 1;
  });

  const mergedVariables = [...Variables, ...uniqueCustomVariables];
  const dependentVariables = checkKeysNotNullAndNotEmptyArray(
    leads,
    mergedVariables
  );
  const conditionallyIncludedVariables = [];

  if (leads.length === 0) {
    conditionallyIncludedVariables.push(
      { key: "Signature", value: "{{signature}}" },
      { key: "Sender Name", value: "{{senderName}}" },
      { key: "Date", value: "{{date}}" },
      { key: "Day of week", value: "{{dayOfWeek}}" }
    );
  }

  if (leads.length === 0) {
    return conditionallyIncludedVariables;
  } else {
    return dependentVariables;
  }
}

function checkKeysNotNullAndNotEmptyArray(dataArray, keysToCheck) {
  const uniqueKeys = [];
  const variables = [];

  for (const data of dataArray) {
    for (let key in keysToCheck) {
      const keyValue = data[keysToCheck[key]];
      if (
        keyValue !== null &&
        keyValue !== "" &&
        !uniqueKeys.includes(keysToCheck[key])
      ) {
        uniqueKeys.push(keysToCheck[key]);
      }
    }
    if (
      uniqueKeys.every((value) => keysToCheck.includes(value)) &&
      uniqueKeys.length === keysToCheck.length
    )
      break;
  }
  uniqueKeys.forEach((elemnent) => {
    const formattedKey = utils.changeStringToUpperCaseAndBreak(elemnent);
    variables.push({ key: formattedKey, value: "{{" + elemnent + "}}" });
  });

  return variables;
}

export async function createBlocklistRecordFromLead(lead) {
  const blocklistRecord = await WarmupBlocklist.create({
    email: lead?.email,
    type: blocklistImportType?.Manual,
    listType: 'email',
    createdBy: lead?.createdBy,
    workspaceId: lead?.workspaceId,
  });

  return blocklistRecord;
}

export async function getOpenTrack(id, req = {}) {
  return getFilteredOpenTrack(id, req);
}

export async function getUnsubTrack(id) {
  const data = await CampaignEmail.findOneAndUpdate(
    { unique_id: id, email_unsub: false },
    {
      email_unsub: true,
      email_unsub_on: moment().toDate(),
    }
  );

  if (!data) {
    return process.env.CLIENT_APP_UNSUBS_URL;
  }

  const { campaign_id, sequence_id, lead_id, from, sequence_step, _id, variant_id } = data;

  const lead = await leadsService.updateLead(lead_id, {
    status: LeadStatus.Unsubscribe,
  });

  await createBlocklistRecordFromLead(lead);

  await createActivity({
    campaign_id,
    sequence_id,
    variant_id,
    lead_id,
    type: CampaignActivityType.Unsubscribe,
    account_id: from,
    sequence_step,
    campaign_email_id: _id,
  });

  const unsubscribeEvent = await CampaignEmail.findOne({ unique_id: id });

  const campaignEventObj = await getCampaignEvent(unsubscribeEvent?.campaign_id,EventOptions?.Unsubscribe);
  if (campaignEventObj?.event && campaignEventObj?.campaign) {
    await handleIncomingWebhook(campaignEventObj.campaign, campaignEventObj.event, unsubscribeEvent);
  }

  return process.env.CLIENT_APP_UNSUBS_URL;
}

export async function getClickTrack(id, mongoDbId) {
  const data = await CampaignEmail.findOneAndUpdate(
    {
      unique_id: id,
      email_clicked: false,
    },
    {
      email_clicked: true,
      email_clicked_on: moment().toDate(),
    }
  );

  if (!data) {
    return LinkTrack.findByIdAndUpdate(mongoDbId, {
      isRedirect: true,
    });
  }

  const { campaign_id, sequence_id, lead_id, from, sequence_step, _id, variant_id } = data;

  await LeadsCampaign.findOneAndUpdate({ _id: lead_id }, { clicked: true });

  await createActivity({
    campaign_id,
    sequence_id,
    variant_id,
    lead_id,
    type: CampaignActivityType.Click,
    account_id: from,
    sequence_step,
    campaign_email_id: _id,
  });

  const clickedEvent = await CampaignEmail.findOne({ unique_id: id });

  const campaignEventObj = await getCampaignEvent(clickedEvent?.campaign_id, EventOptions.Click);
  if (campaignEventObj?.event && campaignEventObj?.campaign) {
    await handleIncomingWebhook(campaignEventObj.campaign, campaignEventObj.event, clickedEvent);
  }

  return LinkTrack.findByIdAndUpdate(mongoDbId, {
    isRedirect: true,
  });
}

export async function getDynamicSequence(data) {
  const {
    id,
    campaignId,
    leadId,
    step,
    variant,
    customDomainLink = null,
    account,
    options
  } = data;
  const { subject, body } = variant;
  let dynamicSubject = "";
  if (subject === "" && step > 1) {
    const campaignEmailSent = await CampaignEmail.findOne({
      campaign_id: campaignId,
      lead_id: leadId,
    })
      .sort({ createdAt: -1 })
      .limit(1);

    if (campaignEmailSent) {
      dynamicSubject = campaignEmailSent?.subject;
    }
  } else {
    dynamicSubject = subject;
  }

  const lead = await leadsService.getLead(leadId);
  let senderName;
  
  if (variant.type && variant.type !== SequencesType.EMAIL_SCRATCH) {
    if (account?.account_obj?.name) {
      senderName = account?.account_obj?.name;
    }else{
      const LinkedInName = await linkedinService.getOwnProfile({ accountId: account?.account_id });
      senderName = LinkedInName?.first_name + " " + LinkedInName?.last_name;
    }
  }else{
    senderName = account?.name?.first + " " + account?.name?.last;
  }
  const signature = account?.signature;
  const senderData = { senderName: senderName, signature: signature };

  let subjectConverted = await utils.replaceVariables(
    dynamicSubject,
    lead,
    senderData
  );

  subjectConverted = utils.stripHtmlTags(subjectConverted);
  let bodyConverted = await utils.replaceVariables(body, lead, senderData);
  bodyConverted = normalizeEmailBodySpacing(bodyConverted);

  let trackingLink = process.env.TRACKING_LINK;
  if (customDomainLink) {
    trackingLink = await utils.ensureHttpsUrl(customDomainLink);
  }

  const unsubLink = `${trackingLink}/api/campaigns/track/unsubscribe/${id}`;
  bodyConverted = await replaceLinks(
    id,
    bodyConverted,
    options?.trackClickedLink,
    trackingLink,
    unsubLink
  );

  if (options?.trackOpen && !options?.textOnly) {
    bodyConverted += `<img src="${trackingLink}/api/campaigns/track/${id}" width="1" height="1" border="0" alt="" />`;
  }

  return {
    subject: subjectConverted,
    body: bodyConverted,
    type: options?.textOnly ? "text" : "html",
  };
}

export async function replaceLinks(
  id,
  inputString,
  trackClick,
  trackingLink,
  unsubLink = ""
) {
  const dom = new JSDOM(inputString);
  const doc = dom.window.document;
  const textNodes = [];
  const walker = doc.createTreeWalker(
    doc.body || doc,
    dom.window.NodeFilter.SHOW_TEXT
  );

  while (walker.nextNode()) {
    const currentNode = walker.currentNode;
    const parentTag = currentNode?.parentElement?.tagName;
    if (!currentNode?.nodeValue?.trim()) continue;
    if (["A", "SCRIPT", "STYLE"].includes(parentTag)) continue;
    textNodes.push(currentNode);
  }

  const plainUrlRegex = /\b((?:https?:\/\/|www\.)[^\s<>"']+)/gi;

  for (const textNode of textNodes) {
    const originalText = textNode.nodeValue;
    if (!plainUrlRegex.test(originalText)) continue;
    plainUrlRegex.lastIndex = 0;

    const fragment = doc.createDocumentFragment();
    let lastIndex = 0;

    for (const match of originalText.matchAll(plainUrlRegex)) {
      const [rawUrl] = match;
      const matchIndex = match.index ?? 0;

      if (matchIndex > lastIndex) {
        fragment.appendChild(
          doc.createTextNode(originalText.slice(lastIndex, matchIndex))
        );
      }

      const normalizedUrl = utils.normalizeUrl(rawUrl);
      if (normalizedUrl) {
        const anchor = doc.createElement("a");
        anchor.setAttribute("href", normalizedUrl);
        anchor.textContent = rawUrl;
        fragment.appendChild(anchor);
      } else {
        fragment.appendChild(doc.createTextNode(rawUrl));
      }

      lastIndex = matchIndex + rawUrl.length;
    }

    if (lastIndex < originalText.length) {
      fragment.appendChild(
        doc.createTextNode(originalText.slice(lastIndex))
      );
    }

    textNode.parentNode?.replaceChild(fragment, textNode);
  }

  const anchorTags = doc.querySelectorAll("a");
  if (anchorTags.length === 0) return inputString;

  for (const anchor of anchorTags) {
    if (anchor.getAttribute("href") === "UNSUBSCRIBE") {
      anchor.setAttribute("href", unsubLink);
      continue;
    }

    const originalHref = anchor.getAttribute("href");
    if (!originalHref) continue;

    // Normalize the URL to remove spaces and ensure proper formatting
    const normalizedUrl = utils.normalizeUrl(originalHref);

    if (trackClick && normalizedUrl) {
      const { _id } = await LinkTrack.create({
        redirectLink: normalizedUrl,
      });

      const link =
        trackingLink + "/api/campaigns/track/clicked/" + id + "/" + _id;
      anchor.setAttribute("href", link);
    } else if (normalizedUrl && normalizedUrl !== originalHref) {
      // Update the href if it was normalized (had spaces or missing protocol)
      anchor.setAttribute("href", normalizedUrl);
    }
  }

  // Extract only the body content to avoid returning full HTML document structure
  // JSDOM wraps fragments in <html><head></head><body>...</body></html>
  return doc.body ? doc.body.innerHTML : inputString;
}

function normalizeEmailBodySpacing(html = "") {
  return (html || "")
    .replace(
      /<(p|div)[^>]*>\s*(<br\s*\/?>|&nbsp;|\u00a0)?\s*<\/(p|div)>/gi,
      "<br>"
    )
    .replace(/(?:<br\s*\/?>\s*){3,}/gi, "<br><br>");
}

export async function findBounceMail(bouncedMail) {
  try {
    if (!bouncedMail || !bouncedMail.messageId) {
      throw new Error(
        "Invalid input: bouncedMail must contain a valid messageId"
      );
    }
    const normalizedMessageId = String(bouncedMail.messageId || "").trim().replace(/^<|>$/g, "");
    const emailExist = await CampaignEmail.findOne({
      message_id: { $in: [normalizedMessageId, `<${normalizedMessageId}>`] },
      email_bounced: false,
    });

    const leadData = await LeadsCampaign.findById(emailExist?.lead_id).lean();
    const message = bouncedMail?.response?.message;
    const status = bouncedMail?.response?.status;
    const errorDetails = await getEmailErrorDetails(status);
    const { bounceType, origin } = errorDetails;
    const shouldDisable = bounceType === 'Hard Bounce' && origin === 'sender';
    const shouldSuppress = bounceType === 'Hard Bounce' && origin === 'recipient';

    if (leadData && shouldSuppress) {
      await warmupService.createGlobalBlocklist(leadData?.email);
    }
    if (emailExist) {
      const { campaign_id, sequence_id, lead_id, from, sequence_step, _id, variant_id } =
        await CampaignEmail.findOneAndUpdate(
          { message_id: { $in: [normalizedMessageId, `<${normalizedMessageId}>`] } },
          {
            email_bounced: true,
            email_bounced_on: moment().toDate(),
            email_opened: false,
            email_bounce_checked: true,
          }
        );

      await LeadsCampaign.findByIdAndUpdate(lead_id, {
        $set: {
          status: LeadStatus.Bounced,
          bounced: true,
          isRead: false,
          errorMessage: message || null,
        },
      });

      await createActivity({
        campaign_id,
        sequence_id,
        variant_id,
        lead_id,
        type: CampaignActivityType.Bounce,
        account_id: from,
        sequence_step,
        campaign_email_id: _id,
      });

      const [sender, recipient] = await Promise.all([
        Account.findById(from).select('email'),
        LeadsCampaign.findById(lead_id).select('email'),
      ]);

      await ErrorLog.create({
        from: sender?.email,
        to: recipient?.email,
        errorMessage: message,
        errorMeta: errorDetails,
        emailAccount: from,
        messageId: bouncedMail?.messageId,
        type: "Bounce",
        emailType: "campaign",
      });

      const bouncedCampaign = await CampaignEmail.findOne({
        message_id: bouncedMail.messageId,
      });

      const campaignEventObj = await getCampaignEvent(campaign_id,EventOptions.Bounce);
      if (campaignEventObj?.event && campaignEventObj?.campaign) {
        await handleIncomingWebhook(campaignEventObj.campaign, campaignEventObj.event, bouncedCampaign);
      }
    } else {
      // Handle warmup email bounces
      // Warmup email bounce: Pool (from) sends to User (to)
      const warmupExist = await WarmupEmail.findOne({
        messageId: bouncedMail?.messageId,
        bounceCheck: false,
      });

      if (!warmupExist) return;

      const isDNSRelatedBounce = checkDNSRelatedBounce(message, errorDetails, bouncedMail);

      // User email is invalid - disable user account
      if (shouldSuppress) {
        const recipientAccount = await Account.findById(warmupExist.to)
          .select('email createdBy warmup.warmupBounceCount');

        if (recipientAccount) {
          if (recipientAccount.email) {
            await warmupService.createWarmupBounceGlobalBlocklist(
              recipientAccount.email,
              "Hard bounce - invalid recipient"
            );
          }

          const currentBounceCount = recipientAccount.warmup?.warmupBounceCount || 0;
          const newBounceCount = currentBounceCount + 1;
          const shouldDisableRecipient = newBounceCount >= 5;

          await Account.findOneAndUpdate(
            { _id: warmupExist.to },
            {
              $inc: { "warmup.warmupBounceCount": 1 },
              $set: {
                "warmup.warmupInvalid": true,
                "warmup.warmupInvalidReason": "warmup_hard_bounce_invalid_recipient",
                "warmup.warmupInvalidAt": new Date(),
                ...(shouldDisableRecipient && {
                  "warmup.warmupDisable": true,
                  "warmup.status": "paused",
                }),
              },
            }
          );

          if (shouldDisableRecipient) {
            await createLog({
              createdBy: recipientAccount.createdBy,
              account: recipientAccount._id,
              logMessage: "Warmup disabled due to multiple bounces (invalid recipient).",
            });
          }
        }
      } 
      // Pool account has DNS/auth issues - disable pool account
      else if (isDNSRelatedBounce || shouldDisable) {
        const senderAccount = await Account.findById(warmupExist.from)
          .select('email createdBy warmup.warmupBounceCount warmup.status');

        if (senderAccount) {
          const currentBounceCount = senderAccount.warmup?.warmupBounceCount || 0;
          const newBounceCount = currentBounceCount + 1;
          
          let newStatus = senderAccount.warmup?.status || "active";
          let shouldDisableSender = false;

          if (newBounceCount === 1) {
            newStatus = "first_warmup_bounce";
            shouldDisableSender = false;
          } else if (newBounceCount === 2) {
            newStatus = "second_warmup_bounce";
            shouldDisableSender = true;
          } else if (newBounceCount >= 5) {
            newStatus = "paused";
            shouldDisableSender = true;
          }

          await Account.findOneAndUpdate(
            { _id: warmupExist.from },
            {
              $inc: { "warmup.warmupBounceCount": 1 },
              $set: {
                "warmup.status": newStatus,
                "warmup.warmupDisable": shouldDisableSender,
              },
            }
          );

          if (shouldDisableSender) {
            await createLog({
              createdBy: senderAccount.createdBy,
              account: senderAccount._id,
              logMessage: "Sender account paused due to multiple bounce issues.",
            });
          }
        }
      }

      const [sender, recipient] = await Promise.all([
        Account.findById(warmupExist.from).select('email'),
        Account.findById(warmupExist.to).select('email'),
      ]);

      await ErrorLog.create({
        from: sender?.email,
        to: recipient?.email,
        errorMessage: message,
        errorMeta: errorDetails,
        emailAccount: warmupExist.from,
        messageId: bouncedMail?.messageId,
        type: "Bounce",
      });

      await WarmupEmail.updateOne(
        { messageId: bouncedMail?.messageId, bounceCheck: false },
        { $set: { bounceCheck: true } }
      );
    }
  } catch (error) {
    console.error("Error finding bounce mail:", error);
    rollbar.error("Error finding bounce mail:", error);
    throw error;
  }
}

function checkDNSRelatedBounce(message, errorDetails, bouncedMail) {
  if (errorDetails?.origin !== 'sender') {
    return false;
  }

  const sources = [
    message,
    errorDetails?.description,
    errorDetails?.reason,
    bouncedMail?.response?.message,
    bouncedMail?.response?.smtp?.response,
    bouncedMail?.bounceSubType,
    bouncedMail?.diagnosticCode
  ];

  const dnsPatterns = [
    /spf.*fail/i,
    /sender policy framework/i,
    /spf.*reject/i,
    /spf.*hard.*fail/i,
    /mechanism.*spf/i,
    /spf.*check.*fail/i,

    /dkim.*fail/i,
    /dkim.*invalid/i,
    /domainkeys.*fail/i,
    /dkim.*signature.*fail/i,
    /bad.*dkim/i,
    /dkim.*check.*fail/i,

    /dmarc.*fail/i,
    /dmarc.*reject/i,
    /dmarc.*policy/i,
    /alignment.*fail/i,
    /dmarc.*quarantine/i,

    /authentication.*fail/i,
    /policy.*violation/i,
    /sender.*not.*authorized/i,
    /domain.*authentication.*fail/i,
    /mail.*authentication.*fail/i,
    
    /domain.*not.*found/i,
    /domain.*does.*not.*exist/i,
    /no.*mx.*record/i,
    /mx.*record.*not.*found/i,
    /dns.*resolution.*fail/i,
    /unable.*to.*resolve.*domain/i,
    /domain.*lookup.*fail/i,
    /host.*not.*found/i,
    /domain.*unavailable/i,
    /name.*service.*error/i,
    
    /sender.*blocked/i,
    /sender.*rejected/i,
    /sender.*blacklist/i,
    /sender.*reputation/i,
    /ip.*blocked/i,
    /ip.*blacklist/i,
    
    /550.*5\.7\.1/,  // SPF
    /550.*5\.7\.20/, // DMARC
    /550.*5\.7\.26/, // DKIM
    /550.*5\.1\.8/,
    /550.*5\.7\.27/,
    /421.*4\.7\.0/,
    /450.*4\.7\.1/,
  ];

  for (const source of sources) {
    if (source && typeof source === 'string') {
      for (const pattern of dnsPatterns) {
        if (pattern.test(source)) {
          return true;
        }
      }
    }
  }

  return false;
}

export async function leadCampaignStatus(campaign_id) {
  // const sequenceCount = await CampaignSequence.countDocuments({
  //   campaign: campaign_id,
  // });

  let stats = {
    total: 0,
    completed: 0,
    bounced: 0,
    unsubscribe: 0,
    contacted: 0,
  };
  // console.log(new Date())
  const leads = await leadsService.getLeadsStatus(campaign_id);
  // console.log(new Date())
  const total = leads.length;

  if (leads.length > 0) {
    // leads.forEach(async (lead) => {
    //   const leadMailSend = await CampaignEmail.countDocuments({
    //     campaign: campaign_id,
    //     lead_id: lead._id,
    //   });
    //   const { email_clicked, email_opened, email_replied } =
    //     await CampaignEmail.find({
    //       lead_id: lead._id,
    //     })
    //       .skip(leadMailSend - 1)
    //       .limit(1)
    //       .toArray();

    //   lead.email_opened = email_opened;
    //   lead.email_clicked = email_clicked;
    //   lead.email_replied = email_replied;
    // });

    // const completed = leads.filter(
    //   (item) => item.status === LeadStatus.Completed
    // );
    // const bounced = leads.filter((item) => item.status === LeadStatus.Bounced);
    // const contacted = leads.filter(
    //   (item) => item.status === LeadStatus.Contacted
    // );
    // const unsubscribe = leads.filter(
    //   (item) => item.status === LeadStatus.Unsubscribe
    // );
    let completed = [];
    let bounced = [];
    let contacted = [];
    let unsubscribe = [];
    for (const item of leads) {
      if (item.status === LeadStatus.Completed) {
        completed.push(item);
      }
      if (item.status === LeadStatus.Bounced) {
        bounced.push(item);
      }
      if (item.status === LeadStatus.Contacted) {
        contacted.push(item);
      }
      if (item.status === LeadStatus.Unsubscribe) {
        unsubscribe.push(item);
      }
    }

    stats = {
      total,
      completed: completed.length,
      bounced: bounced.length,
      unsubscribe: unsubscribe.length,
      contacted: contacted.length,
    };
  }
  return {
    // leads,
    stats,
  };
}

export async function createTemplates(data, user) { }

// export async function launchCampaign(id, step, reciepient) {
//   const schedule = await CampaignSchedule.findOne({
//     campaign: id,
//     isDefault: true,
//   });
//   if (!schedule) throw new HttpErrors.NotFound("Save your schedule first");

//   const sequences = await CampaignSequence.find({ campaign: id });
//   if (!sequences.length)
//     throw new HttpErrors.NotFound("Save your sequences first");

//   const leads = await leadsService.getLeads(id);
//   if (!leads.length) throw new HttpErrors.NotFound("Add your leads first");

//   const campaign = await Campaign.findById(id);

//   if (campaign.startDate === "" || campaign.endDate === "")
//     throw new HttpErrors.NotFound("Add start end date first");

//     const leadsData = await leadsService.getLeads(id);
//     const hasTestLead = leadsData.some(lead => lead.test === true && lead.status === 'not contacted');
//     if (!hasTestLead) {
//     if (campaign.options.emailAccounts <= 0)
//     throw new HttpErrors.NotFound("Select at least one email to use");
//     }

//    let launch;
//    if (!hasTestLead) {
//     console.log("updatez campaign........", id);
//      launch = await Campaign.findByIdAndUpdate(id, {
//        status: CampaignStatus.Active,
//        errorMsg: "",
//        isLaunched: true,
//      });
//    }
//    await Promise.all(leadsData.map(async (lead) => {
//     if(lead.test === true && lead.status === 'not contacted'){
//       launch = await processCampaignMail(campaign, step);
//       return;
//     }
//   }));
//   if (!hasTestLead) {
//     await populateCampaignSchedule(campaign)
//   }
//   return launch;
// }

export async function launchCampaign(id, step, reciepient, data, authUser) {
  const schedule = await getCanonicalDefaultCampaignSchedule(id, { repair: true });
  if (!schedule) throw new HttpErrors.NotFound("Save your schedule first");

  const sequences = await CampaignSequence.find({ campaign: id });
  if (!sequences.length)
    throw new HttpErrors.NotFound("Save your sequences first");
  if (!reciepient) {
    const leads = await leadsService.getLeads(id);
    if (!leads.length) throw new HttpErrors.NotFound("Add your leads first");
  }
  const campaign = await Campaign.findById(id);

  if (campaign.startDate === "" || campaign.endDate === "")
    throw new HttpErrors.BadRequest("Add start end date first");
  const sequenceSteps = await getSequenceStepsByCampaign(id);
  if (!reciepient) {
    if (campaign.options.emailAccounts <= 0 && !hasAllLinkedinSequenceSteps({ sequences: sequenceSteps }))
      throw new HttpErrors.BadRequest("Select at least one email to use");
  }

  let launch;
  let launchReadiness = null;
  let deliverabilityReadiness = null;
  if (!reciepient) {
    deliverabilityReadiness =
      await getCampaignDeliverabilityReadinessForCampaign(campaign);
    const deliverabilitySummary = deliverabilityReadiness?.summary || {};
    const topDeliverabilityIssues = summarizeTopCampaignDeliverabilityIssues(
      deliverabilityReadiness,
      3
    );
    launchReadiness = buildCampaignLaunchReadinessSummary(
      deliverabilityReadiness
    );

    recordCampaignDeliverabilityReadinessEvent({
      action: shouldBlockCampaignLaunchFromDeliverability(deliverabilityReadiness)
        ? "launch_blocked"
        : "launch_allowed",
      source: "launch",
      workspaceId: String(campaign?.workspaceId || "unknown"),
      campaignId: String(campaign?._id || id || "unknown"),
      verdict: deliverabilitySummary?.verdict || "pass",
      issueCount: Number(deliverabilitySummary?.issueCount || 0),
      blockingIssueCount: Number(deliverabilitySummary?.blockingIssueCount || 0),
      warningCount: Number(deliverabilitySummary?.warningCount || 0),
      infoCount: Number(deliverabilitySummary?.infoCount || 0),
      countsByCategory: deliverabilitySummary?.countsByCategory || {},
      topIssueCode: topDeliverabilityIssues[0]?.code || "none",
    });

    if ((deliverabilitySummary?.issueCount || 0) > 0) {
      const logPayload = {
        campaignId: String(campaign?._id || id || "unknown"),
        workspaceId: String(campaign?.workspaceId || "unknown"),
        verdict: deliverabilitySummary?.verdict || "warn",
        issueCount: Number(deliverabilitySummary?.issueCount || 0),
        blockingIssueCount: Number(deliverabilitySummary?.blockingIssueCount || 0),
        warningCount: Number(deliverabilitySummary?.warningCount || 0),
        infoCount: Number(deliverabilitySummary?.infoCount || 0),
        topIssues: topDeliverabilityIssues,
      };

      if (deliverabilitySummary?.verdict === "block") {
        logger.warn("[Campaign V2] Deliverability readiness detected launch-blocking issues", logPayload);
      } else {
        logger.info("[Campaign V2] Deliverability readiness detected advisory launch issues", logPayload);
      }
    }

    if (shouldBlockCampaignLaunchFromDeliverability(deliverabilityReadiness)) {
      return {
        blocked: true,
        launch: null,
        deliverabilityReadiness,
        launchReadiness,
      };
    }

    // console.log("updatez campaign........", id);
    launch = await Campaign.findByIdAndUpdate(id, {
      status: CampaignStatus.Active,
      errorMsg: "",
      isLaunched: true,
    });
  }
  if (reciepient) {
    const sequence = await CampaignSequence.findOne({
      campaign: id,
      step: step,
    });
    launch = await testEmail(campaign, reciepient, data);
  }
  if (!reciepient) {
    await populateCampaignSchedule(campaign);
    await createCampaignMailboxActivityLogs({
      campaignId: id,
      logMessage: `Campaign "${campaign?.name || id}" launched`,
      fallbackCreatedBy: authUser?._id || authUser?.id || campaign?.createdBy,
    });
  }

  (async () => {
    try {
      const isPartnerUser = authUser?.isPartner || authUser?.partnerAccountId
      await updateOnboardingAttributes(authUser?.email, 'campaign_launched', true, isPartnerUser);
    } catch (error) {
      // console.error('Error updating onboarding attributes:', error);
    }
  })();

  return {
    blocked: false,
    launch,
    deliverabilityReadiness,
    launchReadiness,
  };
}

export async function testEmail(campaign, to, testData = null) {
  try {
    // let subject;
    // if (sequence?.step !== 1 && sequence?.subject === '') {
    //   const lastSequence = await CampaignSequence.find({
    //     campaign: sequence?.campaign,
    //     subject: { $ne: '' },
    //     step: { $lt: sequence?.step }
    //   }).sort({ step: -1 }).limit(1);

    //   if (lastSequence && lastSequence.length > 0) {
    //     subject = lastSequence[0].subject;
    //   }
    // } else {
    //   subject = sequence?.subject;
    // }
    const from = campaign?.test?.testEmailAccounts;
    if (!from) throw new Error("Test email accounts not provided in campaign.");

    const account = await Account.findOne({ email: from[0] });
    if (!account) throw new Error(`Account not found for email: ${from[0]}`);

    const lead = createLead(to);
    const body = await utils.replaceSpintax(testData?.body);
    const subject = await utils.replaceSpintax(testData?.subject);
    const dynamicEmail = await testDynamicData(
      campaign,
      account,
      lead,
      body,
      subject
    );

    // Microsoft OAuth accounts must use Graph API — SMTP auth fails for M365
    if (account.provider === Provider.Microsoft_OAuth) {
      const formattedBody = replacePTags(inlineQuillClassesToStyles(dynamicEmail.body));
      const result = await azureService.sendMailViaGraphAPI(account, {
        to,
        subject: dynamicEmail.subject,
        html: formattedBody,
        text: convertToPlainText(formattedBody),
      });
      return result ? `Email Sent` : `Failed`;
    }

    const smtpConfig = await accountService.getAccountSmtpSettingsForTest({
      email: from[0],
    });
    if (!smtpConfig || smtpConfig.error) {
      return `SMTP config not found for ${from[0]}: ${smtpConfig?.error || ''}`;
    }

    const emailData = {
      from,
      to,
      senderName: account?.name,
      text: campaign?.options?.textOnly,
      subject: dynamicEmail.subject,
      body: dynamicEmail.body,
    };

    const data = await sendTestEmail({ smtpConfig, emailData });

    if (data?.accepted?.length)
        return `Email Sent`;

    if (data?.rejected?.length)
        return `Email not sent | ${data?.response}`;

    return `Failed | ${data?.response}`;
  } catch (error) {
    console.error("Error in testEmail:", error);
    return error.message;
  }
}

export async function testDynamicData(campaign, account, lead, body, subject) {
  try {
    const senderName = `${account?.name?.first} ${account?.name?.last}`;
    const signature = account?.signature;
    const senderData = { senderName, signature };
    const id = uuidv4();
    const { options } = campaign;
    const subjectConverted = await utils.replaceVariables(
      subject,
      lead,
      senderData
    );
    let bodyConverted = await utils.replaceVariables(body, lead, senderData);
    bodyConverted = normalizeEmailBodySpacing(bodyConverted);
    const customDomainLink = account?.customDomain?.name;
    const trackingLink = customDomainLink
      ? await utils.ensureHttpsUrl(customDomainLink)
      : process.env.TRACKING_LINK;

    const unsubLink = `${trackingLink}/api/campaigns/track/unsubscribe/${id}`;
    bodyConverted = await replaceLinks(
      id,
      bodyConverted,
      options.trackClickedLink,
      trackingLink,
      unsubLink
    );

    return { subject: subjectConverted, body: bodyConverted };
  } catch (error) {
    console.error("Error in testDynamicData:", error);
    throw error;
  }
}

export function createLead(to) {
  const capitalize = (str) => str[0].toUpperCase() + str.slice(1);
  let name = to.split("@")[0];
  const lead = { email: to };

  if (name?.includes(".")) {
    const [firstName, lastName] = name.split(".").map(capitalize);
    lead.firstName = firstName;
    lead.lastName = lastName;
  } else {
    lead.firstName = capitalize(name);
    lead.lastName = "";
  }

  return lead;
}

export async function emailSending_webhook(outLookData) {
  try {
    if (!outLookData) return;

    let queueCampaign;
    const messageIdToSearch =
      outLookData?.originalMessageId || outLookData.messageId;
    queueCampaign = await QueueCampaign.findOne({
      message_id: messageIdToSearch,
    });

    const existingCampaignEmail = await CampaignEmail.findOne({
      message_id: outLookData?.messageId,
    });
    if (existingCampaignEmail) {
      return;
    }

    if (queueCampaign) {
      await Account.findOneAndUpdate(
        { _id: queueCampaign?.from },
        {
          status: AccountStatus.Connected,
          eEngineStatus: eEngineStatus.Connected,
        }
      );
      const campaignEmail = await CampaignEmail.create({
        unique_id: queueCampaign?.unique_id,
        subject: queueCampaign?.subject,
        body: queueCampaign?.body,
        from: queueCampaign?.from,
        fromType: "Account",
        campaign_id: queueCampaign?.campaign_id,
        lead_id: queueCampaign?.lead_id,
        sequence_id: queueCampaign?.sequence_id,
        label: queueCampaign?.label,
        sequence_step: queueCampaign?.sequence_step,
        variant_id: queueCampaign?.variant_id,
        message_id: outLookData?.messageId,
      });

      await syncLeadStateFromCampaignHistory({
        campaignId: campaignEmail.campaign_id,
        leadId: campaignEmail.lead_id,
        fallbackSequenceStep: campaignEmail.sequence_step,
        fallbackSentAt: campaignEmail.sent_on || campaignEmail.createdAt || new Date(),
      });

      await createActivity({
        campaign_id: campaignEmail.campaign_id,
        sequence_id: campaignEmail.sequence_id,
        lead_id: campaignEmail.lead_id,
        type: CampaignActivityType.Sent,
        account_id: campaignEmail.from,
        sequence_step: campaignEmail.sequence_step,
        campaign_email_id: campaignEmail._id,
        variant_id: campaignEmail?.variant_id,
      });
      await QueueCampaign.deleteOne({ _id: queueCampaign?._id });

      const campaignEventObj = await getCampaignEvent(campaignEmail?.campaign_id, EventOptions.Sent);

      if (campaignEventObj?.campaign && campaignEventObj?.event) {
        await handleIncomingWebhook(
          campaignEventObj.campaign,
          campaignEventObj.event,
          queueCampaign
        );
      }
    }
  } catch (error) {
    console.error("Error updating email in webhook:", error);
    rollbar.error("Error updating email in webhook:", error);
    throw error;
  }
}

export async function getCampaignEvent(campaignId, eventType) {
  const campaign = await Campaign.findById(campaignId, 'workspaceId name createdBy').lean();
  if (!campaign) {
    return null;
  }

  const campaignIdString = campaignId.toString();

  const event = await Event.findOne({
    campaignId: { $in: [campaignIdString, "all"] },
    eventType,
    workspaceId: campaign.workspaceId,
  }).lean();

  if (!event) {
    return null;
  }

  return { campaign, event };
}

export async function emailRejection_webhook(rejectedEmail) {
  try {
    if (!rejectedEmail) return;

    const account = await Account.findOne({
      emailEngineAccountId: rejectedEmail.account,
    });
    if (!account) return;

    let recipient;
    let sender;
    let type;
    let campaignEmail;
    const messageId = rejectedEmail.data?.messageId;

    const existingErrorLog = await ErrorLog.findOne({ messageId: messageId });
    if (existingErrorLog) {
      return;
    }

    const warmupEmail = await QueuedWarmup.findOne({ messageId: messageId });
    if (warmupEmail) {
      sender = await Account.findOne({ _id: warmupEmail.from });
      recipient = await Account.findOne({ _id: warmupEmail.to });
      type = "Warmup";
    } else {
      campaignEmail = await QueueCampaign.findOne({ message_id: messageId });
      if (campaignEmail) {
        await createStatsForRejectedEmail(campaignEmail);
        sender = await Account.findOne({ _id: campaignEmail.from });
        recipient = await LeadsCampaign.findOne({ _id: campaignEmail.lead_id });
        type = "Campaign";
      }
    }

    let error = rejectedEmail.data?.error;
    if (error.includes("Visit")) {
      error = error ? error.split(" Visit")[0].trim() : "Unknown Error";
    }
    if (sender && recipient) {
      await ErrorLog.create({
        from: sender.email,
        to: recipient.email,
        timestamp: rejectedEmail.date,
        errorMessage: error,
        emailAccount: sender,
        messageId: messageId,
        type: type,
      });
    }
    if (type === "Warmup") {
      await QueuedWarmup.deleteOne({ _id: warmupEmail?._id });
    } else {
      await QueueCampaign.deleteOne({ _id: campaignEmail?._id });
    }
  } catch (error) {
    console.error("Error handling rejected email:", error);
    rollbar.error("Error handling rejected email:", error);
  }
}

// export async function getCampaignAccountDetails(
//   campaignAccounts,
//   counter,
//   emailSentByAccount = 0
// ) {

//   let message = null;
//   let accountExhousted = false;
//   let accountToUse = null;
//   for (let i = counter; i < campaignAccounts.length; i++) {
//     accountExhousted = false;
//     accountToUse = await accountService.findOne({
//       email: campaignAccounts[i],
//     });
//     if (!accountToUse) continue;
//     if (accountToUse.status === 'paused') {
//       message = `Account is paused: ${campaignAccounts[i]}`;
//        continue;
//     }
//     const emailSentCount = await CampaignEmail.countDocuments({
//       from: accountToUse._id,
//       createdAt: { $gte: moment().startOf("day") },
//     });

//     if (
//       emailSentCount + emailSentByAccount >=
//       accountToUse.campaign.dailyLimit
//     ) {
//       message = `Account max email send from ${campaignAccounts[i]}`;
//       accountExhousted = true;
//       emailSentByAccount = 0
//       continue;
//     }

//     if (!accountToUse) {
//       message = `Account details not found for ${campaignAccounts[i]}`;
//       continue;
//     }

//     if (accountToUse.campaign.dailyLimit <= 0) {
//       message = `Daily limit is less than or equal to 0 for ${campaignAccounts[i]}`;
//       continue;
//     }

//     const smtpConfig = await accountService.getAccountSmtpSettings({
//       email: campaignAccounts[i],
//     });
//     if (!smtpConfig) {
//       message = `SMTP config not found for ${campaignAccounts[i]}`;
//       continue;
//     }
//     const isConfigValid = await checkEmailConfig(smtpConfig);
//     if (isConfigValid === false) {
//       message = `SMTP config not valid for ${campaignAccounts[i]}`;
//       continue;
//     }
//     return {
//       accountToUse,
//       smtpConfig,
//       counter: i,
//       status: true,
//       emailSentCount,
//       accountExhousted,
//     };
//   }
//   return { status: false, message, accountExhousted, accountToUse };
// }

export async function getCampaignAccountDetails(email, emailSentByAccount = 0) {
  let message = null;
  let accountExhausted = false;

  const accountToUse = await accountService.findOne({ email });

  if (!accountToUse) {
    message = `Account details not found for ${email}`;
    return { status: false, message, accountExhausted, accountToUse: null };
  }

  if (accountToUse.status === "paused") {
    message = `Account is paused: ${email}`;
    return { status: false, message, accountExhausted, accountToUse };
  }

  const quarantine = getCampaignMailboxQuarantineSnapshot(accountToUse);
  if (quarantine.active) {
    message = `Account is quarantined for campaign sending: ${email}`;
    recordCampaignMailboxQuarantineEvent({
      action: "blocked",
      source: "account_details_single",
      reason: quarantine.quarantineReason || quarantine.quarantineFailureClass || "quarantined",
      workspaceId: accountToUse?.workspaceId?.toString?.() || "unknown",
      accountId: accountToUse?._id?.toString?.() || "unknown",
      provider: accountToUse?.provider || "unknown",
      active: true,
      quarantinedUntil: quarantine.quarantinedUntil,
    });
    logger.warn("[Campaign V2] Account excluded from campaign selection due to active quarantine", {
      email,
      accountId: accountToUse?._id?.toString?.() || null,
      workspaceId: accountToUse?.workspaceId?.toString?.() || null,
      reason: quarantine.quarantineReason || quarantine.quarantineFailureClass || null,
      quarantinedUntil: quarantine.quarantinedUntil || null,
    });
    return { status: false, message, accountExhausted, accountToUse, quarantine };
  }

  const poolIsolation = (
    await getCampaignMailboxPoolIsolationSnapshotsForAccounts([accountToUse])
  ).get(accountToUse?._id?.toString?.() || "") || null;

  if (poolIsolation?.active) {
    message = `Account pool is isolated for campaign sending: ${email}`;
    recordCampaignMailboxPoolIsolationEvent({
      action: "blocked",
      source: "account_details_single",
      reason: poolIsolation.reason || "pool_isolated",
      workspaceId: accountToUse?.workspaceId?.toString?.() || "unknown",
      accountId: accountToUse?._id?.toString?.() || "unknown",
      provider: accountToUse?.provider || "unknown",
      domain: poolIsolation.domain || "unknown",
      active: true,
      isolatedMailboxCount: poolIsolation.isolatedMailboxCount,
      totalMailboxCount: poolIsolation.totalMailboxCount,
    });
    logger.warn("[Campaign V2] Account excluded from campaign selection due to active pool isolation", {
      email,
      accountId: accountToUse?._id?.toString?.() || null,
      workspaceId: accountToUse?.workspaceId?.toString?.() || null,
      provider: accountToUse?.provider || null,
      domain: poolIsolation.domain || null,
      reason: poolIsolation.reason || null,
      isolatedMailboxCount: poolIsolation.isolatedMailboxCount,
      totalMailboxCount: poolIsolation.totalMailboxCount,
    });
    return { status: false, message, accountExhausted, accountToUse, quarantine, poolIsolation };
  }

  const emailSentCount = await CampaignEmail.countDocuments({
    from: accountToUse._id,
    createdAt: { $gte: moment().startOf("day") },
  });

  if (emailSentCount + emailSentByAccount >= accountToUse.campaign.dailyLimit) {
    message = `Account max email send from ${email}`;
    accountExhausted = true;
    return { status: false, message, accountExhausted, accountToUse };
  }

  if (accountToUse.campaign.dailyLimit <= 0) {
    message = `Daily limit is less than or equal to 0 for ${email}`;
    return { status: false, message, accountExhausted, accountToUse };
  }

  return {
    accountToUse,
    status: true,
    emailSentCount,
    accountExhausted,
    quarantine,
    poolIsolation,
  };
}

export async function getCampaignAccountsDetails(emails, startOfDayInCampaignTZ) {
  const results = [];
  const accountsToUse = await Account.find({ email: { $in: emails } });
  const poolIsolationByAccountId = await getCampaignMailboxPoolIsolationSnapshotsForAccounts(
    accountsToUse
  );

  for (const email of emails) {
    let message = null;
    let accountExhausted = false;
    let isPaused = false;

    const accountToUse = accountsToUse.find(account => account.email === email);

    if (!accountToUse) {
      message = `Account details not found for ${email}`;
      results.push({ email, status: false, message, accountExhausted, isPaused, accountToUse: null });
      continue;
    }

    const health = getAccountArchitectureHealthSnapshot(accountToUse);
    const quarantine = getCampaignMailboxQuarantineSnapshot(accountToUse);
    const poolIsolation =
      poolIsolationByAccountId.get(accountToUse?._id?.toString?.() || "") || null;

    if (accountToUse.status === "paused" || health.connectionHealth === "paused") {
      message = `Account is paused: ${email}`;
      isPaused = true;
      results.push({ email, status: false, message, accountExhausted, isPaused, accountToUse, health, quarantine });
      continue;
    }

    if (quarantine.active) {
      message = `Account is quarantined for campaign sending: ${email}`;
      recordCampaignMailboxQuarantineEvent({
        action: "blocked",
        source: "account_details_batch",
        reason: quarantine.quarantineReason || quarantine.quarantineFailureClass || "quarantined",
        workspaceId: accountToUse?.workspaceId?.toString?.() || "unknown",
        accountId: accountToUse?._id?.toString?.() || "unknown",
        provider: accountToUse?.provider || "unknown",
        active: true,
        quarantinedUntil: quarantine.quarantinedUntil,
      });
      logger.warn("[Campaign V2] Account excluded from campaign account pool due to active quarantine", {
        email,
        accountId: accountToUse?._id?.toString?.() || null,
        workspaceId: accountToUse?.workspaceId?.toString?.() || null,
        reason: quarantine.quarantineReason || quarantine.quarantineFailureClass || null,
        quarantinedUntil: quarantine.quarantinedUntil || null,
      });
      results.push({ email, status: false, message, accountExhausted, isPaused, accountToUse, health, quarantine, poolIsolation });
      continue;
    }

    if (poolIsolation?.active) {
      message = `Account pool is isolated for campaign sending: ${email}`;
      recordCampaignMailboxPoolIsolationEvent({
        action: "blocked",
        source: "account_details_batch",
        reason: poolIsolation.reason || "pool_isolated",
        workspaceId: accountToUse?.workspaceId?.toString?.() || "unknown",
        accountId: accountToUse?._id?.toString?.() || "unknown",
        provider: accountToUse?.provider || "unknown",
        domain: poolIsolation.domain || "unknown",
        active: true,
        isolatedMailboxCount: poolIsolation.isolatedMailboxCount,
        totalMailboxCount: poolIsolation.totalMailboxCount,
      });
      logger.warn("[Campaign V2] Account excluded from campaign account pool due to active pool isolation", {
        email,
        accountId: accountToUse?._id?.toString?.() || null,
        workspaceId: accountToUse?.workspaceId?.toString?.() || null,
        provider: accountToUse?.provider || null,
        domain: poolIsolation.domain || null,
        reason: poolIsolation.reason || null,
        isolatedMailboxCount: poolIsolation.isolatedMailboxCount,
        totalMailboxCount: poolIsolation.totalMailboxCount,
      });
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
      createdAt: { $gte: startOfDayInCampaignTZ },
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

export async function getCampaignLinkedinAccountsDetails(emails, startOfDayInCampaignTZ) {
  const results = [];
  const accountsToUse = await MultiChannel.find({ 'account_obj.email': { $in: emails } });
  for (const email of emails) {
    let message = null;
    let accountExhausted = false;

    const accountToUse = accountsToUse.find(account => account.account_obj.email === email);

    if (!accountToUse) {
      message = `LinkedIn Account details not found for ${email}`;
      results.push({ email, status: false, message, accountExhausted, accountToUse: null });
      continue;
    }

    if (accountToUse.account_status !== "OK") {
      message = `LinkedIn Account is Inactive: ${email}`;
      accountExhausted = true;
      results.push({ email, status: false, message, accountExhausted, accountToUse });
      continue;
    }

    const linkedinLimits = await LinkedinLimits.findOne({ account_id: accountToUse.account_id }, {
      connectionRequests: 1,
      messages: 1,
      inMail: 1,
      _id: 1
    });

    const linkedinResult = checkLinkedInAccountExhausted(accountToUse.usage, linkedinLimits);

    if (linkedinResult.exhausted) {
      accountExhausted = true;
      const exceeded = linkedinResult.used - linkedinResult.limit;
      message = `${linkedinResult.reason} — Used: ${linkedinResult.used} / ${linkedinResult.limit} (Exceeded by ${exceeded}) : ${email}`;
      results.push({ email, status: false, message, accountExhausted, accountToUse });
      continue;
    }

    const emailSentCount = await CampaignEmail.countDocuments({
      from: accountToUse._id,
      createdAt: { $gte: startOfDayInCampaignTZ },
    });

    results.push({
      email,
      status: true,
      emailSentCount,
      accountToUse,
    });
  }
  return results;
}

export function checkLinkedInAccountExhausted(accountToUse, linkedinLimits) {
  const DEFAULT_LIMITS = {
    connectionRequests: { daily: 50, weekly: 350, monthly: 1500 },
    messages: { daily: 50, weekly: 350, monthly: 1500 },
    inMail: { daily: 50, weekly: 350, monthly: 1500 },
  };

  const usage = {
    invitation: accountToUse.linkedinInvitation,
    message: accountToUse.linkedinMessage,
    inMail: accountToUse.linkedinInMail,
  };

  const limits = {
    invitation: linkedinLimits?.connectionRequests || DEFAULT_LIMITS.connectionRequests,
    message: linkedinLimits?.messages || DEFAULT_LIMITS.messages,
    inMail: linkedinLimits?.inMail || DEFAULT_LIMITS.inMail,
  };

  // Helper to check limit type
  const getLimitStatus = (used, limit) => {
    if (used.dailyLimit >= limit.daily) {
      return { exhausted: true, level: "daily" };
    }
    if (used.weeklyLimit >= limit.weekly) {
      return { exhausted: true, level: "weekly" };
    }
    if (used.monthlyLimit >= limit.monthly) {
      return { exhausted: true, level: "monthly" };
    }
    return { exhausted: false };
  };

  // Generic handler
  const checkType = (typeKey, label) => {
    const result = getLimitStatus(usage[typeKey], limits[typeKey]);

    if (!result.exhausted) return null;

    return {
      exhausted: true,
      type: typeKey,
      level: result.level,              // daily / weekly / monthly
      reason: `${label} ${result.level} limit reached`,
      limit: limits[typeKey][result.level],         // allowed limit
      used: usage[typeKey][`${result.level}Limit`], // consumed value
      remaining: limits[typeKey][result.level] - usage[typeKey][`${result.level}Limit`],
    };
  };

  // Check each limit
  return (
    checkType("invitation", "LinkedIn Connection Request") ||
    checkType("message", "LinkedIn Message") ||
    checkType("inMail", "LinkedIn InMail") ||
    { exhausted: false }
  );
}

const accountMutex = new Mutex();

export async function getAccountLastSentTime(email) {
  return accountMutex.runExclusive(async () => {
    let waitLimitExhausted = false;
    const account = await Account.findOne({ email });
    const waitTime = account?.campaign?.waitTime;
    const wait = waitTime * 60 * 1000;
    const epsilon = 10000;

    if (account?.lastCampaignEmailSentAt) {
      const lastEmailSentTime = new Date(
        account?.lastCampaignEmailSentAt
      ).getTime();
      const currentTime = Date.now();
      const timeDifference = currentTime - lastEmailSentTime;

      if (
        timeDifference < 0 ||
        (timeDifference < wait && wait - timeDifference > epsilon)
      ) {
        waitLimitExhausted = true;
        return waitLimitExhausted;
      } else {
        await Account.findOneAndUpdate(
          { email },
          { $set: { lastCampaignEmailSentAt: new Date() } }
        );
      }
    } else {
      await Account.findOneAndUpdate(
        { email },
        { $set: { lastCampaignEmailSentAt: new Date() } }
      );
    }

    return waitLimitExhausted;
  });
}

export async function leadReplyCount(leadId) {
  const automaticReplyCount = await CampaignEmail.countDocuments({
    lead_id: leadId,
    automatic_reply: true,
  });
  const emailRepliedCount = await CampaignEmail.countDocuments({
    lead_id: leadId,
    email_replied: true,
  });
    const LinkedInRepliedCount = await CampaignEmail.countDocuments({
    lead_id: leadId,
    multichannel_replied: true,
  });
  return { automaticReplyCount, emailRepliedCount, LinkedInRepliedCount };
}

export async function populateAllCampaignSchedules() {
  logger.log(`start campaign cron function Start, ${new Date()}`);
  const filter = {
    isLaunched: true,
    status: "active",
  };
  const campaignList = await Campaign.find(filter);
  for (let campaign of campaignList) {
    await populateCampaignSchedule(campaign);
  }
}

const enumerateDaysBetweenDates = function (startDate, endDate, tz) {
  let dates = [];
  let currDate = moment.tz(startDate, tz).startOf("day");
  let lastDate = moment.tz(endDate, tz).startOf("day").add(1, "days");

  while (currDate.diff(lastDate) < 0) {
    dates.push(currDate.clone().toDate());
    currDate.add(1, "days");
  }
  return dates;
};
export async function populateCampaignSchedule(campaign) {
  const campaignSchedule = await getCanonicalDefaultCampaignSchedule(
    campaign?._id || campaign,
    { repair: true }
  );
  if (!isUsableCampaignSchedule(campaignSchedule)) {
    return;
  }
  let activeScheduleObjArr = [];
  const timeZoneStr = campaignSchedule?.timezone.split(" ")[0];
  // For campaigns configured to "run until complete" we may not have an
  // explicit endDate (it can be null). In that case we still need to build
  // an activeSchedule window so the cron can pick the campaign up. Use a
  // long-running synthetic end date (e.g. +3 years from start) purely for
  // schedule calculation while keeping the stored endDate nullable.
  let endDateForSchedule = campaign.endDate;
  if (!endDateForSchedule && campaign.runUntilComplete) {
    const base = campaign.startDate || new Date();
    endDateForSchedule = moment(base).add(3, "years").endOf("day").toDate();
  }

  const dates = enumerateDaysBetweenDates(
    campaign.startDate,
    endDateForSchedule,
    timeZoneStr
  );

  for (let currDate of dates) {
    let from = campaignSchedule.from;
    let to = campaignSchedule.to;
    let fromTime = moment(moment(from, "HH:mm A").format());
    let toTime = moment(moment(to, "HH:mm A").format());

    let newFromTime = moment(currDate).toDate();
    newFromTime.setHours(fromTime.hours());
    newFromTime.setMinutes(fromTime.minutes());
    newFromTime = moment(newFromTime).tz(timeZoneStr, true);

    let newToTime = moment(currDate).toDate();
    newToTime.setHours(toTime.hours());
    newToTime.setMinutes(toTime.minutes());
    newToTime = moment(newToTime).tz(timeZoneStr, true);

    // let toTime = moment(moment(to, 'HH:mm A').format()).tz(timeZoneStr, true);
    activeScheduleObjArr.push({
      From: newFromTime,
      To: newToTime,
    });
  }
  await Campaign.findOneAndUpdate(
    { _id: campaign?._id },
    { activeSchedule: activeScheduleObjArr },
    { new: true, useFindAndModify: false }
  );
}

export async function getAccountsWithAppSumoRefund() {
  try {
    const users = await User.find({
      isAppSumoRefund: true,
    }).lean();

    const userIds = users.map((user) => user._id);
    // console.log('Total userIds have isAppSumoRefund = true',userIds.length)
    const accounts = await Account.find({
      createdBy: { $in: userIds },
    }).lean();

    const updatedAccounts = [];

    for (const account of accounts) {
      let updated = false;

      if (account.status === "connected") {
        account.status = "paused";
        updated = true;
      }

      if (account.warmup && account.warmup.status === "enabled") {
        account.warmup.status = "paused";
        updated = true;
      }

      if (updated) {
        updatedAccounts.push(account);
      }
    }
    if (updatedAccounts.length > 0) {
      await Promise.all(
        updatedAccounts.map(async (account) => {
          await Account.updateOne(
            { _id: account._id },
            {
              $set: {
                status: account.status,
                "warmup.status": account.warmup.status,
              },
            }
          );
        })
      );
    }

    // console.log("Accounts from Users with AppSumo Refund:", updatedAccounts.length);

    return updatedAccounts;
  } catch (error) {
    console.error(
      "Error retrieving accounts from users with AppSumo refund:",
      error
    );
    rollbar.error(
      "Error retrieving accounts from users with AppSumo refund:",
      error
    );
    throw error;
  }
}

export async function getAccountsWithAppSumoRefundDisable() {
  try {
    const users = await User.find({
      isAppSumoRefund: true,
    }).lean();

    const updatedAccounts = [];

    for (const user of users) {
      const userId = user._id;
      const accounts = await Account.find({
        createdBy: userId,
      }).lean();

      const accountsLength = accounts.length;

      for (let i = 0; i < accountsLength; i++) {
        const account = accounts[i];
        let updated = false;

        if (account.status === "connected") {
          account.status = "paused";
          updated = true;
        }

        if (account.warmup && account.warmup.status === "enabled") {
          account.warmup.status = "paused";
          updated = true;
        }

        if (accountsLength > 2) {
          if (i < 2) {
            account.freeUserOtherAccounts = false;
          } else {
            account.freeUserOtherAccounts = true;
          }
          updated = true;
        }

        if (updated) {
          updatedAccounts.push(account);
        }
      }
    }

    if (updatedAccounts.length > 0) {
      await Promise.all(
        updatedAccounts.map(async (account) => {
          await Account.updateOne(
            { _id: account._id },
            {
              $set: {
                status: account.status,
                "warmup.status": account.warmup.status,
                freeUserOtherAccounts: account.freeUserOtherAccounts,
              },
            }
          );
        })
      );
    }

    // console.log("Accounts from Users with AppSumo Refund:", updatedAccounts.length);

    return updatedAccounts;
  } catch (error) {
    console.error(
      "Error retrieving accounts from users with AppSumo refund:",
      error
    );
    rollbar.error(
      "Error retrieving accounts from users with AppSumo refund:",
      error
    );
    throw error;
  }
}

export async function getAccountsWithFreeTrialUsers() {
  try {
    const users = await User.find();

    const updatedAccounts = [];

    for (const user of users) {
      const userId = user._id;

      const plan = await WorkspacePlan.findOne({
        workspace: user?.currentWorkspace,
      });

      const isAppSumoUser =
        users &&
        users?.assignedPlan &&
        users.assignedPlan.length > 0 &&
        !users.isAppSumoRefund;
      const isEarlyBirdAccessUser =
        users && users.isEarlyBirdAccessUser && !users.isEarlyBirdDealRefund;

      if (isAppSumoUser || isEarlyBirdAccessUser) {
        continue;
      }

      if (
        plan?.subscription?.sendingWarmup === null &&
        plan?.subscription?.leads === null
      ) {
        const accounts = await Account.find({ createdBy: userId });

        for (const account of accounts) {
          let updated = false;

          if (accounts.length > 2) {
            if (updatedAccounts.length < 2) {
              account.status === "connected";
              if (account.warmup && account.warmup.status === "paused") {
                account.warmup.status = "enabled";
                updated = true;
              }
              account.freeUserOtherAccounts = false;
            } else {
              account.freeUserOtherAccounts = true;
              account.status = "paused";
              account.warmup.status = "paused";
              updated = true;
            }
            updated = true;
          }

          if (updated) {
            updatedAccounts.push(account);
          }
        }
      }
    }

    if (updatedAccounts.length > 0) {
      await Promise.all(
        updatedAccounts.map(async (account) => {
          await Account.updateOne(
            { _id: account._id },
            {
              $set: {
                status: account.status,
                "warmup.status": account.warmup.status,
                freeUserOtherAccounts: account.freeUserOtherAccounts,
              },
            }
          );
        })
      );
    }

    // console.log("Accounts from Users with Free Trial:", updatedAccounts.length);

    return updatedAccounts;
  } catch (error) {
    console.error(
      "Error retrieving accounts from users with AppSumo refund:",
      error
    );
    rollbar.error(
      "Error retrieving accounts from users with AppSumo refund:",
      error
    );
    throw error;
  }
}

export async function getRandomTime(min, max) {
  return crypto.randomInt(min, max);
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

/**
 * Get shard index for a campaign (for campaign-level sharding)
 * Ensures even distribution of campaigns across shards, even when
 * a single workspace has many campaigns.
 * @param {string} campaignId - Campaign ID
 * @param {number} shardCount - Total number of shards
 * @returns {number} Shard index (0 to shardCount-1)
 */
function getCampaignShardIndex(campaignId, shardCount) {
  const normalized = String(campaignId || "");
  if (!normalized || shardCount <= 1) return 0;
  let hash = 0;
  for (let i = 0; i < normalized.length; i += 1) {
    hash = (hash * 31 + normalized.charCodeAt(i)) >>> 0;
  }
  return hash % shardCount;
}

function normalizeMailboxEmail(email) {
  if (!email || typeof email !== "string") return null;
  const normalized = email.trim().toLowerCase();
  return normalized || null;
}

async function buildMailboxPolicyContext(campaigns = []) {
  const mailboxEmails = new Set();
  for (const campaign of campaigns) {
    const accounts = Array.isArray(campaign?.options?.emailAccounts)
      ? campaign.options.emailAccounts
      : [];
    for (const email of accounts) {
      const normalized = normalizeMailboxEmail(email);
      if (normalized) mailboxEmails.add(normalized);
    }
  }

  if (!mailboxEmails.size) {
    return {
      mailboxHourlyUsageByEmail: {},
      mailboxDailyLimitByEmail: {},
    };
  }

  const accounts = await Account.find(
    { email: { $in: Array.from(mailboxEmails) } },
    { _id: 1, email: 1, "campaign.dailyLimit": 1 }
  ).lean();

  const accountIdToEmail = new Map();
  const mailboxDailyLimitByEmail = {};
  for (const account of accounts) {
    const normalized = normalizeMailboxEmail(account?.email);
    if (!normalized) continue;
    accountIdToEmail.set(String(account._id), normalized);
    mailboxDailyLimitByEmail[normalized] = Number(account?.campaign?.dailyLimit || 0);
  }

  const oneHourAgo = new Date(Date.now() - 60 * 60 * 1000);
  const usageRows = await CampaignEmail.aggregate([
    {
      $match: {
        from: { $in: Array.from(accountIdToEmail.keys()).map((id) => new mongoose.Types.ObjectId(id)) },
        createdAt: { $gte: oneHourAgo },
      },
    },
    {
      $group: {
        _id: "$from",
        sent: { $sum: 1 },
      },
    },
  ]);

  const mailboxHourlyUsageByEmail = {};
  for (const row of usageRows) {
    const key = String(row?._id || "");
    const email = accountIdToEmail.get(key);
    if (!email) continue;
    mailboxHourlyUsageByEmail[email] = Number(row?.sent || 0);
  }

  const cooldownLookbackMinutesRaw = Number.parseInt(
    process.env.MAILBOX_COOLDOWN_LOOKBACK_MINUTES || "30",
    10
  );
  const cooldownLookbackMinutes =
    Number.isInteger(cooldownLookbackMinutesRaw) && cooldownLookbackMinutesRaw > 0
      ? cooldownLookbackMinutesRaw
      : 30;
  const cooldownLookbackDate = new Date(Date.now() - cooldownLookbackMinutes * 60 * 1000);
  const campaignErrorRows = await CampaignErrorLog.aggregate([
    {
      $match: {
        createdAt: { $gte: cooldownLookbackDate },
        fromEmail: { $exists: true, $ne: null },
      },
    },
    {
      $project: {
        normalizedFromEmail: {
          $toLower: { $trim: { input: "$fromEmail" } },
        },
      },
    },
    {
      $match: {
        normalizedFromEmail: { $in: Array.from(mailboxEmails) },
      },
    },
    {
      $group: {
        _id: "$normalizedFromEmail",
        count: { $sum: 1 },
      },
    },
  ]);

  const mailboxRecentErrorCountByEmail = {};
  for (const row of campaignErrorRows) {
    const email = normalizeMailboxEmail(row?._id);
    if (!email) continue;
    mailboxRecentErrorCountByEmail[email] = Number(row?.count || 0);
  }

  return {
    mailboxHourlyUsageByEmail,
    mailboxDailyLimitByEmail,
    mailboxRecentErrorCountByEmail,
  };
}

export async function processCampaignSchedule(context = {}) {
  const shardCountRaw = Number.parseInt(context?.shardCount ?? 1, 10);
  const shardIndexRaw = Number.parseInt(context?.shardIndex ?? 0, 10);
  const shardCount = Number.isInteger(shardCountRaw) && shardCountRaw > 0 ? shardCountRaw : 1;
  const shardIndex = Number.isInteger(shardIndexRaw) && shardIndexRaw >= 0 ? shardIndexRaw : 0;
  const tickStartedAt = Date.now();
  const throughputMetrics = {
    shardIndex,
    shardCount,
    campaignsMatched: 0,
    campaignsSelectedForShard: 0,
    workspacesSelected: 0,
    campaignsProcessed: 0,
    campaignsSkipped: 0,
    skipReasons: {},
    campaignErrors: 0,
    emailsQueued: 0,
    emailsProcessed: 0,
    dispatchAccepted: 0,
    dispatchBlockedByWorkspaceBudget: 0,
    dispatchBlockedByProviderBudget: 0,
    dispatchBlockedByAccountBudget: 0,
    dispatchBlockedByQueueSoftWatermark: 0,
    dispatchBlockedByQueueHardWatermark: 0,
    dispatchSkippedNoAccount: 0,
    dispatchSkippedNoLeadCapacity: 0,
  };

  logger.log(`start campaign cron function Start, ${new Date()}`);

  const recoverySweepAllowed =
    shardIndex === 0 &&
    isCampaignLeadRecoverySweepEnabled() &&
    !campaignLeadRecoverySweepInFlight &&
    Date.now() - campaignLeadRecoverySweepLastStartedAt >= getCampaignLeadRecoverySweepMinIntervalMs();

  if (recoverySweepAllowed) {
    campaignLeadRecoverySweepInFlight = true;
    campaignLeadRecoverySweepLastStartedAt = Date.now();
    try {
      const recoverySummary = await processCampaignLeadRecoverySweep({
        batchSize: getCampaignLeadRecoverySweepBatchSize(),
      });
      recordCampaignLeadRecoverySweep({
        action: "completed",
        source: "scheduler",
        scannedCount: recoverySummary.scannedCount,
        recoveredCount: recoverySummary.recoveredCount,
        deferredCount: recoverySummary.deferredCount,
        skippedCount: recoverySummary.skippedCount,
        durationMs: recoverySummary.durationMs,
      });
    } catch (error) {
      logger.error("[CampaignLeadRecoverySweep] Pass failed", {
        error: error?.message || error,
      });
      recordCampaignLeadRecoverySweep({
        action: "failed",
        source: "scheduler",
      });
    } finally {
      campaignLeadRecoverySweepInFlight = false;
    }
  }

  const reconciliationSweepAllowed =
    shardIndex === 0 &&
    isCampaignLeadReconciliationEnabled() &&
    !campaignLeadReconciliationInFlight &&
    Date.now() - campaignLeadReconciliationLastStartedAt >=
      getCampaignLeadReconciliationMinIntervalMs();

  if (reconciliationSweepAllowed) {
    campaignLeadReconciliationInFlight = true;
    campaignLeadReconciliationLastStartedAt = Date.now();
    try {
      const reconciliationSummary = await processCampaignLeadReconciliationSweep({
        batchSize: getCampaignLeadReconciliationBatchSize(),
      });
      recordCampaignLeadReconciliationSweep({
        action: "completed",
        source: "scheduler",
        scannedCount: reconciliationSummary.scannedCount,
        reconciledCount: reconciliationSummary.reconciledCount,
        releasedCount: reconciliationSummary.releasedCount,
        deferredCount: reconciliationSummary.deferredCount,
        escalatedCount: reconciliationSummary.escalatedCount,
        skippedCount: reconciliationSummary.skippedCount,
        durationMs: reconciliationSummary.durationMs,
      });
    } catch (error) {
      logger.error("[CampaignLeadReconciliation] Pass failed", {
        error: error?.message || error,
      });
      recordCampaignLeadReconciliationSweep({
        action: "failed",
        source: "scheduler",
      });
    } finally {
      campaignLeadReconciliationInFlight = false;
    }
  }

  const campaignRecoverySweepAllowed =
    shardIndex === 0 &&
    isCampaignRecoverySweepEnabled() &&
    !campaignRecoverySweepInFlight &&
    Date.now() - campaignRecoverySweepLastStartedAt >= getCampaignRecoverySweepMinIntervalMs();

  if (campaignRecoverySweepAllowed) {
    campaignRecoverySweepInFlight = true;
    campaignRecoverySweepLastStartedAt = Date.now();
    try {
      const recoverySummary = await processCampaignRecoverySweep({
        batchSize: getCampaignRecoverySweepBatchSize(),
      });
      recordCampaignRecoverySweep({
        action: "completed",
        source: "scheduler",
        scannedCount: recoverySummary.scannedCount,
        recoveredCount: recoverySummary.recoveredCount,
        degradedCount: recoverySummary.degradedCount,
        skippedCount: recoverySummary.skippedCount,
        durationMs: recoverySummary.durationMs,
      });
    } catch (error) {
      logger.error("[CampaignRecovery] Sweep failed", {
        error: error?.message || error,
      });
      recordCampaignRecoverySweep({
        action: "failed",
        source: "scheduler",
      });
    } finally {
      campaignRecoverySweepInFlight = false;
    }
  }

  // Only process campaigns owned by V2 users (v2CampaignAccess: true in DB)
  const v2Filter = await getV2CampaignCreatedByFilter();
  if (!v2Filter) {
    logger.info('[Main Scheduler] No V2 users configured, skipping V2 tick');
    return;
  }

  const today = moment().toDate();
  const filter = {
    isLaunched: true,
    status: "active",
    ...v2Filter,
    activeSchedule: {
      $elemMatch: {
        From: { $lte: today },
        To: { $gte: today },
      },
    },
    $or: [
      // Evergreen campaigns: ignore start/end date and keep running
      { runUntilComplete: true },
      // Date-bound campaigns: respect start & end window
      {
        runUntilComplete: { $ne: true },
        startDate: { $lte: today },
        endDate: { $gte: today },
      },
    ],
  };

  const campaignList = await Campaign.find(filter);
  throughputMetrics.campaignsMatched = campaignList.length;
  // Campaign-level sharding: distribute campaigns evenly across shards
  // This ensures even distribution even when one workspace has many campaigns
  const campaignsForThisShard = shardCount > 1
    ? campaignList.filter((campaign) => {
      const campaignId = campaign?._id?.toString?.() || "";
      return getCampaignShardIndex(campaignId, shardCount) === shardIndex;
    })
    : campaignList;
  const mailboxPolicyContext = await buildMailboxPolicyContext(campaignsForThisShard);
  const mailboxPolicyResult = applyMailboxPolicy(campaignsForThisShard, mailboxPolicyContext);
  const selectedCampaigns = mailboxPolicyResult.campaigns || campaignsForThisShard;
  throughputMetrics.campaignsSelectedForShard = selectedCampaigns.length;
  recordMailboxPolicyDecision({
    policyEnabled: mailboxPolicyResult?.policy?.enabled,
    hourlyBudgetEnabled: mailboxPolicyResult?.policy?.hourlyBudgetEnabled,
    adaptiveCooldownEnabled: mailboxPolicyResult?.policy?.adaptiveCooldownEnabled,
    droppedByHourlyBudget:
      mailboxPolicyResult?.policy?.droppedCampaignIdsByHourlyBudget?.length || 0,
    droppedByCooldown: mailboxPolicyResult?.policy?.droppedCampaignIdsByCooldown?.length || 0,
    selectedCampaigns: selectedCampaigns.length,
    inputCampaigns: campaignsForThisShard.length,
    shardIndex,
    shardCount,
  });
  if (mailboxPolicyResult?.policy?.enabled) {
    logger.info("[Campaign V2] Mailbox policy filtering summary", {
      enabled: mailboxPolicyResult.policy.enabled,
      hourlyBudgetEnabled: mailboxPolicyResult.policy.hourlyBudgetEnabled,
      adaptiveCooldownEnabled: mailboxPolicyResult.policy.adaptiveCooldownEnabled,
      droppedByHourlyBudget:
        mailboxPolicyResult.policy.droppedCampaignIdsByHourlyBudget?.length || 0,
      droppedByCooldown: mailboxPolicyResult.policy.droppedCampaignIdsByCooldown?.length || 0,
      selectedCampaigns: selectedCampaigns.length,
      inputCampaigns: campaignsForThisShard.length,
      shardIndex,
      shardCount,
    });
  }

  // Filter campaigns by schedule window and daily limits BEFORE grouping by workspace
  const eligibilityChecks = await Promise.all(
    (selectedCampaigns || []).map(async (campaign) => ({
      campaign,
      canSend: await checkCampaignCanSend(campaign),
    }))
  );
  const activeCampaigns = eligibilityChecks
    .filter(({ canSend }) => canSend)
    .map(({ campaign }) => campaign);

  logger.info('[Main Scheduler] Campaign filtering', {
    total: selectedCampaigns.length,
    eligible: activeCampaigns.length,
    filtered: selectedCampaigns.length - activeCampaigns.length,
  });

  try {
    const mailboxDueRegistration = await registerCampaignMailboxesForDueScheduler(activeCampaigns, {
      shardIndex,
      shardCount,
    });
    if (!mailboxDueRegistration?.skipped) {
      recordMailboxDueRegistration({
        registered: mailboxDueRegistration?.registered || 0,
        campaignLinks: mailboxDueRegistration?.campaignLinks || 0,
        inputCampaigns: mailboxDueRegistration?.inputCampaigns || activeCampaigns.length,
        source: "campaign_scheduler",
      });
    }
  } catch (error) {
    logger.error("[MailboxDueScheduler] Failed to register active campaign mailboxes", {
      shardIndex,
      shardCount,
      error: error?.message || error,
    });
  }

  // Group campaigns by workspace
  const campaignsByWorkspace = activeCampaigns.reduce((acc, campaign) => {
    const workspaceId = campaign.workspaceId.toString();
    if (!acc[workspaceId]) {
      acc[workspaceId] = [];
    }
    acc[workspaceId].push(campaign);
    return acc;
  }, {});
  throughputMetrics.workspacesSelected = Object.keys(campaignsByWorkspace).length;
  const workspacePrimaryDispatchContexts = await buildWorkspacePrimaryDispatchContexts(campaignsByWorkspace);
  const workspaceAccountCompetitionIndex =
    await buildWorkspaceAccountCompetitionIndex(campaignsByWorkspace);
  let haltDispatchForTick = false;

  // Process all campaigns in parallel (removed workspace mutex bottleneck)
  const processingPromises = Object.entries(campaignsByWorkspace).flatMap(([workspaceId, campaigns]) => {
    // Each campaign gets its own promise - all run in parallel
    return campaigns.map(async (campaign) => {
      if (haltDispatchForTick) {
        throughputMetrics.campaignsSkipped += 1;
        throughputMetrics.skipReasons.dispatch_queue_hard_watermark =
          (throughputMetrics.skipReasons.dispatch_queue_hard_watermark || 0) + 1;
        return;
      }

      try {
        const prioritizeLeads = campaign?.options?.prioritizeLeads;
        const usesMailboxLevelDispatch =
          isMailboxFirstExecutionEnabled() || isPipelinePrimaryDispatchEnabled();

        // In mailbox-first / primary-dispatch mode, pacing belongs to the
        // mailbox-level guards (fairness, queue pressure, account caps, inflight),
        // not to a campaign-wide lastEmailSent choke that serializes every lead.
        if (!usesMailboxLevelDispatch) {
          const delayTime = campaign?.options?.emailDelay;
          const randomTime = campaign?.options?.randomDelay;
          let delay = delayTime * 60 * 1000;
          const epsilon = 60000;

          if (campaign?.lastEmailSent) {
            if (randomTime > 0) {
              const randomDelay = await getRandomTime(
                delayTime,
                randomTime + delayTime
              );
              delay = randomDelay * 60 * 1000;
            }
            const lastEmailSentTime = new Date(campaign?.lastEmailSent).getTime();
            const currentTime = Date.now();
            const timeDifference = currentTime - lastEmailSentTime;

            if (
              timeDifference < 0 ||
              (timeDifference < delay && delay - timeDifference > epsilon)
            ) {
              return;
            }
          }
        }

        const campaignRunMetrics = await processCampaignMail(campaign, prioritizeLeads, [], {
          shardIndex,
          shardCount,
          workspaceActiveProviders:
            workspacePrimaryDispatchContexts?.[workspaceId]?.activeProviders || [],
          workspaceAccountCompetitionIndex:
            workspaceAccountCompetitionIndex?.[workspaceId] || {},
        });
        if (campaignRunMetrics?.skipReason) {
          throughputMetrics.campaignsSkipped += 1;
          throughputMetrics.skipReasons[campaignRunMetrics.skipReason] =
            (throughputMetrics.skipReasons[campaignRunMetrics.skipReason] || 0) + 1;
        } else {
          throughputMetrics.campaignsProcessed += 1;
        }
        throughputMetrics.campaignErrors += campaignRunMetrics?.hadError ? 1 : 0;
        throughputMetrics.emailsQueued += Number(campaignRunMetrics?.queuedEmails || 0);
        throughputMetrics.emailsProcessed += Number(campaignRunMetrics?.emailsProcessed || 0);
        throughputMetrics.dispatchAccepted += Number(campaignRunMetrics?.dispatchAccepted || 0);
        throughputMetrics.dispatchBlockedByWorkspaceBudget += Number(
          campaignRunMetrics?.dispatchBlockedByWorkspaceBudget || 0
        );
        throughputMetrics.dispatchBlockedByProviderBudget += Number(
          campaignRunMetrics?.dispatchBlockedByProviderBudget || 0
        );
        throughputMetrics.dispatchBlockedByAccountBudget += Number(
          campaignRunMetrics?.dispatchBlockedByAccountBudget || 0
        );
        throughputMetrics.dispatchBlockedByQueueSoftWatermark += Number(
          campaignRunMetrics?.dispatchBlockedByQueueSoftWatermark || 0
        );
        throughputMetrics.dispatchBlockedByQueueHardWatermark += Number(
          campaignRunMetrics?.dispatchBlockedByQueueHardWatermark || 0
        );
        throughputMetrics.dispatchSkippedNoAccount += Number(
          campaignRunMetrics?.dispatchSkippedNoAccount || 0
        );
        throughputMetrics.dispatchSkippedNoLeadCapacity += Number(
          campaignRunMetrics?.dispatchSkippedNoLeadCapacity || 0
        );
        if (campaignRunMetrics?.haltDispatchForTick) {
          haltDispatchForTick = true;
        }

      } catch (error) {
        console.error(`Error processing campaign ${campaign._id}:`, error);
        rollbar.error(`Error processing campaign ${campaign._id}:`, error);
        throughputMetrics.campaignErrors += 1;
      }
    });
  });

  await Promise.allSettled(processingPromises);
  const tickDurationMs = Date.now() - tickStartedAt;
  const emailsPerMinute =
    tickDurationMs > 0
      ? Number(((throughputMetrics.emailsProcessed * 60000) / tickDurationMs).toFixed(2))
      : 0;
  logger.log("[Campaign V2] Throughput metrics", {
    ...throughputMetrics,
    mailboxPolicy: mailboxPolicyResult.policy,
    tickDurationMs,
    emailsPerMinute,
  });
  recordCampaignTickMetrics({
    shardIndex,
    shardCount,
    campaignsMatched: throughputMetrics.campaignsMatched,
    campaignsSelectedForShard: throughputMetrics.campaignsSelectedForShard,
    campaignsProcessed: throughputMetrics.campaignsProcessed,
    campaignsSkipped: throughputMetrics.campaignsSkipped,
    campaignErrors: throughputMetrics.campaignErrors,
    emailsQueued: throughputMetrics.emailsQueued,
    emailsProcessed: throughputMetrics.emailsProcessed,
    dispatchAccepted: throughputMetrics.dispatchAccepted,
    dispatchBlockedByWorkspaceBudget: throughputMetrics.dispatchBlockedByWorkspaceBudget,
    dispatchBlockedByProviderBudget: throughputMetrics.dispatchBlockedByProviderBudget,
    dispatchBlockedByAccountBudget: throughputMetrics.dispatchBlockedByAccountBudget,
    dispatchBlockedByQueueSoftWatermark: throughputMetrics.dispatchBlockedByQueueSoftWatermark,
    dispatchBlockedByQueueHardWatermark: throughputMetrics.dispatchBlockedByQueueHardWatermark,
    dispatchSkippedNoAccount: throughputMetrics.dispatchSkippedNoAccount,
    dispatchSkippedNoLeadCapacity: throughputMetrics.dispatchSkippedNoLeadCapacity,
    tickDurationMs,
    emailsPerMinute,
    skipReasons: throughputMetrics.skipReasons,
  });
  if (shardCount > 1) {
    logger.log("[Campaign V2] Shard tick summary", {
      shardIndex,
      shardCount,
      totalCampaignsMatched: campaignList.length,
      campaignsSelectedForShard: selectedCampaigns.length,
      workspacesSelected: Object.keys(campaignsByWorkspace).length,
    });
  }
  await pingSite24x7("processCampaignSchedule", Constants.CRON_END);
}

export async function processErrorEmail() {
  // logger.log(`start sendingError cron function Start, ${new Date()}`);

  const filter = {
    isLaunched: true,
    status: "error",
    campainErrorEmailSent: false,
  };

  const campaignList = await Campaign.find(filter);

  const campaignsByUser = {};
  for (let campaign of campaignList) {
    const userId = campaign.createdBy;

    if (!campaignsByUser[userId]) {
      campaignsByUser[userId] = [];
    }

    campaignsByUser[userId].push(campaign);
  }

  for (let userId in campaignsByUser) {
    if (campaignsByUser.hasOwnProperty(userId)) {
      const user = await User.findById(userId);
      if (!user) continue;
      const plan = await WorkspacePlan.findOne({
        workspace: user?.currentWorkspace,
      });
      if (!plan) continue;
      const haveFreeTrial =
        new Date(plan.freeTrialExpiresAt).getTime() > Date.now();
      const expiresSubscription =
        plan?.subscription?.sendingWarmup?.expiresAt ||
        plan?.subscription?.leads?.expiresAt;
      const haveSubscription =
        new Date(expiresSubscription).getTime() > Date.now();
      if (haveSubscription || haveFreeTrial) {
        const userCampaigns = campaignsByUser[userId];
        if (user != null) {
          let body = "<ol>";
          for (let campaign of userCampaigns) {
            body += `<li>${campaign.name} - ${campaign.errorMsg}</li>`;
          }
          body += "</ol>";
          await mailerService.sendErrorsCampaignStatsMail(
            user,
            body,
            userCampaigns
          );
        }
      }
    }
  }
}

export async function increaseLinkedinUsageLimit(account_id, value, field) {
  try {
    if (!["linkedinMessage", "linkedinInvitation", "linkedinInMail"].includes(field)) {
      throw new Error("Invalid field. Choose from linkedinMessage, linkedinInvitation, linkedinInMail.");
    }

    const update = {
      $inc: {
        [`usage.${field}.dailyLimit`]: value,
        [`usage.${field}.weeklyLimit`]: value,
        [`usage.${field}.monthlyLimit`]: value,
      },
    };

    const result = await MultiChannel.findOneAndUpdate(
      { account_id },
      update,
      { new: true }
    );

    return result;
  } catch (error) {
    throw error;
  }
}

export const resetLinkedinAccountLimit = async (field) => {
  await MultiChannel.updateMany({}, {
    $set: {
      [`usage.linkedinInvitation.${field}`]: 0,
      [`usage.linkedinMessage.${field}`]: 0,
      [`usage.linkedinInMail.${field}`]: 0,
    },
  });
}

const processLinkedinInvitation = async (leadData, account) => {
  try {
    const { linkedInUrl } = leadData;
    const accountId = account?.account_id || account?.account_obj?.id || null;
    if (!accountId) {
      throw new Error("LinkedIn account is missing account_id");
    }
    // Get both providerId and the cached userProfile from the helper function.
    const { providerId, userProfile: cachedUserProfile } = await getLinkedinUserProviderId(linkedInUrl, accountId);

    // Reuse the userProfile if available, otherwise fetch it.
    let userProfile = cachedUserProfile;
    if (!userProfile) {
      userProfile = await linkedinService.getUserProfile({ accountId, identifier: providerId });
    }

    if (userProfile.detail) {
      throw new Error(`UserProfile Error: ${userProfile.detail}`);
    }

    if (userProfile.object === 'UserProfile') {
      const { is_relationship } = userProfile;
      // If the user is already in connection, just return a uniqueId (invitation not needed)
      if (is_relationship) {
        const uniqueId = uuidv4();

        increaseLinkedinUsageLimit(accountId, 1, 'linkedinInvitation');
        await createLinkedinStat({
          eventId: uniqueId,
          accountId,
          leadData
        })

        await LeadsCampaign.updateOne(
          {
            _id: leadData?.lead_id,
            errorMessage: "User already invited"
          },
          { $set: { errorMessage: null } }
        );

        // Generate a uniqueId to mimic an invitation ID for consistency.
        return { messageId: uniqueId };
      }
    }

    // Retrieve all pending invitations.
    const allSentInvitations = await linkedinService.getAllInvitationsSent({ accountId });
    const { object: invitationListObj, items: invitationListItems, detail: invitationListDetail } = allSentInvitations;
    if (invitationListDetail) {
      throw new Error(`Invitations list Error: ${invitationListDetail}`);
    }

    // Check if the user is already invited.
    if (invitationListObj === 'InvitationList') {
      const userFound = invitationListItems.find(item => item.invited_user_id === providerId);
      if (userFound) {
        await LeadsCampaign.findByIdAndUpdate(leadData?.lead_id, { errorMessage: "User already invited" });
        throw new Error('User already invited');
      }
    }

    // Send invitation if not already invited.
    const response = await linkedinService.sendInvitation({ providerId, accountId, message: '' });
    const { object, invitation_id, detail } = response;
    if (detail) {
      throw new Error(detail);
    }

    // If invitation is sent successfully, update lead status and usage limit.
    if (object === 'UserInvitationSent') {
      increaseLinkedinUsageLimit(accountId, 1, 'linkedinInvitation');
      await createLinkedinStat({
        eventId: invitation_id,
        accountId,
        leadData
      })
      return { messageId: invitation_id };
    }

    throw new Error(`Unexpected invitation response: ${JSON.stringify(response)}`);
  } catch (error) {
    rollbar.error("Error in sending linkedin invitation:", error);
    throw error;
  }
};

function getLinkedinAccountId(account) {
  return account?.account_id || account?.account_obj?.id || null;
}

function isLinkedinChatStartSuccess(response = {}) {
  return ["ChatStarted", "ChatCreated"].includes(response?.object) && Boolean(response?.message_id);
}


function hasLinkedinStatus(linkedinStatus, status) {
  return linkedinStatus.some(entry => entry.includes(status));
}

// Fallback limits when no linkedinLimits doc exists for an account.
const LINKEDIN_DEFAULT_LIMITS = {
  connectionRequests: { daily: 50, weekly: 350, monthly: 1500 },
  messages: { daily: 50, weekly: 350, monthly: 1500 },
  inMail: { daily: 50, weekly: 350, monthly: 1500 },
};

export async function isLinkedinAccountWithinLimit(account, sequenceType) {
  if (!account || !account?.accountToUse?._id) return false;

  const linkedinLimitDoc = await LinkedinLimits.findOne({ workspace_id: account?.accountToUse?.workspace_id , account_id: account?.accountToUse?.account_id })

  let usageLimits, currentUsage;
  if (sequenceType === SequencesType.LINKEDIN_CONNECT || sequenceType === "LINKEDIN INVITE") {
    usageLimits = linkedinLimitDoc?.connectionRequests || LINKEDIN_DEFAULT_LIMITS.connectionRequests;
    currentUsage = account?.accountToUse?.usage?.linkedinInvitation;
  } else if (sequenceType === SequencesType.LINKEDIN_MESSAGE || sequenceType === "LINKEDIN MESSAGE") {
    usageLimits = linkedinLimitDoc?.messages || LINKEDIN_DEFAULT_LIMITS.messages;
    currentUsage = account?.accountToUse?.usage?.linkedinMessage;
  } else if (sequenceType === SequencesType.LINKEDIN_INMAIL || sequenceType === "LINKEDIN INMAIL") {
    usageLimits = linkedinLimitDoc?.inMail || LINKEDIN_DEFAULT_LIMITS.inMail;
    currentUsage = account?.accountToUse?.usage?.linkedinInMail;
  } else {
    return false;
  }

  // Guard against accounts whose usage sub-document hasn't been initialised yet
  if (!currentUsage) return true;

  // Compare the current usage with the allowed limits
  if (
    currentUsage.dailyLimit < usageLimits.daily &&
    currentUsage.weeklyLimit < usageLimits.weekly &&
    currentUsage.monthlyLimit < usageLimits.monthly
  ) {
    return true; // ✅ Account is within limits
  }
  return false; // ❌ Account has exceeded limits
}

const processLinkedinMessage = async (leadData, account) => {
  try {
    const { linkedInUrl } = leadData;
    let accountId = getLinkedinAccountId(account);
    if (!accountId) {
      throw new Error("LinkedIn account is missing account_id");
    }
    const leadCampaign = await LeadsCampaign.findOne({ _id: leadData.lead_id.toString() });

    // Get the campaign ID
    const campaignId = leadCampaign.campaign;

    // Fetch the skipStep field from the Campaign table
    const campaign = await Campaign.findById(campaignId).select('options.skipStep');

    if (!campaign) {
      throw new Error("Campaign not found");
    }

    // Access skipStep
    const skipStep = campaign.options?.skipStep; // true or false

    // const cleanBody = sanitizeHtml(leadData.body, {
    //   allowedTags: ['strong', 'em', 'a', 'ul', 'ol', 'li'],
    //   allowedAttributes: {
    //     'a': ['href']
    //   }
    // });

    function cleanLinkedinMessage(html) {
      // First sanitize to allow minimal safe tags
      let clean = sanitizeHtml(html, {
        allowedTags: ['p', 'br', 'a', 'strong', 'em'],
        allowedAttributes: {
          'a': ['href']
        }
      });

      // Convert <p> and <br> into newlines
      clean = clean.replace(/<\/p>/gi, '\n')
        .replace(/<br\s*\/?>/gi, '\n')
        .replace(/<p[^>]*>/gi, '');

      // Convert links into "text (url)" format
      clean = clean.replace(/<a [^>]*href="([^"]+)"[^>]*>(.*?)<\/a>/gi, '$2 ($1)');

      // Remove any remaining tags (like <strong>, <em>, etc.)
      clean = clean.replace(/<\/?[^>]+(>|$)/g, "");

      // Trim extra whitespace
      return clean.trim();
    }

    // Usage in your code
    const cleanBody = cleanLinkedinMessage(leadData.body);

    const apiCreditMap = {
      classic: 'premium',
      recruiter: 'recruiter',
      sales_navigator: 'sales_navigator'
    };

    if (!hasLinkedinStatus(leadCampaign?.linkedinStatus, LeadStatus.linkedinInvitationSent)) {
      // check sequence type is LINKEDIN_INMAIL if yes then check inmail credits
      if (leadData.sequence_type === SequencesType.LINKEDIN_INMAIL) {
        const credits = await linkedinService.getInMailCredit(accountId);
        if (!hasAvailableCredits(credits)) {
          throw new Error('No InMail credits available');
        }
        const { providerId, userProfile: cachedUserProfile } = await getLinkedinUserProviderId(linkedInUrl, accountId);
        const apisToTry = ['classic', 'recruiter', 'sales_navigator'];

        for (const api of apisToTry) {
          const creditKey = apiCreditMap[api];
          if (credits[creditKey] && credits[creditKey] > 0) {
            try {
              const response = await linkedinService.startNewChat({
                accountId,
                attendeesIds: [providerId],
                message: cleanBody,
                linkedInSection: { inmail: leadData.sequence_type === SequencesType.LINKEDIN_INMAIL, api },
                subject: leadData.subject,
              });

              if (isLinkedinChatStartSuccess(response)) {
                increaseLinkedinUsageLimit(accountId, 1, 'linkedinInMail');
                await createLinkedinStat({
                  eventId: response.chat_id,
                  accountId,
                  leadData
                });

                return {messageId: response.message_id};
              } else {
                console.warn(`LinkedIn InMail API ${api} returned unexpected response:`, response );
              }
            } catch (err) {
              console.warn(`LinkedIn InMail send failed with ${api}:`, err.message);
              // Continue to next API if available
            }
          }
        }
      }
      if(leadData.sequence_type !== SequencesType.LINKEDIN_INMAIL ) {
        // If invitation not sent first check is already connected
        const { providerId, userProfile: cachedUserProfile } = await getLinkedinUserProviderId(linkedInUrl, accountId);
        let userProfile = cachedUserProfile;
  
        if (!userProfile) {
          userProfile = await linkedinService.getUserProfile({
            accountId,
            identifier: providerId,
          });
        }
        const { object, detail, is_relationship } = userProfile;
        if (detail) {
          throw new Error(`UserProfile Error: ${detail}`);
        }
        if (object === 'UserProfile') {
          if (is_relationship) {
            console.log('User is already connected on LinkedIn, proceeding to send message');
           // Check for existing 1-to-1 chats
            const existingChats = await linkedinService.getAllExistingChats({ attendee_id: providerId, account_id: accountId });
            const { object: chatsObject, items: chatItems } = existingChats;

            if (chatsObject === 'ChatList' && chatItems?.length > 0) {
                const chatId = chatItems[0].id;
                const response = await linkedinService.sendMessage({
                  providerId,
                  accountId,
                  message: cleanBody,
                  chatId
                });
                const { object, message_id, detail } = response;
                if (detail) {
                  throw new Error(`Send Message Error: ${detail}`);
                }
                if (object === 'MessageSent') {
                  console.log(`Message sent successfully: ${message_id} to ${linkedInUrl}`);
                  increaseLinkedinUsageLimit(accountId, 1, 'linkedinMessage');
                  await createLinkedinStat({
                    eventId: chatId,
                    accountId,
                    leadData
                  })
                  return { messageId: message_id };
                }
                throw new Error(`Unexpected sendMessage response: ${JSON.stringify(response)}`);

            } else if (chatsObject === 'ChatList' && chatItems?.length === 0) {
                const response = await linkedinService.startNewChat({
                  accountId,
                  attendeesIds: [providerId],
                  message: cleanBody,
                  inMail: leadData.sequence_type === SequencesType.LINKEDIN_INMAIL
                });
                const { object, message_id, chat_id } = response;

                if (isLinkedinChatStartSuccess(response)) {
                  increaseLinkedinUsageLimit(accountId, 1, 'linkedinMessage');
                  await createLinkedinStat({
                    eventId: chat_id,
                    accountId,
                    leadData
                  })
                  return { messageId: message_id };
                }
                throw new Error(`Unexpected response from startNewChat: ${JSON.stringify(response)}`);
            }
          }else{
            // skippable flow write here
            if (skipStep) {
              await createLinkedinStat({
                eventId: null,
                accountId,
                leadData
              }, true)
              return { messageId: null, skipped: true };
            } else {
              throw new Error('Invitation not accepted yet');
            }
          }
        } else {
          throw new Error('Unable to fetch user profile');
        }
      }
    } else {
      let accountUsedForInvitation = leadCampaign.linkedinStatus.find(entry => entry.includes(LeadStatus.linkedinInvitationSent))[1];
      if (accountUsedForInvitation !== accountId) {
        const foundAccount = await MultiChannel.findOne({ account_id: accountUsedForInvitation });
        if (!foundAccount) {
          throw new Error(`LinkedIn invitation account ${accountUsedForInvitation} was not found`);
        }
        const isWithinLimit = await isLinkedinAccountWithinLimit({ accountToUse: foundAccount }, leadData.sequence_type ? leadData.sequence_type: leadData.subject);
        if (!isWithinLimit) {
          throw new Error(`Account ${accountUsedForInvitation} has exceeded LinkedIn message limits`);
        }
        account = foundAccount;
        accountId = getLinkedinAccountId(account);
        if (!accountId) {
          throw new Error(`LinkedIn invitation account ${accountUsedForInvitation} is missing account_id`);
        }
      }
    }

    const { providerId, userProfile: cachedUserProfile } = await getLinkedinUserProviderId(linkedInUrl, accountId);
    let userProfile = cachedUserProfile;

    if (!hasLinkedinStatus(leadCampaign?.linkedinStatus, LeadStatus.linkedinInvitationAccepted)) {
      if (!userProfile) {
        userProfile = await linkedinService.getUserProfile({
          accountId,
          identifier: providerId,
        });
      }
      const { object, detail, is_relationship } = userProfile;
      if (detail) {
        throw new Error(`UserProfile Error: ${detail}`);
      }
      if (object === 'UserProfile') {
        if (is_relationship) {
          await leadsService.updateLeadLinkedinStatus(leadData.lead_id, LeadStatus.linkedinInvitationAccepted, [accountId]);
        } else {
          // skippable flow write here
          if (skipStep) {
            await createLinkedinStat({
              eventId: null,
              accountId,
              leadData
            }, true)
            return { messageId: null, skipped: true };
          } else {
            throw new Error('Invitation not accepted yet');
          }
        }
      }
    }

    // Check for existing 1-to-1 chats
    const existingChats = await linkedinService.getAllExistingChats({ attendee_id: providerId, account_id: accountId });
    const { object: chatsObject, items: chatItems } = existingChats;

    if (chatsObject === 'ChatList' && chatItems?.length > 0) {

      // check sequence type is LINKEDIN_INMAIL if yes then check inmail credits
      if (leadData.sequence_type === SequencesType.LINKEDIN_INMAIL) {
        const credits = await linkedinService.getInMailCredit(accountId);
        if (!hasAvailableCredits(credits)) {
          throw new Error('No InMail credits available');
        }
        const { providerId, userProfile: cachedUserProfile } = await getLinkedinUserProviderId(linkedInUrl, accountId);
        const apisToTry = ['classic', 'recruiter', 'sales_navigator'];

        for (const api of apisToTry) {
          const creditKey = apiCreditMap[api];
          if (credits[creditKey] && credits[creditKey] > 0) {
            try {
              const response = await linkedinService.startNewChat({
                accountId,
                attendeesIds: [providerId],
                message: cleanBody,
                linkedInSection: { inmail: leadData.sequence_type === SequencesType.LINKEDIN_INMAIL, api },
                subject: leadData.subject,
              });

              if (isLinkedinChatStartSuccess(response)) {
                increaseLinkedinUsageLimit(accountId, 1, 'linkedinInMail');
                await createLinkedinStat({
                  eventId: response.chat_id,
                  accountId,
                  leadData
                });

                return {messageId: response.message_id};
              } else {
                console.warn(`LinkedIn InMail API ${api} returned unexpected response:`, response );
              }
            } catch (err) {
              console.warn(`LinkedIn InMail send failed with ${api}:`, err.message);
              // Continue to next API if available
            }
          }
        }
      } else {
        const chatId = chatItems[0].id;
        const response = await linkedinService.sendMessage({
          providerId,
          accountId,
          message: cleanBody,
          chatId
        });
        const { object, message_id, detail } = response;
        if (detail) {
          throw new Error(`Send Message Error: ${detail}`);
        }
        if (object === 'MessageSent') {
          console.log(`Message sent successfully: ${message_id} to ${linkedInUrl}`);
          increaseLinkedinUsageLimit(accountId, 1, 'linkedinMessage');
          await createLinkedinStat({
            eventId: chatId,
            accountId,
            leadData
          })
          return { messageId: message_id };
        }
        throw new Error(`Unexpected sendMessage response: ${JSON.stringify(response)}`);
      }
    } else if (chatsObject === 'ChatList' && chatItems?.length === 0) {
      // check sequence type is LINKEDIN_INMAIL if yes then check inmail credits
      if (leadData.sequence_type === SequencesType.LINKEDIN_INMAIL) {
        const credits = await linkedinService.getInMailCredit(accountId);
        if (!hasAvailableCredits(credits)) {
          throw new Error('No InMail credits available');
        }
        const { providerId, userProfile: cachedUserProfile } = await getLinkedinUserProviderId(linkedInUrl, accountId);
        const apisToTry = ['classic', 'recruiter', 'sales_navigator'];

        for (const api of apisToTry) {
          const creditKey = apiCreditMap[api];
          if (credits[creditKey] && credits[creditKey] > 0) {
            try {
              const response = await linkedinService.startNewChat({
                accountId,
                attendeesIds: [providerId],
                message: cleanBody,
                linkedInSection: { inmail: leadData.sequence_type === SequencesType.LINKEDIN_INMAIL, api },
                subject: leadData.subject,
              });

              if (isLinkedinChatStartSuccess(response)) {
                increaseLinkedinUsageLimit(accountId, 1, 'linkedinInMail');
                await createLinkedinStat({
                  eventId: response.chat_id,
                  accountId,
                  leadData
                });

                return {messageId: response.message_id};
              } else {
                console.warn(`LinkedIn InMail API ${api} returned unexpected response:`, response );
              }
            } catch (err) {
              console.warn(`LinkedIn InMail send failed with ${api}:`, err.message);
              // Continue to next API if available
            }
          }
        }
      } else {
        const response = await linkedinService.startNewChat({
          accountId,
          attendeesIds: [providerId],
          message: cleanBody,
          inMail: leadData.sequence_type === SequencesType.LINKEDIN_INMAIL
        });
        const { object, message_id, chat_id } = response;

        if (isLinkedinChatStartSuccess(response)) {
          increaseLinkedinUsageLimit(accountId, 1, 'linkedinMessage');
          await createLinkedinStat({
            eventId: chat_id,
            accountId,
            leadData
          })
          return { messageId: message_id };
        }
        throw new Error(`Unexpected response from startNewChat: ${JSON.stringify(response)}`);
      }
    }

    const allSentInvitations = await linkedinService.getAllInvitationsSent({ accountId });
    const { object, items, detail } = allSentInvitations;
    if (detail) {
      throw new Error(`Invitations list Error: ${detail}`);
    }

    if (object === 'InvitationList') {
      const userFound = items.find(item => item.invited_user_id === providerId);
      if (userFound) {
        throw new Error('Invitation not accepted');
      } else {
        if (!userProfile) {
          userProfile = await linkedinService.getUserProfile({
            accountId,
            identifier: providerId,
          });
        }
        if (userProfile.object === 'UserProfile') {
          const { is_relationship } = userProfile;
          if (is_relationship) {
            const response = await linkedinService.startNewChat({
              accountId,
              attendeesIds: [providerId],
              message: cleanBody
            });
            const { object, message_id, detail } = response;
            if (detail) {
              throw new Error(detail);
            }
            if (isLinkedinChatStartSuccess(response)) {
              increaseLinkedinUsageLimit(accountId, 1, 'linkedinMessage');
              return { messageId: message_id };
            }
            throw new Error(`Unexpected response from startNewChat: ${JSON.stringify(response)}`);
          } else {
            // check inmail credits
            const credits = await linkedinService.getInMailCredit(accountId);
            if (hasAvailableCredits(credits)) {
              console.log("🚀 ~ processLinkedinMessage ~ InMail credits available, sending InMail message", credits);
            }
          }
        }
      }
    }

    throw new Error('Unhandled case in processLinkedinMessage: No valid chat or invitation found');
  } catch (error) {
    rollbar.error("Error in sending linkedin message:", error);
    throw error;
  }
};


function hasAvailableCredits(credits){
  if (!credits) return false;
  return (
    (credits.premium && credits.premium > 0) ||
    (credits.recruiter && credits.recruiter > 0) ||
    (credits.sales_navigator && credits.sales_navigator > 0)
  );
}




export const sendCampaignLinkedin = async ({ leadData, linkedinAccount }) => {
  try {
    const purpose = leadData?.sequence_type ? leadData?.sequence_type : leadData?.subject;
    recordLinkedinLifecycle({
      stage: "campaign_dispatch",
      action: "attempted",
      reason: purpose || "unknown",
    });
    if ([SequencesType.LINKEDIN_CONNECT, "LINKEDIN INVITE"].includes(purpose)) {
      const resp = await processLinkedinInvitation(leadData, linkedinAccount);
      recordLinkedinLifecycle({
        stage: "campaign_dispatch",
        action: "completed",
        reason: "linkedin_invite",
      });
      return resp;
    } else if ([SequencesType.LINKEDIN_MESSAGE, SequencesType.LINKEDIN_INMAIL, "LINKEDIN MESSAGE", "LINKEDIN INMAIL"].includes(purpose)) {
      const resp = await processLinkedinMessage(leadData, linkedinAccount);
      recordLinkedinLifecycle({
        stage: "campaign_dispatch",
        action: "completed",
        reason: [SequencesType.LINKEDIN_INMAIL, "LINKEDIN INMAIL"].includes(purpose)
          ? "linkedin_inmail"
          : "linkedin_message",
      });
      return resp;
    } else {
      recordLinkedinLifecycle({
        stage: "campaign_dispatch",
        action: "skipped",
        reason: "unsupported_linkedin_sequence_type",
      });
      return null;
    }
  } catch (error) {
    recordLinkedinLifecycle({
      stage: "campaign_dispatch",
      action: "failed",
      reason: error?.body?.type || error?.name || "unknown_error",
    });
    await CampaignErrorLog.create({
      campaignId: leadData?.campaign_id,
      leadId: leadData?.lead_id,
      leadData : leadData,
      sequenceType: leadData?.sequence_type,
      to: leadData?.to,
      fromEmail: leadData?.fromEmail,
      errorType: error?.body?.type || error.name || "UnknownError",
      errorMessage: error?.body?.detail || error.message || "Unexpected error",
      errorStack: error.stack || error,
      statusCode: error?.body?.status || error?.response?.status || null,
    });
    rollbar.error("Error sending campaign linkedin:", error);
    throw error;
  }
}

async function compileCampaignEmails(campaignEmailToBeSent) {
  console.log('[Campaign V2] compileCampaignEmails called', {
    emailCount: campaignEmailToBeSent?.length || 0,
  });

  const mutex = new Mutex();
  const release = await mutex.acquire();

  try {
    for (const campaignEmail of campaignEmailToBeSent) {
      console.log('[Campaign V2] Processing campaign email from queue', {
        campaignId: campaignEmail?.campaign_id,
        leadId: campaignEmail?.lead_id,
        to: campaignEmail?.to,
        sequenceStep: campaignEmail?.sequence_step,
        subject: campaignEmail?.subject,
      });

      let previousMessage = {};
      try {
        if (campaignEmail?.sequence_step > 1) {
          console.log('[Campaign V2] Looking for previous message for threading', {
            campaignId: campaignEmail?.campaign_id,
            sequenceStep: campaignEmail?.sequence_step,
            leadId: campaignEmail?.lead_id,
          });

          previousMessage = await CampaignEmail.findOne(
            {
              campaign_id: campaignEmail?.campaign_id,
              subject: campaignEmail.subject,
              sequence_step: campaignEmail.sequence_step - 1,
              lead_id: campaignEmail.lead_id,
            },
            { message_id: 1 }
          ) || {};

          console.log('[Campaign V2] Previous message lookup result', {
            hasPreviousMessage: !!previousMessage?.message_id,
            previousMessageId: previousMessage?.message_id,
          });
        }
      } catch (error) {
        console.error('[Campaign V2] Error finding previous message', {
          error: error.message,
          campaignId: campaignEmail?.campaign_id,
        });
        rollbar.error("Database query error:", error);
      }

      try {
        const { account, haveLimit } = await checkCampaignLimits(campaignEmail);
        console.log('[Campaign V2] Campaign limits check result', {
          accountId: account._id,
          accountEmail: account.email,
          provider: account.provider,
          emailEngineAccountId: account.emailEngineAccountId,
          haveLimit,
          campaignId: campaignEmail?.campaign_id,
        });

        if (!haveLimit) {
          console.warn('[Campaign V2] Daily limit reached, skipping email', {
            campaignId: campaignEmail?.campaign_id,
            leadId: campaignEmail?.lead_id,
            accountEmail: account.email,
          });
          await markLeadAsUnread(campaignEmail.lead_id);
          continue;
        }

        const rateLimitDecision = consumeSendRateQuota({
          provider: account?.provider,
          workspaceId: account?.workspaceId || campaignEmail?.workspaceId,
          accountId: account?._id,
        });
        recordSendRateLimitDecision({
          action: rateLimitDecision.allowed ? "allow" : "block",
          scope: rateLimitDecision.scope || "none",
          provider: rateLimitDecision.provider || String(account?.provider || "unknown"),
          workspaceId: rateLimitDecision.workspaceId || String(account?.workspaceId || "unknown"),
          accountId: rateLimitDecision.accountId || String(account?._id || "unknown"),
          source: "campaign_v2_compile",
        });

        if (!rateLimitDecision.allowed) {
          console.warn("[Campaign V2] Send rate limiter blocked email, deferring lead", {
            campaignId: campaignEmail?.campaign_id,
            leadId: campaignEmail?.lead_id,
            provider: rateLimitDecision.provider,
            workspaceId: rateLimitDecision.workspaceId,
            accountId: rateLimitDecision.accountId,
            scope: rateLimitDecision.scope,
            retryAfterMs: rateLimitDecision.retryAfterMs,
            limit: rateLimitDecision.limit,
            countAfter: rateLimitDecision.countAfter,
          });
          await markLeadAsUnread(campaignEmail.lead_id);
          continue;
        }

        await processCampaignEmail(campaignEmail, account, previousMessage);
      } catch (error) {
        console.error('[Campaign V2] Error processing campaign email', {
          error: error.message,
          errorName: error.name,
          campaignId: campaignEmail?.campaign_id,
          leadId: campaignEmail?.lead_id,
        });
        rollbar.error("Error processing campaign email:", error);
      }
    }
  } catch (error) {
    rollbar.error("Error in compileCampaignEmails:", error);
    throw error;
  } finally {
    release();
  }
}

async function checkCampaignLimits(campaignEmail) {
  const LinkedInSubjects = ["LINKEDIN INVITE", "LINKEDIN MESSAGE", "LINKEDIN INMAIL"];
  const isLinkedInCheckByType = [SequencesType.LINKEDIN_CONNECT, SequencesType.LINKEDIN_MESSAGE, SequencesType.LINKEDIN_INMAIL].includes(campaignEmail?.sequence_type);
  const isLinkedInCheckBySubject = LinkedInSubjects.includes(campaignEmail?.subject);

  const isLinkedIn = campaignEmail?.sequence_type ? isLinkedInCheckByType : isLinkedInCheckBySubject;
  const account = isLinkedIn
    ? await MultiChannel.findById(campaignEmail.from)
    : await Account.findById(campaignEmail.from.toString());

  if (!account) throw new Error("Account not found");

  const [campaign, startOfDayInCampaignTZ] = await Promise.all([
    Campaign.findById(campaignEmail?.campaign_id),
    getCampaignTimezone(campaignEmail?.campaign_id)
  ]);

  if (isLinkedIn) {
    const [emailSentCount, campaignEmailCount] = await Promise.all([
      QueueCampaign.aggregate([
        { $match: { from: account._id, createdAt: { $gte: new Date(startOfDayInCampaignTZ) } } },
        {
          $group: {
            _id: { $cond: [{ $ifNull: ["$sequence_type", false] }, "$sequence_type", "$subject"] },
            count: { $sum: 1 }
          }
        }
      ]),
      CampaignEmail.aggregate([
        { $match: { from: account._id, createdAt: { $gte: new Date(startOfDayInCampaignTZ)  } } },
        {
          $group: {
            _id: { $cond: [{ $ifNull: ["$sequence_type", false] }, "$sequence_type", "$subject"] },
            count: { $sum: 1 }
          }
        }
      ])
    ]);
    const totalCounts = {};
    [emailSentCount, campaignEmailCount].forEach(arr => {
      arr.forEach(({ _id, count }) => {
        totalCounts[_id] = (totalCounts[_id] || 0) + count;
      });
    });

    // LinkedIn connect
    let linkedinConnectCount = (totalCounts[SequencesType.LINKEDIN_CONNECT] || 0) +
      (totalCounts["LINKEDIN INVITE"] || 0);

    // LinkedIn messages 
    let linkedinMessageCount =
      (totalCounts[SequencesType.LINKEDIN_MESSAGE] || 0) +
      (totalCounts["LINKEDIN MESSAGE"] || 0);

    // LinkedIn InMail combined
    let linkedinInMailCount =
      (totalCounts[SequencesType.LINKEDIN_INMAIL] || 0) +
      (totalCounts["LINKEDIN INMAIL"] || 0);


    if (campaignEmail?.sequence_type === SequencesType.LINKEDIN_CONNECT || campaignEmail?.subject === "LINKEDIN INVITE") {
      return { account, haveLimit: linkedinConnectCount < parseInt(campaign?.options?.dailyConnectionLimit ?? "10") };
    }

    if (campaignEmail?.sequence_type === SequencesType.LINKEDIN_MESSAGE || campaignEmail?.subject === "LINKEDIN MESSAGE") {
      return { account, haveLimit: linkedinMessageCount < parseInt(campaign?.options?.dailyMessageLimit ?? "10") };
    }

    if (campaignEmail?.sequence_type === SequencesType.LINKEDIN_INMAIL || campaignEmail?.subject === "LINKEDIN INMAIL") {
      return { account, haveLimit: linkedinInMailCount < parseInt(campaign?.options?.dailyInMailLimit ?? "10") };
    }

    throw new Error("Invalid LinkedIn sequence type or subject");
  }
  // Email logic
  const [queueCount, campaignCount] = await Promise.all([
    QueueCampaign.countDocuments({
      from: account._id,
      createdAt: { $gte: new Date(startOfDayInCampaignTZ)  }
    }),
    CampaignEmail.countDocuments({
      from: account._id,
      createdAt: { $gte: new Date(startOfDayInCampaignTZ)  }
    })
  ]);

  const totalSent = (queueCount ?? 0) + (campaignCount ?? 0);
  return { account, haveLimit: totalSent < parseInt(campaign?.options?.dailyMaxLimit ?? "20") };
}

async function refreshPreparedEmailIfVariantChanged(campaignEmail, account) {
  if (!campaignEmail?.variant_id) return campaignEmail;
  try {
    const preparedVariantVersion = Number(campaignEmail?.preparedVariantVersion || 1);
    const latestVariant = await SequenceVariant.findById(campaignEmail.variant_id)
      .select("contentVersion subject body type")
      .lean();

    if (!latestVariant) return campaignEmail;
    const latestVariantVersion = Number(latestVariant?.contentVersion || 1);
    if (latestVariantVersion <= preparedVariantVersion) return campaignEmail;

    void recordMetric("template_version_mismatch_total", 1);

    const campaign = await Campaign.findById(campaignEmail?.campaign_id)
      .select("options")
      .lean();
    if (!campaign?.options) return campaignEmail;

    const rerenderStart = Date.now();
    const refreshed = await getDynamicSequence({
      id: campaignEmail?.unique_id || uuidv4(),
      campaignId: campaignEmail?.campaign_id,
      leadId: campaignEmail?.lead_id,
      step: campaignEmail?.sequence_step,
      variant: latestVariant,
      customDomainLink: account?.customDomain?.name || null,
      account,
      options: campaign.options,
    });
    const rerenderDurationMs = Date.now() - rerenderStart;

    void recordMetric("template_rerender_total", 1);
    void recordMetric("template_rerender_success_total", 1);
    void recordDuration("template_rerender_ms", rerenderDurationMs);

    return {
      ...campaignEmail,
      sequence_type: latestVariant?.type || campaignEmail?.sequence_type,
      subject: refreshed?.subject || campaignEmail?.subject,
      body: refreshed?.body || campaignEmail?.body,
      preparedVariantVersion: latestVariantVersion,
      preparedAt: new Date(),
    };
  } catch (error) {
    void recordMetric("template_rerender_failed_total", 1);
    rollbar.error("[Campaign V2] Template re-render guard failed", {
      campaignId: campaignEmail?.campaign_id,
      leadId: campaignEmail?.lead_id,
      variantId: campaignEmail?.variant_id,
      error: error?.message || error,
    });
    return campaignEmail;
  }
}

async function processCampaignEmail(campaignEmail, account, previousMessage) {
  console.log('[Campaign V2] processCampaignEmail called', {
    campaignId: campaignEmail?.campaign_id,
    leadId: campaignEmail?.lead_id,
    to: campaignEmail?.to,
    fromEmail: campaignEmail?.fromEmail,
    subject: campaignEmail?.subject,
    sequenceStep: campaignEmail?.sequence_step,
    accountId: account._id,
    accountEmail: account.email,
    provider: account.provider,
    emailEngineAccountId: account.emailEngineAccountId,
    hasPreviousMessage: !!previousMessage?.message_id,
  });

  let mailboxCooldownToken = null;
  let mailboxCooldownAccountId = null;
  let mailboxCooldownMs = 0;

  try {
    campaignEmail = await refreshPreparedEmailIfVariantChanged(campaignEmail, account);

    const isLinkedInCheckByType = [SequencesType.LINKEDIN_CONNECT, SequencesType.LINKEDIN_MESSAGE, SequencesType.LINKEDIN_INMAIL].includes(campaignEmail?.sequence_type);
    const isLinkedInCheckBySubject = ["LINKEDIN INVITE", "LINKEDIN MESSAGE", "LINKEDIN INMAIL"].includes(campaignEmail?.subject);
    const isLinkedIn = campaignEmail?.sequence_type ? isLinkedInCheckByType : isLinkedInCheckBySubject;
    const campaignForCooldown = !isLinkedIn && campaignEmail?.campaign_id
      ? await Campaign.findById(campaignEmail.campaign_id, {
          "options.emailDelay": 1,
          "options.randomDelay": 1,
        }).lean()
      : null;
    mailboxCooldownMs = isLinkedIn ? 0 : getMailboxCooldownMsForAccount(account, campaignForCooldown);

    if (mailboxCooldownMs > 0) {
      mailboxCooldownToken = createMailboxCooldownToken();
      mailboxCooldownAccountId = account?._id || null;
      const cooldownSlot = await acquireMailboxCooldownSlot({
        accountId: mailboxCooldownAccountId,
        token: mailboxCooldownToken,
        lockTtlMs: getMailboxCooldownLockTtlMs(mailboxCooldownMs),
      });

      if (!cooldownSlot?.acquired) {
        const retryAfterMs = cooldownSlot?.ttlMs || mailboxCooldownMs;
        await LeadsCampaign.findByIdAndUpdate(campaignEmail.lead_id, {
          isRead: false,
          nextEmailDate: new Date(Date.now() + retryAfterMs),
        });
        logger.info("[Campaign V2] Mailbox cooldown deferred send", {
          campaignId: campaignEmail?.campaign_id,
          leadId: campaignEmail?.lead_id,
          accountId: mailboxCooldownAccountId,
          fromEmail: campaignEmail?.fromEmail,
          accountWaitTimeMinutes: account?.campaign?.waitTime ?? null,
          campaignEmailDelay: campaignForCooldown?.options?.emailDelay ?? null,
          campaignRandomDelay: campaignForCooldown?.options?.randomDelay ?? null,
          retryAfterMs,
        });
        return {
          success: false,
          deferred: true,
          reasonCode: "mailbox_cooldown_active",
          retryAfterMs,
        };
      }
    }

    console.log('[Campaign V2] Processing email', {
      isLinkedIn,
      sequenceType: campaignEmail?.sequence_type,
      subject: campaignEmail?.subject,
    });

    const message = isLinkedIn
      ? await sendCampaignLinkedin({ leadData: campaignEmail, linkedinAccount: account })
      : await sendCampaignEmail({
        emailData: campaignEmail,
        emailEngineAccountId: account.emailEngineAccountId,
        account: account,
        messageText: "",
        previousMessage: previousMessage?.message_id,
      });

    console.log('[Campaign V2] Email sending result', {
      hasMessageId: !!message?.messageId,
      messageId: message?.messageId,
      hasError: !!message?.error,
      error: message?.error,
      errorType: message?.errorType,
      statusCode: message?.statusCode,
    });

    if (message?.messageId) {
      if (mailboxCooldownToken && mailboxCooldownAccountId) {
        try {
          await finalizeMailboxCooldownSlot({
            accountId: mailboxCooldownAccountId,
            token: mailboxCooldownToken,
            cooldownMs: mailboxCooldownMs,
          });
          mailboxCooldownToken = null;
        } catch (cooldownError) {
          logger.warn("[Campaign V2] Failed to finalize mailbox cooldown after send", {
            campaignId: campaignEmail?.campaign_id,
            leadId: campaignEmail?.lead_id,
            accountId: mailboxCooldownAccountId,
            messageId: message.messageId,
            error: cooldownError?.message || String(cooldownError),
          });
          mailboxCooldownToken = null;
        }
      }
      console.log('[Campaign V2] Email sent successfully, recording messageId', {
        messageId: message.messageId,
        campaignId: campaignEmail?.campaign_id,
        leadId: campaignEmail?.lead_id,
      });

      await leadsService.getLead(campaignEmail.lead_id);
      
      // For Lambda-sent emails, create CampaignEmail directly (Lambda doesn't send webhooks like Email Engine)
      // Check if CampaignEmail already exists (in case webhook was called)
      const existingCampaignEmail = await CampaignEmail.findOne({
        message_id: message.messageId,
      });

      if (!existingCampaignEmail) {
        console.log('[Campaign V2] Creating CampaignEmail record directly (Lambda sent, no webhook)', {
          messageId: message.messageId,
          campaignId: campaignEmail?.campaign_id,
          leadId: campaignEmail?.lead_id,
        });

        // Update account status
        await Account.findOneAndUpdate(
          { _id: account._id },
          {
            status: AccountStatus.Connected,
            eEngineStatus: eEngineStatus.Connected,
          }
        );

        // Create CampaignEmail record directly (same as webhook does)
        const createdCampaignEmail = await CampaignEmail.create({
          unique_id: campaignEmail?.unique_id,
          subject: campaignEmail?.subject,
          body: campaignEmail?.body,
          from: campaignEmail?.from,
          fromType: "Account",
          campaign_id: campaignEmail?.campaign_id,
          lead_id: campaignEmail?.lead_id,
          sequence_id: campaignEmail?.sequence_id,
          label: campaignEmail?.label || new mongoose.Types.ObjectId("652669bc41eec309ccaf75f5"),
          sequence_step: campaignEmail?.sequence_step,
          variant_id: campaignEmail?.variant_id,
          message_id: message.messageId,
          threadId: message.threadId || null,
          graphMessageId: message.graphMessageId || null,
          sent_on: new Date(),
        });

        await syncLeadStateFromCampaignHistory({
          campaignId: createdCampaignEmail.campaign_id,
          leadId: createdCampaignEmail.lead_id,
          fallbackSequenceStep: createdCampaignEmail.sequence_step,
          fallbackSentAt: createdCampaignEmail.sent_on || createdCampaignEmail.createdAt || new Date(),
        });

        // Create activity
        await createActivity({
          campaign_id: createdCampaignEmail.campaign_id,
          sequence_id: createdCampaignEmail.sequence_id,
          lead_id: createdCampaignEmail.lead_id,
          type: CampaignActivityType.Sent,
          account_id: createdCampaignEmail.from,
          sequence_step: createdCampaignEmail.sequence_step,
          campaign_email_id: createdCampaignEmail._id,
          variant_id: createdCampaignEmail?.variant_id,
        });

        // Handle webhook events
        const campaignEventObj = await getCampaignEvent(createdCampaignEmail?.campaign_id, EventOptions.Sent);
        if (campaignEventObj?.campaign && campaignEventObj?.event) {
          await handleIncomingWebhook(
            campaignEventObj.campaign,
            campaignEventObj.event,
            campaignEmail
          );
        }

        console.log('[Campaign V2] ✅ CampaignEmail created successfully', {
          campaignEmailId: createdCampaignEmail._id,
          messageId: message.messageId,
        });
      } else {
        console.log('[Campaign V2] CampaignEmail already exists (webhook may have created it)', {
          messageId: message.messageId,
        });
      }

      // Also create QueueCampaign for backward compatibility (some systems may still check it)
      // But mark it as processed since we already created CampaignEmail
      const existingQueue = await QueueCampaign.findOne({
        message_id: message.messageId,
      });
      if (!existingQueue) {
        await QueueCampaign.create({
          ...campaignEmail,
          message_id: message.messageId,
          threadId: message.threadId || null,
          graphMessageId: message.graphMessageId || null,
        });
        // Delete it immediately since we already created CampaignEmail
        await QueueCampaign.deleteOne({ message_id: message.messageId });
      }

      await Campaign.findByIdAndUpdate(
        { _id: campaignEmail?.campaign_id },
        { $set: { lastEmailSent: new Date() } }
      );

      console.log('[Campaign V2] Campaign email recorded successfully');
    } else {
      console.warn('[Campaign V2] Email sending failed - no messageId returned', {
        campaignId: campaignEmail?.campaign_id,
        leadId: campaignEmail?.lead_id,
        to: campaignEmail?.to,
        error: message?.error,
        errorType: message?.errorType,
      });

      if (mailboxCooldownToken && mailboxCooldownAccountId) {
        await releaseMailboxCooldownSlot({
          accountId: mailboxCooldownAccountId,
          token: mailboxCooldownToken,
        });
        mailboxCooldownToken = null;
      }

      if (message?.errorType === 'account_not_authorized') {
        const isGoogle = account?.provider === Provider.Google_OAuth;
        const isMicrosoft = account?.provider === Provider.Microsoft_OAuth;
        const errMsg = isGoogle
          ? 'Google OAuth token expired or revoked. Please reconnect your account.'
          : isMicrosoft
            ? 'Microsoft OAuth token expired or revoked. Please reconnect your account.'
            : 'OAuth authentication failed. Please reconnect your account.';
        logger.warn(`[Campaign V2] OAuth failure for ${account?.email} — setting Reconnect`);
        await Account.findByIdAndUpdate(account._id, {
          $set: {
            status: AccountStatus.Reconnect,
            accountError: errMsg,
            'warmup.warmupDisable': true,
            'warmup.status': WarmupStatus.Paused,
          },
        });
        try {
          await ErrorLog.create({
            from: account.email,
            to: campaignEmail?.to,
            emailAccount: account._id,
            errorMessage: errMsg,
            type: 'OAuthFailure',
            emailType: 'campaign',
            errorMeta: { origin: 'sender', errorType: 'oauth_token_invalid', provider: account.provider, bounceType: 'Unknown' },
          });
          await accountService.createLogs({
            createdBy: account.createdBy,
            logMessage: `Campaign sending paused — OAuth token expired or revoked. Please reconnect your account.`,
            accountId: account._id,
          });
        } catch (logErr) {
          logger.warn(`[Campaign V2] Failed to write OAuth broken logs for ${account?.email}`, { error: logErr?.message });
        }
      }

      await markLeadAsUnread(campaignEmail.lead_id);
      const logMessage = `Email sending issue detected — lead ${campaignEmail?.to ?? campaignEmail?.lead_id} marked as unread.`;
      await createCampaignLog({
        campaignId: campaignEmail?.campaign_id,
        logMessage,
      });
    }
  } catch (e) {
    if (mailboxCooldownToken && mailboxCooldownAccountId) {
      await releaseMailboxCooldownSlot({
        accountId: mailboxCooldownAccountId,
        token: mailboxCooldownToken,
      });
      mailboxCooldownToken = null;
    }
     await CampaignErrorLog.create({
      campaignId: campaignEmail?.campaign_id,
      leadId: campaignEmail?.lead_id,
      leadData: campaignEmail,
      sequenceType: campaignEmail?.sequence_type,
      to: campaignEmail?.to,
      fromEmail: campaignEmail?.fromEmail,
      errorType: e?.body?.type || e.name || "UnknownError",
      errorMessage: e?.body?.detail || e.message || "Unexpected error",
      errorStack: e.stack || e,
      statusCode: e?.body?.status || e?.response?.status || null,
    });
    if (e.message && e.message.includes("Invitation not accepted yet")) {
      console.warn(`LinkedIn flow pending: Lead ${campaignEmail?.lead_id} invitation not accepted.`);

      // Mark lead as unread / pending
      await markLeadAsUnread(campaignEmail.lead_id);

      // Add log entry for campaign tracking
      await createCampaignLog({
        campaignId: campaignEmail?.campaign_id,
        logMessage: `Lead ${campaignEmail?.to ?? campaignEmail?.lead_id} has not accepted LinkedIn invitation yet. Flow paused.`,
      });

      // Don't throw again — just return gracefully
      return {
        error: "Invitation not accepted yet",
        fromEmail: campaignEmail?.fromEmail,
        lead_id: campaignEmail?.lead_id,
      };
    }else{
      rollbar.error("Error in processCampaignEmail:", e);
      console.error("Error in processCampaignEmail:", e);
  
      await markLeadAsUnread(campaignEmail.lead_id);
      const logMessage = `Could not deliver email to lead ${campaignEmail?.to ?? campaignEmail?.lead_id}. The lead has been marked as unread.`;
      await createCampaignLog({
        campaignId: campaignEmail?.campaign_id,
        logMessage,
      });
      return {
        error: e.response,
        fromEmail: campaignEmail?.fromEmail,
        lead_id: campaignEmail?.lead_id
      };
    }

  }
}

async function markLeadAsUnread(lead_id) {
  await LeadsCampaign.findByIdAndUpdate(lead_id, { isRead: false });
}

export async function checkCampaignsToSendEmail(campaigns) {
  console.log('[Campaign V2] checkCampaignsToSendEmail called', {
    campaignCount: Object.keys(campaigns).length,
  });

  for (const campaignkey in campaigns) {
    const campaignEmailToBeSent = campaigns[campaignkey];
    console.log('[Campaign V2] Calling compileCampaignEmails', {
      campaignId: campaignkey,
      emailCount: campaignEmailToBeSent?.length || 0,
    });

    const emailAccountWithError = await compileCampaignEmails(
      campaignEmailToBeSent
    );
    return emailAccountWithError;
  }
}

async function getCampaignTimezone(campaginId) {
  const schedule = await getCanonicalDefaultCampaignSchedule(campaginId, { repair: true });
  const campaignTimezone = schedule?.timezone?.split(" ")[0] || "UTC";
  const startOfDayInCampaignTZ = moment
    .tz(campaignTimezone)
    .startOf("day")
    .utc()
    .format();
  return startOfDayInCampaignTZ;
}

export async function createActivity(data) {
  const activity = await CampaignActivity.create({ ...data });

  if (
    data?.type === CampaignActivityType.Sent &&
    data?.campaign_id &&
    data?.lead_id
  ) {
    let shouldSyncLeadState = true;
    if (data?.campaign_email_id) {
      const campaignEmail = await CampaignEmail.findById(data.campaign_email_id)
        .select({ email_bounced: 1, is_skipped: 1 })
        .lean();
      shouldSyncLeadState = !campaignEmail?.email_bounced && !campaignEmail?.is_skipped;
    }

    if (shouldSyncLeadState) {
      await syncLeadStateFromCampaignHistory({
        campaignId: data.campaign_id,
        leadId: data.lead_id,
        fallbackSequenceStep: data.sequence_step,
        fallbackSentAt: activity?.createdAt || new Date(),
      });
    }
  }

  return activity;
}

export async function getCampaignStepsAnalytics(
  campaign_id,
  startDate,
  endDate,
  campaignTimeZone
) {
  try {
    const campaign = await Campaign.findById(campaign_id).select("workspaceId");
    const interestedLabelId =
      (await resolveInterestedLabelIdForWorkspace(
      campaign?.workspaceId
      )) || new mongoose.Types.ObjectId();
    let query = {
      campaign_id: new mongoose.Types.ObjectId(campaign_id),
    };
    if (startDate && endDate) {
      query.createdAt = { $gte: new Date(startDate), $lte: new Date(endDate) };
    }

    const stepsAnalyticsPipeline = [
      { $match: query },
      {
        $project: {
          email_opened: 1,
          email_clicked: 1,
          email_replied: 1,
          replies: 1,
          lead_id: 1,
          sequence_step: 1,
          createdAt: {
            $dateToString: {
              format: "%m/%d/%Y",
              date: "$createdAt",
              timezone: campaignTimeZone,
            },
          },
          label: 1,
        },
      },
      {
        $group: {
          _id: { sequence_step: "$sequence_step", createdAt: "$createdAt" },
          sent: { $sum: 1 },
          opened: { $sum: { $cond: ["$email_opened", 1, 0] } },
          link_clicked: { $sum: { $cond: ["$email_clicked", 1, 0] } },
          replied: { $sum: { $cond: [{ $and: [{ $eq: ["$email_replied", true] }, { $ne: ["$automatic_reply", true] }] }, 1, 0] } },
          opportunities: {
            $addToSet: {
              $cond: {
                if: {
                  $and: [
                    { $gt: [{ $size: "$replies" }, 0] },
                    { $eq: ["$label", interestedLabelId] },
                  ],
                },
                then: "$lead_id",
                else: null,
              },
            },
          },
        },
      },
      {
        $group: {
          _id: "$_id.sequence_step",
          sent: { $sum: "$sent" },
          dates: {
            $push: {
              created_at: "$_id.createdAt",
              sent: "$sent",
              opened: "$opened",
              link_clicked: "$link_clicked",
              replied: "$replied",
              opportunities: {
                $size: {
                  $filter: {
                    input: "$opportunities",
                    as: "d",
                    cond: { $ne: ["$$d", null] },
                  },
                },
              },
              opened_percentage: {
                $cond: [
                  { $eq: ["$sent", 0] },
                  0,
                  { $multiply: [{ $divide: ["$opened", "$sent"] }, 100] },
                ],
              },
              replied_percentage: {
                $cond: [
                  { $eq: ["$sent", 0] },
                  0,
                  { $multiply: [{ $divide: ["$replied", "$sent"] }, 100] },
                ],
              },
            },
          },
        },
      },
      {
        $project: {
          _id: 1,
          dates: 1,
          sent: 1,
          opened: 1,
          link_clicked: 1,
          replied: 1,
          opened_percentage: 1,
          replied_percentage: 1,
        },
      },
      {
        $sort: { _id: 1 },
      },
    ];

    const variantsDataPipeline = [
      { $match: query },
      {
        $lookup: {
          from: "sequence_variants",
          localField: "variant_id",
          foreignField: "_id",
          as: "variant_details",
        },
      },
      {
        $unwind: {
          path: "$variant_details",
          preserveNullAndEmptyArrays: true,
        },
      },
      {
        $group: {
          _id: { sequence_step: "$sequence_step", variant_id: "$variant_id" },
          sent: { $sum: 1 },
          opened: { $sum: { $cond: ["$email_opened", 1, 0] } },
          link_clicked: { $sum: { $cond: ["$email_clicked", 1, 0] } },
          replied: { $sum: { $cond: [{ $and: [{ $eq: ["$email_replied", true] }, { $ne: ["$automatic_reply", true] }] }, 1, 0] } },
          opportunities: {
            $addToSet: {
              $cond: {
                if: {
                  $and: [
                    { $gt: [{ $size: "$replies" }, 0] },
                    { $eq: ["$label", interestedLabelId] },
                  ],
                },
                then: "$lead_id",
                else: null,
              },
            },
          },
          variant_name: { $first: "$variant_details.name" },
          variant_isActive: { $first: "$variant_details.isActive" },
        },
      },
      {
        $group: {
          _id: "$_id.sequence_step",
          variants: {
            $push: {
              id: "$_id.variant_id",
              name: "$variant_name",
              isActive: "$variant_isActive",
              sent: "$sent",
              opened: "$opened",
              link_clicked: "$link_clicked",
              replied: "$replied",
              opportunities: {
                $size: {
                  $filter: {
                    input: "$opportunities",
                    as: "d",
                    cond: { $ne: ["$$d", null] },
                  },
                },
              },
              opened_percentage: {
                $cond: [
                  { $eq: ["$sent", 0] },
                  0,
                  { $multiply: [{ $divide: ["$opened", "$sent"] }, 100] },
                ],
              },
              replied_percentage: {
                $cond: [
                  { $eq: ["$sent", 0] },
                  0,
                  { $multiply: [{ $divide: ["$replied", "$sent"] }, 100] },
                ],
              },
            },
          },
        },
      },
    ];


    const [stepsAnalytics, variantsData] = await Promise.all([
      CampaignEmail.aggregate(stepsAnalyticsPipeline),
      CampaignEmail.aggregate(variantsDataPipeline),
    ]);

    stepsAnalytics.forEach((step) => {
      const variantData = variantsData.find((v) => v?._id === step?._id);
      if (variantData) {
        step.variants = variantData.variants.sort((a, b) => {
          if (!a?.name && b?.name) return 1;
          if (a?.name && !b?.name) return -1;
          if (a?.name < b?.name) return -1;
          if (a?.name > b?.name) return 1;
          return 0;
        });
      } else {
        step.variants = [];
      }
    });

    return stepsAnalytics;
  } catch (e) {
    // logger.log(e);
  }
}

export async function fetchAnalyticsByAccount(workspaceId) {
  try {
    let query = { workspaceId: workspaceId };
    const accounts = await Account.find(query).select("_id");
    const accountAnalytics = await Account.aggregate([
      {
        $match: {
          _id: { $in: accounts.map((account) => account._id) },
        },
      },
      {
        $project: {
          email: 1,
        },
      },
      {
        $lookup: {
          from: "campaign_emails",
          localField: "_id",
          foreignField: "from",
          as: "campaign_emails",
        },
      },
      {
        $unwind: {
          path: "$campaign_emails",
          preserveNullAndEmptyArrays: true,
        },
      },
      {
        $addFields: {
          "campaign_emails.replies": {
            $cond: {
              if: "$campaign_emails.replies",
              then: "$campaign_emails.replies",
              else: [],
            },
          },
          score: {
            $cond: {
              if: { $gt: ["$sent", 0] },
              then: {
                $multiply: [{ $divide: ["$replied", "$sent"] }, 100],
              },
              else: 0,
            },
          },
        },
      },
      {
        $group: {
          _id: "$_id",
          email: { $last: "$email" },
          sent: {
            $sum: {
              $cond: ["$campaign_emails.message_id", 1, 0],
            },
          },
          opened: {
            $sum: {
              $cond: ["$campaign_emails.email_opened", 1, 0],
            },
          },
          link_clicked: {
            $sum: {
              $cond: ["$campaign_emails.email_clicked", 1, 0],
            },
          },
          replied: {
            $sum: {
              $cond: ["$campaign_emails.email_replied", 1, 0],
            },
          },
        },
      },
      {
        $addFields: {
          score: {
            $cond: {
              if: { $gt: ["$sent", 0] },
              then: {
                $round: [
                  {
                    $multiply: [{ $divide: ["$replied", "$sent"] }, 100],
                  },
                  2,
                ],
              },
              else: 0,
            },
          },
        },
      },
      {
        $sort: { createdAt: -1 },
      },
    ]);
    return accountAnalytics;
  } catch (e) {
    // logger.log(e);
  }
}

export async function fetchAnalyticsByCampaign(filter, workspaceId) {
  try {
    let query;
    if (filter) query = { status: filter };
    else query = { status: { $ne: CampaignStatus.Draft } };
    query.workspaceId = workspaceId;
    const campaigns = await Campaign.find(query).select("_id");

    const engagedLabelNames = [
      'Interested',
      'Not interested',
      'Meeting booked',
      'Meeting completed',
      'Unsubscribed',
    ];

    const opportunitiesNames = [
      'Interested',
    ];

    const engagedLabels = await CampaignEmailLabel.find({ name: { $in: engagedLabelNames } }).select('_id').lean();
    const engagedLabelIds = engagedLabels.map(label => label._id);
    const opportunitiesLabels = await CampaignEmailLabel.find({ name: { $in: opportunitiesNames } }).select('_id').lean();
    const opportunitiesLabelIds = opportunitiesLabels.map(label => label._id);

    const campaignAnalytics = await Campaign.aggregate([
      {
        $match: {
          _id: { $in: campaigns.map((campaign) => campaign._id) },
        },
      },
      {
        $lookup: {
          from: "campaign_emails",
          localField: "_id",
          foreignField: "campaign_id",
          as: "campaign_emails",
        },
      },
      {
        $unwind: {
          path: "$campaign_emails",
          preserveNullAndEmptyArrays: true,
        },
      },
      {
        $addFields: {
          "campaign_emails.replies": {
            $ifNull: ["$campaign_emails.replies", []],
          },
        },
      },
      {
        $group: {
          _id: "$_id",
          createdAt: { $last: "$createdAt" },
          campaign_name: { $last: "$name" },
          campaign_status: { $last: "$status" },
          sent: {
            $sum: { $cond: ["$campaign_emails.message_id", 1, 0] },
          },
          opened: {
            $sum: { $cond: ["$campaign_emails.email_opened", 1, 0] },
          },
          link_clicked: {
            $sum: { $cond: ["$campaign_emails.email_clicked", 1, 0] },
          },
          replied: {
            $sum: { $cond: [{ $and: [{ $eq: ["$campaign_emails.email_replied", true] }, { $ne: ["$campaign_emails.automatic_reply", true] }] }, 1, 0] },
          },
          opportunities: {
            $addToSet: {
              $cond: [
                {
                  $and: [
                    { $gt: [{ $size: "$campaign_emails.replies" }, 0] },
                    { $in: ["$campaign_emails.label", opportunitiesLabelIds] },
                  ],
                },
                "$campaign_emails.lead_id",
                null,
              ],
            },
          },
          engaged: {
            $sum: {
              $cond: [
                {
                  $and: [
                    { $eq: ["$campaign_emails.email_replied", true] },
                    { $in: ["$campaign_emails.label", engagedLabelIds] },
                  ],
                },
                1,
                0,
              ],
            },
          },
        },
      },
      {
        $addFields: {
          opportunities: {
            $size: {
              $filter: {
                input: "$opportunities",
                as: "d",
                cond: { $ne: ["$$d", null] },
              },
            },
          },
        },
      },
      {
        $lookup: {
          from: "campaign_activity",
          localField: "_id",
          foreignField: "campaign_id",
          as: "campaign_activities",
        },
      },
      {
        $addFields: {
          linkedinInviteSent: {
            $size: {
              $filter: {
                input: "$campaign_activities",
                as: "activity",
                cond: { $eq: ["$$activity.type", "Linkedin Invite Sent"] },
              },
            },
          },
          linkedinMessageSent: {
            $size: {
              $filter: {
                input: "$campaign_activities",
                as: "activity",
                cond: { $eq: ["$$activity.type", "Linkedin Message Sent"] },
              },
            },
          },
          linkedinInMailSent: {
            $size: {
              $filter: {
                input: "$campaign_activities",
                as: "activity",
                cond: { $eq: ["$$activity.type", "Linkedin InMail Sent"] },
              },
            },
          },
        },
      },
      {
        $project: {
          campaign_activities: 0,
        },
      },
      {
        $sort: { createdAt: -1 },
      },
    ]);

    return campaignAnalytics;
  } catch (e) {
    // logger.log(e);
  }
}

export async function getCampaignActivity(
  campaign_id,
  { filters, limit, offset, search, type, startDate, endDate }
) {
  try {
    offset = parseInt(offset);
    let query = {
      campaign_id: new mongoose.Types.ObjectId(campaign_id),
    };
    if (startDate && endDate) {
      query.createdAt = { $gte: startDate, $lte: endDate };
    }
    limit = parseInt(limit);

    let searchParam = {};
    if (search && search !== "") {
      searchParam = {
        email: {
          $regex: new RegExp(search?.replace(/[^a-zA-Z0-9]/g, "\\$&"), "i"),
        },
      };
    }

    let typeParam = {};
    if (type !== null && type) {
      typeParam = { type: type };
    }

    let activityPipeline = [
      { $match: query },
      {
        $lookup: {
          from: "accounts",
          let: { toId: "$account_id" },
          pipeline: [
            {
              $match: {
                $expr: { $eq: ["$_id", "$$toId"] },
              },
            },
            {
              $project: {
                email: 1,
              },
            },
          ],
          as: "toAccount",
        },
      },
      {
        $lookup: {
          from: "leads_campaign",
          let: { toId: "$lead_id" },
          pipeline: [
            {
              $match: {
                $expr: { $eq: ["$_id", "$$toId"] },
              },
            },
            {
              $project: {
                email: 1,
                firstName: 1,
                lastName: 1,
                status: 1,
              },
            },
          ],
          as: "leads",
        },
      },
      {
        $unwind: { path: "$leads", preserveNullAndEmptyArrays: true },
      },
      {
        $unwind: { path: "$toAccount", preserveNullAndEmptyArrays: true },
      },
      {
        $sort: { createdAt: -1 },
      },
      {
        $addFields: {
          email: "$leads.email",
        },
      },
      {
        $match: {
          $and: [
            searchParam,
            typeParam,
          ],
        },
      },
    ];

    let countPipeline = [...activityPipeline];
    countPipeline.push({ $count: "total" });

    // Add $skip and $limit stages for pagination
    if (offset) {
      activityPipeline.push({ $skip: offset });
    }
    if (limit) {
      activityPipeline.push({ $limit: limit });
    }

    let activity = await CampaignActivity.aggregate(activityPipeline);

    let totalCount = await CampaignActivity.aggregate(countPipeline);

    totalCount = totalCount.length > 0 ? totalCount[0].total : 0;

    return {
      activity,
      total: totalCount,
      offset: activity.length,
      limit,
    };
  } catch (e) {
    // Handle error
  }
}

export async function getCamapaignSendCount(emails, timezone) {
  return CampaignEmail.aggregate([
    {
      $match: {
        from: { $in: emails },
        createdAt: {
          $gte: moment.tz(timezone).startOf("day").toDate(),
        },
      },
    },
    {
      $group: {
        _id: "$from",
        campaignSend: {
          $sum: {
            $cond: ["$message_id", 1, 0],
          },
        },
      },
    },
  ]);
}

export async function getLeadLastSequence(leadId, campaignId) {
  return CampaignEmail.findOne(
    {
      lead_id: leadId,
      campaign_id: campaignId,
    },
    {
      sequence_step: 1,
    }
  ).sort({ sequence_step: -1 });
}

export async function createLabel(data, user, workspace) {
  return CampaignEmailLabel.create({
    ...data,
    createdBy: user,
    workspaceId: workspace,
  });
}

export async function getLables(workSpace) {
  return CampaignEmailLabel.find({
    $or: [{ createdBy: { $exists: false } }, { workspaceId: workSpace }],
  });
}

export async function UpdateMontlyEmailCount(user, workspace) {
  try {
    // Get current usage first
    const currentUsage = await billingService.findUserPlanUsage(workspace);
    
    if (currentUsage.monthlyEmails <= 0) {
      throw new Error("Monthly email limit already exhausted");
    }

    // Use existing updateUserUsage function which works correctly
    const result = await billingService.updateUserUsage(workspace, {
      monthlyEmails: currentUsage.monthlyEmails - 1,
    });

    // Verify the update worked and didn't go negative
    if (result && result.planUsage && result.planUsage.monthlyEmails < 0) {
      // If somehow it went negative, fix it immediately
      await billingService.updateUserUsage(workspace, {
        monthlyEmails: 0,
      });
      throw new Error("Monthly email limit already exhausted");
    }

    // Only add analytics if successful
    addOrUpdateEmailAnalytics(user, 1, "Campaign");
    
    return result;
  } catch (error) {
    console.error("Error updating monthly email count:", error);
    rollbar.error("Error updating monthly email count:", error);
    throw error;
  }
}

export async function updateCampaignEmail(id, label, userId = null, userEmail = null) {
  try {
    const campaign = await CampaignEmail.findByIdAndUpdate(
      id,
      { label },
      {
        new: true,
        lean: true,
      }
    );

    if (!campaign) {
      return { success: false, error: "Campaign email not found. Unable to update status." };
    }

    const [hubspotIntegration, labelId, leadUpdateResult] = await Promise.all([
      Integrations.findOne({ userEmail, type: 'hubspot' }).lean(),
      CampaignEmailLabel.findById(label, 'name type').lean(),
      LeadsCampaign.findByIdAndUpdate(campaign.lead_id, { label }, { lean: true })
    ]);

    if (!labelId) {
      return { success: false, error: "Label not found. Unable to update status." };
    }

    if (!leadUpdateResult) {
      return { success: false, error: "Lead not found. Unable to update status." };
    }

    if (hubspotIntegration) {
      try {
        const isIntegrationActive = await WorkspacePlan.findOne({ user: userId }).lean();
        if (isIntegrationActive?.planUsage?.hubspotIntegration || isIntegrationActive?.planUsage?.enableAllIntegration) {
          const HubspotSettingsData = await HubspotSettings.findOne(
            { userId },
            'dealTriggerPoint dealStageWithPipeline mappings'
          ).lean();

          if (HubspotSettingsData?.dealTriggerPoint === label) {
            const [pipelineLabel, stageLabel] = HubspotSettingsData.dealStageWithPipeline.split('|');
            await autoDealCreateAtHubspot(id, pipelineLabel, stageLabel, userEmail, HubspotSettingsData.mappings, label);
          } else if (campaign.hubspotObjectId) {
            await updateContactLabelAtHubspotSide(userEmail, campaign.hubspotObjectId, label);
          }
        }
      } catch (hubspotError) {
        console.error("HubSpot sync error:", hubspotError.message);
      }
    }

    try {
      await handleWebhook(labelId, campaign);
    } catch (err) {
      console.error("Webhook error:", err.message);
      return {
        success: false,
        error: `Status updated but webhook notification failed: ${err.message}`
      };
    }

    return { success: true };
  } catch (error) {
    console.error("Error updating campaign email:", error);
    return { success: false, error: `Failed to update status: ${error.message}` };
  }
}

const fetchLinkedInIdentifier = (linkedInUrl) => {
  // if url has a / at last then remove it otherwise it will not work
  if (linkedInUrl.endsWith("/")) {
    linkedInUrl = linkedInUrl.slice(0, -1);
  }
  const linkedInIdentifier = linkedInUrl.split("/").pop();
  return linkedInIdentifier;
}

export const getLinkedinUserProviderId = async (linkedInUrl, linkedInAccountId) => {
  try {
    const linkedInIdentifier = fetchLinkedInIdentifier(linkedInUrl);
    if (!linkedInIdentifier) {
      throw new Error("Invalid LinkedIn URL");
    }

    const linkedinUserInCache = await LinkedinUserCache.findOne({ publicIdentifier: linkedInIdentifier });
    if (linkedinUserInCache) {
      // In this case, we only have the providerId from the cache.
      // You could decide to call getUserProfile if needed, or simply return null for userProfile.
      return { providerId: linkedinUserInCache.providerId, userProfile: null };
    }

    const linkedInUser = await linkedinService.getUserProfile({
      accountId: linkedInAccountId,
      identifier: linkedInIdentifier,
    });

    if (!linkedInUser || linkedInUser.detail) {
      throw new Error("LinkedIn user not found");
    }


    await LinkedinUserCache.updateOne(
      { publicIdentifier: linkedInUser?.public_identifier },
      {
        $set: {
          providerId: linkedInUser?.provider_id,
          firstName: linkedInUser?.first_name,
          lastName: linkedInUser?.last_name,
        },
      },
      { upsert: true } // 👈 inserts if not found
    );

    return { providerId: linkedInUser.provider_id, userProfile: linkedInUser };
  } catch (error) {
    throw new Error(error.message || "An unexpected error occurred");
  }
};


const handleSearchLinkedInUser = async (linkedInIdentifier, linkedInAccountId) => {
  const options = {
    method: "GET",
    headers: {
      accept: "application/json",
      "X-API-KEY": process.env.UNIPILE_ACCESS_TOKEN,
    },
  };

  const response = await fetch(
    `${process.env.UNIPILE_DSN}/api/v1/users/${linkedInIdentifier}?account_id=${linkedInAccountId}`,
    options
  );
  const data = await response.json();
  return data;
};

const checkIfChatAlreadyExists = async (
  linkedInSearchedUserData,
  linkedInAccountId
) => {
  const options = {
    method: "GET",
    headers: {
      accept: "application/json",
      "X-API-KEY": process.env.UNIPILE_ACCESS_TOKEN,
    },
  };

  const response = await fetch(
    `${process.env.UNIPILE_DSN}/api/v1/chat_attendees/${linkedInSearchedUserData?.provider_id}/chats?account_id=${linkedInAccountId}`,
    options
  );
  const data = await response.json();
  return data
};

const removeHtmlTags = (message) => {
  return message.replace(/<([^>]+)>\s*<\/\1>/g, "").replace(/<\/?[^>]+(>|$)/g, "");
}

const sendLinkedInMessageInChat = async (
  chatId,
  linkedInAccountId,
  message
) => {
  message = removeHtmlTags(message);
  const form = new FormData();
  form.append("text", message);

  const options = {
    method: "POST",
    headers: {
      accept: "application/json",
      "X-API-KEY": process.env.UNIPILE_ACCESS_TOKEN,
    },
  };

  options.body = form;

  const response = await fetch(
    `${process.env.UNIPILE_DSN}/api/v1/chats/${chatId}/messages`,
    options
  );
  const data = await response.json();
  return data
};

const startNewLinkedInChat = async (
  linkedInSearchedUserData,
  linkedInAccountId,
  message
) => {
  const form = new FormData();
  message = removeHtmlTags(message);
  form.append("attendees_ids", [linkedInSearchedUserData?.provider_id]);
  form.append("account_id", linkedInAccountId);
  form.append("text", message);

  const options = {
    method: "POST",
    headers: {
      accept: "application/json",
      "X-API-KEY": process.env.UNIPILE_ACCESS_TOKEN,
    },
  };

  options.body = form;

  const response = await fetch(
    `${process.env.UNIPILE_DSN}/api/v1/chats`,
    options
  );
  const data = await response.json();
  return data;
};
const handleSendInvitationLinkedIn = async (
  linkedInSearchedUserData,
  linkedInAccountId,
  message
) => {
  if (!linkedInSearchedUserData) {
    return;
  }

  const options = {
    method: "POST",
    headers: {
      accept: "application/json",
      "content-type": "application/json",
      "X-API-KEY": process.env.UNIPILE_ACCESS_TOKEN,
    },
    body: JSON.stringify({
      provider_id: linkedInSearchedUserData.provider_id,
      message: message.slice(3, -4),
      account_id: linkedInAccountId,
    }),
  };
  const response = await fetch(
    `${process.env.UNIPILE_DSN}/api/v1/users/invite`,
    options
  );
  const data = await response.json();
  return data;
};

export async function processCampaignMail(
  campaign,
  prioritizeLeads = true,
  errorAccount = [],
  dispatchContext = {}
) {
  const primaryDispatchEnabled = isPipelinePrimaryDispatchEnabled();
  const campaignRunMetrics = {
    campaignId: campaign?._id?.toString?.() || "",
    campaignName: campaign?.name || "",
    queuedEmails: 0,
    emailsProcessed: 0,
    hadError: false,
    skipReason: null,
    dispatchAccepted: 0,
    dispatchBlockedByWorkspaceBudget: 0,
    dispatchBlockedByProviderBudget: 0,
    dispatchBlockedByAccountBudget: 0,
    dispatchBlockedByQueueSoftWatermark: 0,
    dispatchBlockedByQueueHardWatermark: 0,
    dispatchSkippedNoAccount: 0,
    dispatchSkippedNoLeadCapacity: 0,
    haltDispatchForTick: false,
  };

  console.log('[Campaign V2] processCampaignMail called', {
    campaignId: campaign?._id,
    campaignName: campaign?.name,
    prioritizeLeads,
    errorAccountCount: errorAccount?.length || 0,
  });

  const campaignEmailToBeSent = [];
  const campaignLinkedInToBeSent = []; // unused in this function, but kept for future use
  const queueWatermarkState = {
    lastSnapshot: null,
    lastCheckedAtMs: 0,
    acceptedSinceLastCheck: 0,
  };
  const acceptedDispatchesByAccount = new Map();
  const fairnessWindowKey = getAccountFairnessWindowKey();
  const configuredDispatchBudget = Number.parseInt(
    process.env.V2_ACCOUNT_DISPATCH_BUDGET_PER_TICK || "",
    10
  );
  const perAccountDispatchBudget =
    Number.isInteger(configuredDispatchBudget) && configuredDispatchBudget > 0
      ? configuredDispatchBudget
      : 25;

  const scheduleFilter = {
    isDefault: true,
    campaign: campaign?._id,
  };
  const sequenceFilter = {
    campaign: campaign?._id,
  };

  const [scheduleList, sequencesList] = await Promise.all([
    getCanonicalDefaultCampaignSchedule(campaign?._id, { repair: true }),
    CampaignSequence.find(sequenceFilter).sort({ step: 1 }),
  ]);

  const campaignTimezone = scheduleList?.timezone?.split(" ")[0] || "UTC";
  const startOfDayInCampaignTZ = moment
    .tz(campaignTimezone)
    .startOf("day")
    .utc()
    .format();

  const [alreadySentToday, alreadyInQueue] = await Promise.all([
    CampaignEmail.countDocuments({ 
      campaign_id: campaign?._id, 
      createdAt: { $gte: new Date(startOfDayInCampaignTZ) },
      $or: [
        { sequence_type: { $nin: [SequencesType.LINKEDIN_CONNECT,SequencesType.LINKEDIN_MESSAGE,SequencesType.LINKEDIN_INMAIL] } },
        { subject: { $nin: ["LINKEDIN INVITE", "LINKEDIN MESSAGE", "LINKEDIN INMAIL"] } }
      ] 
    }),
    QueueCampaign.countDocuments({ 
      campaign_id: campaign?._id, 
      createdAt: { $gte: new Date(startOfDayInCampaignTZ) },
      $or: [
        { sequence_type: { $nin: [SequencesType.LINKEDIN_CONNECT,SequencesType.LINKEDIN_MESSAGE,SequencesType.LINKEDIN_INMAIL] } },
        { subject: { $nin: ["LINKEDIN INVITE", "LINKEDIN MESSAGE", "LINKEDIN INMAIL"] } }
      ] 
    }),
  ]);

  const totalAlreadySentCount = (alreadySentToday ?? 0) + (alreadyInQueue ?? 0);
  // if (totalAlreadySentCount >= parseInt(campaign?.options?.dailyMaxLimit))
  //   return;

  const { stopOnAutoReply, stopOnReply } = campaign?.options;
  const stopOnAutoReplyLinkedin = campaign?.options?.stopOnMultichannelReply;
  const workspace = await WorkSpace.findOne({ _id: campaign?.workspaceId });
  
  // ✅ CHANGE 1: Only check email credits if campaign has email sequences
  const campaignSequenceSteps = await getSequenceStepsByCampaign(campaign?._id);
  const hasEmailSequences = !hasAllLinkedinSequenceSteps({ sequences: campaignSequenceSteps });
  const hasLinkedinSequences = hasLinkedinSubject({ sequences: campaignSequenceSteps });
  
  if (hasEmailSequences) {
    const { monthlyEmails } = await billingService.findUserPlanUsage(workspace);
    if (monthlyEmails < 1) {
      await updateCampaign(
        campaign?._id,
        {
          status: CampaignStatus.Error,
          errorMsg: "Monthly sending limit exhausted",
        }
      );
      campaignRunMetrics.skipReason = "monthly_limit_exhausted";
      return campaignRunMetrics;
    }
  }

  const forcedLeadIds = Array.isArray(dispatchContext?.specificLeadIds)
    ? dispatchContext.specificLeadIds.filter(Boolean)
    : null;
  const forcedMailboxId = dispatchContext?.forcedMailboxId?.toString?.() || dispatchContext?.forcedMailboxId || null;
  const mailboxExecutionMode = Boolean(dispatchContext?.mailboxExecution);
  let campaignAccounts = (campaign?.options?.emailAccounts || []).filter(isValidEmail);
  let campaignLinkedinAccounts = campaign?.options?.linkedinAccounts;
  campaignLinkedinAccounts = campaignLinkedinAccounts?.map((account) => account.split(" ")[0]);
  const leadsList = await getLeadsList(campaign, prioritizeLeads, forcedLeadIds);

  if (errorAccount.length > 0) {
    campaignAccounts = campaignAccounts.filter(
      (email) => !errorAccount.includes(email)
    );
  }

  const emailAccountsMissing = hasEmailSequences && campaignAccounts.length === 0;
  const linkedinAccountsMissing = hasLinkedinSequences && (!campaignLinkedinAccounts || campaignLinkedinAccounts.length === 0);

  if (emailAccountsMissing || linkedinAccountsMissing) {
    let noAccountErrorMsg;
    if (emailAccountsMissing && linkedinAccountsMissing) {
      noAccountErrorMsg = "Please connect an email account and a LinkedIn account to run this campaign";
    } else if (emailAccountsMissing) {
      noAccountErrorMsg = "Please connect an email account to run this campaign";
    } else {
      noAccountErrorMsg = "Please connect a LinkedIn account to run this campaign";
    }
    await updateCampaign(
      campaign._id,
      {
        status: CampaignStatus.Error,
        errorMsg: noAccountErrorMsg,
      },
    );
    campaignRunMetrics.skipReason = "no_valid_accounts";
    return campaignRunMetrics;
  }

  if (scheduleList?.from && scheduleList?.to && scheduleList?.timezone) {
    const timezone = scheduleList?.timezone.split(" ")[0];
    const day = moment.tz(timezone).format("ddd");
    const currentTime = moment(moment.tz(timezone).format("h:mm A"), "hh:mm A");
    const rangeStartTime = moment(scheduleList?.from, "hh:mm A");
    const rangeEndTime = moment(scheduleList?.to, "hh:mm A");
    const isWithinRange = currentTime.isBetween(rangeStartTime, rangeEndTime);
    if (!scheduleList[day.toLowerCase()]) {
      campaignRunMetrics.skipReason = "outside_schedule_day";
      return campaignRunMetrics;
    }
    if (!isWithinRange) {
      campaignRunMetrics.skipReason = "outside_schedule_time";
      return campaignRunMetrics;
    }

    // Get account details with error logging
    const accountsDetails = await getCampaignAccountsDetails(campaignAccounts, startOfDayInCampaignTZ);
    const linkedinAccountsDetails = await getCampaignLinkedinAccountsDetails(campaignLinkedinAccounts, startOfDayInCampaignTZ);

    const hasDuplicateError = (message) => {
      if (message) {
        return campaign?.linkedInError?.includes(message);
      }
    };

    // // Update error logs with campaign ID
    // const exhaustedAccounts = accountsDetails.filter(acc => acc.accountExhausted);
    // if (exhaustedAccounts.length > 0) {
    //   await createCampaignLog({
    //     campaignId: campaign._id,
    //     logMessage: `${exhaustedAccounts.length} email account(s) have reached daily sending limits: ${exhaustedAccounts.map(a => a.email).join(', ')}`
    //   });
    // }


    const exhaustedLinkedInAccounts = linkedinAccountsDetails.filter(acc => acc.accountExhausted);
    if (exhaustedLinkedInAccounts.length > 0) {
      for (const exhaustedAcc of exhaustedLinkedInAccounts) {
        if (!hasDuplicateError(exhaustedAcc.message)) {
          await createCampaignLog({
            campaignId: campaign._id,
            logMessage: exhaustedAcc.message
          });
        }
      }
    }
    let validAccounts = accountsDetails.filter(account => account?.status && !account?.accountExhausted);
    const validLinkedinAccounts = linkedinAccountsDetails.filter(account => account?.status);
    const errorLinkedinAccounts = linkedinAccountsDetails.filter(acc => acc?.message);
    const errorEmailAccounts = accountsDetails.filter(acc => acc?.message);

    if (forcedMailboxId) {
      validAccounts = validAccounts.filter(
        (account) => account?.accountToUse?._id?.toString?.() === forcedMailboxId
      );
    }

    await hydrateLeadMailboxOwnershipFromHistory({
      campaignId: campaign?._id,
      leads: leadsList,
    });

    const mailboxShadowPlan = await buildMailboxShadowPlan({
      campaign,
      leadsList,
      validAccounts,
    });

    if (mailboxShadowPlan) {
      recordMailboxShadowPlan({
        workspaceId: mailboxShadowPlan.workspaceId || campaign?.workspaceId?.toString?.() || "unknown",
        campaignId: mailboxShadowPlan.campaignId || campaign?._id?.toString?.() || "unknown",
        mailboxCount: mailboxShadowPlan.mailboxCount,
        eligibleLeadCount: mailboxShadowPlan.eligibleLeadCount,
        blockedLeadCount: mailboxShadowPlan.blockedLeadCount,
        durationMs: mailboxShadowPlan.durationMs,
      });

      for (const bucket of mailboxShadowPlan.mailboxBuckets || []) {
        recordMailboxShadowBucket({
          workspaceId: mailboxShadowPlan.workspaceId || campaign?.workspaceId?.toString?.() || "unknown",
          campaignId: mailboxShadowPlan.campaignId || campaign?._id?.toString?.() || "unknown",
          mailboxId: bucket.mailboxId || "unknown",
          provider: bucket.provider || "unknown",
          totalLeadCount: bucket.totalLeadCount || 0,
          freshLeadCount: bucket.freshLeadIds?.length || 0,
          followupLeadCount: bucket.followupLeadIds?.length || 0,
        });
      }

      if (isMailboxDispatchShadowQueueEnabled()) {
        for (const bucket of mailboxShadowPlan.mailboxBuckets || []) {
          if (!bucket?.mailboxId || !bucket?.totalLeadCount) {
            continue;
          }
          await enqueueMailboxDispatchShadow({
            version: "v1",
            jobType: "campaign.mailbox_dispatch_shadow",
            workspaceId: mailboxShadowPlan.workspaceId || campaign?.workspaceId?.toString?.() || "",
            campaignId: mailboxShadowPlan.campaignId || campaign?._id?.toString?.() || "",
            mailboxId: bucket.mailboxId,
            provider: bucket.provider || "unknown",
            leadIds: [
              ...(bucket.freshLeadIds || []),
              ...(bucket.followupLeadIds || []),
            ],
            freshLeadIds: bucket.freshLeadIds || [],
            followupLeadIds: bucket.followupLeadIds || [],
            plannedAt: new Date().toISOString(),
            shadow: true,
          });
        }
      }

      if (isMailboxFirstExecutionEnabled() && !mailboxExecutionMode) {
        for (const bucket of mailboxShadowPlan.mailboxBuckets || []) {
          if (!bucket?.mailboxId || !bucket?.totalLeadCount) {
            continue;
          }
          await enqueueMailboxDispatchJob(
            {
              version: "v1",
              jobType: "campaign.mailbox_dispatch",
              workspaceId: mailboxShadowPlan.workspaceId || campaign?.workspaceId?.toString?.() || "",
              campaignId: mailboxShadowPlan.campaignId || campaign?._id?.toString?.() || "",
              mailboxId: bucket.mailboxId,
              provider: bucket.provider || "unknown",
              leadIds: [
                ...(bucket.freshLeadIds || []),
                ...(bucket.followupLeadIds || []),
              ],
              freshLeadIds: bucket.freshLeadIds || [],
              followupLeadIds: bucket.followupLeadIds || [],
              plannedAt: new Date().toISOString(),
              shadow: false,
            },
            {
              jobId: `mailbox-dispatch:${campaign?._id?.toString?.()}:${bucket.mailboxId}`,
            }
          );
        }
        campaignRunMetrics.skipReason = "mailbox_execution_handoff";
        return campaignRunMetrics;
      }
    }


    const totalLinkedInAccounts = linkedinAccountsDetails.length;
    const errorLinkedInCount = errorLinkedinAccounts.length;
    const totalEmailAccounts = accountsDetails.length;
    const errorEmailCount = errorEmailAccounts.length;
   
    // Helper function to analyze email account errors
    function analyzeEmailAccounts(accountsDetails) {
      const pausedAccounts = accountsDetails.filter(account => account?.isPaused);
      const exhaustedAccounts = accountsDetails.filter(account => account?.accountExhausted);
      const quarantinedAccounts = accountsDetails.filter(account => account?.quarantine?.active);
      const poolIsolatedAccounts = accountsDetails.filter(account => account?.poolIsolation?.active);
      const attentionAccounts = accountsDetails.filter(
        (account) =>
          account?.message &&
          !account?.isPaused &&
          !account?.accountExhausted &&
          !account?.quarantine?.active &&
          !account?.poolIsolation?.active
      );
      const availableAccounts = accountsDetails.filter(
        (account) => account?.status && !account?.accountExhausted
      );

      return {
        paused: pausedAccounts,
        exhausted: exhaustedAccounts,
        quarantined: quarantinedAccounts,
        poolIsolated: poolIsolatedAccounts,
        attention: attentionAccounts,
        available: availableAccounts,
        hasPaused: pausedAccounts.length > 0,
        hasExhausted: exhaustedAccounts.length > 0,
        hasQuarantined: quarantinedAccounts.length > 0,
        hasPoolIsolated: poolIsolatedAccounts.length > 0,
        hasAttention: attentionAccounts.length > 0,
        allPaused: pausedAccounts.length === accountsDetails.length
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

    // Helper function to generate email error details
    function getEmailErrorDetails(analysis, accountsDetails, allErrored) {
      const {
        paused,
        exhausted,
        allPaused,
        hasPaused,
        hasExhausted,
        hasQuarantined,
        hasPoolIsolated,
        hasAttention,
      } = analysis;
      
      let errorMessage = [];
      let errorType;
      let statusCode;
      let campaignStatus;
      let exhaustedAccounts = [];
      const degradedMessage = getDegradedEmailCapacityMessage(analysis, accountsDetails);

      if (!allErrored && degradedMessage) {
          errorMessage.push(degradedMessage),
          errorType = "ReducedMailboxCapacity",
          statusCode = 200,
          campaignStatus = CampaignStatus.Active,
          exhaustedAccounts = exhausted
      } else if (allPaused) {
          errorMessage.push(`All ${paused.length} email account(s) are paused. Please unpause at least one account to resume campaign.`),
          errorType = "AllAccountsPaused",
          statusCode = 400,
          campaignStatus = allErrored ? CampaignStatus.Error : CampaignStatus.Active
      }else if (hasPaused) {
          errorMessage.push(`${paused.length} account(s) are paused and ${accountsDetails.length - paused.length} account(s) are available. Please check your connected accounts.`);
          errorType = "MixedAccountErrors",
          statusCode = 400,
          campaignStatus = allErrored ? CampaignStatus.Error : CampaignStatus.Active
      }
       if (hasExhausted && allErrored) {
          errorMessage.push(`Daily email limit reached for all ${exhausted.length} connected account(s). Increase your account daily limits or wait until tomorrow to resume campaign.`),
          errorType = "DailyLimitExhausted",
          statusCode = 429,
          campaignStatus = allErrored ? CampaignStatus.Exhausted : CampaignStatus.Active,
          exhaustedAccounts = exhausted
      }
       if (allErrored && (hasQuarantined || hasPoolIsolated || hasAttention)) {
          const unavailableReasons = [];
          if (hasQuarantined) {
            unavailableReasons.push(`${analysis.quarantined.length} quarantined`);
          }
          if (hasPoolIsolated) {
            unavailableReasons.push(`${analysis.poolIsolated.length} in isolated pools`);
          }
          if (hasAttention) {
            unavailableReasons.push(`${analysis.attention.length} requiring attention`);
          }
          errorMessage.push(
            `No valid email accounts available. ${unavailableReasons.join(", ")}. Please restore at least one account to resume campaign.`
          );
          errorType = "NoValidEmailAccounts";
          statusCode = 400;
          campaignStatus = CampaignStatus.Error;
       }
       if (!allPaused && !hasPaused && !hasExhausted && !hasQuarantined && !hasPoolIsolated && !hasAttention && allErrored) {
          errorMessage.push(`No valid email accounts available. Please check your connected accounts and try again.`);
          errorType = "NoValidEmailAccounts",
          statusCode = 400,
          campaignStatus = allErrored ? CampaignStatus.Error : CampaignStatus.Active
      }

      // Final Combined Output
      const combinedErrorMessage = errorMessage.join("\n");

      return { errorMessage : combinedErrorMessage , errorType, statusCode, campaignStatus, exhaustedAccounts };
    }

    // Helper function to generate LinkedIn error message
    function getLinkedInErrorMessage(linkedinAccountsDetails) {
      const exhaustedAccounts = linkedinAccountsDetails.filter(account => account?.accountExhausted);

      if (exhaustedAccounts.length === 0) return null;

      const accountMessages = linkedinAccountsDetails
        .filter(account => account?.message)
        .map(account => account.message)
        .join('\n');

      return accountMessages || "";
    }

    // Helper function to update campaign and create logs
    async function updateCampaignWithError(campaign, updates, exhaustedAccounts = [], allErrored = false) {

      if (!allErrored) {
        const shouldUpdate =
          ('errorMsg' in updates && campaign.errorMsg !== updates.errorMsg) ||
          ('linkedInError' in updates && campaign.linkedInError !== updates.linkedInError);
  
        if (!shouldUpdate) return;
      }

      await updateCampaign(campaign._id, updates);

      if (
        typeof updates?.errorMsg === "string" &&
        updates.errorMsg.startsWith(CAMPAIGN_DEGRADED_MAILBOX_CAPACITY_PREFIX) &&
        campaign.errorMsg !== updates.errorMsg
      ) {
        await createCampaignLog({
          campaignId: campaign._id,
          logMessage: updates.errorMsg,
        });
      }

      if (exhaustedAccounts.length > 0) {
        await createCampaignLog({
          campaignId: campaign._id,
          logMessage: `${exhaustedAccounts.length} email account(s) have reached daily sending limits: ${exhaustedAccounts.map(a => a.email).join(', ')}`
        });
      }
    }

    // Main handler
    if (totalEmailAccounts && errorEmailCount && !totalLinkedInAccounts && !errorLinkedInCount) {
      const allErrored = errorEmailCount === totalEmailAccounts;
      const analysis = analyzeEmailAccounts(accountsDetails);
      const errorDetails = getEmailErrorDetails(analysis, accountsDetails, allErrored);

      await updateCampaignWithError(
        campaign,
        { status: errorDetails.campaignStatus, errorMsg: errorDetails.errorMessage },
        errorDetails.exhaustedAccounts,
        allErrored
      );

      if (allErrored) {
        campaignRunMetrics.skipReason = "all_email_accounts_errored";
        return campaignRunMetrics;
      }

    } else if (totalLinkedInAccounts && errorLinkedInCount && !totalEmailAccounts && !errorEmailCount) {
      const allErrored = errorLinkedInCount === totalLinkedInAccounts;
      const linkedInError = getLinkedInErrorMessage(linkedinAccountsDetails);

      if (linkedInError) {
        await updateCampaignWithError(
          campaign,
          {status: allErrored ? CampaignStatus.Exhausted : CampaignStatus.Active, linkedInError },
          [],
          allErrored
        );
      }

      if (allErrored) {
        campaignRunMetrics.skipReason = "all_linkedin_accounts_errored";
        return campaignRunMetrics;
      }

    } else if (totalEmailAccounts && totalLinkedInAccounts && (errorLinkedInCount || errorEmailCount)) {
      const allEmailErrored = errorEmailCount === totalEmailAccounts;
      const allLinkedInErrored = errorLinkedInCount === totalLinkedInAccounts;
      const allErrored = allEmailErrored && allLinkedInErrored;

      const analysis = analyzeEmailAccounts(accountsDetails);
      const emailErrorDetails = getEmailErrorDetails(analysis, accountsDetails, allErrored);
      const linkedInError = getLinkedInErrorMessage(linkedinAccountsDetails);

      // Update LinkedIn error if present
      if (linkedInError) {
        await updateCampaignWithError(
          campaign,
          {
            status: allErrored ? CampaignStatus.Exhausted : CampaignStatus.Active,
            linkedInError
          },
          [],
          allErrored
        );
      }

      // Update email error if present
      if (emailErrorDetails.errorMessage) {
        await updateCampaignWithError(
          campaign,
          {
            status: emailErrorDetails.campaignStatus,
            errorMsg: emailErrorDetails.errorMessage 
          },
          emailErrorDetails.exhaustedAccounts,
          allErrored
        );
      }

      if (allErrored) {
        campaignRunMetrics.skipReason = "all_accounts_errored";
        return campaignRunMetrics;
      }
    }

    const shouldClearDegradedMailboxCapacityWarning =
      campaign?.status === CampaignStatus.Active &&
      typeof campaign?.errorMsg === "string" &&
      campaign.errorMsg.startsWith(CAMPAIGN_DEGRADED_MAILBOX_CAPACITY_PREFIX) &&
      errorEmailCount === 0;

    if (shouldClearDegradedMailboxCapacityWarning) {
      await updateCampaign(campaign._id, { errorMsg: "" });
      await createCampaignLog({
        campaignId: campaign._id,
        logMessage: "Campaign recovered from reduced mailbox capacity and all configured email accounts are currently available.",
      });
    }

    const processedLeads = await assignAccountsAndVariants(
      leadsList,
      sequencesList,
      campaign,
      prioritizeLeads,
      validAccounts,
      accountsDetails,
      validLinkedinAccounts,
      totalAlreadySentCount,
      campaign?.options?.dailyMaxLimit,
      { forcedMailboxId },
    );

    if (!processedLeads.length) {
      campaignRunMetrics.skipReason = "no_assignable_leads";
      return campaignRunMetrics;
    }

    // ✅ CHANGE 2: Update maxEmailsToProcess calculation for LinkedIn campaigns
    const maxEmailsToProcess = hasEmailSequences 
      ? Math.min(
          processedLeads.length,
          parseInt(campaign?.options?.dailyMaxLimit) - totalAlreadySentCount,
          (await billingService.findUserPlanUsage(workspace)).monthlyEmails
        )
      : Math.min(
          processedLeads.length,
          parseInt(campaign?.options?.dailyMaxLimit) - totalAlreadySentCount
        );

    if (maxEmailsToProcess <= 0) {
      campaignRunMetrics.dispatchSkippedNoLeadCapacity += Math.max(
        0,
        Number(processedLeads?.length || 0)
      );
      if (hasEmailSequences) {
        const currentUsage = await billingService.findUserPlanUsage(workspace);
        if (currentUsage.monthlyEmails < 1) {
          await updateCampaign(
            campaign._id,
            {
              status: CampaignStatus.Error,
              errorMsg: "Monthly sending limit exhausted",
            }
          );
        }
      }
      campaignRunMetrics.skipReason = "campaign_or_workspace_limit_reached";
      return campaignRunMetrics;
    }

    const campaignWindowKey = moment
      .tz(campaignTimezone || "UTC")
      .format("YYYY-MM-DD");

    // Process leads sequentially
    let emailsProcessed = 0;
    for (const lead of processedLeads.slice(0, maxEmailsToProcess)) {
      try {
        if (primaryDispatchEnabled && shouldRefreshPrimaryDispatchQueueState(queueWatermarkState)) {
          queueWatermarkState.lastSnapshot = await getPrimaryDispatchQueueDepth();
          queueWatermarkState.lastCheckedAtMs = Date.now();
          queueWatermarkState.acceptedSinceLastCheck = 0;
        }

        // ✅ CHANGE 3: Check if this specific lead is LinkedIn sequence
        const isLinkedInCheckByType = [SequencesType.LINKEDIN_CONNECT, SequencesType.LINKEDIN_MESSAGE, SequencesType.LINKEDIN_INMAIL].includes(lead?.variant?.type);
        const isLinkedInCheckBySubject = ["LINKEDIN INVITE", "LINKEDIN MESSAGE", "LINKEDIN INMAIL"].includes(lead?.variant?.subject);
        const isLinkedInSequence = lead?.variant?.type ? isLinkedInCheckByType : isLinkedInCheckBySubject;
        
        // ✅ CHANGE 4: Only check credits for email sequences during processing
        if (!isLinkedInSequence && hasEmailSequences) {
          const latestUsage = await billingService.findUserPlanUsage(workspace);
          if (latestUsage.monthlyEmails < 1) {
            await updateCampaign(
              campaign._id,
              {
                status: CampaignStatus.Error,
                errorMsg: "Monthly sending limit exhausted during processing",
              }
            );
            break;
          }
        }

        let emailSentByAccount = 0;
        const replyCount = await leadReplyCount(lead?._id);

        const shouldStop =
          ((!isLinkedInSequence &&
            ((replyCount?.automaticReplyCount > 0 && stopOnAutoReply) ||
              (replyCount?.emailRepliedCount > 0 && stopOnReply))) ||
            (isLinkedInSequence &&
              replyCount?.LinkedInRepliedCount > 0 &&
              stopOnAutoReplyLinkedin));

        if (shouldStop) {
          await LeadsCampaign.findByIdAndUpdate(lead?._id, { status: "completed" });
          continue;
        }

        const uniqueId = uuidv4();
        const emailSchedules = await getDynamicSequence({
          id: uniqueId,
          campaignId: campaign._id,
          leadId: lead._id,
          step: lead?.sequenceStep,
          variant: lead?.variant,
          customDomainLink: lead?.accountToUse?.customDomain?.name,
          account: lead?.accountToUse,
          options: campaign?.options
        });

        // For LinkedIn accounts, campaign.dailyLimit doesn't exist on MultiChannel docs.
        // Use the campaign-level LinkedIn limits instead so the daily cap gate passes.
        const _liVariantType = lead?.variant?.type || lead?.variant?.subject;
        const _isLinkedInStep = [
          SequencesType.LINKEDIN_CONNECT, SequencesType.LINKEDIN_MESSAGE, SequencesType.LINKEDIN_INMAIL,
          "LINKEDIN INVITE", "LINKEDIN MESSAGE", "LINKEDIN INMAIL",
        ].includes(_liVariantType);
        const _linkedInAccountDailyLimit = _isLinkedInStep
          ? ([SequencesType.LINKEDIN_CONNECT, "LINKEDIN INVITE"].includes(_liVariantType)
              ? Number(campaign?.options?.dailyConnectionLimit || 10)
              : [SequencesType.LINKEDIN_MESSAGE, "LINKEDIN MESSAGE"].includes(_liVariantType)
                ? Number(campaign?.options?.dailyMessageLimit || 10)
                : Number(campaign?.options?.dailyInMailLimit || 10))
          : 0;

        const scheduleEmailObject = {
          to: lead?.email,
          fromEmail: lead?.accountToUse?.account_obj?.email || lead?.accountToUse?.email,
          type: emailSchedules?.type,
          name: lead?.accountToUse?.name,
          unique_id: uniqueId,
          sequence_type: lead.variant?.type,
          subject: emailSchedules?.subject,
          body: emailSchedules?.body,
          from: lead?.accountToUse._id,
          campaign_id: campaign?._id,
          lead_id: lead?._id,
          sequence_id: lead?.sequenceId,
          sequence_step: lead?.sequenceStep,
          variant_id: lead?.variant?._id,
          preparedVariantVersion: Number(lead?.variant?.contentVersion || 1),
          preparedAt: new Date(),
          linkedInUrl: lead?.linkedInUrl || null,
          replyTo: lead?.accountToUse?.replyTo || null,
          workspaceId: campaign?.workspaceId,
          campaignName: campaign?.name || "",
          leadSnapshot: {
            firstName: lead?.firstName || "",
            lastName: lead?.lastName || "",
            email: lead?.email || "",
            companyName: lead?.companyName || "",
            title: lead?.title || "",
          },
          dailyCap: {
            accountId: lead?.accountToUse?._id ? String(lead.accountToUse._id) : null,
            accountWindowKey: campaignWindowKey,
            accountDailyLimit: _isLinkedInStep ? _linkedInAccountDailyLimit : Number(lead?.accountToUse?.campaign?.dailyLimit || 0),
            accountBaselineCount: Number(lead?.accountToUse?.emailSentCount || 0),
            campaignId: campaign?._id ? String(campaign._id) : null,
            campaignWindowKey,
            campaignDailyLimit: Number(campaign?.options?.dailyMaxLimit || 0),
            campaignBaselineCount: Number(totalAlreadySentCount || 0),
          },
        };

        console.log("[Campaign V2] Adding email to queue", {
          campaignId: campaign?._id,
          leadId: lead?._id,
          to: lead?.email,
          fromEmail: scheduleEmailObject.fromEmail,
          subject: scheduleEmailObject.subject,
          sequenceStep: scheduleEmailObject.sequence_step,
          accountId: scheduleEmailObject.from,
          primaryDispatchEnabled,
        });

        let acceptedForDispatch = false;
        if (primaryDispatchEnabled) {
          const queueSnapshot = queueWatermarkState.lastSnapshot || {
            action: "allow",
            depth: 0,
            waiting: 0,
            active: 0,
            delayed: 0,
          };

          if (queueSnapshot.action === "hard_stop") {
            campaignRunMetrics.dispatchBlockedByQueueHardWatermark += 1;
            campaignRunMetrics.haltDispatchForTick = true;
            campaignRunMetrics.skipReason =
              campaignRunMetrics.skipReason || "dispatch_queue_hard_watermark";
            recordPrimaryDispatchDecision({
              action: "block",
              reason: "queue_hard_watermark",
              scope: "queue",
              provider: "unknown",
              workspaceId: String(campaign?.workspaceId || "unknown"),
              accountId: "unknown",
              queueDepth: queueSnapshot.depth,
              queueWaiting: queueSnapshot.waiting,
              queueActive: queueSnapshot.active,
              queueDelayed: queueSnapshot.delayed,
            });
            break;
          }

          if (queueSnapshot.action === "soft_stop") {
            campaignRunMetrics.dispatchBlockedByQueueSoftWatermark += 1;
            campaignRunMetrics.skipReason =
              campaignRunMetrics.skipReason || "dispatch_queue_soft_watermark";
            recordPrimaryDispatchDecision({
              action: "block",
              reason: "queue_soft_watermark",
              scope: "queue",
              provider: "unknown",
              workspaceId: String(campaign?.workspaceId || "unknown"),
              accountId: "unknown",
              queueDepth: queueSnapshot.depth,
              queueWaiting: queueSnapshot.waiting,
              queueActive: queueSnapshot.active,
              queueDelayed: queueSnapshot.delayed,
            });
            break;
          }

          const dispatchIdentity = getDispatchAccountIdentity(lead?.accountToUse);
          if (!dispatchIdentity.accountId) {
            campaignRunMetrics.dispatchSkippedNoAccount += 1;
            recordPrimaryDispatchDecision({
              action: "skip",
              reason: "no_account",
              scope: "account",
              provider: dispatchIdentity.provider,
              workspaceId: String(
                dispatchIdentity.workspaceId || campaign?.workspaceId || "unknown"
              ),
              accountId: "unknown",
              queueDepth: queueSnapshot.depth,
              queueWaiting: queueSnapshot.waiting,
              queueActive: queueSnapshot.active,
              queueDelayed: queueSnapshot.delayed,
            });
            continue;
          }

          const currentAcceptedForAccount =
            acceptedDispatchesByAccount.get(dispatchIdentity.accountId) || 0;
          if (currentAcceptedForAccount >= perAccountDispatchBudget) {
            campaignRunMetrics.dispatchSkippedNoLeadCapacity += 1;
            campaignRunMetrics.skipReason =
              campaignRunMetrics.skipReason || "account_dispatch_budget_reached";
            recordPrimaryDispatchDecision({
              action: "skip",
              reason: "account_dispatch_budget_reached",
              scope: "account",
              provider: dispatchIdentity.provider,
              workspaceId: String(
                dispatchIdentity.workspaceId || campaign?.workspaceId || "unknown"
              ),
              accountId: dispatchIdentity.accountId,
              queueDepth: queueSnapshot.depth,
              queueWaiting: queueSnapshot.waiting,
              queueActive: queueSnapshot.active,
              queueDelayed: queueSnapshot.delayed,
            });

            if (dispatchContext?.mailboxExecution && dispatchContext?.forcedMailboxId) {
              break;
            }
            continue;
          }

          const mailboxCooldownState = await getMailboxCooldownState({
            accountId: dispatchIdentity.accountId,
          });
          if (mailboxCooldownState?.active) {
            campaignRunMetrics.dispatchSkippedMailboxCooldown =
              (campaignRunMetrics.dispatchSkippedMailboxCooldown || 0) + 1;
            campaignRunMetrics.skipReason =
              campaignRunMetrics.skipReason || "mailbox_cooldown_active";
            recordPrimaryDispatchDecision({
              action: "skip",
              reason: "mailbox_cooldown_active",
              scope: "account",
              provider: dispatchIdentity.provider,
              workspaceId: String(
                dispatchIdentity.workspaceId || campaign?.workspaceId || "unknown"
              ),
              accountId: dispatchIdentity.accountId,
              queueDepth: queueSnapshot.depth,
              queueWaiting: queueSnapshot.waiting,
              queueActive: queueSnapshot.active,
              queueDelayed: queueSnapshot.delayed,
            });

            // Defer the lead so it is not re-fetched on every tick until cooldown expires
            if (lead?._id && mailboxCooldownState.ttlMs > 0) {
              await LeadsCampaign.findByIdAndUpdate(lead._id, {
                isRead: false,
                nextEmailDate: new Date(Date.now() + mailboxCooldownState.ttlMs),
              });
            }

            if (dispatchContext?.mailboxExecution && dispatchContext?.forcedMailboxId) {
              break;
            }
            continue;
          }

          const normalizedDispatchEmail = normalizeCampaignAccountEmail(dispatchIdentity.email);
          const competingCampaignIds = normalizedDispatchEmail
            ? dispatchContext?.workspaceAccountCompetitionIndex?.[normalizedDispatchEmail] || []
            : [];

          if (
            isAccountFairnessEnabled() &&
            normalizedDispatchEmail &&
            competingCampaignIds.length > 1
          ) {
            const fairnessDecision = await tryClaimFairAccountTurn({
              accountId: dispatchIdentity.accountId,
              campaignId: campaign?._id,
              competingCampaignIds,
              windowKey: fairnessWindowKey,
            });

            recordAccountFairnessDecision({
              action: fairnessDecision.allowed ? "accepted" : "deferred",
              reason: fairnessDecision.reason,
              workspaceId: String(
                dispatchIdentity.workspaceId || campaign?.workspaceId || "unknown"
              ),
              campaignId: String(campaign?._id || "unknown"),
              accountId: dispatchIdentity.accountId,
              selectedCampaignId:
                fairnessDecision.selectedCampaignId || String(campaign?._id || "unknown"),
              windowKey: fairnessDecision.windowKey || String(fairnessWindowKey),
              competingCampaignCount: competingCampaignIds.length,
            });

            if (!fairnessDecision.allowed) {
              campaignRunMetrics.dispatchSkippedNoLeadCapacity += 1;
              campaignRunMetrics.skipReason =
                campaignRunMetrics.skipReason || "account_fairness_deferred";
              recordPrimaryDispatchDecision({
                action: "skip",
                reason: "account_fairness_deferred",
                scope: "account",
                provider: dispatchIdentity.provider,
                workspaceId: String(
                  dispatchIdentity.workspaceId || campaign?.workspaceId || "unknown"
                ),
                accountId: dispatchIdentity.accountId,
                queueDepth: queueSnapshot.depth,
                queueWaiting: queueSnapshot.waiting,
                queueActive: queueSnapshot.active,
                queueDelayed: queueSnapshot.delayed,
              });

              if (dispatchContext?.mailboxExecution && dispatchContext?.forcedMailboxId) {
                break;
              }
              continue;
            }
          }

          const quotaDecision = await consumeSendRateQuota({
            provider: dispatchIdentity.provider,
            workspaceId: dispatchIdentity.workspaceId || campaign?.workspaceId,
            accountId: dispatchIdentity.accountId,
            activeProviders:
              dispatchContext?.workspaceActiveProviders?.length
                ? dispatchContext.workspaceActiveProviders
                : [dispatchIdentity.provider],
          });

          recordSendRateLimitDecision({
            action: quotaDecision.allowed ? "allow" : "block",
            scope: quotaDecision.scope,
            provider: quotaDecision.provider,
            workspaceId: quotaDecision.workspaceId,
            accountId: quotaDecision.accountId,
            source: "campaign_v2_primary_dispatch",
          });

          if (!quotaDecision.allowed) {
            if (quotaDecision.scope === "workspace") {
              campaignRunMetrics.dispatchBlockedByWorkspaceBudget += 1;
            } else if (quotaDecision.scope === "provider") {
              campaignRunMetrics.dispatchBlockedByProviderBudget += 1;
            } else if (quotaDecision.scope === "account") {
              campaignRunMetrics.dispatchBlockedByAccountBudget += 1;
            }

            recordPrimaryDispatchDecision({
              action: "block",
              reason: quotaDecision.reason || "rate_limited",
              scope: quotaDecision.scope,
              provider: quotaDecision.provider,
              workspaceId: quotaDecision.workspaceId,
              accountId: quotaDecision.accountId,
              queueDepth: queueSnapshot.depth,
              queueWaiting: queueSnapshot.waiting,
              queueActive: queueSnapshot.active,
              queueDelayed: queueSnapshot.delayed,
              providerFloorBorrowed: quotaDecision.providerFloorBorrowed,
            });
            continue;
          }

          const campaignCapReservation = await reserveCampaignDailyCapSlot({
            campaignId: scheduleEmailObject?.dailyCap?.campaignId,
            windowKey: scheduleEmailObject?.dailyCap?.campaignWindowKey,
            dailyLimit: scheduleEmailObject?.dailyCap?.campaignDailyLimit,
            baselineCount: scheduleEmailObject?.dailyCap?.campaignBaselineCount,
          });

          if (!campaignCapReservation?.allowed) {
            campaignRunMetrics.dispatchSkippedNoLeadCapacity += 1;
            campaignRunMetrics.skipReason =
              campaignRunMetrics.skipReason || "campaign_daily_cap_reached";
            recordPrimaryDispatchDecision({
              action: "block",
              reason: "campaign_daily_cap_reached",
              scope: "campaign",
              provider: dispatchIdentity.provider,
              workspaceId: String(
                dispatchIdentity.workspaceId || campaign?.workspaceId || "unknown"
              ),
              accountId: dispatchIdentity.accountId,
              queueDepth: queueSnapshot.depth,
              queueWaiting: queueSnapshot.waiting,
              queueActive: queueSnapshot.active,
              queueDelayed: queueSnapshot.delayed,
            });
            break;
          }

          const accountCapReservation = await reserveAccountDailyCapSlot({
            accountId: scheduleEmailObject?.dailyCap?.accountId,
            windowKey: scheduleEmailObject?.dailyCap?.accountWindowKey,
            dailyLimit: scheduleEmailObject?.dailyCap?.accountDailyLimit,
            baselineCount: scheduleEmailObject?.dailyCap?.accountBaselineCount,
          });

          if (!accountCapReservation?.allowed) {
            await releaseCampaignDailyCapSlot({
              campaignId: scheduleEmailObject?.dailyCap?.campaignId,
              windowKey: scheduleEmailObject?.dailyCap?.campaignWindowKey,
            });
            campaignRunMetrics.dispatchBlockedByAccountBudget += 1;
            recordPrimaryDispatchDecision({
              action: "skip",
              reason: "account_daily_cap_reached",
              scope: "account",
              provider: dispatchIdentity.provider,
              workspaceId: String(
                dispatchIdentity.workspaceId || campaign?.workspaceId || "unknown"
              ),
              accountId: dispatchIdentity.accountId,
              queueDepth: queueSnapshot.depth,
              queueWaiting: queueSnapshot.waiting,
              queueActive: queueSnapshot.active,
              queueDelayed: queueSnapshot.delayed,
            });
            continue;
          }

          try {
            await enqueueCampaignSendIntent({
              campaign,
              lead,
              scheduledEmail: scheduleEmailObject,
              shardIndex: Number(dispatchContext?.shardIndex || 0),
              pipelineShadow: false,
              fairness: {
                tracked:
                  isAccountFairnessEnabled() &&
                  normalizedDispatchEmail &&
                  competingCampaignIds.length > 1,
                accountId: dispatchIdentity.accountId,
                campaignId: String(campaign?._id || ""),
                windowKey: fairnessWindowKey,
              },
            });
          } catch (enqueueError) {
            await Promise.allSettled([
              releaseAccountDailyCapSlot({
                accountId: scheduleEmailObject?.dailyCap?.accountId,
                windowKey: scheduleEmailObject?.dailyCap?.accountWindowKey,
              }),
              releaseCampaignDailyCapSlot({
                campaignId: scheduleEmailObject?.dailyCap?.campaignId,
                windowKey: scheduleEmailObject?.dailyCap?.campaignWindowKey,
              }),
            ]);
            throw enqueueError;
          }
          acceptedForDispatch = true;
          queueWatermarkState.acceptedSinceLastCheck += 1;
          campaignRunMetrics.dispatchAccepted += 1;
          campaignRunMetrics.queuedEmails += 1;
          acceptedDispatchesByAccount.set(
            dispatchIdentity.accountId,
            currentAcceptedForAccount + 1
          );
          if (
            isAccountFairnessEnabled() &&
            normalizedDispatchEmail &&
            competingCampaignIds.length > 1
          ) {
            await recordFairAccountServed({
              accountId: dispatchIdentity.accountId,
              campaignId: campaign?._id,
              windowKey: fairnessWindowKey,
              acceptedCount: 1,
            });
          }

          recordPrimaryDispatchDecision({
            action: "allow",
            reason: "accepted",
            scope: quotaDecision.scope,
            provider: quotaDecision.provider,
            workspaceId: quotaDecision.workspaceId,
            accountId: quotaDecision.accountId,
            queueDepth: queueSnapshot.depth,
            queueWaiting: queueSnapshot.waiting,
            queueActive: queueSnapshot.active,
            queueDelayed: queueSnapshot.delayed,
            providerFloorBorrowed: quotaDecision.providerFloorBorrowed,
          });
        } else {
          campaignEmailToBeSent.push(scheduleEmailObject);
          acceptedForDispatch = true;
        }

        if (!acceptedForDispatch) {
          continue;
        }

        emailSentByAccount++;
        await LeadsCampaign.findByIdAndUpdate(lead?._id, { isRead: true });

        // ✅ CHANGE 5: Only consume credits for email sequences
        if (!primaryDispatchEnabled && !isLinkedInSequence && hasEmailSequences) {
          try {
            await UpdateMontlyEmailCount(campaign?.createdBy, workspace);
            emailsProcessed++;
          } catch (emailCountError) {
            console.error("Failed to update email count:", emailCountError);
            rollbar.error("Failed to update email count:", emailCountError);
            campaignRunMetrics.hadError = true;
            await LeadsCampaign.findByIdAndUpdate(lead?._id, { isRead: false });
            await updateCampaign(
              campaign._id,
              {
                status: CampaignStatus.Error,
                errorMsg: "Email credit management error",
              }
            );
            break;
          }
        } else if (!primaryDispatchEnabled) {
          // For LinkedIn sequences, just increment counter without consuming credits
          emailsProcessed++;
        }

      } catch (error) {
        console.error(`Error processing email ${lead?.email}:`, error);
        rollbar.error(`Error processing email ${lead?.email}:`, error);
        campaignRunMetrics.hadError = true;
        if (!primaryDispatchEnabled) {
          await LeadsCampaign.findByIdAndUpdate(lead?._id, { isRead: false });
        }
      }
    }

    // Process the collected emails
    console.log("[Campaign V2] Finished collecting emails", {
      campaignId: campaign?._id,
      totalEmails: primaryDispatchEnabled
        ? campaignRunMetrics.queuedEmails
        : campaignEmailToBeSent.length,
    });
    if (!primaryDispatchEnabled) {
      campaignRunMetrics.queuedEmails = campaignEmailToBeSent.length;
    }
    campaignRunMetrics.emailsProcessed = emailsProcessed;

    if (!primaryDispatchEnabled && campaignEmailToBeSent.length > 0) {
      console.log('[Campaign V2] Processing collected emails', {
        campaignId: campaign?._id,
        emailCount: campaignEmailToBeSent.length,
      });

      const resultObject = {};
      campaignEmailToBeSent.forEach((item) => {
        const { from, campaign_id } = item;
        if (!resultObject[from]) {
          resultObject[from] = {};
        }
        if (!resultObject[from][campaign_id]) {
          resultObject[from][campaign_id] = [];
        }
        resultObject[from][campaign_id].push(item);
      });

      console.log('[Campaign V2] Grouped emails by account', {
        accountCount: Object.keys(resultObject).length,
        campaignId: campaign?._id,
      });

      for (const element in resultObject) {
        const accountId = element;
        const campaigns = resultObject[accountId];

        console.log('[Campaign V2] Calling checkCampaignsToSendEmail', {
          accountId,
          campaignCount: Object.keys(campaigns).length,
        });

        const error = await checkCampaignsToSendEmail(campaigns);
        if (error) {
          errorAccount.push(error.fromEmail);
          const query = { email: error.fromEmail };
          const update = { $set: { accountError: error.error } };
          const options = { new: true };

          await Account.findOneAndUpdate(query, update, options);

          const index = campaign.options.emailAccounts.findIndex(
            (email) => email == error.fromEmail
          );
          campaign.options.emailAccounts.splice(index, 1);

          await setOptions(campaign._id, campaign.options);
          await LeadsCampaign.findByIdAndUpdate({ _id: error.lead_id }, { isRead: false });
        }
      }
    }

    // Update campaign last email sent time
    if (!primaryDispatchEnabled && emailsProcessed > 0) {
      await Campaign.findByIdAndUpdate(
        { _id: campaign?._id },
        { $set: { lastEmailSent: new Date() } }
      );
    }

    console.log(`Processed ${emailsProcessed} emails for campaign ${campaign._id}`);
    return campaignRunMetrics;
  }
  campaignRunMetrics.skipReason = "schedule_not_configured";
  return campaignRunMetrics;
}

export async function reactivateExhaustedCampaigns(accountIds) {
  try {
    const exhaustedCampaigns = await Campaign.find({
      status: CampaignStatus.Exhausted,
      'options.emailAccounts': { $in: accountIds }
    });

    if (exhaustedCampaigns.length === 0) {
      return { reactivated: 0 };
    }

    const reactivatedIds = [];
    
    for (const campaign of exhaustedCampaigns) {
      const today = moment().toDate();
      const hasStarted = campaign.startImmediately || !campaign.startDate || campaign.startDate <= today;
      const hasNotEnded = campaign.runUntilComplete || !campaign.endDate || campaign.endDate >= today;
      const isWithinSchedule = hasStarted && hasNotEnded;

      if (isWithinSchedule && campaign.isLaunched) {
        await Campaign.findByIdAndUpdate(
          campaign._id,
          { 
            status: CampaignStatus.Active,
            errorMsg: ""
          }
        );
        
        reactivatedIds.push(campaign._id);
        
        await createCampaignLog({
          campaignId: campaign._id,
          logMessage: `Campaign automatically reactivated after account limit update`
        });
      }
    }

    return { 
      reactivated: reactivatedIds.length,
      campaignIds: reactivatedIds 
    };
  } catch (error) {
    console.error("Error reactivating exhausted campaigns:", error);
    rollbar.error("Error reactivating exhausted campaigns:", error);
    throw error;
  }
}

function isRecoverablePausedAccountError(errorMsg = "") {
  return (
    errorMsg.includes("email account(s) are paused") ||
    errorMsg.includes("No valid email accounts available")
  );
}

export async function reactivatePausedAccountErrorCampaigns(accountIds) {
  try {
    const campaigns = await Campaign.find({
      status: CampaignStatus.Error,
      errorMsg: { $exists: true, $ne: "" },
      'options.emailAccounts': { $in: accountIds }
    });

    if (campaigns.length === 0) {
      return { reactivated: 0 };
    }

    const reactivatedIds = [];

    for (const campaign of campaigns) {
      const today = moment().toDate();
      const hasStarted = campaign.startImmediately ||
        !campaign.startDate ||
        campaign.startDate <= today;
      const hasNotEnded = campaign.runUntilComplete ||
        !campaign.endDate ||
        campaign.endDate >= today;

      if (!campaign.isLaunched || !hasStarted || !hasNotEnded) {
        continue;
      }

      if (!isRecoverablePausedAccountError(campaign.errorMsg || "")) {
        continue;
      }

      await Campaign.findByIdAndUpdate(
        campaign._id,
        {
          status: CampaignStatus.Active,
          errorMsg: ""
        }
      );

      reactivatedIds.push(campaign._id);

      await createCampaignLog({
        campaignId: campaign._id,
        logMessage: `Campaign automatically reactivated after account recovery`
      });
    }

    return {
      reactivated: reactivatedIds.length,
      campaignIds: reactivatedIds
    };
  } catch (error) {
    console.error("Error reactivating paused-account campaigns:", error);
    rollbar.error("Error reactivating paused-account campaigns:", error);
    throw error;
  }
}

export async function reactivateExhaustedCampaignsDaily() {
  await pingSite24x7('reactivateExhaustedCampaignsDaily', Constants.CRON_START);
  
  try {
    const now = new Date();
    const exhaustedCampaigns = await Campaign.find({
      status: CampaignStatus.Exhausted,
      isLaunched: true,
      $and: [
        {
          $or: [
            { startImmediately: true },
            { startDate: { $lte: now } },
            { startDate: null },
            { startDate: { $exists: false } }
          ]
        },
        {
          $or: [
            { runUntilComplete: true },
            {
              runUntilComplete: { $ne: true },
              endDate: { $gte: now }
            }
          ]
        }
      ]
    }).populate('schedules');

    if (exhaustedCampaigns.length === 0) {
      await pingSite24x7('reactivateExhaustedCampaignsDaily', Constants.CRON_END);
      return;
    }

    const reactivatedCampaigns = [];
    const failedCampaigns = [];

    for (const campaign of exhaustedCampaigns) {
      try {
        const schedule = campaign.schedules.find(s => s.isDefault === true);
        const campaignTimezone = schedule?.timezone?.split(" ")[0] || "UTC";

        // Get current time in the campaign's selected timezone
        const nowInCampaignTZ = moment.tz(campaignTimezone);
        const currentDate = nowInCampaignTZ.format('YYYY-MM-DD');
        
        // Prevent duplicate checks on same day
        if (campaign.lastReactivationDate) {
          const lastReactivationDate = moment.tz(campaign.lastReactivationDate, campaignTimezone).format('YYYY-MM-DD');
          if (lastReactivationDate === currentDate) {
            await createCampaignLog({
              campaignId: campaign._id,
              logMessage: `Campaign already checked today (${currentDate}) in timezone ${campaignTimezone}. Last reactivation was at ${moment.tz(campaign.lastReactivationDate, campaignTimezone).format('YYYY-MM-DD HH:mm:ss')}`
            });
            
            rollbar.info(`Campaign ${campaign._id}: Already checked today (${currentDate}) in ${campaignTimezone}`);
            continue;
          }
        }

        const emailAccounts = campaign?.options?.emailAccounts || [];
        const linkedinAccounts = campaign?.options?.linkedinAccounts || [];

        if (emailAccounts.length === 0 && linkedinAccounts.length === 0) {
          rollbar.error(`Campaign ${campaign._id}: No email or LinkedIn accounts configured`);
          continue;
        }

        // Calculate start of day in the campaign's timezone, then convert to UTC
        const startOfDayInCampaignTZ = moment
          .tz(campaignTimezone)
          .startOf("day")
          .utc()
          .format();

        let hasAvailableAccount = false;

        if (emailAccounts.length > 0) {
          const accountsDetails = await getCampaignAccountsDetails(
            emailAccounts,
            startOfDayInCampaignTZ
          );
          hasAvailableAccount = accountsDetails.some(
            acc => acc.status && !acc.accountExhausted
          );
        }

        if (!hasAvailableAccount && linkedinAccounts.length > 0) {
          const linkedinAccountsDetails = await getCampaignLinkedinAccountsDetails(
            linkedinAccounts,
            startOfDayInCampaignTZ
          );
          hasAvailableAccount = linkedinAccountsDetails.some(acc => acc.status === true);
        }

        if (hasAvailableAccount) {
          await Campaign.findByIdAndUpdate(
            campaign._id,
            { 
              status: CampaignStatus.Active,
              errorMsg: "",
              lastReactivationDate: new Date()
            }
          );

          await createCampaignLog({
            campaignId: campaign._id,
            logMessage: `Campaign automatically reactivated after daily limit reset in timezone ${campaignTimezone} at ${nowInCampaignTZ.format('YYYY-MM-DD HH:mm:ss')}`
          });

          reactivatedCampaigns.push(campaign._id);
          rollbar.info(`✅ Campaign ${campaign._id}: Successfully reactivated in ${campaignTimezone}`);
        } else {
          await Campaign.findByIdAndUpdate(
            campaign._id,
            { 
              lastReactivationDate: new Date()
            }
          );
          
          await createCampaignLog({
            campaignId: campaign._id,
            logMessage: `Campaign checked but remains exhausted - no available accounts after limit reset in timezone ${campaignTimezone} at ${nowInCampaignTZ.format('YYYY-MM-DD HH:mm:ss')}`
          });
          
          rollbar.warning(`⚠️ Campaign ${campaign._id}: No available accounts after limit reset in ${campaignTimezone}`);
        }

      } catch (error) {
        rollbar.error(`Error reactivating campaign ${campaign._id}:`, error);
        failedCampaigns.push({ 
          id: campaign._id, 
          error: error.message 
        });
      }
    }

    await pingSite24x7('reactivateExhaustedCampaignsDaily', Constants.CRON_END);
    
    const result = {
      totalExhausted: exhaustedCampaigns.length,
      reactivated: reactivatedCampaigns.length,
      failed: failedCampaigns.length,
      reactivatedIds: reactivatedCampaigns,
      failedDetails: failedCampaigns
    };

    return result;

  } catch (error) {
    rollbar.error('Error in daily campaign reactivation:', error);
    await pingSite24x7('reactivateExhaustedCampaignsDaily', Constants.CRON_END);
    throw error;
  }
}

export async function scheduleDailyCampaignReactivation() {
  try {
    const result = await reactivateExhaustedCampaignsDaily();
    return result;
  } catch (error) {
    rollbar.error('Error in daily campaign reactivation cron:', error);
    throw error;
  }
}

async function assignAccountsAndVariants(
  leadsList,
  sequencesList,
  campaign,
  prioritizeLeads,
  validAccounts,
  accountsDetails,
  validLinkedinAccounts,
  totalAlreadySentCount,
  dailyMaxLimit,
  dispatchContext = {}
) {
  try {
    const configuredContactedBurst = Number.parseInt(
      process.env.V2_PRIORITIZE_LEADS_CONTACTED_BURST || "",
      10
    );
    const contactedBurst = Number.isInteger(configuredContactedBurst) && configuredContactedBurst > 0
      ? configuredContactedBurst
      : 3;
    const forcedMailboxId = dispatchContext?.forcedMailboxId?.toString?.() || dispatchContext?.forcedMailboxId || null;
    const contactedLeads = leadsList.filter((lead) => lead?.status === LeadStatus.Contacted);
    const notContactedLeads = leadsList.filter((lead) => lead?.status === LeadStatus.NotContacted);
    const inflightSnapshot = await getAccountInflightCounts({
      limit: Math.max(validAccounts.length * 2, 50),
    });
    const inflightCounts = inflightSnapshot?.perAccount || {};
    const acceptedDispatchesByAccount = new Map();

    const validAccountsMap = new Map(validAccounts.map((acc) => [acc?.accountToUse?._id.toString(), acc]));
    const allAccountsMap = new Map(accountsDetails.map((acc) => [acc?.accountToUse?._id.toString(), acc]));

    const validLinkedinAccountsMap = new Map(validLinkedinAccounts.map((acc) => [acc?.accountToUse?._id.toString(), acc]));
    const linkedinCycleCounts = new Map(); // track per-account assignment count this cycle
    const recordLeadMailboxState = async (
      leadId,
      {
        assignedMailboxId = undefined,
        assignmentSource = undefined,
        dispatchBlockReason = undefined,
        errorMessage = undefined,
        recoveryFields = undefined,
      } = {}
    ) => {
      const update = {};
      if (assignedMailboxId !== undefined) {
        update.assignedMailboxId = assignedMailboxId || null;
      }
      if (assignmentSource !== undefined) {
        update.assignmentSource = assignmentSource || null;
      }
      if (dispatchBlockReason !== undefined) {
        update.dispatchBlockReason = dispatchBlockReason || null;
      }
      if (errorMessage !== undefined) {
        update.errorMessage = errorMessage;
      }
      if (recoveryFields !== undefined) {
        Object.assign(update, recoveryFields || clearCampaignLeadRecoveryFields());
      }
      if (assignedMailboxId !== undefined || assignmentSource !== undefined) {
        update.lastMailboxAssignmentAt = new Date();
      }
      if (Object.keys(update).length) {
        await LeadsCampaign.findByIdAndUpdate(leadId, update);
      }
    };

    const variantsMap = {};
    for (const sequence of sequencesList) {
      const variants = await SequenceVariant.find({ sequenceId: sequence?._id, isActive: true })
        .sort({ lastTimeUsed: 1 });
      variantsMap[sequence._id] = variants;
    }

    async function processLeads(leads, startStep = 1) {
      const groupResult = [];
      for (const lead of leads) {
        // if (
        //   totalAlreadySentCount + groupResult.length >=
        //   parseInt(dailyMaxLimit)
        // ) {
        //   break;
        // }

        const results = await Promise.allSettled([
          CampaignEmail.findOne(
            { campaign_id: campaign?._id, lead_id: lead?._id , fromType : {$ne : "Multichannel"} },
            { sequence_step: 1, createdAt: 1 }
          ).sort({ createdAt: -1 }),

          CampaignEmail.findOne(
            { campaign_id: campaign?._id, lead_id: lead?._id, fromType: "Account" },
            { from: 1 }
          ).sort({ createdAt: -1 }),

          // Retrieve the last LinkedIn INVITE sent to the lead
          CampaignEmail.findOne(
            { campaign_id: campaign?._id, lead_id: lead?._id, fromType: "Multichannel" },
            { from: 1, sequence_step: 1, createdAt: 1 }
          ).sort({ createdAt: -1 })
        ]);

        const campaignEmailSent = results[0]?.status === "fulfilled" ? results[0]?.value : null;
        const lastFilteredEmail = results[1]?.status === "fulfilled" ? results[1]?.value : null;
        const lastLinkedinInvite = results[2]?.status === "fulfilled" ? results[2]?.value : null;

        let assignedAccount = null;
        let assignedLinkedinAccount = null;
        let step = startStep;
        let sequenceId = null;
        let lastEmailSentOn = null;

        if (campaignEmailSent) {
          step = campaignEmailSent.sequence_step + 1;
          lastEmailSentOn = campaignEmailSent.createdAt;
          const nextSequence = sequencesList.find((seq) => seq?.step === step);

          if (!nextSequence) {
            await LeadsCampaign.findByIdAndUpdate(lead?._id, { status: LeadStatus.Completed });
            continue;
          }

          if (lastEmailSentOn) {
            const today = moment().toDate();
            const nextEmailDate = moment(lastEmailSentOn).add(nextSequence?.waitDays || 0, "days").toDate();
            // FIXED: Changed <= to < so leads can be sent ON the nextEmailDate
            // Previously, if today === nextEmailDate, the lead would be skipped
            // This caused a 1-day delay in sequence progression
            if (today < nextEmailDate) {
              await LeadsCampaign.findByIdAndUpdate(lead?._id, { nextEmailDate: nextEmailDate });
              continue;
            }
          }
          sequenceId = nextSequence?._id;
        }
        else if (lastLinkedinInvite) {
          step = lastLinkedinInvite.sequence_step + 1;
          lastEmailSentOn = lastLinkedinInvite.createdAt;

          let nextSequence = sequencesList.find((seq) => seq?.step === step);

          if (!nextSequence) {
            // No more valid sequences, mark lead as completed
            await LeadsCampaign.findByIdAndUpdate(
              lead?._id,
              { status: LeadStatus.Completed }
            );
            continue;
          }

          const variants = variantsMap[nextSequence._id] || [];
   
          if (variants && (variants?.[0]?.type === SequencesType.LINKEDIN_MESSAGE || variants?.[0]?.subject === "LINKEDIN MESSAGE") && campaign?.options?.skipStep) {
            const UsedLinkedinAccount = validLinkedinAccountsMap.get(lastLinkedinInvite?.from?.toString());
            if (UsedLinkedinAccount) {
              const isWithinLimit = await isLinkedinAccountWithinLimit(UsedLinkedinAccount, variants[0].type ? variants[0].type : variants[0].subject);
              if (!isWithinLimit) {
                await LeadsCampaign.findByIdAndUpdate(lead?._id, { errorMessage: "No LinkedIn account available (limits exceeded)" });
                console.error('\x1b[1m\x1b[31m%s\x1b[0m', 'LinkedIn account is exhausted or not within limit, skipping this lead.');
                continue;
              }
              await LeadsCampaign.updateOne(
                {
                  _id: lead?._id,
                  errorMessage: "No LinkedIn account available (limits exceeded)"
                },
                { $set: { errorMessage: null } }
              );
              assignedLinkedinAccount = UsedLinkedinAccount;
            }

            if (assignedLinkedinAccount) {

              // Get both providerId and the cached userProfile from the helper function.
              const { providerId, userProfile: cachedUserProfile } = await getLinkedinUserProviderId(lead?.linkedInUrl, assignedLinkedinAccount?.accountToUse?.account_id);

              // Reuse the userProfile if available, otherwise fetch it.
              let userProfile = cachedUserProfile;
              if (!userProfile) {
                userProfile = await linkedinService.getUserProfile({ accountId: assignedLinkedinAccount?.accountToUse?.account_id, identifier: providerId });
              }

              if (userProfile.detail) {
                await LeadsCampaign.findByIdAndUpdate(lead?._id, { errorMessage: "LinkedIn user not found" });
                continue
              }

              await LeadsCampaign.updateOne(
                {
                  _id: lead?._id,
                  errorMessage: "LinkedIn user not found"
                },
                { $set: { errorMessage: null } }
              );

              if (userProfile.object === 'UserProfile') {
                const { is_relationship } = userProfile;
                // If the user is already in connection, just return a uniqueId (invitation not needed)
                if (is_relationship){
                  const allVariants = Object.values(variantsMap).flat();
                  const currentStepIndex = sequencesList.findIndex(seq => seq?._id?.toString() === nextSequence?._id?.toString());
                  const nextEmailStep = sequencesList.find((seq, index) => 
                    index > currentStepIndex &&
                    (variantsMap[seq._id]?.some(v =>
                      ![SequencesType.LINKEDIN_CONNECT, SequencesType.LINKEDIN_MESSAGE, SequencesType.LINKEDIN_INMAIL].includes(v.type) ||
                      !["LINKEDIN INVITE", "LINKEDIN MESSAGE", "LINKEDIN INMAIL"].includes(v.subject)
                    ))
                  );
                  nextSequence = nextEmailStep || null;
                  step = nextSequence?.step
                } 
                
              }
            }
          }
          // 🔁 Keep skipping until we find a sequence without sendMessageImmediately = true
          if(variants && variants?.some(v => v.sendMessageImmediately)) {
            step++;
            nextSequence = sequencesList.find((seq) => seq?.step === step);
          }

          sequenceId = nextSequence._id;
        }
        else {
          step = startStep + (campaignEmailSent ? campaignEmailSent?.sequence_step : 0);
          const firstSequence = sequencesList.find((seq) => seq?.step === step);
          if (firstSequence) {
            sequenceId = firstSequence._id;
          }
        }

        if (step && typeof step === 'number' && step > 0) {
          const existingQueuedEmail = await QueueCampaign.findOne({
            campaign_id: campaign?._id,
            lead_id: lead?._id,
            sequence_step: step
          });

          if (existingQueuedEmail) {
            // Skip this lead - the same sequence step is already queued and waiting to be sent
            continue;
          }
        }

        const variants = variantsMap[sequenceId] || [];
        if (variants.length === 0) continue;
        const variantIndex = groupResult.length % variants.length;
        const assignedVariant = variants[variantIndex] || null;

        await SequenceVariant.findOneAndUpdate(
          { _id: assignedVariant?._id },
          { $set: { lastTimeUsed: new Date() } }
        );

        const isLinkedinVariant = assignedVariant?.type ?
          [SequencesType.LINKEDIN_CONNECT, SequencesType.LINKEDIN_MESSAGE, SequencesType.LINKEDIN_INMAIL].includes(assignedVariant?.type) :
          ["LINKEDIN INVITE", "LINKEDIN MESSAGE", "LINKEDIN INMAIL"].includes(assignedVariant?.subject);

        // ✅ **LinkedIn Account Assignment (Optimized)**
        if (isLinkedinVariant) {
    
          const linkedinUrl = lead?.linkedInUrl;
          if (!linkedinUrl) {
            recordLinkedinLifecycle({
              stage: "campaign_selection",
              action: "skipped",
              reason: "no_linkedin_url",
            });
            await LeadsCampaign.findByIdAndUpdate(lead?._id, { errorMessage: "No LinkedIn URL" });
            continue;
          }
          await LeadsCampaign.updateOne(
            {
              _id: lead?._id,
              errorMessage: "No LinkedIn URL" 
            },
            { $set: { errorMessage: null } }
          );
          let lastUsedLinkedinAccount = null;

          const isLinkedinMessageOrInmail = assignedVariant?.type
            ? [SequencesType.LINKEDIN_MESSAGE, SequencesType.LINKEDIN_INMAIL].includes(assignedVariant.type)
            : ["LINKEDIN MESSAGE", "LINKEDIN INMAIL"].includes(assignedVariant?.subject);

          // ✅ If sending a LINKEDIN MESSAGE or INMAIL, reuse the same account that sent the LINKEDIN INVITE
          if (isLinkedinMessageOrInmail && lastLinkedinInvite) {
            lastUsedLinkedinAccount = validLinkedinAccountsMap.get(lastLinkedinInvite?.from?.toString());
            if (!lastUsedLinkedinAccount) {
              recordLinkedinAccountCapacity({
                action: "blocked",
                reason: "account_removed",
              });
              await LeadsCampaign.findByIdAndUpdate(lead?._id, { errorMessage: "No LinkedIn account available (Account Removed)" });
              continue;
            }
            await LeadsCampaign.updateOne(
              {
                _id: lead?._id,
                errorMessage: "No LinkedIn account available (Account Removed)"
              },
              { $set: { errorMessage: null } }
            );
          }

          // ✅ If valid, use the same LinkedIn account for follow-up messages
          if (lastUsedLinkedinAccount) {
            const isWithinLimit = await isLinkedinAccountWithinLimit(lastUsedLinkedinAccount, assignedVariant.type ? assignedVariant.type : assignedVariant.subject);
            if (!isWithinLimit) {
              recordLinkedinAccountCapacity({
                action: "blocked",
                reason: "limits_exceeded",
              });
              await LeadsCampaign.findByIdAndUpdate(lead?._id, { errorMessage: "No LinkedIn account available (limits exceeded)" });
              console.error('\x1b[1m\x1b[31m%s\x1b[0m', 'LinkedIn account is exhausted or not within limit, skipping this lead.');
              continue;
            }
            await LeadsCampaign.updateOne(
              {
                _id: lead?._id,
                errorMessage: "No LinkedIn account available (limits exceeded)"
              },
              { $set: { errorMessage: null } }
            );
            assignedLinkedinAccount = lastUsedLinkedinAccount;
          }

          // ✅ If it's a LINKEDIN INVITE, assign the first available LinkedIn account within its daily limit
          if (!assignedLinkedinAccount && (assignedVariant?.type === SequencesType.LINKEDIN_CONNECT || assignedVariant?.subject === "LINKEDIN INVITE")) {
            for (const account of validLinkedinAccountsMap.values()) {
              const isWithinLimit = await isLinkedinAccountWithinLimit(
                account,
                assignedVariant?.type ? assignedVariant?.type : assignedVariant?.subject
              );

              if (isWithinLimit) {
                assignedLinkedinAccount = account;
                break;
              }
            }

            if (!assignedLinkedinAccount) {
              assignedLinkedinAccount = null;
            }
          }

          // ✅ If it's a LINKEDIN INMAIL, assign the first available LinkedIn account within its daily limit
          if (!assignedLinkedinAccount && (assignedVariant?.type === SequencesType.LINKEDIN_INMAIL || assignedVariant?.subject === "LINKEDIN INMAIL")) {
            for (const account of validLinkedinAccountsMap.values()) {
              const isWithinLimit = await isLinkedinAccountWithinLimit(
                account,
                assignedVariant?.type ? assignedVariant?.type : assignedVariant?.subject
              );

              if (isWithinLimit) {
                assignedLinkedinAccount = account;
                break;
              }
            }

            if (!assignedLinkedinAccount) {
              assignedLinkedinAccount = null;
            }
          }

          // ✅ If it's a LINKEDIN MESSAGE, assign the first available LinkedIn account within its daily limit
          if (!assignedLinkedinAccount && (assignedVariant?.type === SequencesType.LINKEDIN_MESSAGE || assignedVariant?.subject === "LINKEDIN MESSAGE")) {
            for (const account of validLinkedinAccountsMap.values()) {

              const isWithinLimit = await isLinkedinAccountWithinLimit(
                account,
                assignedVariant?.type ? assignedVariant?.type : assignedVariant?.subject
              );

              if (isWithinLimit) {
                assignedLinkedinAccount = account;
                break; // stop at the first match (like .find)
              }
            }

            if (!assignedLinkedinAccount) {
              assignedLinkedinAccount = null;
            }

            // mandatory to connected or send invitation
            if (assignedLinkedinAccount) {

              // Get both providerId and the cached userProfile from the helper function.
              const { providerId, userProfile: cachedUserProfile } = await getLinkedinUserProviderId(linkedinUrl, assignedLinkedinAccount?.accountToUse?.account_id);

              // Reuse the userProfile if available, otherwise fetch it.
              let userProfile = cachedUserProfile;
              if (!userProfile) {
                userProfile = await linkedinService.getUserProfile({ accountId: assignedLinkedinAccount?.accountToUse?.account_id, identifier: providerId });
              }

              if (userProfile.detail) {
                recordLinkedinLifecycle({
                  stage: "campaign_selection",
                  action: "skipped",
                  reason: "linkedin_user_not_found",
                });
                await LeadsCampaign.findByIdAndUpdate(lead?._id, { errorMessage: "LinkedIn user not found" });
                continue
              }

              await LeadsCampaign.updateOne(
                {
                  _id: lead?._id,
                  errorMessage: "LinkedIn user not found" 
                },
                { $set: { errorMessage: null } }
              );

              if (userProfile.object === 'UserProfile') {
                const { is_relationship } = userProfile;
                // If the user is already in connection, just return a uniqueId (invitation not needed)
                if (!is_relationship) continue;
              }
            }


            // assignedLinkedinAccount = await assignLinkedinAccount({
            //   validLinkedinAccountsMap,
            //   usedLinkedinAccounts,
            //   assignedVariant,
            //   linkedinUrl,
            //   lead
            // });

          }

          // ❌ If no LinkedIn account is available, skip this lead
          if (!assignedLinkedinAccount) {
            recordLinkedinAccountCapacity({
              action: "blocked",
              reason: "no_account_available",
            });
            continue;
          }

          // ✅ Track how many leads have been assigned to this account in the current cycle
          const _liAccId = assignedLinkedinAccount?.accountToUse?._id.toString();
          linkedinCycleCounts.set(_liAccId, (linkedinCycleCounts.get(_liAccId) || 0) + 1);
          recordLinkedinAccountCapacity({
            action: "reserved",
            reason: "account_selected",
          });
        }
        // ✅ **Email Account Assignment**
        else {
          if (campaignEmailSent && lastFilteredEmail) {
            const originalMailboxId = lastFilteredEmail?.from?.toString() || null;
            if (forcedMailboxId && originalMailboxId !== forcedMailboxId) {
              continue;
            }
            const accountFrom = allAccountsMap.get(originalMailboxId);
            const followupDecision = await resolveFollowupMailboxContinuationDecision({
              campaignId: campaign?._id,
              originalMailboxId,
              validAccountsMap,
              allAccountsMap,
              currentAccountRecord: accountFrom,
            });

            if (followupDecision?.action === FOLLOWUP_CONTINUITY_ACTION.CONTINUE) {
              assignedAccount = followupDecision.accountRecord;
              await recordLeadMailboxState(lead?._id, {
                assignedMailboxId: followupDecision.assignedMailboxId,
                assignmentSource: MAILBOX_ASSIGNMENT_SOURCE.FOLLOWUP_CONTINUATION,
                dispatchBlockReason: null,
                errorMessage: "",
                recoveryFields: clearCampaignLeadRecoveryFields(),
              });
              recordMailboxOwnershipDecision({
                action: "assigned",
                source: MAILBOX_ASSIGNMENT_SOURCE.FOLLOWUP_CONTINUATION,
                reason: followupDecision.ownershipReason || "previous_mailbox_reused",
                workspaceId: campaign?.workspaceId?.toString?.() || "unknown",
                campaignId: campaign?._id?.toString?.() || "unknown",
                accountId: originalMailboxId || "unknown",
              });
            }
            if (followupDecision?.action === FOLLOWUP_CONTINUITY_ACTION.DEFER &&
              followupDecision?.dispatchBlockReason === DISPATCH_BLOCK_REASON.MAILBOX_QUARANTINED) {
              const quarantine = followupDecision.quarantine || getCampaignMailboxQuarantineSnapshot(accountFrom?.accountToUse || {});
              recordCampaignMailboxQuarantineEvent({
                action: "blocked",
                source: "followup_continuation",
                reason: quarantine.quarantineReason || quarantine.quarantineFailureClass || "quarantined",
                workspaceId: campaign?.workspaceId?.toString?.() || "unknown",
                campaignId: campaign?._id?.toString?.() || "unknown",
                accountId: originalMailboxId || "unknown",
                provider: accountFrom?.accountToUse?.provider || "unknown",
                active: true,
                leadCount: 1,
                quarantinedUntil: quarantine.quarantinedUntil,
              });
              await recordLeadMailboxState(lead?._id, {
                assignedMailboxId: followupDecision.assignedMailboxId,
                assignmentSource: MAILBOX_ASSIGNMENT_SOURCE.FOLLOWUP_CONTINUATION,
                dispatchBlockReason: followupDecision.dispatchBlockReason,
                errorMessage: followupDecision.errorMessage,
                recoveryFields: followupDecision.recoveryFields,
              });
              logger.warn("[Campaign V2] Follow-up lead blocked because original mailbox is quarantined", {
                campaignId: campaign?._id?.toString?.() || null,
                leadId: lead?._id?.toString?.() || null,
                accountId: originalMailboxId || null,
                reason: quarantine.quarantineReason || quarantine.quarantineFailureClass || null,
                quarantinedUntil: quarantine.quarantinedUntil || null,
              });
              recordCampaignLeadRecoveryEvent({
                action: "deferred",
                source: "followup_continuation",
                reason:
                  followupDecision?.recoveryFields?.recoveryReasonCode ||
                  "mailbox_quarantine_active",
                recoveryState:
                  followupDecision?.recoveryFields?.recoveryState ||
                  "awaiting_mailbox_recovery",
                workspaceId: campaign?.workspaceId?.toString?.() || "unknown",
                campaignId: campaign?._id?.toString?.() || "unknown",
                leadId: lead?._id?.toString?.() || "unknown",
                accountId: originalMailboxId || "unknown",
                temporary:
                  typeof followupDecision?.recoveryFields?.recoveryTemporary === "boolean"
                    ? followupDecision.recoveryFields.recoveryTemporary
                    : true,
                recoveryEligibleAt:
                  followupDecision?.recoveryFields?.recoveryEligibleAt ||
                  quarantine.quarantinedUntil ||
                  null,
              });
              recordMailboxOwnershipDecision({
                action: "blocked",
                source: MAILBOX_ASSIGNMENT_SOURCE.FOLLOWUP_CONTINUATION,
                reason: followupDecision.ownershipReason || "mailbox_quarantined",
                workspaceId: campaign?.workspaceId?.toString?.() || "unknown",
                campaignId: campaign?._id?.toString?.() || "unknown",
                accountId: originalMailboxId || "unknown",
              });
              continue;
            }
            if (followupDecision?.action === FOLLOWUP_CONTINUITY_ACTION.DEFER &&
              followupDecision?.dispatchBlockReason === DISPATCH_BLOCK_REASON.POOL_ISOLATED) {
              const poolIsolation = followupDecision.poolIsolation || accountFrom?.poolIsolation;
              recordCampaignMailboxPoolIsolationEvent({
                action: "blocked",
                source: "followup_continuation",
                reason: poolIsolation.reason || "pool_isolated",
                workspaceId: campaign?.workspaceId?.toString?.() || "unknown",
                campaignId: campaign?._id?.toString?.() || "unknown",
                accountId: originalMailboxId || "unknown",
                provider: accountFrom?.accountToUse?.provider || "unknown",
                domain: poolIsolation.domain || "unknown",
                active: true,
                isolatedMailboxCount: poolIsolation.isolatedMailboxCount,
                totalMailboxCount: poolIsolation.totalMailboxCount,
              });
              await recordLeadMailboxState(lead?._id, {
                assignedMailboxId: followupDecision.assignedMailboxId,
                assignmentSource: MAILBOX_ASSIGNMENT_SOURCE.FOLLOWUP_CONTINUATION,
                dispatchBlockReason: followupDecision.dispatchBlockReason,
                errorMessage: followupDecision.errorMessage,
                recoveryFields: followupDecision.recoveryFields,
              });
              logger.warn("[Campaign V2] Follow-up lead blocked because original mailbox pool is isolated", {
                campaignId: campaign?._id?.toString?.() || null,
                leadId: lead?._id?.toString?.() || null,
                accountId: originalMailboxId || null,
                provider: accountFrom?.accountToUse?.provider || null,
                domain: poolIsolation.domain || null,
                reason: poolIsolation.reason || null,
                isolatedMailboxCount: poolIsolation.isolatedMailboxCount,
                totalMailboxCount: poolIsolation.totalMailboxCount,
              });
              recordCampaignLeadRecoveryEvent({
                action: "deferred",
                source: "followup_continuation",
                reason:
                  followupDecision?.recoveryFields?.recoveryReasonCode ||
                  "mailbox_pool_isolated",
                recoveryState:
                  followupDecision?.recoveryFields?.recoveryState ||
                  "awaiting_pool_recovery",
                workspaceId: campaign?.workspaceId?.toString?.() || "unknown",
                campaignId: campaign?._id?.toString?.() || "unknown",
                leadId: lead?._id?.toString?.() || "unknown",
                accountId: originalMailboxId || "unknown",
                temporary:
                  typeof followupDecision?.recoveryFields?.recoveryTemporary === "boolean"
                    ? followupDecision.recoveryFields.recoveryTemporary
                    : true,
                recoveryEligibleAt:
                  followupDecision?.recoveryFields?.recoveryEligibleAt ||
                  poolIsolation.earliestBlockedUntil ||
                  null,
              });
              recordMailboxOwnershipDecision({
                action: "blocked",
                source: MAILBOX_ASSIGNMENT_SOURCE.FOLLOWUP_CONTINUATION,
                reason: followupDecision.ownershipReason || "mailbox_pool_isolated",
                workspaceId: campaign?.workspaceId?.toString?.() || "unknown",
                campaignId: campaign?._id?.toString?.() || "unknown",
                accountId: originalMailboxId || "unknown",
              });
              continue;
            }
            if (followupDecision?.action === FOLLOWUP_CONTINUITY_ACTION.DEFER) {
              await recordLeadMailboxState(lead?._id, {
                assignedMailboxId: followupDecision.assignedMailboxId,
                assignmentSource: MAILBOX_ASSIGNMENT_SOURCE.FOLLOWUP_CONTINUATION,
                dispatchBlockReason: followupDecision.dispatchBlockReason,
                errorMessage: followupDecision.errorMessage,
                recoveryFields: followupDecision.recoveryFields,
              });
              logger.warn("[Campaign V2] Follow-up lead deferred because original mailbox is temporarily unavailable", {
                campaignId: campaign?._id?.toString?.() || null,
                leadId: lead?._id?.toString?.() || null,
                accountId: originalMailboxId || null,
                reason: followupDecision.ownershipReason || null,
              });
              recordCampaignLeadRecoveryEvent({
                action: "deferred",
                source: "followup_continuation",
                reason:
                  followupDecision?.recoveryFields?.recoveryReasonCode ||
                  "mailbox_followup_continuity_blocked",
                recoveryState:
                  followupDecision?.recoveryFields?.recoveryState ||
                  "awaiting_mailbox_recovery",
                workspaceId: campaign?.workspaceId?.toString?.() || "unknown",
                campaignId: campaign?._id?.toString?.() || "unknown",
                leadId: lead?._id?.toString?.() || "unknown",
                accountId: originalMailboxId || "unknown",
                temporary:
                  typeof followupDecision?.recoveryFields?.recoveryTemporary === "boolean"
                    ? followupDecision.recoveryFields.recoveryTemporary
                    : true,
                recoveryEligibleAt:
                  followupDecision?.recoveryFields?.recoveryEligibleAt || null,
              });
              recordMailboxOwnershipDecision({
                action: "blocked",
                source: MAILBOX_ASSIGNMENT_SOURCE.FOLLOWUP_CONTINUATION,
                reason: followupDecision.ownershipReason || "followup_mailbox_temporarily_unavailable",
                workspaceId: campaign?.workspaceId?.toString?.() || "unknown",
                campaignId: campaign?._id?.toString?.() || "unknown",
                accountId: originalMailboxId || "unknown",
              });
              continue;
            }
            if (followupDecision?.action !== FOLLOWUP_CONTINUITY_ACTION.CONTINUE) {
              await recordLeadMailboxState(lead?._id, {
                assignedMailboxId: followupDecision?.assignedMailboxId || accountFrom?.accountToUse?._id || accountFrom?._id || originalMailboxId,
                assignmentSource: MAILBOX_ASSIGNMENT_SOURCE.FOLLOWUP_CONTINUATION,
                dispatchBlockReason: DISPATCH_BLOCK_REASON.MAILBOX_REMOVED,
                errorMessage: followupDecision?.errorMessage || (accountFrom
                  ? "Original mailbox is no longer available in this campaign"
                  : "Account Removed"),
                recoveryFields: followupDecision?.recoveryFields || buildCampaignLeadRecoveryFields({
                  dispatchBlockReason: DISPATCH_BLOCK_REASON.MAILBOX_REMOVED,
                }),
              });
              recordCampaignLeadRecoveryEvent({
                action: "manual_attention",
                source: "followup_continuation",
                reason:
                  followupDecision?.recoveryFields?.recoveryReasonCode ||
                  DISPATCH_BLOCK_REASON.MAILBOX_REMOVED,
                recoveryState:
                  followupDecision?.recoveryFields?.recoveryState ||
                  "manual_attention",
                workspaceId: campaign?.workspaceId?.toString?.() || "unknown",
                campaignId: campaign?._id?.toString?.() || "unknown",
                leadId: lead?._id?.toString?.() || "unknown",
                accountId: originalMailboxId || "unknown",
                temporary:
                  typeof followupDecision?.recoveryFields?.recoveryTemporary === "boolean"
                    ? followupDecision.recoveryFields.recoveryTemporary
                    : false,
                recoveryEligibleAt:
                  followupDecision?.recoveryFields?.recoveryEligibleAt || null,
              });
              recordMailboxOwnershipDecision({
                action: "blocked",
                source: MAILBOX_ASSIGNMENT_SOURCE.FOLLOWUP_CONTINUATION,
                reason: followupDecision?.ownershipReason || (accountFrom ? "mailbox_removed_from_campaign" : "mailbox_removed_from_platform"),
                workspaceId: campaign?.workspaceId?.toString?.() || "unknown",
                campaignId: campaign?._id?.toString?.() || "unknown",
                accountId: originalMailboxId || "unknown",
              });
              continue;
            }
          } else {
            assignedAccount = pickBestFreshAccount({
              accounts: validAccounts,
              forcedMailboxId,
              inflightCounts,
              acceptedDispatchesByAccount,
            });
            if (!assignedAccount) continue;
            const freshMailboxId = assignedAccount?.accountToUse?._id;
            const freshMailboxKey = freshMailboxId?.toString?.() || null;
            if (freshMailboxKey) {
              acceptedDispatchesByAccount.set(
                freshMailboxKey,
                Number(acceptedDispatchesByAccount.get(freshMailboxKey) || 0) + 1
              );
            }
            await recordLeadMailboxState(lead?._id, {
              assignedMailboxId: freshMailboxId,
              assignmentSource: MAILBOX_ASSIGNMENT_SOURCE.INITIAL_SEND,
              dispatchBlockReason: null,
              errorMessage: "",
              recoveryFields: clearCampaignLeadRecoveryFields(),
            });
            recordMailboxOwnershipDecision({
              action: "assigned",
              source: MAILBOX_ASSIGNMENT_SOURCE.INITIAL_SEND,
              reason: "capacity_aware_selected",
              workspaceId: campaign?.workspaceId?.toString?.() || "unknown",
              campaignId: campaign?._id?.toString?.() || "unknown",
              accountId: freshMailboxId?.toString?.() || "unknown",
            });
          }
        }

        groupResult.push({
          ...lead,
          sequenceStep: step,
          sequenceId: sequenceId,
          variant: assignedVariant,
          accountToUse: assignedLinkedinAccount?.accountToUse || assignedAccount?.accountToUse,
        });
      }
      return groupResult;
    }

    // async function assignLinkedinAccount({
    //   validLinkedinAccountsMap,
    //   usedLinkedinAccounts,
    //   assignedVariant,
    //   linkedinUrl,
    //   lead
    // }) {
    //   let assignedLinkedinAccount = null;
    //   const stepType =
    //     assignedVariant?.type || assignedVariant?.subject || "";

    //   // Only process supported LinkedIn step types
    //   const supportedTypes = [
    //     SequencesType.LINKEDIN_CONNECT,
    //     SequencesType.LINKEDIN_INMAIL,
    //     SequencesType.LINKEDIN_MESSAGE,
    //     "LINKEDIN INVITE",
    //     "LINKEDIN INMAIL",
    //     "LINKEDIN MESSAGE",
    //   ];
    //   if (!supportedTypes.includes(stepType)) return null;

    //   // 🔍 Find first available LinkedIn account within usage limit
    //   for (const account of validLinkedinAccountsMap.values()) {
    //     const accountId = account?.accountToUse?._id?.toString();
    //     if (usedLinkedinAccounts.has(accountId)) continue;

    //     const isWithinLimit = await isLinkedinAccountWithinLimit(account, stepType);
    //     if (isWithinLimit) {
    //       assignedLinkedinAccount = account;
    //       break;
    //     }
    //     console.log("🚀 ~ assignLinkedinAccount ~ isWithinLimit:", isWithinLimit)
    //   }

    //   if (!assignedLinkedinAccount) return null;

    //   // ✅ Special handling only for LINKEDIN MESSAGE steps
    //   const isMessageStep =
    //     stepType === SequencesType.LINKEDIN_MESSAGE ||
    //     stepType === "LINKEDIN MESSAGE";

    //   if (isMessageStep) {
    //     const { providerId, userProfile: cachedUserProfile } =
    //       await getLinkedinUserProviderId(
    //         linkedinUrl,
    //         assignedLinkedinAccount?.accountToUse?._id
    //       );

    //     let userProfile = cachedUserProfile;
    //     if (!userProfile) {
    //       userProfile = await linkedinService.getUserProfile({
    //         accountId: assignedLinkedinAccount?.accountToUse?.account_id,
    //         identifier: providerId,
    //       });
    //     }

    //     // ❌ User not found
    //     if (userProfile.detail) {
    //       await LeadsCampaign.findByIdAndUpdate(lead?._id, {
    //         errorMessage: "LinkedIn user not found",
    //       });
    //       return null;
    //     }

    //     // ✅ Clear error if valid user
    //     await LeadsCampaign.updateOne(
    //       { _id: lead?._id, errorMessage: "LinkedIn user not found" },
    //       { $set: { errorMessage: null } }
    //     );

    //     console.log("🚀 ~ assignLinkedinAccount ~ !userProfile.is_relationship:", !userProfile.is_relationship)
    //     // 🔗 Skip if already connected
    //     if (userProfile.object === "UserProfile" && !userProfile.is_relationship) {
    //       return null;
    //     }
    //   }

    //   return assignedLinkedinAccount;
    // }

    const processedContactedLeads = await processLeads(contactedLeads);
    const processedNotContactedLeads = await processLeads(notContactedLeads);

    if (!prioritizeLeads) {
      return [...processedNotContactedLeads, ...processedContactedLeads];
    }

    if (!processedContactedLeads.length || !processedNotContactedLeads.length) {
      return [...processedContactedLeads, ...processedNotContactedLeads];
    }

    const mergedLeads = [];
    let contactedIndex = 0;
    let notContactedIndex = 0;

    // Keep follow-ups ahead overall, but ensure untouched leads cannot be
    // permanently starved when a large contacted cohort is overdue.
    while (
      contactedIndex < processedContactedLeads.length ||
      notContactedIndex < processedNotContactedLeads.length
    ) {
      let burstCount = 0;
      while (
        contactedIndex < processedContactedLeads.length &&
        burstCount < contactedBurst
      ) {
        mergedLeads.push(processedContactedLeads[contactedIndex]);
        contactedIndex += 1;
        burstCount += 1;
      }

      if (notContactedIndex < processedNotContactedLeads.length) {
        mergedLeads.push(processedNotContactedLeads[notContactedIndex]);
        notContactedIndex += 1;
      }

      if (
        contactedIndex >= processedContactedLeads.length &&
        notContactedIndex < processedNotContactedLeads.length
      ) {
        mergedLeads.push(...processedNotContactedLeads.slice(notContactedIndex));
        break;
      }
    }

    return mergedLeads;

  } catch (error) {
    throw error;
  }
}

async function resolveInterestedLabelIdForWorkspace(workspaceId) {
  const interestedLabel = await CampaignEmailLabel.findOne({
    name: { $regex: /^\s*Interested\s*$/i },
    $or: workspaceId
      ? [{ workspaceId }, { workspaceId: { $exists: false } }, { workspaceId: null }]
      : [{ workspaceId: { $exists: false } }, { workspaceId: null }],
  })
    .select("_id")
    .lean();

  return interestedLabel?._id || null;
}

function buildCampaignScheduleWindow({ campaign, scheduleList, currentDate, endDate }) {
  const scheduleTimezone = scheduleList?.timezone?.split(" ")[0] || "UTC";
  const nowInScheduleTimezone = moment.tz(currentDate, scheduleTimezone).startOf("day");
  const startDateInScheduleTimezone = campaign?.startDate
    ? moment.tz(campaign.startDate, scheduleTimezone).startOf("day")
    : null;
  const baseDate = startDateInScheduleTimezone?.isAfter(nowInScheduleTimezone)
    ? startDateInScheduleTimezone.clone()
    : nowInScheduleTimezone.clone();

  const endDateInScheduleTimezone = endDate
    ? moment.tz(endDate, scheduleTimezone).endOf("day")
    : null;
  const daysDifference = endDateInScheduleTimezone
    ? Math.min(7, Math.max(0, endDateInScheduleTimezone.diff(baseDate, "days") + 1))
    : 7;

  return {
    scheduleTimezone,
    baseDate,
    daysDifference,
  };
}

function getAccountDailyLimit(account = {}) {
  return Number(account?.accountToUse?.campaign?.dailyLimit || account?.campaign?.dailyLimit || 0);
}

function getAccountBaselineSentCount(account = {}) {
  return Number(account?.accountToUse?.emailSentCount || account?.emailSentCount || 0);
}

function getDispatchSelectionScore({
  account,
  inflightCounts = {},
  acceptedDispatchesByAccount = new Map(),
} = {}) {
  const accountId = account?.accountToUse?._id?.toString?.() || account?._id?.toString?.() || null;
  if (!accountId) return Number.POSITIVE_INFINITY;

  const inflightMax = Math.max(1, Number(getAccountInflightMax?.() || 1));
  const inflightActive = Number(inflightCounts?.[accountId] || 0);
  const acceptedThisTick = Number(acceptedDispatchesByAccount?.get?.(accountId) || 0);
  const dailyLimit = getAccountDailyLimit(account);
  const baselineSentCount = getAccountBaselineSentCount(account);
  const projectedDailyUsage = baselineSentCount + acceptedThisTick;
  const dailyPressure =
    dailyLimit > 0 ? projectedDailyUsage / dailyLimit : Number.POSITIVE_INFINITY;

  return inflightActive * 100 + acceptedThisTick * 10 + dailyPressure;
}

function pickBestFreshAccount({
  accounts = [],
  forcedMailboxId = null,
  inflightCounts = {},
  acceptedDispatchesByAccount = new Map(),
} = {}) {
  const candidates = (Array.isArray(accounts) ? accounts : []).filter((candidate) => {
    const candidateId = candidate?.accountToUse?._id?.toString?.();
    if (!candidateId) return false;
    if (forcedMailboxId && candidateId !== forcedMailboxId) return false;
    return true;
  });

  if (!candidates.length) return null;

  const inflightMax = Math.max(1, Number(getAccountInflightMax?.() || 1));
  const availableCandidates = candidates.filter((candidate) => {
    const candidateId = candidate?.accountToUse?._id?.toString?.();
    return Number(inflightCounts?.[candidateId] || 0) < inflightMax;
  });
  const pool = availableCandidates.length ? availableCandidates : candidates;

  return [...pool].sort((left, right) => {
    const scoreDifference =
      getDispatchSelectionScore({
        account: left,
        inflightCounts,
        acceptedDispatchesByAccount,
      }) -
      getDispatchSelectionScore({
        account: right,
        inflightCounts,
        acceptedDispatchesByAccount,
      });
    if (scoreDifference !== 0) return scoreDifference;
    return String(left?.accountToUse?._id || "").localeCompare(
      String(right?.accountToUse?._id || "")
    );
  })[0];
}

const isValidEmail = (email) => {
  const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
  return emailRegex.test(email);
};

function hasLinkedinSubject(campaign) {
  const targetType = [SequencesType.LINKEDIN_CONNECT, SequencesType.LINKEDIN_MESSAGE, SequencesType.LINKEDIN_INMAIL];
  const targetSubjects = ["LINKEDIN INVITE", "LINKEDIN MESSAGE", "LINKEDIN INMAIL"];
  return campaign.sequences.some(sequence =>
    sequence.variants.some(variant =>
      variant.type ? targetType.includes(variant.type) :
        targetSubjects.includes(variant.subject)
    )
  );
}

function hasAllLinkedinSequenceSteps(campaign) {
  return campaign.sequences.every(sequence =>
    sequence.variants.every(variant =>
      variant.type ? [SequencesType.LINKEDIN_CONNECT, SequencesType.LINKEDIN_MESSAGE, SequencesType.LINKEDIN_INMAIL].includes(variant.type) :
        ["LINKEDIN INVITE", "LINKEDIN MESSAGE", "LINKEDIN INMAIL"].includes(variant.subject)
    )
  );
}

export async function processMailboxDispatchJob(payload = {}) {
  const campaignId = payload?.campaignId;
  const mailboxId = payload?.mailboxId;
  const leadIds = Array.isArray(payload?.leadIds) ? payload.leadIds : [];
  const freshLeadIds = Array.isArray(payload?.freshLeadIds) ? payload.freshLeadIds.filter(Boolean) : [];
  const followupLeadIds = Array.isArray(payload?.followupLeadIds)
    ? payload.followupLeadIds.filter(Boolean)
    : [];
  const startedAt = Date.now();
  const leaseEnabled = isMailboxDispatchLeaseEnabled();
  let leaseToken = null;
  let leaseAcquired = false;
  let stopLeaseRenewLoop = null;

  const startLeaseRenewLoop = () => {
    const renewEveryMs = getMailboxDispatchLeaseRenewIntervalMs();
    const timer = setInterval(async () => {
      const renew = await renewMailboxDispatchLease({ campaignId, mailboxId }, leaseToken);
      if (renew?.renewed) return;
      logger.warn("[MailboxDispatch] Lease renew failed", {
        campaignId: campaignId?.toString?.() || String(campaignId || ""),
        mailboxId: mailboxId?.toString?.() || String(mailboxId || ""),
        leadCount: leadIds.length,
        reason: renew?.reason || "renew_failed",
      });
    }, renewEveryMs);
    if (typeof timer.unref === "function") timer.unref();
    return () => clearInterval(timer);
  };

  if (!campaignId || !mailboxId || leadIds.length === 0) {
    return {
      skipped: true,
      reason: "invalid_mailbox_dispatch_payload",
    };
  }

  const campaign = await Campaign.findById(campaignId);
  if (!campaign) {
    return {
      skipped: true,
      reason: "campaign_not_found",
    };
  }

  try {
    const containment = await getCampaignMailboxContainmentState(mailboxId);
    if (containment?.blocked) {
      const releaseReason =
        containment.reasonCode === "mailbox_pool_isolated"
          ? CAMPAIGN_LEAD_OWNERSHIP_RELEASE_REASON.MAILBOX_POOL_ISOLATED
          : CAMPAIGN_LEAD_OWNERSHIP_RELEASE_REASON.MAILBOX_QUARANTINED;
      let releasedFreshLeadCount = 0;

      const releaseCandidateLeadIds = freshLeadIds.length > 0 ? freshLeadIds : leadIds;
      if (releaseCandidateLeadIds.length > 0) {
        const releaseResult = await releaseFreshLeadsFromMailboxOwnership({
          campaignId: campaign?._id,
          mailboxId,
          leadIds: releaseCandidateLeadIds,
          reason: releaseReason,
        });
        releasedFreshLeadCount = Number(releaseResult?.modifiedCount || 0);

        if (releasedFreshLeadCount > 0) {
          logger.warn("[MailboxDispatch] Released fresh leads from blocked mailbox ownership", {
            campaignId: campaignId?.toString?.() || String(campaignId || ""),
            mailboxId: mailboxId?.toString?.() || String(mailboxId || ""),
            releasedFreshLeadCount,
            reasonCode: containment.reasonCode,
          });
          recordCampaignLeadRecoveryEvent({
            action: "released",
            source: "mailbox_dispatch_containment",
            reason:
              containment.reasonCode === "mailbox_pool_isolated"
                ? "mailbox_pool_isolated"
                : "mailbox_quarantine_active",
            recoveryState:
              containment.reasonCode === "mailbox_pool_isolated"
                ? "awaiting_pool_recovery"
                : "awaiting_mailbox_recovery",
            workspaceId: campaign?.workspaceId?.toString?.() || "unknown",
            campaignId: campaignId?.toString?.() || String(campaignId || ""),
            leadId: "multiple",
            accountId: mailboxId?.toString?.() || String(mailboxId || ""),
            temporary: true,
            recoveryEligibleAt: containment.blockedUntil || null,
          });
          recordMailboxOwnershipDecision({
            action: "released",
            source: MAILBOX_ASSIGNMENT_SOURCE.INITIAL_SEND,
            reason: releaseReason,
            workspaceId: campaign?.workspaceId?.toString?.() || "unknown",
            campaignId: campaignId?.toString?.() || String(campaignId || ""),
            accountId: mailboxId?.toString?.() || String(mailboxId || ""),
          });
        }
      }

      const leadUpdate = {
        dispatchBlockReason:
          containment.reasonCode === "mailbox_pool_isolated"
            ? DISPATCH_BLOCK_REASON.POOL_ISOLATED
            : DISPATCH_BLOCK_REASON.MAILBOX_QUARANTINED,
        errorMessage:
          containment.reasonCode === "mailbox_pool_isolated"
            ? containment.reason
              ? `Mailbox dispatch deferred because mailbox pool is isolated (${containment.reason})`
              : "Mailbox dispatch deferred because mailbox pool is isolated"
            : containment.reason
              ? `Mailbox dispatch deferred because mailbox is quarantined (${containment.reason})`
              : "Mailbox dispatch deferred because mailbox is quarantined",
        ...buildCampaignLeadRecoveryFields({
          reasonCode: containment.reasonCode,
          retryAfterMs: containment.retryAfterMs,
          blockedUntil: containment.blockedUntil,
        }),
      };
      if (Number(containment.retryAfterMs || 0) > 0) {
        leadUpdate.nextEmailDate = new Date(Date.now() + containment.retryAfterMs);
      }
      const blockedLeadIds = followupLeadIds.length > 0 ? followupLeadIds : leadIds;
      if (blockedLeadIds.length > 0) {
        await LeadsCampaign.updateMany(
          {
            _id: { $in: blockedLeadIds },
            campaign: campaign?._id,
            assignedMailboxId: mailboxId,
          },
          { $set: leadUpdate }
        );
      }
      recordMailboxDispatchLifecycle({
        action: "skipped",
        reason: containment.reasonCode,
        workspaceId: campaign?.workspaceId?.toString?.() || "unknown",
        campaignId: campaignId?.toString?.() || String(campaignId || ""),
        mailboxId: mailboxId?.toString?.() || String(mailboxId || ""),
        provider: payload?.provider || containment?.account?.provider || "unknown",
        leadCount: leadIds.length,
        durationMs: Date.now() - startedAt,
      });
      logger.warn("[MailboxDispatch] Skipped due to mailbox containment", {
        campaignId: campaignId?.toString?.() || String(campaignId || ""),
        mailboxId: mailboxId?.toString?.() || String(mailboxId || ""),
        leadCount: leadIds.length,
        reasonCode: containment.reasonCode,
        reason: containment.reason || null,
        blockedUntil: containment.blockedUntil || null,
        releasedFreshLeadCount,
        blockedFollowupLeadCount: blockedLeadIds.length,
      });
      return {
        skipped: true,
        reason: containment.reasonCode,
        releasedFreshLeadCount,
        blockedFollowupLeadCount: blockedLeadIds.length,
      };
    }

    const workspaceCompetitionIndex = await buildWorkspaceAccountCompetitionIndex({
      [campaign?.workspaceId?.toString?.() || "unknown"]: await Campaign.find(
        {
          workspaceId: campaign?.workspaceId,
          isLaunched: true,
          status: CampaignStatus.Active,
        },
        {
          _id: 1,
          options: 1,
        }
      ).lean(),
    });

    if (leaseEnabled) {
      leaseToken = createMailboxDispatchLeaseToken();
      const lease = await acquireMailboxDispatchLease({ campaignId, mailboxId, leaseToken });
      if (!lease?.acquired) {
        recordMailboxDispatchLifecycle({
          action: "skipped",
          reason: "mailbox_dispatch_lease_busy",
          workspaceId: campaign?.workspaceId?.toString?.() || "unknown",
          campaignId: campaignId?.toString?.() || String(campaignId || ""),
          mailboxId: mailboxId?.toString?.() || String(mailboxId || ""),
          provider: payload?.provider || "unknown",
          leadCount: leadIds.length,
          durationMs: Date.now() - startedAt,
        });
        logger.warn("[MailboxDispatch] Skipped due to active mailbox lease", {
          campaignId: campaignId?.toString?.() || String(campaignId || ""),
          mailboxId: mailboxId?.toString?.() || String(mailboxId || ""),
          leadCount: leadIds.length,
          lockTtlMs: lease?.ttlMs ?? null,
          owner: lease?.owner || null,
        });
        return {
          skipped: true,
          reason: "mailbox_dispatch_lease_busy",
          lockTtlMs: lease?.ttlMs ?? null,
        };
      }
      leaseAcquired = true;
      stopLeaseRenewLoop = startLeaseRenewLoop();
    }

    recordMailboxDispatchLifecycle({
      action: "started",
      reason: "lease_acquired",
      workspaceId: campaign?.workspaceId?.toString?.() || "unknown",
      campaignId: campaignId?.toString?.() || String(campaignId || ""),
      mailboxId: mailboxId?.toString?.() || String(mailboxId || ""),
      provider: payload?.provider || "unknown",
      leadCount: leadIds.length,
    });
    logger.info("[MailboxDispatch] Started", {
      campaignId: campaignId?.toString?.() || String(campaignId || ""),
      mailboxId: mailboxId?.toString?.() || String(mailboxId || ""),
      leadCount: leadIds.length,
      leaseEnabled,
      leaseAcquired,
    });

    const result = await processCampaignMail(campaign, true, [], {
      mailboxExecution: true,
      forcedMailboxId: mailboxId,
      specificLeadIds: leadIds,
      workspaceAccountCompetitionIndex:
        workspaceCompetitionIndex?.[campaign?.workspaceId?.toString?.() || "unknown"] || {},
    });

    const madeNoProgress =
      Number(result?.queuedEmails || 0) === 0 &&
      Number(result?.dispatchAccepted || 0) === 0 &&
      Number(result?.emailsProcessed || 0) === 0;

    if (madeNoProgress && leadIds.length) {
      const releaseResult = await releaseFreshLeadsFromMailboxOwnership({
        campaignId: campaign?._id,
        mailboxId,
        leadIds: freshLeadIds.length > 0 ? freshLeadIds : leadIds,
        reason: CAMPAIGN_LEAD_OWNERSHIP_RELEASE_REASON.ZERO_PROGRESS,
      });

      if (releaseResult?.modifiedCount > 0) {
        logger.warn("[MailboxDispatch] Released stuck first-step mailbox assignments after zero-progress run", {
          campaignId: campaignId?.toString?.() || String(campaignId || ""),
          mailboxId: mailboxId?.toString?.() || String(mailboxId || ""),
          releasedLeadCount: releaseResult.modifiedCount,
          leadCount: leadIds.length,
        });
        recordCampaignLeadRecoveryEvent({
          action: "released",
          source: "mailbox_dispatch_zero_progress",
          reason: "zero_progress_mailbox_execution",
          recoveryState: "deferred_retry",
          workspaceId: campaign?.workspaceId?.toString?.() || "unknown",
          campaignId: campaignId?.toString?.() || String(campaignId || ""),
          leadId: "multiple",
          accountId: mailboxId?.toString?.() || String(mailboxId || ""),
          temporary: true,
          recoveryEligibleAt: null,
        });
      }
    }

    recordMailboxDispatchLifecycle({
      action: "completed",
      reason: result?.skipReason || "completed",
      workspaceId: campaign?.workspaceId?.toString?.() || "unknown",
      campaignId: campaignId?.toString?.() || String(campaignId || ""),
      mailboxId: mailboxId?.toString?.() || String(mailboxId || ""),
      provider: payload?.provider || "unknown",
      leadCount: leadIds.length,
      queuedEmails: Number(result?.queuedEmails || 0),
      emailsProcessed: Number(result?.emailsProcessed || 0),
      dispatchAccepted: Number(result?.dispatchAccepted || 0),
      durationMs: Date.now() - startedAt,
    });
    logger.info("[MailboxDispatch] Completed", {
      campaignId: campaignId?.toString?.() || String(campaignId || ""),
      mailboxId: mailboxId?.toString?.() || String(mailboxId || ""),
      leadCount: leadIds.length,
      queuedEmails: Number(result?.queuedEmails || 0),
      emailsProcessed: Number(result?.emailsProcessed || 0),
      dispatchAccepted: Number(result?.dispatchAccepted || 0),
      skipReason: result?.skipReason || null,
      durationMs: Date.now() - startedAt,
    });

    return result;
  } finally {
    if (typeof stopLeaseRenewLoop === "function") {
      stopLeaseRenewLoop();
    }
    if (leaseEnabled && leaseAcquired && leaseToken) {
      const released = await releaseMailboxDispatchLease({ campaignId, mailboxId }, leaseToken);
      if (!released) {
        logger.warn("[MailboxDispatch] Lease release failed", {
          campaignId: campaignId?.toString?.() || String(campaignId || ""),
          mailboxId: mailboxId?.toString?.() || String(mailboxId || ""),
          leadCount: leadIds.length,
        });
      }
    }
  }
}

async function getLeadsList(campaign, prioritizeLeads, specificLeadIds = null) {
  const normalizedLeadIds = Array.isArray(specificLeadIds)
    ? specificLeadIds
      .filter(Boolean)
      .map((leadId) => {
        if (leadId instanceof mongoose.Types.ObjectId) {
          return leadId;
        }
        return mongoose.Types.ObjectId.isValid(leadId)
          ? new mongoose.Types.ObjectId(leadId)
          : null;
      })
      .filter(Boolean)
    : [];
  const leadIdFilter = normalizedLeadIds.length
    ? { _id: { $in: normalizedLeadIds } }
    : {};
  const conatactedLeadsFilter = {
    ...leadIdFilter,
    campaign: campaign?._id,
    status: { $in: [LeadStatus.Contacted] },
    dispatchBlockReason: { $ne: DISPATCH_BLOCK_REASON.MAILBOX_REMOVED },
    recoveryState: null,
    $and: [
      { $or: [{ isRead: { $in: [true, false] } },{ isRead: { $exists: false } }] },
      {
        $or: [
          { nextEmailDate: { $lte: new Date() } },
          { nextEmailDate: { $exists: false } },
          { nextEmailDate: null },
        ],
      },
    ],
  };

  const notContactedLeadsFilter = {
    ...leadIdFilter,
    campaign: campaign?._id,
    status: { $in: [LeadStatus.NotContacted] },
    dispatchBlockReason: { $ne: DISPATCH_BLOCK_REASON.MAILBOX_REMOVED },
    recoveryState: null,
    $and: [
      { $or: [{ isRead: { $in: [true, false] } }, { isRead: { $exists: false } }] },
      {
        $or: [
          { nextEmailDate: { $lte: new Date() } },
          { nextEmailDate: { $exists: false } },
          { nextEmailDate: null },
        ],
      },
    ],
  };

  const isSpecificLeadExecution = normalizedLeadIds.length > 0;
  const configuredDispatchBudget = Number.parseInt(
    process.env.V2_ACCOUNT_DISPATCH_BUDGET_PER_TICK || "",
    10
  );
  const perMailboxFreshSamplingBudget =
    Number.isInteger(configuredDispatchBudget) && configuredDispatchBudget > 0
      ? configuredDispatchBudget
      : 25;
  let totalSamplingSize = Math.max(
    Number(campaign?.options?.emailAccounts?.length || 0) * perMailboxFreshSamplingBudget,
    perMailboxFreshSamplingBudget
  );
  const campaignSequenceSteps = await getSequenceStepsByCampaign(campaign?._id);
  if (hasLinkedinSubject({ sequences: campaignSequenceSteps })) {
    totalSamplingSize += campaign?.options?.linkedinAccounts.length;
  }
  const [contactedLeads, notContactedLeads] = await Promise.all(
    isSpecificLeadExecution
      ? [
        LeadsCampaign.find(conatactedLeadsFilter).lean(),
        LeadsCampaign.find(notContactedLeadsFilter).lean(),
      ]
      : [
        LeadsCampaign.aggregate([
          { $match: conatactedLeadsFilter },
          { $sample: { size: totalSamplingSize * 4 } },
        ]),
        LeadsCampaign.aggregate([
          { $match: notContactedLeadsFilter },
          { $sample: { size: totalSamplingSize } },
        ]),
      ]
  );

  const leadsList = prioritizeLeads
    ? [...contactedLeads, ...notContactedLeads]
    : [...notContactedLeads, ...contactedLeads];

  const emailList = leadsList.map((doc) => doc.email)
  const blocklist = await warmupService.getBlockedEmails(
    campaign?.workspaceId,
    emailList,
  );

  const blocklistEmails = new Set(blocklist);

  const filteredLeadsList = leadsList.filter(
    (lead) => !blocklistEmails.has(lead?.email)
  );

  return filteredLeadsList;
}

export async function processSequenceVariants() {
  try {
    const campaigns = await Campaign.find(
      {
        status: CampaignStatus.Active,
        'options.winningMetric': { $exists: true, $ne: '' },
      },
      { _id: 1, options: 1 }
    );
    const campaignIds = campaigns.map(c => c?._id);
    const sequences = await CampaignSequence.find({ campaign: { $in: campaignIds } });
    const emailsBySequence = await CampaignEmail.aggregate([
      { $match: { sequence_id: { $in: sequences.map(s => s?._id) } } },
      { $group: { _id: "$sequence_id", count: { $sum: 1 } } }
    ]);

    for (const campaign of campaigns) {
      const leadCount = await LeadsCampaign.countDocuments({ campaign: campaign?._id });
      const campaignSequences = sequences.filter(seq => seq?.campaign.toString() === campaign?._id.toString());

      for (const sequence of campaignSequences) {
        const emailCount = emailsBySequence.find(e => e?._id.toString() === sequence?._id.toString())?.count || 0;

        if (emailCount >= Math.ceil(leadCount * 0.3)) {
          const winningMetric = campaign?.options?.winningMetric;

          const variants = await SequenceVariant.find({ sequenceId: sequence?._id, isActive: true });
          if (variants.length <= 1) continue;

          const variantIds = variants.map(v => v?._id);
          const variantMetrics = await CampaignActivity.aggregate([
            { $match: { type: winningMetric, variant_id: { $in: variantIds } } },
            { $group: { _id: "$variant_id", count: { $sum: 1 } } }
          ]);
          if (!variantMetrics.length) continue;

          const maxCount = Math.max(...variantMetrics.map((v) => v?.count));
          const highestCountVariantIds = variantMetrics
            .filter((v) => v.count === maxCount)
            .map((v) => v._id);

          await SequenceVariant.updateMany(
            { sequenceId: sequence?._id },
            { isActive: false }
          );

          if (highestCountVariantIds.length) {
            await SequenceVariant.updateMany(
              { _id: { $in: highestCountVariantIds } },
              { isActive: true }
            );
          }
        }
      }
    }
  } catch (error) {
    console.error("Error processing campaigns:", error);
    throw error;
  }
}

const updateLeadStatus = async (
  leadId,
  status,
  isRead
) => {
  try {
    const updatedLead = await leadsService.updateLead(leadId, {
      status,
      isRead,
    });
    return updatedLead;
  } catch (error) {
    throw error;
  }
};

async function createLinkedinStat(data,isSkipped = false) {
  try {
    if (!data) return;

    const { eventId, accountId, leadData: queueCampaign } = data;

    let activityType = queueCampaign.sequence_type ? utils.getActivityByType(queueCampaign?.sequence_type) : utils.getActivityBySubject(queueCampaign?.subject);

    const campaignEmail = await CampaignEmail.create({
      unique_id: queueCampaign?.unique_id,
      subject: queueCampaign?.subject,
      sequence_type : queueCampaign?.sequence_type,
      body: queueCampaign?.body,
      from: queueCampaign?.from,
      fromType: "Multichannel",
      campaign_id: queueCampaign?.campaign_id,
      lead_id: queueCampaign?.lead_id,
      sequence_id: queueCampaign?.sequence_id,
      label: queueCampaign?.label,
      sequence_step: queueCampaign?.sequence_step,
      variant_id: queueCampaign?.variant_id,
      message_id: eventId,
      is_skipped: isSkipped,
    });


    const activityMap = {
      [CampaignActivityType.linkedinInviteSent]: LeadStatus.linkedinInvitationSent,
      [CampaignActivityType.linkedinMessageSent]: LeadStatus.linkedinMessageSent,
      [CampaignActivityType.linkedinInMailSent]: LeadStatus.linkedinInMailSent
    };

    const activity = activityMap[activityType] ?? null;

    await leadsService.updateLeadLinkedinStatus(queueCampaign?.lead_id, activity, [accountId]);

    await createActivity({
      campaign_id: campaignEmail.campaign_id,
      sequence_id: campaignEmail.sequence_id,
      lead_id: campaignEmail.lead_id,
      type: activityType,
      account_id: campaignEmail.from,
      sequence_step: campaignEmail.sequence_step,
      campaign_email_id: campaignEmail._id,
      variant_id: campaignEmail?.variant_id,
      is_skipped: isSkipped,
    });

    await QueueCampaign.deleteOne({ _id: queueCampaign?._id });

  } catch (error) {
    rollbar.error("Error Creating LinkedIn Stat:", error);
    throw error;
  }
}
async function createStatsForRejectedEmail(campaignEmail) {
  const email = await CampaignEmail.create({
    unique_id: campaignEmail?.unique_id,
    subject: campaignEmail?.subject,
    body: campaignEmail?.body,
    from: campaignEmail?.from,
    campaign_id: campaignEmail?.campaign_id,
    lead_id: campaignEmail?.lead_id,
    sequence_id: campaignEmail?.sequence_id,
    label: campaignEmail?.label,
    sequence_step: campaignEmail?.sequence_step,
    variant_id: campaignEmail?.variant_id,
    message_id: campaignEmail?.message_id,
    email_bounced: true,
    fromType: "Account",
  });

  await LeadsCampaign.findByIdAndUpdate(campaignEmail?.lead_id, {
    isRead: false,
    status: LeadStatus.Bounced,
  });

  await createActivity({
    campaign_id: campaignEmail?.campaign_id,
    sequence_id: campaignEmail?.sequence_id,
    lead_id: campaignEmail?.lead_id,
    type: CampaignActivityType?.Sent,
    account_id: campaignEmail?.from,
    sequence_step: campaignEmail?.sequence_step,
    campaign_email_id: email?._id,
    variant_id: campaignEmail?.variant_id,
  });

  await createActivity({
    campaign_id: campaignEmail?.campaign_id,
    sequence_id: campaignEmail?.sequence_id,
    lead_id: campaignEmail?.lead_id,
    type: CampaignActivityType?.Bounce,
    account_id: campaignEmail?.from,
    sequence_step: campaignEmail?.sequence_step,
    campaign_email_id: email?._id,
    variant_id: campaignEmail?.variant_id,
  });
}

export async function spinTaxEmail(prompt, workspace) {
  const { aiWriterCredits } = await billingService.findUserPlanUsage(workspace);
  if (aiWriterCredits < 1)
    throw new HttpErrors.BadRequest("Insufficient ai credit left");
  const body = await openaiService.generateSpintaxEmail(prompt);
  await billingService.updateUserUsage(workspace, {
    aiWriterCredits: aiWriterCredits - 1,
  });
  return body;
}

export async function updateLabelData(labelId, data) {
  const label = await CampaignEmailLabel.findOneAndUpdate(
    { _id: labelId },
    { $set: data },
  );

  return true;
}


export function compareBodies(previousBody, updatedBody) {
  const previousSrcs = extractImageSrcs(previousBody);
  const updatedSrcs = new Set(extractImageSrcs(updatedBody));
  const removedSrcs = previousSrcs.filter((src) => !updatedSrcs.has(src));
  return removedSrcs;
}


function extractImageSrcs(body) {
  const imgSrcs = [];
  const imgTagRegex = /<img[^>]*\s+src=['"]([^'"]+)['"][^>]*>/g;
  let match;
  while ((match = imgTagRegex.exec(body)) !== null) {
    imgSrcs.push(match[1]);
  }
  return imgSrcs;
};

function extractImageSrcsFromMultipleBodies(bodies) {
  const imgSrcs = [];
  const imgTagRegex = /<img[^>]*\s+src=['"]([^'"]+)['"][^>]*>/g;

  bodies.forEach(body => {
    let match;
    while ((match = imgTagRegex.exec(body)) !== null) {
      imgSrcs.push(match[1]);
    }
  });

  return imgSrcs;
}

export async function createCampaignLog({ campaignId, logMessage }) {
  const log = new CampaignLog({ campaignId, logMessage });
  await log.save();
  return log;
}

export async function createCampaignMailboxActivityLogs({
  campaignId,
  logMessage,
  fallbackCreatedBy = null,
}) {
  const campaign = await Campaign.findById(campaignId).select("name createdBy workspaceId options.emailAccounts").lean();
  const emailAccounts = Array.isArray(campaign?.options?.emailAccounts)
    ? campaign.options.emailAccounts
        .map((email) => String(email || "").trim().toLowerCase())
        .filter(Boolean)
    : [];

  if (!campaign || !emailAccounts.length) {
    return { count: 0 };
  }

  const accounts = await Account.find({
    workspaceId: campaign.workspaceId,
    email: { $in: emailAccounts },
  })
    .select("_id createdBy email")
    .lean();

  await Promise.all(
    accounts.map((account) =>
      accountService.createLogs({
        createdBy: account?.createdBy || fallbackCreatedBy || campaign?.createdBy,
        logMessage,
        accountId: account?._id,
      })
    )
  );

  return { count: accounts.length };
}

export async function getCampaignLogs({ campaignId, offset, limit }) {
  const options = { offset, limit, sort: { createdAt: -1 } }
  const logs = await CampaignLog.paginate({ campaignId }, options)

  return logs
}

export const getVariablesByCampaign = async (campaignId) => {
  const leads = await LeadsCampaign.find({ campaign: campaignId })
    .sort({ createdAt: -1 })
    .lean();

  const lead = leads[0];
  const accounts = await Account.find({ workspaceId: lead?.workspaceId }).lean();

  const leadFieldKeys = [
    'firstName', 'lastName', 'title', 'email',
    'website', 'companyName', 'phone', 'location', 'city', 'industry', 'iceBreaker'
  ];

  const placeholders = {
    firstName: 'David',
    lastName: 'Loo',
    title: 'Owner',
    email: 'test@mail.com',
    website: 'www.success.ai',
    companyName: 'Success.ai',
    phone: '*******99',
    location: 'USA',
    city: 'New York',
    industry: 'Technology',
    iceBreaker: "Hope you're doing well!"
  };

  const leadFields = {};
  for (const key of leadFieldKeys) {
    for (const l of leads) {
      if (l[key]) {
        leadFields[key] = l[key];
        break;
      }
    }

    if (!leadFields[key]) {
      leadFields[key] = placeholders[key];
    }
  }

  const customVariables = {};
  for (const l of leads) {
    for (const v of l?.variables || []) {
      if (v?.variableTitle && v?.variableValue && !(v?.variableTitle in customVariables)) {
        customVariables[v?.variableTitle] = v?.variableValue;
      }
    }
  }

  let senderFirst = null;
  let senderLast = null;
  let signature = null;
  for (const acc of accounts) {
    const cleanedFirst = acc?.name?.first?.trim();
    const cleanedLast = acc?.name?.last?.trim();
    const cleanedSignature = acc?.signature?.replace(/<[^>]*>/g, '').trim();

    if (!senderFirst && cleanedFirst) senderFirst = cleanedFirst;
    if (!senderLast && cleanedLast) senderLast = cleanedLast;
    if (!signature && cleanedSignature) signature = acc?.signature;

    if (senderFirst && senderLast && signature) break;
  }

  return {
    ...leadFields,
    senderName: `${senderFirst || 'Noah'} ${senderLast || ''}`.trim(),
    signature: signature || 'noah',
    ...customVariables
  };
};


export async function linkedinMessageWebhook(linkedInData) {
  try {
    const { chat_id, sender, message_id, account_info, event ,message ,account_id } = linkedInData;
    const CampaignEmailData = await CampaignEmail.findOne({ message_id: chat_id }).sort({ createdAt: -1 }).lean();
    if (CampaignEmailData && event === 'message_received') {
        await CampaignEmail.updateOne(
          { _id: CampaignEmailData?._id },
          { multichannel_replied: true }
        );
    }
  } catch (error) {
    throw error;
  }
}

export async function addDealValue(lead_id, dealValue, labelId) {
  try {
    const campaignEmail = await CampaignEmail.findOne({ lead_id: lead_id, label: labelId });
    if (!campaignEmail) {
      throw new Error("CampaignEmail not found");
    }
    campaignEmail.valuePerDeal = dealValue;
    await campaignEmail.save({ validateBeforeSave: false });
    return campaignEmail;
  } catch (error) {
    throw error;
  }
}

// ============= PUB/SUB EMAIL REPLY HANDLING =============

/**
 * Process email reply received via Google Pub/Sub webhook
 * This is called when USE_CAMPAIGN_V2=true and emails are sent via Lambda
 */
export async function processPubSubEmailReply(webhookBody) {
  try {
    const message = webhookBody?.message;
    if (!message?.data) {
      console.log('[Pub/Sub] No message data in webhook');
      return;
    }

    // Decode Pub/Sub message
    const decoded = Buffer.from(message.data, 'base64').toString('utf-8');
    const notification = JSON.parse(decoded);

    console.log('[Pub/Sub] New email notification received:', {
      emailAddress: notification.emailAddress,
      historyId: notification.historyId,
    });

    const { emailAddress, historyId } = notification;

    // Normalize email to lowercase for lookup (emails are stored in lowercase in DB)
    const normalizedEmail = emailAddress?.toLowerCase().trim();
    
    console.log('[Pub/Sub] Looking up account with email:', normalizedEmail);

    // Find account by email (case-insensitive)
    let account = await Account.findOne({ 
      email: { $regex: new RegExp(`^${normalizedEmail}$`, 'i') }
    });
    
    if (!account) {
      // Try exact match as fallback
      account = await Account.findOne({ email: normalizedEmail });
      if (!account) {
        console.log('[Pub/Sub] ❌ Account not found for:', normalizedEmail);
        console.log('[Pub/Sub] ⚠️  This email is receiving Pub/Sub notifications but the account does not exist in the database.');
        console.log('[Pub/Sub] 💡 Solution: Create the account in the system first, or check if the email address is correct.');
        console.log('[Pub/Sub] Searching for similar emails...');
        // Debug: Find accounts with similar emails
        const similarAccounts = await Account.find({ 
          email: { $regex: normalizedEmail.split('@')[0], $options: 'i' }
        }).limit(5).select('email provider').lean();
        if (similarAccounts.length > 0) {
          console.log('[Pub/Sub] Found similar accounts:', similarAccounts);
        }
        
        // Log to Rollbar for monitoring (but don't spam - only log once per hour per email)
        rollbar.warning('Pub/Sub notification received for non-existent account', {
          email: normalizedEmail,
          historyId: historyId,
          similarAccounts: similarAccounts,
          note: 'This account may not be in use, or Gmail watch was set up for the wrong account',
        });
        
        // Silently ignore - this account is not in the database
        // The user needs to set up Gmail watch for the accounts they're actually using
        return;
      }
    }

    // Only process if account is Google OAuth (Pub/Sub is for Gmail API only)
    // IMAP/SMTP accounts use Email Engine webhooks instead
    if (account.provider !== Provider.Google_OAuth) {
      console.log('[Pub/Sub] Account is not Google OAuth, skipping:', emailAddress);
      console.log('[Pub/Sub] Note: IMAP/SMTP accounts use Email Engine webhooks, not Pub/Sub');
      console.log('[Pub/Sub] Provider:', account.provider);
      return;
    }

    // Respect per-account routing control
    if (account.sendRoute && account.sendRoute !== 'router') {
      console.log('[Pub/Sub] Account sendRoute is legacy, skipping Pub/Sub processing:', account.email);
      return;
    }

    // Check if V2 is enabled for this account's OWNER (the user who created the account)
    // If not, skip processing - the account should use Email Engine's IMAP polling instead
    const v2Enabled = await isV2EnabledForAccount(account);
    if (!v2Enabled) {
      console.log('[Pub/Sub] V2 not enabled for account owner, skipping Pub/Sub processing:', account.email);
      return;
    }

    // Skip if account doesn't have a refresh token
    if (!account.googleRefreshToken) {
      console.log('[Pub/Sub] Account has no refresh token, skipping:', emailAddress);
      return;
    }

    // Skip if Gmail watch is missing or expired
    if (!account.gmailWatchExpiration || new Date(account.gmailWatchExpiration).getTime() <= Date.now()) {
      console.log('[Pub/Sub] Gmail watch missing or expired, skipping:', account.email);
      return;
    }

    console.log('[Pub/Sub] Account found:', {
      accountId: account._id,
      email: account.email,
      provider: account.provider,
      hasRefreshToken: !!account.googleRefreshToken,
      currentHistoryId: account.gmailHistoryId,
      newHistoryId: historyId,
    });

    // Fetch and process the new email (use the notification's historyId)
    // We'll update the historyId after successfully processing
    await fetchAndProcessGmailReply(account, historyId);

    // Update historyId for this account to track last processed email
    // Only update if processing was successful
    await Account.findByIdAndUpdate(account._id, {
      $set: { gmailHistoryId: historyId }
    });

  } catch (error) {
    console.error('[Pub/Sub] Error processing email reply:', error);
    rollbar.error('Error in processPubSubEmailReply', {
      error: error.message,
      stack: error.stack,
      webhookBody: webhookBody,
    });
  }
}

/**
 * Fetch email from Gmail API and process it as a reply
 */
async function fetchAndProcessGmailReply(account, historyId) {
  try {
    // Get access token
    let accessToken;
    try {
      const tokenResult = await googleService.getTokenByRefreshToken(
        account.googleRefreshToken
      );
      accessToken = tokenResult.accessToken;
    } catch (tokenError) {
      // Handle invalid/expired refresh tokens gracefully
      if (tokenError.response?.status === 400 && tokenError.response?.data?.error === 'invalid_grant') {
        console.log(`[Pub/Sub] Invalid refresh token for account ${account.email}, setting Reconnect`);
        rollbar.warning('Invalid Google refresh token for Pub/Sub email fetching', {
          accountId: account._id,
          email: account.email,
          error: 'invalid_grant',
        });
        await Account.findByIdAndUpdate(account._id, {
          $set: {
            status: AccountStatus.Reconnect,
            accountError: 'Google OAuth token expired or revoked. Please reconnect your account.',
            'warmup.warmupDisable': true,
            'warmup.status': WarmupStatus.Paused,
          },
        });
        return;
      }
      throw tokenError; // Re-throw other errors
    }

    // Create Gmail API client
    const oauth2Client = new google.auth.OAuth2(
      process.env.V2_GOOGLE_OAUTH_CLIENT_ID,
      process.env.V2_GOOGLE_OAUTH_CLIENT_SECRET,
      process.env.V2_REDIRECT_URI || 'http://localhost:8080'
    );

    oauth2Client.setCredentials({
      access_token: accessToken,
      refresh_token: account.googleRefreshToken,
    });

    const gmail = google.gmail({ version: 'v1', auth: oauth2Client });

    // Get history to find new messages
    // Use the previous historyId to get messages since last check
    // If no previous historyId, use a value slightly before the notification historyId
    const previousHistoryId = account.gmailHistoryId;
    const parsedHistoryId = parseInt(historyId, 10);
    const startHistoryId = previousHistoryId || (
      Number.isFinite(parsedHistoryId) && parsedHistoryId > 0
        ? parsedHistoryId.toString()
        : '1'
    );
    
    console.log('[Pub/Sub] Fetching Gmail history:', {
      accountEmail: account.email,
      previousHistoryId,
      startHistoryId,
      notificationHistoryId: historyId,
    });

    let historyResponse;
    try {
      historyResponse = await gmail.users.history.list({
        userId: 'me',
        startHistoryId: startHistoryId,
        historyTypes: ['messageAdded'],
        maxResults: 100,
      });
    } catch (error) {
      // If historyId is too old, fetch recent messages instead
      if (error.code === 404 || error.message?.includes('History not found')) {
        console.log('[Pub/Sub] History not found, fetching recent messages instead');
        historyResponse = { data: { history: [] } };
        // Fetch recent messages from inbox
        const listResponse = await gmail.users.messages.list({
          userId: 'me',
          labelIds: ['INBOX'],
          maxResults: 10,
          q: 'is:unread OR in:inbox',
        });
        
        if (listResponse.data.messages && listResponse.data.messages.length > 0) {
          // Process each message
          for (const msg of listResponse.data.messages) {
            await processGmailMessage(gmail, msg.id, account);
          }
        }
        return;
      }
      throw error;
    }

    // Process each message in history
    if (historyResponse.data.history && historyResponse.data.history.length > 0) {
      console.log('[Pub/Sub] Found', historyResponse.data.history.length, 'history items to process');
      for (const historyItem of historyResponse.data.history) {
        if (historyItem.messagesAdded) {
          console.log('[Pub/Sub] Processing', historyItem.messagesAdded.length, 'new messages');
          for (const messageAdded of historyItem.messagesAdded) {
            await processGmailMessage(gmail, messageAdded.message.id, account);
          }
        }
      }
    } else {
      console.log('[Pub/Sub] No new messages found in history');
    }

  } catch (error) {
    console.error('[Pub/Sub] Error fetching Gmail reply:', error);
    rollbar.error('Error in fetchAndProcessGmailReply', {
      accountId: account._id,
      email: account.email,
      error: error.message,
      stack: error.stack,
    });
  }
}

/**
 * Process a single Gmail message and convert it to email engine format
 */
async function processGmailMessage(gmail, messageId, account) {
  try {
    // Fetch full message
    const messageResponse = await gmail.users.messages.get({
      userId: 'me',
      id: messageId,
      format: 'full',
    });

    const message = messageResponse.data;

    // Parse email to match email engine format
    const emailData = parseGmailMessageToEmailEngineFormat(message);

    // Check if this is a reply (not the original sent message)
    if (emailData.messageSpecialUse === '\\Sent' && !emailData.subject?.toLowerCase().includes('re:')) {
      console.log('[Pub/Sub] Skipping sent message:', messageId);
      return;
    }

    // Process the email reply using the same logic as email engine
    await processInboundReplyForAccount({
      data: emailData,
      date: new Date(),
    }, account);

  } catch (error) {
    console.error('[Pub/Sub] Error processing Gmail message:', error);
    rollbar.error('Error in processGmailMessage', {
      messageId,
      accountId: account._id,
      error: error.message,
    });
  }
}

/**
 * Process email reply from Pub/Sub (similar to getEmailUpdated from unibox.service.js)
 * This reuses the same logic as email engine but processes Pub/Sub format
 */
export async function processInboundReplyForAccount(replies, account) {
  try {
    const { data } = replies;
    const normalizeMessageIdentifier = (value) =>
      String(value || "")
        .trim()
        .replace(/^<+|>+$/g, "")
        .trim()
        .toLowerCase();
    const buildMessageIdVariants = (values = []) => {
      const variants = new Set();
      for (const value of values) {
        const raw = String(value || "").trim();
        const normalized = normalizeMessageIdentifier(value);
        if (raw) variants.add(raw);
        if (normalized) {
          variants.add(normalized);
          variants.add(`<${normalized}>`);
        }
      }
      return Array.from(variants).filter(Boolean);
    };
    const resolveCampaignFromReplyThread = async ({
      accountId,
      messageIdCandidates = [],
      threadId = null,
    } = {}) => {
      const replyMatchClauses = [];
      if (messageIdCandidates.length) {
        replyMatchClauses.push({ message_id: { $in: messageIdCandidates } });
      }
      if (threadId) {
        replyMatchClauses.push({ threadId });
      }
      if (!replyMatchClauses.length) return null;

      const parentReply = await CampaignReply.findOne({
        accountId: accountId,
        $or: replyMatchClauses,
      })
        .sort({ date: -1, createdAt: -1 })
        .select("campaignEmailId");

      if (!parentReply?.campaignEmailId) return null;

      return CampaignEmail.findById(parentReply.campaignEmailId);
    };

    // Check if bounce detection is enabled
    const bounceDetectionEnabled = process.env.ENABLE_BOUNCE_DETECTION !== 'false'; // Default: true

    if (bounceDetectionEnabled) {
      // Import bounce parser service
      const { isBounceMessage, extractOriginalMessageId, extractBounceDetails } = await import('../campaigns/services/bounce-parser.service.js');

      // Parse headers from data
      const headers = {};
      if (data?.headers) {
        // data.headers is typically an array of {name, value} objects
        if (Array.isArray(data.headers)) {
          data.headers.forEach(h => {
            headers[h.name] = h.value;
          });
        } else if (typeof data.headers === 'object') {
          Object.assign(headers, data.headers);
        }
      }

      const fromEmail = data?.from?.address || '';
      const subject = data?.subject || '';

      // Check if this is a bounce notification using advanced detection
      const isBounce = isBounceMessage(headers, subject, fromEmail);

      if (isBounce) {
        console.log('[Bounce] Bounce notification detected:', {
          from: fromEmail,
          subject: subject.substring(0, 100),
          accountEmail: account.email,
        });

        // Extract original message ID from bounce
        const bodyText = data?.text?.plain || data?.text?.html || '';
        const originalMessageId = extractOriginalMessageId(bodyText, headers);

        if (originalMessageId) {
          console.log('[Bounce] Found original messageId:', originalMessageId);

          // Extract bounce details
          const bounceDetails = extractBounceDetails(bodyText, headers);

          // Process the bounce using existing findBounceMail function
          const { findBounceMail } = await import('../campaigns/campaign.service.js');
          await findBounceMail({
            messageId: originalMessageId,
            message: bounceDetails.errorMessage || 'Email delivery failed',
            status: bounceDetails.errorCode || 550,
          });

          console.log('[Bounce] ✅ Bounce processed successfully');
          return; // Don't process as a reply
        } else {
          console.warn('[Bounce] Could not extract original messageId from bounce notification');
          // Fall through to skip processing
          return;
        }
      }
    }

    const messageText = data?.text?.id;
    const threadId = data?.threadId;
    const candidateMessageIds = buildMessageIdVariants([
      data?.inReplyTo,
      ...(Array.isArray(data?.references) ? data.references : []),
    ]);
    let campaign;

    // For replies (has "Re:" in subject), prioritize finding by recipient/threadId
    const hasReplyInSubject = data?.subject?.toLowerCase()?.includes('re:');
    const isLikelyReply = hasReplyInSubject || data?.isAutoReply === true;

    if (isLikelyReply) {
      if (candidateMessageIds.length > 0) {
        campaign = await CampaignEmail.findOne({
          from: account?._id,
          message_id: { $in: candidateMessageIds }
        }).sort({ createdAt: -1 });
      }

      if (!campaign) {
        campaign = await resolveCampaignFromReplyThread({
          accountId: account?._id,
          messageIdCandidates: candidateMessageIds,
          threadId,
        });
      }

      // Find by recipient email
      if (!campaign && data?.from?.address) {
        const leads = await LeadsCampaign.find({ email: data.from.address }).select('_id');
        if (leads && leads.length > 0) {
          const leadIds = leads.map(l => l._id);
          campaign = await CampaignEmail.findOne({
            lead_id: { $in: leadIds },
            from: account?._id
          }).sort({ createdAt: -1 });
        }
      }

      // If not found and we have a threadId, try to find by threadId
      if (!campaign && threadId) {
        campaign = await CampaignEmail.findOne({
          from: account?._id,
          $or: [
            { message_id: { $regex: threadId, $options: 'i' } },
            { threadId: threadId }
          ]
        }).sort({ createdAt: -1 });
      }
    }

    // If still not found, try to find by unique_id in HTML
    if (!campaign) {
      const htmlContent = data?.text?.html;
      if (htmlContent) {
        const commentMatch = htmlContent?.match(/<!--\s*campaign-token:(trc_[a-zA-Z0-9]+)\s*-->/i);
        const divMatch = !commentMatch && htmlContent?.match(/<div[^>]*style=["'][^"']*\bdisplay\s*:\s*none\b[^"']*["'][^>]*>(.*?)<\/div>/is);
        const uniqueId = commentMatch
          ? commentMatch[1]
          : divMatch?.[1]?.replace(/<br\s*\/?>/gi, '')?.trim();
        if (uniqueId) {
          campaign = await CampaignEmail.findOne({ unique_id: uniqueId, from: account?._id });
        }
      }
    }

    // Last resort: try threadId or recipient email
    if (!campaign && !isLikelyReply) {
      if (candidateMessageIds.length > 0) {
        campaign = await CampaignEmail.findOne({
          from: account?._id,
          message_id: { $in: candidateMessageIds }
        }).sort({ createdAt: -1 });
      }

      if (!campaign) {
        campaign = await resolveCampaignFromReplyThread({
          accountId: account?._id,
          messageIdCandidates: candidateMessageIds,
          threadId,
        });
      }

      if (!campaign && threadId) {
        campaign = await CampaignEmail.findOne({
          from: account?._id,
          $or: [
            { message_id: { $regex: threadId, $options: 'i' } },
            { threadId: threadId }
          ]
        }).sort({ createdAt: -1 });
      }

      if (!campaign && data?.from?.address) {
        const leads = await LeadsCampaign.find({ email: data.from.address }).select('_id');
        if (leads && leads.length > 0) {
          const leadIds = leads.map(l => l._id);
          campaign = await CampaignEmail.findOne({
            lead_id: { $in: leadIds },
            from: account?._id
          }).sort({ createdAt: -1 });
        }
      }
    }

    if (!campaign) {
      const failure = {
        messageId: data?.messageId || null,
        inReplyTo: data?.inReplyTo || null,
        references: Array.isArray(data?.references) ? data.references : [],
        from: data?.from?.address || null,
        to: Array.isArray(data?.to) ? data.to.map((entry) => entry?.address).filter(Boolean).join(", ") : null,
        subject: data?.subject || null,
        receivedDate: replies?.date || new Date(),
        accountId: account?._id,
        reason: threadId ? `mapping_failed_thread:${threadId}` : "mapping_failed_no_thread_match",
        rawHeaders: data?.headers || null,
      };
      console.log('[Pub/Sub] Reply could not be mapped to a campaign email:', failure);
      try {
        await ReplyMappingFailure.create(failure);
      } catch (err) {
        rollbar.error('[Pub/Sub] Failed to store reply mapping failure', {
          error: err?.message || err,
          failure,
        });
      }
      rollbar.warning('[Pub/Sub] Reply mapping failure', failure);
      return;
    }

    // Only process if this is an actual reply (not the original sent message)
    if (campaign.message_id && data?.messageId === campaign.message_id) {
      return;
    }

    const isReplySent = data?.messageSpecialUse === '\\Sent';
    if (isReplySent) {
      logger.info('[ReplyIngestion] skipping sent-folder message', {
        accountId: String(account?._id || ''),
        accountEmail: account?.email || null,
        campaignId: String(campaign?.campaign_id || ''),
        campaignEmailId: String(campaign?._id || ''),
        messageId: data?.messageId || null,
        inReplyTo: data?.inReplyTo || null,
        subject: data?.subject || null,
        messageSpecialUse: data?.messageSpecialUse || null,
      });
      return;
    }

    // Skip self-sent messages not caught by Sent-folder guard (IMAP poller always reports \\Inbox).
    const fromAddress = String(data?.from?.address || '').toLowerCase().trim();
    const accountEmail = String(account?.email || '').toLowerCase().trim();
    if (fromAddress && accountEmail && fromAddress === accountEmail) {
      logger.info('[ReplyIngestion] skipping self-sent message (from == account email)', {
        accountId: String(account?._id || ''),
        accountEmail: account?.email || null,
        messageId: data?.messageId || null,
        subject: data?.subject || null,
      });
      return;
    }

    const textAsHtml = utils.convertToTextAsHtml(data?.text?.html);
    const from = `"${data?.from?.name}" <${data?.from?.address}>`;
    const recipient = Array.isArray(data?.to) && data.to.length > 0
      ? data.to[0]
      : { name: '', address: account?.email || '' };
    const to = `"${recipient.name}" <${recipient.address}>`;
    const replySubject = String(data?.subject || '')
      .replace(/^\s*(re|fw|fwd)\s*:\s*/i, '')
      .trim();

    let automaticReply = false;
    const evaluateEmailReplyFn = openaiService?.evaluateEmailReply;
    if (typeof evaluateEmailReplyFn !== 'function') {
      logger.error('[ReplyIngestion] evaluateEmailReply is not callable', {
        accountId: String(account?._id || ''),
        accountEmail: account?.email || null,
        messageId: data?.messageId || null,
        exportedKeys: Object.keys(openaiService || {}),
        exportedType: typeof evaluateEmailReplyFn,
      });
    }
    const openAilabel = typeof evaluateEmailReplyFn === 'function'
      ? await evaluateEmailReplyFn(data?.text?.plain)
      : 'not_processed';

    if (openAilabel === 'Unsubscribed') {
      const lead = await leadsService.getLead(campaign.lead_id);
      await createBlocklistRecordFromLead(lead);
    }

    const labelId = await resolveReplyLabelByName(openAilabel);

    // Check for automatic replies
    if (data?.isAutoReply === true) {
      automaticReply = true;
    }

    if (!automaticReply) {
      const autoReplyPatterns = [
        /automatic reply/i,
        /auto-reply/i,
        /out of office/i,
        /away from/i,
        /vacation/i,
        /automat/i
      ];

      const subjectText = data?.subject?.toLowerCase() || '';
      const bodyPlainText = data?.text?.plain?.toLowerCase() || '';
      const bodyHtmlText = data?.text?.html?.toLowerCase() || '';

      if (autoReplyPatterns.some(pattern =>
        pattern.test(subjectText) ||
        pattern.test(bodyPlainText) ||
        pattern.test(bodyHtmlText)
      )) {
        automaticReply = true;
      }
    }

    const reply = {
      bodyText: data?.text?.plain,
      bodyTextHtml: textAsHtml,
      accountId: campaign.from,
      campaignEmailId: campaign._id,
      campaignId: campaign.campaign_id,
      date: replies.date,
      from,
      inReplyTo: campaign.message_id,
      reply_on: replies.date,
      subject: replySubject,
      to,
      cc: data?.cc,
      bcc: data?.bcc,
      message_text: messageText,
      message_id: data?.messageId,
      automatic_reply: automaticReply,
      threadId: data?.threadId,
      // Store Graph message ID for Outlook duplicate detection
      graphMessageId: data?.graphMessageId || null,
    };

 
    let addReply;
    try {
      addReply = await CampaignReply.findOneAndUpdate(
        { message_id: data?.messageId },
        { 
          $set: reply,
          $setOnInsert: { createdAt: new Date() } // Only set on first insert
        },
        { upsert: true, new: true, rawResult: true }
      );
    } catch (error) {
      if (error?.code === 11000) {
        addReply = {
          value: await CampaignReply.findOne({ message_id: data?.messageId }),
          lastErrorObject: { updatedExisting: true },
        };
      } else {
        throw error;
      }
    }

    const wasExistingDocument = addReply.lastErrorObject?.updatedExisting === true;
    
    if (wasExistingDocument) {
      logger.info('[ReplyIngestion][CampaignV2] reply already exists, reconciling downstream state', {
        campaignEmailId: String(campaign?._id || ''),
        campaignId: String(campaign?.campaign_id || ''),
        messageId: data?.messageId || null,
        graphMessageId: data?.graphMessageId || null,
      });
    } else {
      console.log('[Pub/Sub] New reply created:', data?.messageId);
    }

    const updatedDocumentId = addReply.value?._id || addReply._id;

    // Update CampaignEmail - only update if not already replied (atomic check)
    const emailUpdate = await CampaignEmail.findOneAndUpdate(
      { _id: campaign._id, email_replied: false },
      {
        $set: {
          is_reply: true,
          email_replied: true,
          email_replied_on: moment().toDate(),
          automatic_reply: automaticReply,
          label: labelId ?? campaign?.label
        }
      },
      { new: true }
    );

    const currentCampaignEmail = emailUpdate || campaign;
    const labelDecision = await shouldApplyReplyLabel({
      campaignEmail: currentCampaignEmail,
      nextLabel: labelId,
    });

    logger.info("[ReplyLabel][CampaignV2] evaluated reply label", {
      campaignId: String(campaign?.campaign_id || ""),
      campaignEmailId: String(campaign?._id || ""),
      leadId: String(campaign?.lead_id || ""),
      messageId: data?.messageId,
      graphMessageId: data?.graphMessageId || null,
      threadId: data?.threadId,
      from,
      aiLabel: openAilabel,
      resolvedLabelId: labelId?._id ? String(labelId._id) : null,
      resolvedLabelName: labelId?.name || null,
      currentLabelId: currentCampaignEmail?.label ? String(currentCampaignEmail.label) : null,
      currentLabelName: labelDecision.currentLabelName,
      decision: labelDecision.reason,
      automaticReply,
    });

    if (labelDecision.apply) {
      const accountOwner = await Account.findById(campaign.from).select('createdBy').lean();
      const ownerUser = accountOwner?.createdBy
        ? await User.findById(accountOwner.createdBy).select('email').lean()
        : null;

      await updateCampaignEmail(
        campaign._id,
        labelId._id,
        accountOwner?.createdBy ?? null,
        ownerUser?.email ?? null
      );
    } else {
      logger.info("[ReplyLabel][CampaignV2] skipped label sync", {
        campaignId: String(campaign?.campaign_id || ""),
        campaignEmailId: String(campaign?._id || ""),
        leadId: String(campaign?.lead_id || ""),
        messageId: data?.messageId,
        aiLabel: openAilabel,
        resolvedLabelName: labelId?.name || null,
        currentLabelName: labelDecision.currentLabelName,
        reason: labelDecision.reason,
      });
    }

    await LeadsCampaign.findOneAndUpdate(
      { _id: campaign.lead_id },
      { $set: { replied: true } }
    );

    await CampaignActivity.findOneAndUpdate(
      {
        campaign_id: campaign.campaign_id,
        lead_id: campaign.lead_id,
        type: CampaignActivityType.Reply,
        sequence_step: campaign.sequence_step
      },
      {
        $setOnInsert: {
          sequence_id: campaign.sequence_id,
          account_id: campaign.from,
          campaign_email_id: campaign._id,
          variant_id: campaign?.variant_id,
        }
      },
      { upsert: true }
    );

    const currentCampaign = await Campaign.findOne({ _id: campaign.campaign_id });
    if (currentCampaign?.options?.trackOpen) {
      const activity = await CampaignActivity.findOneAndUpdate(
        {
          campaign_id: campaign.campaign_id,
          sequence_id: campaign.sequence_id,
          lead_id: campaign.lead_id,
          type: CampaignActivityType.Opened,
          sequence_step: campaign.sequence_step
        },
        {
          $setOnInsert: {
            account_id: campaign.from,
            campaign_email_id: campaign._id,
            variant_id: campaign?.variant_id,
          },
          $set: {
            campaign_id: campaign.campaign_id,
            sequence_id: campaign.sequence_id,
            lead_id: campaign.lead_id,
            type: CampaignActivityType.Opened,
            sequence_step: campaign.sequence_step
          }
        },
        { upsert: true, new: true }
      );

      if (activity) {
        await LeadsCampaign.findOneAndUpdate(
          { _id: campaign.lead_id },
          { open: true }
        );
        await CampaignEmail.findOneAndUpdate({ _id: campaign?._id }, { $set: { email_opened: true } });
      }
    }

    await CampaignEmail.findOneAndUpdate(
      { _id: campaign?._id },
      { $addToSet: { replies: updatedDocumentId } }
    );

    if (campaign?.portal_email_opened === true || !campaign?.is_reply) {
      await CampaignEmail.findOneAndUpdate({ _id: campaign?._id }, { $set: { portal_email_opened: false } });

      await Account.findByIdAndUpdate(
        campaign.from,
        { $inc: { unreadCount: 1 } },
        { new: true }
      );

      await Campaign.findByIdAndUpdate(
        campaign.campaign_id,
        { $inc: { unreadCount: 1 } },
        { new: true }
      );
    }

    const replyEvent = await CampaignReply.findOne({ message_id: data?.messageId }).sort({ reply_on: -1 });
    const event = await Event.findOne({
      campaignId: { $in: [replyEvent?.campaignId, "all"] },
      eventType: EventOptions?.Reply,
    });

    if (event && !campaign?.is_reply) {
      const webhookData = {
        _id: replyEvent._id,
        from: campaign.from,
        lead_id: campaign.lead_id,
        body: replyEvent.bodyText || replyEvent.bodyTextHtml
          .replace(/<[^>]+>/g, '')
          .replace(/\s+/g, ' ')
          .trim(),
        subject: replyEvent.subject,
        campaign_id: campaign.campaign_id,
        sequence_id: campaign.sequence_id,
        sequenceStep: campaign.sequence_step,
        unique_id: campaign.unique_id,
      };
      const campaignEventObj = await getCampaignEvent(replyEvent.campaignId, EventOptions?.Reply);
      if (webhookData && campaignEventObj?.campaign) {
        await handleIncomingWebhook(campaignEventObj.campaign, campaignEventObj.event, webhookData);
      }
    }

    console.log('[Pub/Sub] Successfully processed email reply:', {
      messageId: data?.messageId,
      campaignId: campaign.campaign_id,
      leadId: campaign.lead_id,
    });

  } catch (error) {
    console.error('[Pub/Sub] Error processing email reply:', error);
    rollbar.error('Error in processInboundReplyForAccount', {
      error: error.message,
      stack: error.stack,
      accountId: account._id,
    });
  }
}

/**
 * Fetch missed emails when server comes back up after downtime
 * This should be called on server startup
 */
export async function fetchMissedPubSubEmails() {
  try {
    console.log('[Pub/Sub] Checking for missed emails on server startup...');

    // Find all Google OAuth accounts that have gmailHistoryId set
    const accounts = await Account.find({
      provider: Provider.Google_OAuth,
      googleRefreshToken: { $exists: true, $ne: null },
    });

    console.log(`[Pub/Sub] Found ${accounts.length} Google OAuth accounts to check`);

    for (const account of accounts) {
      try {
        // Skip accounts without refresh tokens
        if (!account.googleRefreshToken) {
          console.log(`[Pub/Sub] Skipping account ${account.email} - no refresh token`);
          continue;
        }
        
        // Fetch recent messages to catch up on any missed emails
        await fetchAndProcessGmailReply(account, account.gmailHistoryId || '1');
      } catch (error) {
        // Log error but continue processing other accounts
        console.error(`[Pub/Sub] Error fetching missed emails for account ${account.email}:`, error.message);
        
        // Only log to rollbar if it's not an invalid_grant error (already handled)
        if (error.response?.status !== 400 || error.response?.data?.error !== 'invalid_grant') {
          rollbar.error('Error fetching missed emails for account', {
            accountId: account._id,
            email: account.email,
            error: error.message,
            errorCode: error.code,
          });
        }
      }
    }

    console.log('[Pub/Sub] Finished checking for missed emails');
  } catch (error) {
    console.error('[Pub/Sub] Error in fetchMissedPubSubEmails:', error);
    rollbar.error('Error in fetchMissedPubSubEmails', {
      error: error.message,
      stack: error.stack,
    });
  }
}

// ============= OUTLOOK (MICROSOFT GRAPH) EMAIL REPLY HANDLING =============

/**
 * Process Outlook notifications from Microsoft Graph webhook
 * Reuses the same reply processing path as Gmail Pub/Sub by normalizing message shape
 */
export async function processOutlookGraphWebhook(webhookBody) {
  try {
    
    const notifications = webhookBody?.value;
    if (!Array.isArray(notifications) || notifications.length === 0) {
      console.log('[Outlook Graph] No notifications in webhook body');
      return;
    }
    
    console.log(`[Outlook Graph] Processing ${notifications.length} notification(s)`);
    
    const axios = (await import('axios')).default;
    const azureService = await import('../common/services/azure.service.js');
    
    for (const notification of notifications) {
      try {
        const clientState = notification?.clientState;
        const resource = notification?.resource;
        const resourceData = notification?.resourceData;
        
        console.log('[Outlook Graph] Notification:', {
          clientState,
          resource,
          resourceDataId: resourceData?.id,
          changeType: notification?.changeType
        });
        
        // Resolve account by clientState (we store account._id as clientState)
        const accountId = clientState;
        const account = await Account.findById(accountId);
        
        if (!account) {
          console.log('[Outlook Graph] Account not found for clientState:', clientState);
          continue;
        }
        
        if (account.provider !== Provider.Microsoft_OAuth || !account.microsoftRefreshToken) {
          console.log('[Outlook Graph] Account not Microsoft OAuth or missing refresh token:', account.email);
          continue;
        }

        // Respect per-account routing control
        if (account.sendRoute && account.sendRoute !== 'router') {
          console.log('[Outlook Graph] Account sendRoute is legacy, skipping Graph processing:', account.email);
          continue;
        }

        // Check if V2 is enabled for this account's OWNER (the user who created the account)
        // If not, skip processing - the account should use Email Engine instead
        const v2Enabled = await isV2EnabledForAccount(account);
        if (!v2Enabled) {
          console.log('[Outlook Graph] V2 not enabled for account owner, skipping Graph processing:', account.email);
          continue;
        }

        // Skip if Graph subscription is missing or expired
        if (!account.msGraphSubscriptionId || !account.msGraphSubscriptionExpiresAt || new Date(account.msGraphSubscriptionExpiresAt).getTime() <= Date.now()) {
          console.log('[Outlook Graph] Graph subscription missing or expired, skipping:', account.email);
          continue;
        }
        
        console.log('[Outlook Graph] Account found:', account.email);
        
        // Extract message id
        let messageId = null;
        if (resourceData?.id) {
          messageId = resourceData.id;
        } else if (typeof resource === 'string' && resource.includes("messages('")) {
          const match = resource.match(/messages\('([^']+)'\)/);
          if (match) messageId = match[1];
        } else if (typeof resource === 'string' && resource.includes('Messages/')) {
          const parts = resource.split('Messages/');
          if (parts.length > 1) {
            messageId = parts[1];
          }
        }
        
        if (!messageId) {
          console.log('[Outlook Graph] Could not extract message ID from:', { resource, resourceData });
          continue;
        }
        
        // Early duplicate check using Graph message ID to avoid unnecessary API calls
        // Microsoft often sends duplicate notifications for the same message
        const existingReplyByGraphId = await CampaignReply.findOne({ 
          $or: [
            { graphMessageId: messageId },
            { message_id: { $regex: messageId.substring(0, 30), $options: 'i' } }
          ]
        });
        
        if (existingReplyByGraphId) {
          console.log('[Outlook Graph] Reply already processed (duplicate webhook), skipping:', messageId);
          continue;
        }
        
        console.log('[Outlook Graph] Fetching message:', messageId);
        
        // Get access token (handles rotation)
        let tokenRes;
        try {
          tokenRes = await azureService.getTokenByRefreshToken(account.microsoftRefreshToken, account);
        } catch (tokenErr) {
          const errCode = String(tokenErr?.response?.data?.error || tokenErr?.response?.data?.error_description || '').toLowerCase();
          const isOAuth = tokenErr?.name === 'MicrosoftOAuthTokenError' ||
            (tokenErr?.response?.status === 400 && errCode.includes('invalid_grant')) ||
            errCode.includes('aadsts700082') || errCode.includes('aadsts70008') || errCode.includes('aadsts70011');
          if (isOAuth) {
            logger.warn(`[Outlook Graph Webhook] OAuth token invalid for ${account.email} — setting Reconnect`);
            await Account.findByIdAndUpdate(account._id, {
              $set: {
                status: AccountStatus.Reconnect,
                accountError: 'Microsoft OAuth token expired or revoked. Please reconnect your account.',
                'warmup.warmupDisable': true,
                'warmup.status': WarmupStatus.Paused,
              },
            });
            continue;
          }
          throw tokenErr;
        }
        const accessToken = tokenRes.accessToken;
        
        // Fetch message details (include internetMessageHeaders for bounce detection)
        const resp = await axios.get(
          `https://graph.microsoft.com/v1.0/me/messages/${encodeURIComponent(messageId)}?$select=*,internetMessageHeaders`,
          { headers: { Authorization: `Bearer ${accessToken}`, 'Content-Type': 'application/json' } }
        );
        const message = resp.data;
        
        console.log('[Outlook Graph] Message fetched:', {
          subject: message?.subject,
          from: message?.from?.emailAddress?.address,
          receivedDateTime: message?.receivedDateTime
        });
        
        // Normalize to email engine-like shape
        const normalized = parseOutlookMessageToEmailEngineFormat(message);
        
        const normalizedFromAddress = String(normalized.from?.address || '').toLowerCase().trim();
        const normalizedAccountEmail = String(account?.email || '').toLowerCase().trim();
        const hasReplyIndicators =
          Boolean(normalized.inReplyTo) ||
          (Array.isArray(normalized.references) && normalized.references.length > 0);

        // Only skip clear self-sent messages. Graph sender/from are often the same for
        // real inbound replies, so we should not infer "\Sent" from that alone.
        if (
          normalizedFromAddress &&
          normalizedAccountEmail &&
          normalizedFromAddress === normalizedAccountEmail &&
          !hasReplyIndicators &&
          !(normalized.subject || '').toLowerCase().includes('re:')
        ) {
          console.log('[Outlook Graph] Skipping self-sent message (not a reply):', normalized.subject);
          continue;
        }
        
        console.log('[Outlook Graph] Processing reply:', {
          from: normalized.from?.address,
          subject: normalized.subject,
          isAutoReply: normalized.isAutoReply
        });
        
        // Process with shared reply flow
        await processInboundReplyForAccount({
          data: normalized,
          date: new Date(message.receivedDateTime || Date.now())
        }, account);
        
        console.log('[Outlook Graph] ✅ Reply processed successfully');
        
      } catch (innerErr) {
        console.error('[Outlook Graph] Error handling notification item:', innerErr?.response?.data || innerErr?.message || innerErr);
      }
    }
  } catch (error) {
    console.error('[Outlook Graph] Error processing webhook:', error);
    rollbar.error('Error in processOutlookGraphWebhook', {
      error: error.message,
      stack: error.stack,
      webhookBody,
    });
  }
}

function parseOutlookMessageToEmailEngineFormat(message) {
  const subject = message?.subject || '';
  const fromName = message?.from?.emailAddress?.name || '';
  const fromAddress = message?.from?.emailAddress?.address || '';
  const toRecipients = Array.isArray(message?.toRecipients) ? message.toRecipients : [];
  const to = toRecipients.map(r => ({
    name: r?.emailAddress?.name || '',
    address: r?.emailAddress?.address || ''
  }));
  const ccRecipients = Array.isArray(message?.ccRecipients) ? message.ccRecipients : [];
  const bccRecipients = Array.isArray(message?.bccRecipients) ? message.bccRecipients : [];
  const bodyContent = message?.body?.content || '';
  const bodyContentType = (message?.body?.contentType || '').toLowerCase();
  // For HTML content, use as-is for HTML and strip tags for plain text
  // For plain text content, wrap in basic HTML and use as-is for plain
  const bodyHtml = bodyContentType === 'html' ? bodyContent : `<pre>${bodyContent}</pre>`;
  const bodyPlain = bodyContentType === 'html' ? utils.stripHtmlTags(bodyContent) : bodyContent;
  // Auto-reply check
  const lower = (subject + ' ' + bodyPlain).toLowerCase();
  const autoReplyPatterns = [
    /automatic reply/i,
    /auto-reply/i,
    /out of office/i,
    /away from/i,
    /vacation/i,
    /automat/i,
  ];
  const isAutoReply = autoReplyPatterns.some(p => p.test(lower));

  // Parse internet headers for bounce detection
  const headers = {};
  if (message?.internetMessageHeaders && Array.isArray(message.internetMessageHeaders)) {
    message.internetMessageHeaders.forEach(header => {
      headers[header.name] = header.value;
    });
  }

  // Include common single-valued properties as headers
  headers['Content-Type'] = message?.body?.contentType || 'text/plain';
  if (message?.importance) headers['Importance'] = message.importance;

  const inReplyTo = headers['In-Reply-To'] || headers['in-reply-to'] || null;
  const referencesHeader = headers['References'] || headers['references'] || '';
  const references = String(referencesHeader || '')
    .split(/\s+/)
    .map((entry) => entry.trim())
    .filter(Boolean);

  return {
    messageId: message?.internetMessageId || message?.id,
    threadId: message?.conversationId,
    subject,
    from: { name: fromName, address: fromAddress },
    to: to.length ? to : [{ name: '', address: '' }],
    text: {
      plain: bodyPlain,
      html: bodyHtml,
      id: message?.conversationId || message?.id
    },
    messageSpecialUse: message?.isDraft ? '\\Draft' : '',
    isAutoReply,
    cc: ccRecipients.map(r => r?.emailAddress?.address).filter(Boolean),
    bcc: bccRecipients.map(r => r?.emailAddress?.address).filter(Boolean),
    date: message?.receivedDateTime || new Date().toISOString(),
    inReplyTo,
    references,
    // Store original Graph API message ID for duplicate detection
    graphMessageId: message?.id,
    // Include headers for bounce detection
    headers,
  };
}
