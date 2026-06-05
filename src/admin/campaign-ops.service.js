import mongoose from "mongoose";
import moment from "moment-timezone";
import Campaign from "../campaigns/models/campaign.model.js";
import CampaignEmail from "../campaigns/models/campaign-email.model.js";
import CampaignSchedule from "../campaigns/models/campaign-schedule.model.js";
import CampaignSequence from "../campaigns/models/campaign-sequence.model.js";
import CampaignErrorLog from "../campaigns/models/campaign-error-log.models.js";
import CampaignStatus from "../campaigns/enum/campaign-status.enum.js";
import LeadsCampaign from "../leads/models/leads-campaign.model.js";
import LeadStatus from "../leads/enum/lead-status.enum.js";
import Account from "../account/models/account.model.js";
import AccountStatus from "../account/enum/account-status.enum.js";
import User from "../user/models/user.model.js";
import AdminAlert from "./model/admin-alert.model.js";
import { attachAlertPresentation } from "./alert-presenter.service.js";
import logger from "../common/utils/logger.js";

const MAX_WINDOW_DAYS = 7;
const DEFAULT_WINDOW_HOURS = 24;
const MAX_RECENT_ROWS = 50;
const MAX_CANDIDATES = 10;
const MAX_OVERVIEW_ROWS = 20;
const DIAGNOSIS_CACHE_TTL_MS = 30 * 1000;
const OVERVIEW_CACHE_TTL_MS = 30 * 1000;
const QUERY_TIMEOUT_MS = 5000;
const QUEUE_STATES = ["waiting", "active", "delayed", "failed", "paused", "prioritized"];
const DAILY_LIMIT_ERROR_TYPES = [
  "DailyLimitExhausted",
  "MixedDailyLimitExhausted",
  "EmailEngineDailyLimitExhausted",
  "LinkedInDailyLimitExhausted",
];
const diagnosisCache = new Map();
const overviewCache = new Map();
let campaignOpsQueues = null;

function normalizeEmail(value) {
  return String(value || "").trim().toLowerCase();
}

function withQueryTimeout(query) {
  return query.maxTimeMS(QUERY_TIMEOUT_MS);
}

function toObjectId(value) {
  const normalized = String(value || "").trim();
  if (!mongoose.Types.ObjectId.isValid(normalized)) return null;
  return new mongoose.Types.ObjectId(normalized);
}

function extractCampaignId({ campaignId, campaignUrl } = {}) {
  const direct = toObjectId(campaignId);
  if (direct) return direct;

  const match = String(campaignUrl || "").match(/[a-fA-F0-9]{24}/);
  return match ? toObjectId(match[0]) : null;
}

function clampWindow({ from, to } = {}) {
  const now = new Date(Math.floor(Date.now() / DIAGNOSIS_CACHE_TTL_MS) * DIAGNOSIS_CACHE_TTL_MS);
  const rawTo = to ? new Date(to) : now;
  const safeTo = Number.isFinite(rawTo.getTime()) ? rawTo : now;
  const defaultFrom = new Date(safeTo.getTime() - DEFAULT_WINDOW_HOURS * 60 * 60 * 1000);
  const rawFrom = from ? new Date(from) : defaultFrom;
  let safeFrom = Number.isFinite(rawFrom.getTime()) ? rawFrom : defaultFrom;
  const maxFrom = new Date(safeTo.getTime() - MAX_WINDOW_DAYS * 24 * 60 * 60 * 1000);
  let clamped = false;

  if (safeFrom < maxFrom) {
    safeFrom = maxFrom;
    clamped = true;
  }
  if (safeFrom > safeTo) {
    safeFrom = defaultFrom;
    clamped = true;
  }

  return {
    from: safeFrom,
    to: safeTo,
    clamped,
    maxWindowDays: MAX_WINDOW_DAYS,
  };
}

function getCacheKey(query, window) {
  return JSON.stringify({
    campaignId: String(query.campaignId || ""),
    campaignUrl: String(query.campaignUrl || ""),
    userEmail: normalizeEmail(query.userEmail),
    mailboxEmail: normalizeEmail(query.mailboxEmail),
    bucketMinutes: String(query.bucketMinutes || ""),
    from: window.from.toISOString(),
    to: window.to.toISOString(),
  });
}

function getCachedDiagnosis(cacheKey) {
  const cached = diagnosisCache.get(cacheKey);
  if (!cached) return null;
  if (Date.now() - cached.createdAt > DIAGNOSIS_CACHE_TTL_MS) {
    diagnosisCache.delete(cacheKey);
    return null;
  }
  return {
    ...cached.value,
    cache: {
      hit: true,
      ttlMs: Math.max(0, DIAGNOSIS_CACHE_TTL_MS - (Date.now() - cached.createdAt)),
    },
  };
}

function setCachedDiagnosis(cacheKey, value) {
  if (diagnosisCache.size > 500) {
    const oldestKey = diagnosisCache.keys().next().value;
    if (oldestKey) diagnosisCache.delete(oldestKey);
  }
  diagnosisCache.set(cacheKey, {
    createdAt: Date.now(),
    value,
  });
  return {
    ...value,
    cache: {
      hit: false,
      ttlMs: DIAGNOSIS_CACHE_TTL_MS,
    },
  };
}

function getOverviewCacheKey(query, window) {
  return JSON.stringify({
    from: window.from.toISOString(),
    to: window.to.toISOString(),
    limit: Number(query.limit || MAX_OVERVIEW_ROWS),
    bucketMinutes: Number(query.bucketMinutes || 0),
  });
}

function getCachedOverview(cacheKey) {
  const cached = overviewCache.get(cacheKey);
  if (!cached) return null;
  if (Date.now() - cached.createdAt > OVERVIEW_CACHE_TTL_MS) {
    overviewCache.delete(cacheKey);
    return null;
  }

  return {
    ...cached.value,
    cache: {
      hit: true,
      ttlMs: Math.max(0, OVERVIEW_CACHE_TTL_MS - (Date.now() - cached.createdAt)),
    },
  };
}

function setCachedOverview(cacheKey, value) {
  overviewCache.clear();
  overviewCache.set(cacheKey, {
    createdAt: Date.now(),
    value,
  });

  return {
    ...value,
    cache: {
      hit: false,
      ttlMs: OVERVIEW_CACHE_TTL_MS,
    },
  };
}

function parseScheduleMinutes(value) {
  const parsed = moment(value, ["h:mm A", "hh:mm A", "HH:mm"], true);
  if (!parsed.isValid()) return null;
  return parsed.hours() * 60 + parsed.minutes();
}

function getScheduledDays(schedule = {}) {
  return ["sun", "mon", "tue", "wed", "thu", "fri", "sat"].filter((day) =>
    Boolean(schedule?.[day])
  );
}

function getScheduleState(schedule) {
  if (!schedule) {
    return {
      status: "missing_schedule",
      isWithinSchedule: false,
      message: "No default schedule configured",
      timezone: "UTC",
    };
  }

  const timezone = schedule.timezone?.split(" ")[0] || "UTC";
  const now = moment.tz(timezone);
  const day = now.format("ddd").toLowerCase();
  const scheduledDays = getScheduledDays(schedule);
  const startMinutes = parseScheduleMinutes(schedule.from);
  const endMinutes = parseScheduleMinutes(schedule.to);
  const currentMinutes = now.hours() * 60 + now.minutes();
  const isDayActive = scheduledDays.includes(day);
  const hasValidTime = startMinutes !== null && endMinutes !== null;
  const isWithinSchedule =
    isDayActive && hasValidTime && currentMinutes >= startMinutes && currentMinutes <= endMinutes;

  return {
    status: isWithinSchedule ? "within_schedule" : "outside_schedule",
    isWithinSchedule,
    message: isWithinSchedule
      ? `Within schedule (${schedule.from}-${schedule.to})`
      : `Outside schedule (${schedule.from}-${schedule.to}, now ${now.format("h:mm A")})`,
    timezone,
    currentDay: day,
    currentTime: now.format("h:mm A"),
    scheduledDays,
    from: schedule.from,
    to: schedule.to,
  };
}

function getScheduledMinutesInWindow(schedule, window) {
  if (!schedule) return 0;

  const timezone = schedule.timezone?.split(" ")[0] || "UTC";
  const startMinutes = parseScheduleMinutes(schedule.from);
  const endMinutes = parseScheduleMinutes(schedule.to);
  if (startMinutes === null || endMinutes === null || endMinutes <= startMinutes) return 0;

  const scheduledDays = new Set(getScheduledDays(schedule));
  const startLocal = moment(window.from).tz(timezone).startOf("day");
  const endLocal = moment(window.to).tz(timezone).startOf("day");
  let cursor = startLocal.clone();
  let totalMinutes = 0;

  while (cursor.isSameOrBefore(endLocal, "day")) {
    const day = cursor.format("ddd").toLowerCase();
    if (scheduledDays.has(day)) {
      const scheduleStart = cursor.clone().startOf("day").add(startMinutes, "minutes");
      const scheduleEnd = cursor.clone().startOf("day").add(endMinutes, "minutes");
      const overlapStart = moment.max(scheduleStart, moment(window.from).tz(timezone));
      const overlapEnd = moment.min(scheduleEnd, moment(window.to).tz(timezone));
      if (overlapEnd.isAfter(overlapStart)) {
        totalMinutes += overlapEnd.diff(overlapStart, "minutes");
      }
    }
    cursor.add(1, "day");
  }

  return totalMinutes;
}

function getStartOfToday(schedule) {
  const timezone = schedule?.timezone?.split(" ")[0] || "UTC";
  return moment.tz(timezone).startOf("day").utc().toDate();
}

function getOperationalStatus({ campaign, scheduleState, accounts, leadSummary, sequenceCount, sentToday }) {
  if (!campaign?.isLaunched) {
    return { status: "not_launched", label: "Not launched" };
  }
  if (campaign.status === "paused") {
    return { status: "paused", label: "Paused" };
  }
  if (campaign.status !== "active") {
    return { status: campaign.status || "unknown", label: campaign.status || "Unknown" };
  }
  if (!sequenceCount) {
    return { status: "blocked", label: "Blocked: no sequence" };
  }
  if (!accounts.some((account) => account.isOperational)) {
    return { status: "blocked", label: "Blocked: no valid mailbox" };
  }
  if (Number(leadSummary.sendableNow ?? leadSummary.ready ?? 0) <= 0) {
    return { status: "blocked", label: "Blocked: no eligible leads" };
  }

  const dailyLimit = Number.parseInt(campaign?.options?.dailyMaxLimit || "0", 10) || 0;
  if (dailyLimit > 0 && sentToday >= dailyLimit) {
    return { status: "limited", label: "Limited: daily cap reached" };
  }
  if (!scheduleState.isWithinSchedule) {
    return { status: "waiting", label: "Active: waiting for schedule" };
  }

  return { status: "sending_possible", label: "Active: sending possible" };
}

function getAccountHealth(account) {
  const status = account?.status || "missing";
  const isConnected = status === AccountStatus.Connected;
  const isPaused = Boolean(account?.isPaused);
  const isQuarantined = Boolean(account?.campaignHealth?.quarantined);
  const nativeLimitReached = Boolean(account?.nativeSendingLimitReachedAt);
  const isOperational = isConnected && !isPaused && !isQuarantined && !nativeLimitReached;

  let reason = "healthy";
  if (!account) reason = "account_not_found";
  else if (!isConnected) reason = `status_${status}`;
  else if (isPaused) reason = "account_paused";
  else if (isQuarantined) reason = "mailbox_quarantined";
  else if (nativeLimitReached) reason = "native_sending_limit_reached";

  return {
    isOperational,
    reason,
  };
}

function chooseDiagnosis({
  campaign,
  scheduleState,
  accounts,
  leadSummary,
  sequenceCount,
  sentToday,
  sendingMath,
  queueHealth,
  mailboxEmail,
}) {
  if (!campaign?.isLaunched) {
    return {
      code: "campaign_not_launched",
      supportReason: "Campaign is not launched yet.",
      supportRecommendedAction: "Launch the campaign before expecting sends.",
    };
  }
  if (campaign.status === "paused") {
    return {
      code: "campaign_paused",
      supportReason: "Campaign is paused.",
      supportRecommendedAction: "Resume the campaign if the client wants it to send.",
    };
  }
  if (campaign.status !== "active") {
    return {
      code: "campaign_not_active",
      supportReason: `Campaign database status is ${campaign.status}.`,
      supportRecommendedAction: "Check campaign status before investigating sending volume.",
    };
  }
  const normalizedMailboxEmail = normalizeEmail(mailboxEmail);
  if (normalizedMailboxEmail && !accounts.some((account) => account.email === normalizedMailboxEmail)) {
    return {
      code: "mailbox_not_in_campaign",
      supportReason: "The searched mailbox is not assigned to this campaign.",
      supportRecommendedAction: "Verify the mailbox email or check other campaigns using this mailbox.",
    };
  }
  if (!sequenceCount) {
    return {
      code: "missing_sequence",
      supportReason: "Campaign has no sequence steps configured.",
      supportRecommendedAction: "Add at least one sequence step.",
    };
  }
  if (!accounts.some((account) => account.isOperational)) {
    return {
      code: "no_operational_mailbox",
      supportReason: "Campaign has no operational mailbox available for sending.",
      supportRecommendedAction: "Reconnect, unpause, or replace the mailbox.",
    };
  }
  if (Number(leadSummary.sendableNow ?? leadSummary.ready ?? 0) <= 0) {
    return {
      code: "no_eligible_leads",
      supportReason: "Campaign has no eligible leads ready to send.",
      supportRecommendedAction: "Add leads or review blocked/recovery lead reasons.",
    };
  }

  const dailyLimit = Number.parseInt(campaign?.options?.dailyMaxLimit || "0", 10) || 0;
  if (dailyLimit > 0 && sentToday >= dailyLimit) {
    return {
      code: "daily_limit_reached",
      supportReason: `Campaign reached its daily sending limit (${sentToday}/${dailyLimit}).`,
      supportRecommendedAction: "Wait for the next campaign day or increase the daily limit.",
    };
  }
  if (!scheduleState.isWithinSchedule) {
    return {
      code: "outside_schedule",
      supportReason: "Campaign is active but currently outside its sending schedule.",
      supportRecommendedAction: "Wait for the next schedule window or update the campaign schedule.",
    };
  }

  const expectedTurns = Number(sendingMath?.expectedTurns || 0);
  const adjustedExpected = Number(
    sendingMath?.expectedAdjustedCappedByDailyLimit || sendingMath?.expectedCappedByDailyLimit || expectedTurns
  );
  const actualSends = Number(sendingMath?.actualSends || 0);
  const rawLowVolume = expectedTurns >= 5 && actualSends / expectedTurns < 0.5;
  const lowVolume = adjustedExpected >= 5 && actualSends / adjustedExpected < 0.5;
  const sharedMailboxImpact = sendingMath?.sharedMailboxImpact || {};
  const campaignQueueBusy = Number(queueHealth?.campaignScheduleQueue?.active || 0) > 0;
  const mailboxQueueBusy = Number(queueHealth?.campaignMailboxDispatchQueue?.active || 0) > 0;

  if (rawLowVolume && !lowVolume && sharedMailboxImpact.hasSharedMailboxes) {
    return {
      code: "shared_mailbox_capacity_split",
      supportReason:
        "Campaign setup looks healthy. The raw expected count is high because one or more mailboxes are shared with other active campaigns.",
      supportRecommendedAction:
        "Review the Shared Mailbox Usage panel. If the client needs higher volume, reduce campaign sharing or add more sending mailboxes.",
    };
  }

  if (lowVolume && (campaignQueueBusy || mailboxQueueBusy)) {
    return {
      code: "low_volume_system_suspected",
      supportReason:
        "Campaign setup looks healthy, but sending is below expected volume and campaign queues are busy.",
      supportRecommendedAction: "Escalate to Dev with the Dev Evidence panel.",
    };
  }
  if (lowVolume) {
    return {
      code: "low_volume_needs_dev_review",
      supportReason:
        "Campaign setup looks healthy, but actual sends are lower than expected for the selected window.",
      supportRecommendedAction: "Escalate to Dev for scheduler/dispatch review.",
    };
  }

  return {
    code: "healthy_or_waiting_for_next_turn",
    supportReason: "Campaign setup looks healthy for sending.",
    supportRecommendedAction: "If the client still reports low volume, compare a larger schedule window.",
  };
}

function buildEscalation(diagnosis = {}) {
  const code = diagnosis?.code || "unknown";
  const devCodes = new Set([
    "low_volume_system_suspected",
    "low_volume_needs_dev_review",
  ]);
  const supportCodes = new Set([
    "campaign_not_launched",
    "campaign_paused",
    "campaign_not_active",
    "mailbox_not_in_campaign",
    "missing_sequence",
    "no_operational_mailbox",
    "no_eligible_leads",
    "daily_limit_reached",
    "outside_schedule",
    "shared_mailbox_capacity_split",
  ]);

  if (devCodes.has(code)) {
    return {
      needed: true,
      team: "dev",
      reason: code,
      label: "Escalate to Dev",
    };
  }

  if (supportCodes.has(code)) {
    return {
      needed: false,
      team: "support",
      reason: code,
      label: "Support can resolve",
    };
  }

  return {
    needed: false,
    team: "support",
    reason: code,
    label: "Monitor / no escalation needed",
  };
}

async function getQueueCounts(queue) {
  if (!queue) return null;
  try {
    const counts = await queue.getJobCounts(...QUEUE_STATES);
    return Object.fromEntries(
      QUEUE_STATES.map((state) => [state, Number(counts?.[state] || 0)])
    );
  } catch (error) {
    return {
      error: error?.message || String(error),
    };
  }
}

async function getQueueHealth() {
  const queues = await getCampaignOpsQueues();
  const entries = await Promise.all(
    Object.entries(queues).map(async ([name, queue]) => [name, await getQueueCounts(queue)])
  );
  return Object.fromEntries(entries);
}

function summarizeQueue(name, counts = {}) {
  if (!counts || counts.error) {
    return {
      name,
      status: "unknown",
      label: "Queue status unavailable",
      waiting: 0,
      active: 0,
      delayed: 0,
      failed: 0,
      backlog: 0,
      error: counts?.error || null,
    };
  }

  const waiting = Number(counts.waiting || 0) + Number(counts.prioritized || 0);
  const active = Number(counts.active || 0);
  const delayed = Number(counts.delayed || 0);
  const failed = Number(counts.failed || 0);
  const backlog = waiting + delayed;
  let status = "healthy";
  let label = "Queue is clear";

  if (failed > 0) {
    status = "attention";
    label = "Queue has failed jobs";
  } else if (backlog >= 500 || active >= 50) {
    status = "busy";
    label = "Queue is heavily backlogged";
  } else if (backlog > 0 || active > 0) {
    status = "working";
    label = "Queue is processing work";
  }

  return {
    name,
    status,
    label,
    waiting,
    active,
    delayed,
    failed,
    backlog,
  };
}

function buildQueueSummary(queueHealth = {}) {
  const queueNames = [
    "campaignScheduleQueue",
    "campaignMailboxDispatchQueue",
    "pipeline_q_ingest",
    "pipeline_q_prepare",
    "pipeline_q_send",
    "pipeline_q_finalize",
    "pipeline_q_dlq",
  ];
  const queues = queueNames
    .filter((name) => queueHealth[name])
    .map((name) => summarizeQueue(name, queueHealth[name]));
  const hasAttention = queues.some((queue) => queue.status === "attention");
  const hasBusy = queues.some((queue) => queue.status === "busy");
  const hasWorking = queues.some((queue) => queue.status === "working");

  return {
    status: hasAttention ? "attention" : hasBusy ? "busy" : hasWorking ? "working" : "healthy",
    label: hasAttention
      ? "Some campaign queues need attention"
      : hasBusy
        ? "Campaign queues are backlogged"
        : hasWorking
          ? "Campaign queues are processing work"
          : "Campaign queues are clear",
    queues,
  };
}

function parseOverviewLimit(value) {
  const parsed = Number.parseInt(value, 10);
  if (!Number.isFinite(parsed)) return MAX_OVERVIEW_ROWS;
  return Math.min(Math.max(parsed, 5), 50);
}

function parseBucketMinutes(value, window) {
  const parsed = Number.parseInt(value, 10);
  if ([5, 10, 15, 30, 60, 360, 1440, 10080].includes(parsed)) return parsed;

  const windowMinutes = Math.max(1, Math.ceil((window.to.getTime() - window.from.getTime()) / 60000));
  if (windowMinutes > 30 * 24 * 60) return 10080;
  if (windowMinutes > 7 * 24 * 60) return 1440;
  if (windowMinutes > 3 * 24 * 60) return 360;
  if (windowMinutes > 24 * 60) return 60;
  return 15;
}

function getChartGranularity(bucketMinutes) {
  if (bucketMinutes >= 10080) return "weekly";
  if (bucketMinutes >= 1440) return "daily";
  if (bucketMinutes >= 60) return "hourly";
  return "minute";
}

function buildChartMetadata({ window, bucketMinutes, sharedMailboxImpact }) {
  const windowMinutes = Math.max(1, Math.ceil((window.to.getTime() - window.from.getTime()) / 60000));
  const estimatedBuckets = Math.ceil(windowMinutes / Math.max(1, bucketMinutes));
  const granularity = getChartGranularity(bucketMinutes);

  return {
    bucketMinutes,
    granularity,
    estimatedBuckets,
    labelDensity: estimatedBuckets > 60 ? "sparse" : estimatedBuckets > 30 ? "medium" : "normal",
    xAxisRecommendation: estimatedBuckets > 40 ? "hide_most_labels_use_tooltip" : "show_readable_labels",
    actualDisplay: "bar",
    expectedDisplay: "line",
    sharedAdjustedDisplay: sharedMailboxImpact?.hasSharedMailboxes ? "line" : "hide",
    note: granularity === "daily" || granularity === "weekly"
      ? "Long date range grouped to keep the chart readable."
      : "Short date range grouped for operational diagnosis.",
  };
}

function getBucketStart(date, bucketMinutes) {
  const bucketMs = bucketMinutes * 60 * 1000;
  return new Date(Math.floor(new Date(date).getTime() / bucketMs) * bucketMs);
}

function buildEmptyBuckets(window, bucketMinutes) {
  const buckets = [];
  const bucketMs = bucketMinutes * 60 * 1000;
  let cursor = getBucketStart(window.from, bucketMinutes);

  while (cursor < window.to) {
    const next = new Date(cursor.getTime() + bucketMs);
    buckets.push({
      from: cursor,
      to: new Date(Math.min(next.getTime(), window.to.getTime())),
      sent: 0,
    });
    cursor = next;
  }

  return buckets;
}

function getBucketKey(date, bucketMinutes) {
  return getBucketStart(date, bucketMinutes).toISOString();
}

function buildOverviewCampaignRow(campaign) {
  return {
    campaignId: campaign?._id,
    campaignName: campaign?.name || null,
    status: campaign?.status || null,
    isLaunched: Boolean(campaign?.isLaunched),
    userEmail: campaign?.createdBy?.email || null,
    workspaceId: campaign?.workspaceId?._id || campaign?.workspaceId || null,
    workspaceName: campaign?.workspaceId?.name || null,
    lastEmailSent: campaign?.lastEmailSent || null,
    dailyLimit: campaign?.options?.dailyMaxLimit || null,
    mailboxCount: Array.isArray(campaign?.options?.emailAccounts)
      ? campaign.options.emailAccounts.filter(Boolean).length
      : 0,
  };
}

function isRelevantCampaignAlertRow(alert) {
  const campaign = alert?.campaignId;
  if (!campaign) {
    return false;
  }

  if (campaign.status !== CampaignStatus.Active && campaign.status !== "running") {
    return false;
  }

  if (campaign.isLaunched !== true) {
    return false;
  }

  if (campaign.endDate && campaign.runUntilComplete !== true && new Date(campaign.endDate) < new Date()) {
    return false;
  }

  if (alert.alertType === "campaign_stuck") {
    const mailboxCount = Array.isArray(campaign?.options?.emailAccounts)
      ? campaign.options.emailAccounts.filter(Boolean).length
      : 0;
    return mailboxCount > 0;
  }

  return true;
}

function isAlertInWindow(alert, window) {
  return alert?.createdAt >= window.from && alert?.createdAt <= window.to;
}

function serializeQueueJob(job) {
  if (!job) return null;
  const data = job.data || {};
  return {
    queueJobId: job.id || null,
    name: job.name || null,
    failedReason: job.failedReason || null,
    attemptsMade: Number(job.attemptsMade || 0),
    timestamp: job.timestamp ? new Date(job.timestamp) : null,
    finishedOn: job.finishedOn ? new Date(job.finishedOn) : null,
    campaignId: data.campaignId || data.campaign_id || data.campaign || null,
    accountId: data.accountId || data.account_id || data.from || null,
    leadId: data.leadId || data.lead_id || null,
  };
}

async function getQueueFailureSamples(queueHealth = {}, limit = 5) {
  const queues = await getCampaignOpsQueues();
  const queueNames = Object.keys(queueHealth).filter(
    (name) => Number(queueHealth?.[name]?.failed || 0) > 0 && queues[name]
  );
  const entries = await Promise.all(
    queueNames.map(async (name) => {
      try {
        const queue = queues[name];
        const jobs = typeof queue.getFailed === "function"
          ? await queue.getFailed(0, limit - 1)
          : await queue.getJobs(["failed"], 0, limit - 1, false);
        return [
          name,
          jobs
            .map(serializeQueueJob)
            .filter(Boolean),
        ];
      } catch (error) {
        return [name, [{ error: error?.message || String(error) }]];
      }
    })
  );

  return Object.fromEntries(entries);
}

async function getCampaignStatusCounts() {
  const [
    activeLaunched,
    activeNotLaunched,
    paused,
    draft,
    completed,
    error,
    exhausted,
  ] = await Promise.all([
    withQueryTimeout(Campaign.countDocuments({ status: CampaignStatus.Active, isLaunched: true })),
    withQueryTimeout(Campaign.countDocuments({ status: CampaignStatus.Active, isLaunched: { $ne: true } })),
    withQueryTimeout(Campaign.countDocuments({ status: CampaignStatus.Paused })),
    withQueryTimeout(Campaign.countDocuments({ status: CampaignStatus.Draft })),
    withQueryTimeout(Campaign.countDocuments({ status: CampaignStatus.Completed })),
    withQueryTimeout(Campaign.countDocuments({ status: CampaignStatus.Error })),
    withQueryTimeout(Campaign.countDocuments({ status: CampaignStatus.Exhausted })),
  ]);

  return {
    activeLaunched,
    activeNotLaunched,
    paused,
    draft,
    completed,
    error,
    exhausted,
  };
}

async function getRecentSendSummary(window) {
  const now = window.to;
  const tenMinutesAgo = new Date(now.getTime() - 10 * 60 * 1000);
  const fifteenMinutesAgo = new Date(now.getTime() - 15 * 60 * 1000);
  const thirtyMinutesAgo = new Date(now.getTime() - 30 * 60 * 1000);
  const hourAgo = new Date(now.getTime() - 60 * 60 * 1000);

  const [last10Minutes, last15Minutes, last30Minutes, last60Minutes, selectedWindow] = await Promise.all([
    withQueryTimeout(CampaignEmail.countDocuments({ createdAt: { $gte: tenMinutesAgo, $lte: now } })),
    withQueryTimeout(CampaignEmail.countDocuments({ createdAt: { $gte: fifteenMinutesAgo, $lte: now } })),
    withQueryTimeout(CampaignEmail.countDocuments({ createdAt: { $gte: thirtyMinutesAgo, $lte: now } })),
    withQueryTimeout(CampaignEmail.countDocuments({ createdAt: { $gte: hourAgo, $lte: now } })),
    withQueryTimeout(CampaignEmail.countDocuments({ createdAt: { $gte: window.from, $lte: window.to } })),
  ]);

  return {
    last10Minutes,
    last15Minutes,
    last30Minutes,
    last60Minutes,
    selectedWindow,
  };
}

async function getSendTimeline({ window, bucketMinutes, match = {} }) {
  const rows = await CampaignEmail.aggregate([
    {
      $match: {
        ...match,
        createdAt: { $gte: window.from, $lte: window.to },
      },
    },
    {
      $group: {
        _id: {
          $dateToString: {
            format: "%Y-%m-%dT%H:%M:00.000Z",
            date: "$createdAt",
            timezone: "UTC",
          },
        },
        sent: { $sum: 1 },
      },
    },
  ]).option({ maxTimeMS: QUERY_TIMEOUT_MS });

  const buckets = buildEmptyBuckets(window, bucketMinutes);
  const bucketByKey = new Map(buckets.map((bucket) => [bucket.from.toISOString(), bucket]));

  rows.forEach((row) => {
    const key = getBucketKey(new Date(row._id), bucketMinutes);
    const bucket = bucketByKey.get(key);
    if (bucket) bucket.sent += Number(row.sent || 0);
  });

  return {
    bucketMinutes,
    windowFrom: window.from,
    windowTo: window.to,
    buckets,
  };
}

async function getMailboxSendTimeline({ window, bucketMinutes, match = {}, accountById = new Map() }) {
  const rows = await CampaignEmail.aggregate([
    {
      $match: {
        ...match,
        createdAt: { $gte: window.from, $lte: window.to },
      },
    },
    {
      $group: {
        _id: {
          minute: {
            $dateToString: {
              format: "%Y-%m-%dT%H:%M:00.000Z",
              date: "$createdAt",
              timezone: "UTC",
            },
          },
          from: "$from",
        },
        sent: { $sum: 1 },
      },
    },
  ]).option({ maxTimeMS: QUERY_TIMEOUT_MS });

  const buckets = buildEmptyBuckets(window, bucketMinutes).map((bucket) => ({
    ...bucket,
    mailboxes: [],
  }));
  const bucketByKey = new Map(buckets.map((bucket) => [bucket.from.toISOString(), bucket]));

  rows.forEach((row) => {
    const key = getBucketKey(new Date(row._id.minute), bucketMinutes);
    const bucket = bucketByKey.get(key);
    if (!bucket) return;

    const accountId = String(row._id.from || "");
    const email = accountById.get(accountId)?.email || null;
    const existing = bucket.mailboxes.find((mailbox) => mailbox.accountId === accountId);
    if (existing) {
      existing.sent += Number(row.sent || 0);
    } else {
      bucket.mailboxes.push({
        accountId,
        email,
        sent: Number(row.sent || 0),
      });
    }
    bucket.sent += Number(row.sent || 0);
  });

  return {
    bucketMinutes,
    windowFrom: window.from,
    windowTo: window.to,
    buckets,
  };
}

function getExpectedSendTimeline({ schedule, window, bucketMinutes, delayMinutes, relevantMailboxCount, dailyLimit }) {
  const buckets = buildEmptyBuckets(window, bucketMinutes);
  let cumulativeExpected = 0;

  return {
    bucketMinutes,
    windowFrom: window.from,
    windowTo: window.to,
    buckets: buckets.map((bucket) => {
      const scheduledMinutes = getScheduledMinutesInWindow(schedule, {
        from: new Date(Math.max(bucket.from.getTime(), window.from.getTime())),
        to: new Date(Math.min(bucket.to.getTime(), window.to.getTime())),
      });
      let expected = Math.floor(scheduledMinutes / delayMinutes) * relevantMailboxCount;

      if (dailyLimit > 0) {
        const remaining = Math.max(0, dailyLimit - cumulativeExpected);
        expected = Math.min(expected, remaining);
      }

      cumulativeExpected += expected;
      return {
        from: bucket.from,
        to: bucket.to,
        expected,
      };
    }),
  };
}

function getSharedAdjustedExpectedSendTimeline({
  schedule,
  window,
  bucketMinutes,
  delayMinutes,
  accounts,
  usageByAccountId,
  dailyLimit,
  mailboxEmail,
}) {
  const relevantAccounts = accounts.filter((account) =>
    mailboxEmail ? account.email === normalizeEmail(mailboxEmail) : account.isOperational
  );
  const buckets = buildEmptyBuckets(window, bucketMinutes);
  let cumulativeExpected = 0;

  return {
    bucketMinutes,
    windowFrom: window.from,
    windowTo: window.to,
    buckets: buckets.map((bucket) => {
      const scheduledMinutes = getScheduledMinutesInWindow(schedule, {
        from: new Date(Math.max(bucket.from.getTime(), window.from.getTime())),
        to: new Date(Math.min(bucket.to.getTime(), window.to.getTime())),
      });
      const turnsPerMailbox = Math.floor(scheduledMinutes / delayMinutes);
      let expected = relevantAccounts.reduce((sum, account) => {
        const usage = account.accountId ? usageByAccountId.get(String(account.accountId)) : null;
        const divisor = Math.max(1, Number(usage?.activeCampaignUsageCount || 1));
        return sum + Math.floor(turnsPerMailbox / divisor);
      }, 0);

      if (dailyLimit > 0) {
        const remaining = Math.max(0, dailyLimit - cumulativeExpected);
        expected = Math.min(expected, remaining);
      }

      cumulativeExpected += expected;
      return {
        from: bucket.from,
        to: bucket.to,
        expected,
      };
    }),
  };
}

async function getRecentErrorSummary(window) {
  const rows = await CampaignErrorLog.aggregate([
    {
      $match: {
        createdAt: { $gte: window.from, $lte: window.to },
      },
    },
    {
      $group: {
        _id: "$errorType",
        count: { $sum: 1 },
        lastAt: { $max: "$createdAt" },
      },
    },
    { $sort: { count: -1 } },
    { $limit: 8 },
  ]).option({ maxTimeMS: QUERY_TIMEOUT_MS });

  return rows.map((row) => ({
    errorType: row._id || "unknown",
    count: row.count,
    lastAt: row.lastAt,
  }));
}

async function getAlertOverviewRows({ window, limit }) {
  const fetchLimit = Math.min(Math.max(limit * 5, 100), 500);
  const campaignAlertFilter = {
    status: "active",
    alertType: {
      $in: [
        "campaign_stuck",
        "all_accounts_disconnected",
        "campaign_accounts_degraded",
        "daily_limit_exhausted",
        "high_error_rate",
        "no_leads_remaining",
        "schedule_misconfiguration",
      ],
    },
  };
  const [activeCount, criticalActiveCount, alertRows] = await Promise.all([
    withQueryTimeout(AdminAlert.countDocuments(campaignAlertFilter)),
    withQueryTimeout(AdminAlert.countDocuments({
      ...campaignAlertFilter,
      severity: { $in: ["critical", "high"] },
    })),
    withQueryTimeout(AdminAlert.find(campaignAlertFilter)
    .sort({ createdAt: -1 })
    .limit(fetchLimit)
    .select("campaignId workspaceId alertType severity status message details occurrenceCount createdAt lastOccurredAt")
    .populate({
      path: "campaignId",
      select: "name status isLaunched lastEmailSent createdBy workspaceId options endDate runUntilComplete",
      populate: [
        { path: "createdBy", select: "email" },
        { path: "workspaceId", select: "name" },
      ],
    })
      .lean()),
  ]);

  const relevantRows = alertRows.filter(isRelevantCampaignAlertRow);
  const recentRows = relevantRows
    .filter((alert) => isAlertInWindow(alert, window))
    .slice(0, limit);

  return {
    activeCount,
    criticalActiveCount,
    rows: recentRows.map((alert) => ({
      alertId: alert._id,
      alertType: alert.alertType,
      severity: alert.severity,
      status: alert.status,
      message: alert.message,
      occurrenceCount: alert.occurrenceCount,
      createdAt: alert.createdAt,
      lastOccurredAt: alert.lastOccurredAt,
      presentation: attachAlertPresentation(alert).presentation,
      campaign: alert.campaignId ? buildOverviewCampaignRow(alert.campaignId) : null,
    })),
  };
}

async function getStaleSendingCandidates({ now, limit }) {
  const staleSince = new Date(now.getTime() - 30 * 60 * 1000);
  const candidateLimit = Math.min(limit * 3, 100);
  const campaigns = await withQueryTimeout(Campaign.find({
    status: CampaignStatus.Active,
    isLaunched: true,
    $or: [
      { lastEmailSent: { $lte: staleSince } },
      { lastEmailSent: null },
      { lastEmailSent: { $exists: false } },
    ],
  }))
    .sort({ lastEmailSent: 1, updatedAt: -1 })
    .limit(candidateLimit)
    .select("name status isLaunched lastEmailSent createdBy workspaceId options")
    .populate("createdBy", "email")
    .populate("workspaceId", "name")
    .lean();

  const campaignIds = campaigns.map((campaign) => campaign._id);
  const schedules = campaignIds.length
    ? await withQueryTimeout(CampaignSchedule.find({
      campaign: { $in: campaignIds },
      isDefault: true,
    }))
      .select("campaign timezone from to sun mon tue wed thu fri sat")
      .lean()
    : [];
  const scheduleByCampaignId = new Map(
    schedules.map((schedule) => [String(schedule.campaign), schedule])
  );

  return campaigns
    .map((campaign) => {
      const scheduleState = getScheduleState(scheduleByCampaignId.get(String(campaign._id)));
      return {
        ...buildOverviewCampaignRow(campaign),
        schedule: scheduleState,
        reason: scheduleState.isWithinSchedule
          ? "active_campaign_without_recent_send"
          : "active_campaign_waiting_for_schedule",
        label: scheduleState.isWithinSchedule
          ? "Active campaign is in schedule but has no send in the last 30 minutes"
          : "Active campaign has no recent send but is outside schedule",
      };
    })
    .filter((campaign) => campaign.schedule.isWithinSchedule)
    .slice(0, limit);
}

async function getDailyLimitRows({ window, limit }) {
  const rows = await CampaignErrorLog.aggregate([
    {
      $match: {
        createdAt: { $gte: window.from, $lte: window.to },
        errorType: { $in: DAILY_LIMIT_ERROR_TYPES },
      },
    },
    {
      $group: {
        _id: "$campaignId",
        count: { $sum: 1 },
        lastAt: { $max: "$createdAt" },
        fromEmails: { $addToSet: "$fromEmail" },
      },
    },
    { $sort: { lastAt: -1 } },
    { $limit: limit },
  ]).option({ maxTimeMS: QUERY_TIMEOUT_MS });

  const campaignIds = rows.map((row) => row._id).filter(Boolean);
  const campaigns = campaignIds.length
    ? await withQueryTimeout(Campaign.find({ _id: { $in: campaignIds } }))
      .select("name status isLaunched lastEmailSent createdBy workspaceId options")
      .populate("createdBy", "email")
      .populate("workspaceId", "name")
      .lean()
    : [];
  const campaignById = new Map(campaigns.map((campaign) => [String(campaign._id), campaign]));

  return rows.map((row) => ({
    campaign: campaignById.has(String(row._id))
      ? buildOverviewCampaignRow(campaignById.get(String(row._id)))
      : { campaignId: row._id, campaignName: null },
    errorCount: row.count,
    lastAt: row.lastAt,
    fromEmails: (row.fromEmails || []).filter(Boolean).slice(0, 5),
    reason: "daily_limit_exhausted",
    label: "Campaign or mailbox hit a daily sending limit",
  }));
}

function buildOverviewCards({ campaignCounts, alerts, queueSummary, sendSummary, errorSummary, staleCandidates, dailyLimitRows }) {
  const recentErrorCount = errorSummary.reduce((sum, row) => sum + Number(row.count || 0), 0);

  return [
    {
      key: "active_campaigns",
      label: "Active campaigns",
      value: campaignCounts.activeLaunched,
      status: "neutral",
    },
    {
      key: "recent_sends",
      label: "Emails sent in window",
      value: sendSummary.selectedWindow,
      status: "neutral",
    },
    {
      key: "open_alerts",
      label: "Open campaign alerts",
      value: alerts.activeCount,
      status: alerts.criticalActiveCount > 0 ? "attention" : alerts.activeCount > 0 ? "watch" : "healthy",
    },
    {
      key: "queue_health",
      label: "Campaign queues",
      value: queueSummary.label,
      status: queueSummary.status,
    },
    {
      key: "needs_review",
      label: "Campaigns needing review",
      value: staleCandidates.length + dailyLimitRows.length,
      status: staleCandidates.length || dailyLimitRows.length ? "watch" : "healthy",
    },
    {
      key: "recent_errors",
      label: "Recent send errors",
      value: recentErrorCount,
      status: recentErrorCount > 0 ? "watch" : "healthy",
    },
  ];
}

function buildVolumeSummary(sendingMath = {}) {
  const expected = Number(
    sendingMath.expectedAdjustedCappedByDailyLimit ||
    sendingMath.expectedCappedByDailyLimit ||
    sendingMath.expectedTurns ||
    0
  );
  const actual = Number(sendingMath.actualSends || 0);
  const ratio = expected > 0 ? actual / expected : null;
  const missed = Math.max(0, expected - actual);
  let status = "not_applicable";
  let label = "No scheduled sending was expected in this window";

  if (expected > 0) {
    if (ratio >= 0.8) {
      status = "healthy";
      label = "Send volume is close to expected";
    } else if (ratio >= 0.5) {
      status = "watch";
      label = "Send volume is below expected";
    } else {
      status = "low";
      label = "Send volume is significantly below expected";
    }
  }

  return {
    status,
    label,
    expected,
    actual,
    missed,
    ratio: ratio === null ? null : Number(ratio.toFixed(4)),
  };
}

async function getCampaignOpsQueues() {
  if (campaignOpsQueues) return campaignOpsQueues;

  const [
    { campaignScheduleQueue },
    { mailboxDispatchQueue },
    { pipelineQueues },
  ] = await Promise.all([
    import("../workers/campaignQueue.js"),
    import("../workers/mailboxDispatchQueue.js"),
    import("../workers/pipelineQueue.js"),
  ]);

  campaignOpsQueues = {
    campaignScheduleQueue,
    campaignMailboxDispatchQueue: mailboxDispatchQueue,
    pipeline_q_ingest: pipelineQueues.ingest,
    pipeline_q_prepare: pipelineQueues.prepare,
    pipeline_q_send: pipelineQueues.send,
    pipeline_q_finalize: pipelineQueues.finalize,
    pipeline_q_dlq: pipelineQueues.dlq,
  };

  return campaignOpsQueues;
}

function buildCandidate(campaign) {
  return {
    campaignId: campaign?._id,
    campaignName: campaign?.name,
    status: campaign?.status,
    isLaunched: Boolean(campaign?.isLaunched),
    userEmail: campaign?.createdBy?.email || null,
    workspaceId: campaign?.workspaceId?._id || campaign?.workspaceId || null,
    workspaceName: campaign?.workspaceId?.name || null,
    lastEmailSent: campaign?.lastEmailSent || null,
  };
}

async function findCampaignCandidates({ userEmail, mailboxEmail }) {
  const normalizedUserEmail = normalizeEmail(userEmail);
  const normalizedMailboxEmail = normalizeEmail(mailboxEmail);
  const query = {};

  if (normalizedUserEmail) {
    const user = await withQueryTimeout(User.findOne({
      email: { $regex: `^${normalizedUserEmail.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`, $options: "i" },
    }))
      .select("_id email")
      .lean();
    if (!user) return [];
    query.createdBy = user._id;
  }

  if (normalizedMailboxEmail) {
    const account = await withQueryTimeout(Account.findOne({ email: normalizedMailboxEmail }))
      .select("_id email workspaceId")
      .lean();
    if (!account) return [];
    query.workspaceId = account.workspaceId;
    query["options.emailAccounts"] = normalizedMailboxEmail;
  }

  return withQueryTimeout(Campaign.find(query))
    .select("name status isLaunched workspaceId createdBy lastEmailSent options createdAt")
    .populate("createdBy", "email")
    .populate("workspaceId", "name")
    .sort({ updatedAt: -1 })
    .limit(MAX_CANDIDATES)
    .lean();
}

function titleizeReason(value) {
  return String(value || "none")
    .replace(/_/g, " ")
    .replace(/\b\w/g, (char) => char.toUpperCase());
}

function getBlockReasonLabel({ recoveryReasonCode, dispatchBlockReason } = {}) {
  const dispatchLabels = {
    blocked_mailbox_removed: "Mailbox removed",
    blocked_mailbox_quarantined: "Mailbox quarantined",
    blocked_pool_isolated: "Mailbox pool isolated",
    blocked_followup_mailbox_temporarily_unavailable: "Follow-up mailbox unavailable",
  };
  const recoveryLabels = {
    mailbox_cooldown_active: "Mailbox cooldown active",
    mailbox_quarantine_active: "Mailbox quarantine active",
    mailbox_pool_isolated: "Mailbox pool isolated",
    mailbox_followup_continuity_blocked: "Follow-up continuity blocked",
    blocked_mailbox_removed: "Mailbox removed",
  };

  if (dispatchBlockReason && dispatchBlockReason !== "none") {
    return dispatchLabels[dispatchBlockReason] || titleizeReason(dispatchBlockReason);
  }
  if (recoveryReasonCode && recoveryReasonCode !== "none") {
    return recoveryLabels[recoveryReasonCode] || titleizeReason(recoveryReasonCode);
  }
  return "Blocked from sending";
}

function buildLeadEvidence({ total, sendableNow, blockedFromSending, byStatus, topBlockReasons }) {
  const statusBreakdown = byStatus.map((row) => ({
    status: row._id || "unknown",
    label: titleizeReason(row._id || "unknown"),
    count: row.count,
  }));
  const statusCount = new Map(statusBreakdown.map((row) => [row.status, row.count]));

  return {
    total,
    sendableNow,
    blockedFromSending,
    contacted: statusCount.get(LeadStatus.Contacted) || 0,
    completed: (statusCount.get(LeadStatus.Completed) || 0) + (statusCount.get(LeadStatus.Complete) || 0),
    bounced: statusCount.get(LeadStatus.Bounced) || 0,
    unsubscribed: statusCount.get(LeadStatus.Unsubscribe) || 0,
    statusBreakdown,
    blockReasonBreakdown: topBlockReasons.map((row) => {
      const reason = {
        recoveryReasonCode: row._id?.recoveryReasonCode || "none",
        dispatchBlockReason: row._id?.dispatchBlockReason || "none",
      };
      return {
        ...reason,
        label: getBlockReasonLabel(reason),
        count: row.count,
      };
    }),
    explanation:
      "Blocked-from-sending is a delivery eligibility count and can overlap with lead status counts. Sendable now is the best support-facing count for immediate campaign capacity.",
  };
}

async function getLeadSummary(campaignId) {
  const now = new Date();
  const [
    total,
    ready,
    sendableNow,
    blocked,
    byStatus,
    topBlockReasons,
  ] = await Promise.all([
    withQueryTimeout(LeadsCampaign.countDocuments({ campaign: campaignId })),
    withQueryTimeout(LeadsCampaign.countDocuments({
      campaign: campaignId,
      status: { $in: [LeadStatus.NotContacted, LeadStatus.Contacted] },
      recoveryState: null,
      $or: [
        { nextEmailDate: { $lte: now } },
        { nextEmailDate: { $exists: false } },
        { nextEmailDate: null },
      ],
    })),
    withQueryTimeout(LeadsCampaign.countDocuments({
      campaign: campaignId,
      status: { $in: [LeadStatus.NotContacted, LeadStatus.Contacted] },
      recoveryState: null,
      dispatchBlockReason: null,
      $or: [
        { nextEmailDate: { $lte: now } },
        { nextEmailDate: { $exists: false } },
        { nextEmailDate: null },
      ],
    })),
    withQueryTimeout(LeadsCampaign.countDocuments({
      campaign: campaignId,
      $or: [
        { recoveryState: { $exists: true, $ne: null } },
        { dispatchBlockReason: { $exists: true, $ne: null } },
      ],
    })),
    LeadsCampaign.aggregate([
      { $match: { campaign: campaignId } },
      { $group: { _id: "$status", count: { $sum: 1 } } },
      { $sort: { count: -1 } },
    ]).option({ maxTimeMS: QUERY_TIMEOUT_MS }),
    LeadsCampaign.aggregate([
      {
        $match: {
          campaign: campaignId,
          $or: [
            { recoveryReasonCode: { $exists: true, $ne: null } },
            { dispatchBlockReason: { $exists: true, $ne: null } },
          ],
        },
      },
      {
        $group: {
          _id: {
            recoveryReasonCode: { $ifNull: ["$recoveryReasonCode", "none"] },
            dispatchBlockReason: { $ifNull: ["$dispatchBlockReason", "none"] },
          },
          count: { $sum: 1 },
        },
      },
      { $sort: { count: -1 } },
      { $limit: 5 },
    ]).option({ maxTimeMS: QUERY_TIMEOUT_MS }),
  ]);
  const evidence = buildLeadEvidence({
    total,
    sendableNow,
    blockedFromSending: blocked,
    byStatus,
    topBlockReasons,
  });

  return {
    total,
    ready,
    sendableNow,
    blocked,
    blockedFromSending: blocked,
    byStatus: byStatus.map((row) => ({ status: row._id || "unknown", count: row.count })),
    topBlockReasons: topBlockReasons.map((row) => ({
      recoveryReasonCode: row._id?.recoveryReasonCode || "none",
      dispatchBlockReason: row._id?.dispatchBlockReason || "none",
      label: getBlockReasonLabel({
        recoveryReasonCode: row._id?.recoveryReasonCode || "none",
        dispatchBlockReason: row._id?.dispatchBlockReason || "none",
      }),
      count: row.count,
    })),
    evidence,
  };
}

async function getSharedMailboxUsage({ campaign, accounts, window }) {
  const accountsWithIds = accounts.filter((account) => account.accountId);
  if (!accountsWithIds.length) return new Map();

  const workspaceId = campaign.workspaceId?._id || campaign.workspaceId;
  const accountIds = accountsWithIds.map((account) => account.accountId);
  const emails = accountsWithIds.map((account) => account.email).filter(Boolean);
  const [activeCampaigns, sendRows] = await Promise.all([
    withQueryTimeout(Campaign.find({
      workspaceId,
      status: CampaignStatus.Active,
      isLaunched: true,
      "options.emailAccounts": { $in: emails },
    }))
      .select("name status isLaunched lastEmailSent createdBy workspaceId options")
      .populate("createdBy", "email")
      .populate("workspaceId", "name")
      .lean(),
    CampaignEmail.aggregate([
      {
        $match: {
          from: { $in: accountIds },
          createdAt: { $gte: window.from, $lte: window.to },
        },
      },
      {
        $group: {
          _id: {
            from: "$from",
            campaignId: "$campaign_id",
          },
          sent: { $sum: 1 },
        },
      },
    ]).option({ maxTimeMS: QUERY_TIMEOUT_MS }),
  ]);

  const sentByAccountCampaign = new Map();
  sendRows.forEach((row) => {
    sentByAccountCampaign.set(
      `${String(row._id.from)}:${String(row._id.campaignId)}`,
      Number(row.sent || 0)
    );
  });

  const usageByAccountId = new Map();
  accountsWithIds.forEach((account) => {
    const accountId = String(account.accountId);
    const campaignsUsingMailbox = activeCampaigns.filter((activeCampaign) => {
      const campaignEmails = (activeCampaign?.options?.emailAccounts || []).map(normalizeEmail);
      return campaignEmails.includes(account.email);
    });
    const currentCampaignId = String(campaign._id);
    const currentCampaignSentInWindow = sentByAccountCampaign.get(`${accountId}:${currentCampaignId}`) || 0;
    const competingCampaigns = campaignsUsingMailbox
      .filter((activeCampaign) => String(activeCampaign._id) !== currentCampaignId)
      .map((activeCampaign) => ({
        campaignId: activeCampaign._id,
        campaignName: activeCampaign.name,
        userEmail: activeCampaign.createdBy?.email || null,
        workspaceId: activeCampaign.workspaceId?._id || activeCampaign.workspaceId || null,
        workspaceName: activeCampaign.workspaceId?.name || null,
        status: activeCampaign.status,
        isLaunched: Boolean(activeCampaign.isLaunched),
        lastEmailSent: activeCampaign.lastEmailSent || null,
        sentInWindow: sentByAccountCampaign.get(`${accountId}:${String(activeCampaign._id)}`) || 0,
      }))
      .sort((a, b) => Number(b.sentInWindow || 0) - Number(a.sentInWindow || 0));
    const otherCampaignSentInWindow = competingCampaigns.reduce(
      (sum, activeCampaign) => sum + Number(activeCampaign.sentInWindow || 0),
      0
    );
    const activeCampaignUsageCount = campaignsUsingMailbox.length || 1;

    usageByAccountId.set(accountId, {
      activeCampaignUsageCount,
      isShared: activeCampaignUsageCount > 1,
      competingCampaignCount: Math.max(0, activeCampaignUsageCount - 1),
      currentCampaignSentInWindow,
      otherCampaignSentInWindow,
      competingCampaigns: competingCampaigns.slice(0, 10),
    });
  });

  return usageByAccountId;
}

function buildSharedMailboxImpact({ accounts, usageByAccountId, activeMinutes, delayMinutes, dailyLimit, mailboxEmail }) {
  const turnsPerMailbox = Math.floor(activeMinutes / delayMinutes);
  const relevantAccounts = accounts.filter((account) =>
    mailboxEmail ? account.email === normalizeEmail(mailboxEmail) : account.isOperational
  );
  const rawExpectedTurns = turnsPerMailbox * Math.max(1, relevantAccounts.length);
  const adjustedExpectedTurns = relevantAccounts.reduce((sum, account) => {
    const usage = account.accountId ? usageByAccountId.get(String(account.accountId)) : null;
    const divisor = Math.max(1, Number(usage?.activeCampaignUsageCount || 1));
    return sum + Math.floor(turnsPerMailbox / divisor);
  }, 0);
  const expectedAdjustedCappedByDailyLimit = dailyLimit > 0
    ? Math.min(adjustedExpectedTurns, dailyLimit)
    : adjustedExpectedTurns;
  const sharedMailboxCount = relevantAccounts.filter((account) => {
    const usage = account.accountId ? usageByAccountId.get(String(account.accountId)) : null;
    return Boolean(usage?.isShared);
  }).length;
  const maxActiveCampaignUsageCount = relevantAccounts.reduce((max, account) => {
    const usage = account.accountId ? usageByAccountId.get(String(account.accountId)) : null;
    return Math.max(max, Number(usage?.activeCampaignUsageCount || 1));
  }, 1);

  return {
    hasSharedMailboxes: sharedMailboxCount > 0,
    sharedMailboxCount,
    maxActiveCampaignUsageCount,
    rawExpectedTurns,
    adjustedExpectedTurns,
    expectedAdjustedCappedByDailyLimit,
    rawVsAdjustedDelta: Math.max(0, rawExpectedTurns - adjustedExpectedTurns),
    explanation: sharedMailboxCount > 0
      ? "One or more mailboxes are shared with other active campaigns, so this campaign cannot receive every raw mailbox turn."
      : "No active shared-mailbox capacity split detected for this scope.",
  };
}

async function getMailboxRows({ campaign, accounts, window, mailboxEmail, schedule, usageByAccountId = new Map() }) {
  const campaignId = campaign._id;
  const normalizedMailboxEmail = normalizeEmail(mailboxEmail);
  return Promise.all(
    accounts
      .filter((entry) => !normalizedMailboxEmail || entry.email === normalizedMailboxEmail)
      .map(async (entry) => {
        if (!entry.accountId) {
          return {
            email: entry.email,
            accountId: null,
            provider: null,
            status: "missing",
            eEngineStatus: null,
            sendRoute: null,
            warmup: null,
            dailyLimit: 0,
            sentToday: 0,
            sentInWindow: 0,
            lastSentAt: null,
            activeCampaignUsageCount: 0,
            competingCampaignCount: 0,
            currentCampaignSentInWindow: 0,
            otherCampaignSentInWindow: 0,
            competingCampaigns: [],
            isOperational: false,
            healthReason: entry.healthReason,
            quarantine: null,
          };
        }
        const [sentInWindow, sentToday, lastSent] = await Promise.all([
          withQueryTimeout(CampaignEmail.countDocuments({
            campaign_id: campaignId,
            from: entry.accountId,
            createdAt: { $gte: window.from, $lte: window.to },
          })),
          withQueryTimeout(CampaignEmail.countDocuments({
            from: entry.accountId,
            createdAt: { $gte: getStartOfToday(schedule) },
          })),
          withQueryTimeout(CampaignEmail.findOne({ from: entry.accountId }))
            .sort({ createdAt: -1 })
            .select("createdAt sent_on campaign_id")
            .lean(),
        ]);
        const sharedUsage = usageByAccountId.get(String(entry.accountId)) || {};

        return {
          email: entry.email,
          accountId: entry.accountId,
          provider: entry.provider,
          status: entry.status,
          eEngineStatus: entry.eEngineStatus || null,
          sendRoute: entry.sendRoute || null,
          warmup: entry.warmup || null,
          dailyLimit: entry.dailyLimit,
          sentToday,
          sentInWindow,
          lastSentAt: lastSent?.createdAt || lastSent?.sent_on || null,
          activeCampaignUsageCount: sharedUsage.activeCampaignUsageCount || 1,
          competingCampaignCount: sharedUsage.competingCampaignCount || 0,
          currentCampaignSentInWindow: sharedUsage.currentCampaignSentInWindow ?? sentInWindow,
          otherCampaignSentInWindow: sharedUsage.otherCampaignSentInWindow || 0,
          competingCampaigns: sharedUsage.competingCampaigns || [],
          isOperational: entry.isOperational,
          healthReason: entry.healthReason,
          quarantine: entry.quarantine,
        };
      })
  );
}

async function buildAccountRows(campaign) {
  const emails = (campaign?.options?.emailAccounts || [])
    .map(normalizeEmail)
    .filter(Boolean);
  if (!emails.length) return [];

  const accounts = await withQueryTimeout(Account.find({
    workspaceId: campaign.workspaceId,
    email: { $in: emails },
  }))
    .select("email provider status eEngineStatus isPaused warmup campaign sendRoute accountError nativeSendingLimitReachedAt campaignHealth inboundReplyHealth")
    .lean();
  const byEmail = new Map(accounts.map((account) => [normalizeEmail(account.email), account]));

  return emails.map((email) => {
    const account = byEmail.get(email);
    const health = getAccountHealth(account);
    return {
      email,
      accountId: account?._id || null,
      provider: account?.provider || null,
      status: account?.status || "missing",
      eEngineStatus: account?.eEngineStatus || null,
      isPaused: Boolean(account?.isPaused),
      warmup: account?.warmup || null,
      sendRoute: account?.sendRoute || null,
      accountError: account?.accountError || null,
      dailyLimit: Number(account?.campaign?.dailyLimit || 0),
      waitTime: Number(account?.campaign?.waitTime || 0),
      isOperational: health.isOperational,
      healthReason: health.reason,
      quarantine: account?.campaignHealth || null,
    };
  });
}

async function diagnoseCampaign({ campaignId, mailboxEmail, window, bucketMinutes }) {
  const campaign = await withQueryTimeout(Campaign.findById(campaignId))
    .populate("createdBy", "email")
    .populate("workspaceId", "name")
    .lean();
  if (!campaign) {
    const error = new Error("Campaign not found");
    error.statusCode = 404;
    throw error;
  }

  const [
    schedule,
    sequenceCount,
    accountRows,
    leadSummary,
    recentErrors,
    alerts,
    queueHealth,
  ] = await Promise.all([
    withQueryTimeout(CampaignSchedule.findOne({ campaign: campaign._id, isDefault: true })).lean(),
    withQueryTimeout(CampaignSequence.countDocuments({ campaign: campaign._id })),
    buildAccountRows(campaign),
    getLeadSummary(campaign._id),
    withQueryTimeout(CampaignErrorLog.find({ campaignId: campaign._id }))
      .sort({ createdAt: -1 })
      .limit(MAX_RECENT_ROWS)
      .select("createdAt fromEmail to errorType errorMessage statusCode")
      .lean(),
    withQueryTimeout(AdminAlert.find({ campaignId: campaign._id }))
      .sort({ createdAt: -1 })
      .limit(20)
      .select("createdAt alertType severity status message details occurrenceCount")
      .lean(),
    getQueueHealth(),
  ]);

  const sentToday = await withQueryTimeout(CampaignEmail.countDocuments({
    campaign_id: campaign._id,
    createdAt: { $gte: getStartOfToday(schedule) },
  }));
  const accountById = new Map(
    accountRows
      .filter((account) => account.accountId)
      .map((account) => [String(account.accountId), account])
  );
  const usageByAccountId = await getSharedMailboxUsage({
    campaign,
    accounts: accountRows,
    window,
  });
  const normalizedMailboxEmail = normalizeEmail(mailboxEmail);
  const scopedAccountIds = normalizedMailboxEmail
    ? accountRows
      .filter((account) => account.email === normalizedMailboxEmail && account.accountId)
      .map((account) => account.accountId)
    : [];
  const sendScopeFilter = normalizedMailboxEmail
    ? { from: { $in: scopedAccountIds } }
    : {};
  const campaignSendMatch = {
    campaign_id: campaign._id,
    ...sendScopeFilter,
  };
  const [actualSends, recentActivity, sendTimeline, mailboxTimeline] = await Promise.all([
    withQueryTimeout(CampaignEmail.countDocuments({
      ...campaignSendMatch,
      createdAt: { $gte: window.from, $lte: window.to },
    })),
    withQueryTimeout(CampaignEmail.find({
      ...campaignSendMatch,
    }))
      .sort({ createdAt: -1 })
      .limit(MAX_RECENT_ROWS)
      .populate("lead_id", "email firstName lastName status")
      .select("createdAt sent_on subject from lead_id sequence_step email_opened email_replied email_bounced")
      .lean(),
    getSendTimeline({
      window,
      bucketMinutes,
      match: campaignSendMatch,
    }),
    getMailboxSendTimeline({
      window,
      bucketMinutes,
      match: campaignSendMatch,
      accountById,
    }),
  ]);
  const scheduleState = getScheduleState(schedule);
  const activeMinutes = getScheduledMinutesInWindow(schedule, window);
  const delayMinutes = Math.max(1, Number(campaign?.options?.emailDelay || 3));
  const relevantMailboxCount = Math.max(
    1,
    accountRows.filter((account) =>
      mailboxEmail ? account.email === normalizeEmail(mailboxEmail) : account.isOperational
    ).length
  );
  const expectedTurns = Math.floor(activeMinutes / delayMinutes) * relevantMailboxCount;
  const dailyLimit = Number.parseInt(campaign?.options?.dailyMaxLimit || "0", 10) || 0;
  const expectedCappedByDailyLimit = dailyLimit > 0 ? Math.min(expectedTurns, dailyLimit) : expectedTurns;
  const sharedMailboxImpact = buildSharedMailboxImpact({
    accounts: accountRows,
    usageByAccountId,
    activeMinutes,
    delayMinutes,
    dailyLimit,
    mailboxEmail,
  });
  const sendingMath = {
    windowFrom: window.from,
    windowTo: window.to,
    activeScheduleMinutes: activeMinutes,
    delayMinutes,
    relevantMailboxCount,
    expectedTurns,
    expectedCappedByDailyLimit,
    expectedAdjustedForSharedMailboxes: sharedMailboxImpact.adjustedExpectedTurns,
    expectedAdjustedCappedByDailyLimit: sharedMailboxImpact.expectedAdjustedCappedByDailyLimit,
    sharedMailboxImpact,
    actualSends,
    actualVsExpectedRatio:
      expectedCappedByDailyLimit > 0
        ? Number((actualSends / expectedCappedByDailyLimit).toFixed(4))
        : null,
    actualVsSharedAdjustedExpectedRatio:
      sharedMailboxImpact.expectedAdjustedCappedByDailyLimit > 0
        ? Number((actualSends / sharedMailboxImpact.expectedAdjustedCappedByDailyLimit).toFixed(4))
        : null,
    missedExpectedSends: Math.max(0, expectedCappedByDailyLimit - actualSends),
    missedSharedAdjustedExpectedSends: Math.max(
      0,
      sharedMailboxImpact.expectedAdjustedCappedByDailyLimit - actualSends
    ),
  };
  const expectedSendTimeline = getExpectedSendTimeline({
    schedule,
    window,
    bucketMinutes,
    delayMinutes,
    relevantMailboxCount,
    dailyLimit,
  });
  const expectedAdjustedSendTimeline = getSharedAdjustedExpectedSendTimeline({
    schedule,
    window,
    bucketMinutes,
    delayMinutes,
    accounts: accountRows,
    usageByAccountId,
    dailyLimit,
    mailboxEmail,
  });
  const volumeSummary = buildVolumeSummary(sendingMath);
  const queueSummary = buildQueueSummary(queueHealth);
  const chart = buildChartMetadata({
    window,
    bucketMinutes,
    sharedMailboxImpact,
  });

  const mailboxRows = await getMailboxRows({
    campaign,
    accounts: accountRows,
    window,
    mailboxEmail,
    schedule,
    usageByAccountId,
  });
  const operationalStatus = getOperationalStatus({
    campaign,
    scheduleState,
    accounts: accountRows,
    leadSummary,
    sequenceCount,
    sentToday,
  });
  const diagnosis = chooseDiagnosis({
    campaign,
    scheduleState,
    accounts: accountRows,
    leadSummary,
    sequenceCount,
    sentToday,
    sendingMath,
    queueHealth,
    mailboxEmail,
  });
  const escalation = buildEscalation(diagnosis);

  return {
    summary: {
      diagnosisCode: diagnosis.code,
      operationalStatus: operationalStatus.status,
      operationalLabel: operationalStatus.label,
      dbStatus: campaign.status,
      isLaunched: Boolean(campaign.isLaunched),
      lowVolumeSuspected: diagnosis.code.startsWith("low_volume"),
    },
    escalation,
    supportReason: diagnosis.supportReason,
    supportRecommendedAction: diagnosis.supportRecommendedAction,
    campaign: {
      campaignId: campaign._id,
      campaignName: campaign.name,
      userEmail: campaign.createdBy?.email || null,
      workspaceId: campaign.workspaceId?._id || campaign.workspaceId || null,
      workspaceName: campaign.workspaceId?.name || null,
      status: campaign.status,
      isLaunched: Boolean(campaign.isLaunched),
      lastEmailSent: campaign.lastEmailSent || null,
      dailyLimit,
      emailDelay: campaign?.options?.emailDelay || null,
      randomDelay: campaign?.options?.randomDelay || null,
    },
    schedule: scheduleState,
    sendingMath,
    volumeSummary,
    chart,
    analytics: {
      bucketMinutes,
      chart,
      sendTimeline,
      expectedSendTimeline,
      expectedAdjustedSendTimeline,
      mailboxTimeline,
    },
    mailboxes: mailboxRows,
    leads: leadSummary,
    leadEvidence: leadSummary.evidence,
    queues: queueHealth,
    queueSummary,
    alerts: alerts.map(attachAlertPresentation),
    recentActivity: recentActivity.map((email) => ({
      createdAt: email.createdAt,
      sentOn: email.sent_on || null,
      subject: email.subject || null,
      fromEmail: accountById.get(String(email.from || ""))?.email || null,
      leadEmail: email.lead_id?.email || null,
      sequenceStep: email.sequence_step || null,
      opened: Boolean(email.email_opened),
      replied: Boolean(email.email_replied),
      bounced: Boolean(email.email_bounced),
    })),
    recentErrors,
    devEvidence: {
      queueHealth,
      recentErrorCount: recentErrors.length,
      alertCount: alerts.length,
      sequenceCount,
      accountHealthReasons: accountRows.map((account) => ({
        email: account.email,
        reason: account.healthReason,
      })),
      leadTopBlockReasons: leadSummary.topBlockReasons,
      leadEvidence: leadSummary.evidence,
      queueSummary,
      volumeSummary,
      sharedMailboxImpact,
      escalation,
    },
    generatedAt: new Date(),
  };
}

export async function getCampaignOpsOverview(query = {}) {
  const window = clampWindow(query);
  const limit = parseOverviewLimit(query.limit);
  const bucketMinutes = parseBucketMinutes(query.bucketMinutes, window);
  const cacheKey = getOverviewCacheKey({ ...query, limit, bucketMinutes }, window);
  const cached = getCachedOverview(cacheKey);
  if (cached) return cached;

  const queueHealth = await getQueueHealth();
  const queueSummary = buildQueueSummary(queueHealth);
  const chart = buildChartMetadata({
    window,
    bucketMinutes,
    sharedMailboxImpact: null,
  });

  const [
    campaignCounts,
    sendSummary,
    errorSummary,
    alerts,
    staleCandidates,
    dailyLimitRows,
    queueFailureSamples,
    sendTimeline,
  ] = await Promise.all([
    getCampaignStatusCounts(),
    getRecentSendSummary(window),
    getRecentErrorSummary(window),
    getAlertOverviewRows({ window, limit }),
    getStaleSendingCandidates({ now: window.to, limit }),
    getDailyLimitRows({ window, limit }),
    getQueueFailureSamples(queueHealth, 5),
    getSendTimeline({ window, bucketMinutes }),
  ]);

  const cards = buildOverviewCards({
    campaignCounts,
    alerts,
    queueSummary,
    sendSummary,
    errorSummary,
    staleCandidates,
    dailyLimitRows,
  });

  const attentionRows = [
    ...alerts.rows.map((row) => ({
      type: "alert",
      severity: row.severity,
      status: row.status,
      reason: row.alertType,
      label: row.message,
      createdAt: row.createdAt,
      campaign: row.campaign,
      source: row,
    })),
    ...dailyLimitRows.map((row) => ({
      type: "daily_limit",
      severity: "medium",
      status: "watch",
      reason: row.reason,
      label: row.label,
      createdAt: row.lastAt,
      campaign: row.campaign,
      source: row,
    })),
    ...staleCandidates.map((row) => ({
      type: "stale_send",
      severity: "medium",
      status: "watch",
      reason: row.reason,
      label: row.label,
      createdAt: row.lastEmailSent || null,
      campaign: row,
      source: row,
    })),
  ]
    .sort((a, b) => new Date(b.createdAt || 0).getTime() - new Date(a.createdAt || 0).getTime())
    .slice(0, limit);

  return setCachedOverview(cacheKey, {
    mode: "overview",
    window,
    summary: {
      operationalStatus: queueSummary.status === "attention" ? "attention" : "monitoring",
      operationalLabel: queueSummary.status === "attention"
        ? "Campaign queues need attention"
        : "Campaign operations overview",
      activeCampaigns: campaignCounts.activeLaunched,
      openAlerts: alerts.activeCount,
      criticalOpenAlerts: alerts.criticalActiveCount,
      recentSends: sendSummary,
      recentErrorTypes: errorSummary.length,
      attentionRows: attentionRows.length,
    },
    cards,
    campaignCounts,
    queues: queueHealth,
    queueSummary,
    queueFailureSamples,
    chart,
    analytics: {
      bucketMinutes,
      chart,
      sendTimeline,
    },
    alerts,
    sendSummary,
    errorSummary,
    staleCandidates,
    dailyLimitRows,
    attentionRows,
    generatedAt: new Date(),
  });
}

export async function diagnoseCampaignOps(query = {}) {
  const hasSearchKey = Boolean(
    query.campaignId || query.campaignUrl || query.userEmail || query.mailboxEmail
  );
  if (!hasSearchKey) {
    const error = new Error("At least one search key is required");
    error.statusCode = 400;
    throw error;
  }

  const window = clampWindow(query);
  const bucketMinutes = parseBucketMinutes(query.bucketMinutes, window);
  const cacheKey = getCacheKey({ ...query, bucketMinutes }, window);
  const cached = getCachedDiagnosis(cacheKey);
  if (cached) return cached;
  const campaignId = extractCampaignId(query);

  if (campaignId) {
    return setCachedDiagnosis(cacheKey, {
      mode: "diagnosis",
      window,
      ...(await diagnoseCampaign({
        campaignId,
        mailboxEmail: query.mailboxEmail,
        window,
        bucketMinutes,
      })),
    });
  }

  const candidates = await findCampaignCandidates(query);
  if (candidates.length === 1) {
    return setCachedDiagnosis(cacheKey, {
      mode: "diagnosis",
      window,
      ...(await diagnoseCampaign({
        campaignId: candidates[0]._id,
        mailboxEmail: query.mailboxEmail,
        window,
        bucketMinutes,
      })),
    });
  }

  logger.info("[CampaignOps] Returning campaign candidates without deep diagnosis", {
    candidateCount: candidates.length,
    userEmail: query.userEmail || null,
    mailboxEmail: query.mailboxEmail || null,
  });

  return setCachedDiagnosis(cacheKey, {
    mode: "candidates",
    summary: {
      diagnosisCode: candidates.length ? "multiple_campaigns_found" : "no_campaigns_found",
      operationalStatus: candidates.length ? "needs_selection" : "not_found",
      operationalLabel: candidates.length ? "Select a campaign" : "No campaign found",
    },
    supportReason: candidates.length
      ? "Multiple campaigns matched. Select one campaign to run detailed diagnosis."
      : "No campaign matched the provided search.",
    supportRecommendedAction: candidates.length
      ? "Open one campaign result to view exact sending diagnosis."
      : "Verify the user email, mailbox email, or campaign URL.",
    candidates: candidates.map(buildCandidate),
    window,
    generatedAt: new Date(),
  });
}
