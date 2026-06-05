import Campaign from '../campaigns/models/campaign.model.js';
import LeadsCampaign from '../leads/models/leads-campaign.model.js';
import Account from '../account/models/account.model.js';
import CampaignEmail from '../campaigns/models/campaign-email.model.js';
import CampaignSchedule from '../campaigns/models/campaign-schedule.model.js';
import CampaignSequence from '../campaigns/models/campaign-sequence.model.js';
import LeadStatus from '../leads/enum/lead-status.enum.js';
import AdminAlert from './model/admin-alert.model.js';
import AlertDetectionState from './model/alert-detection-state.model.js';
import { getAccountArchitectureHealthSnapshot } from '../account/account-architecture-health.service.js';
import logger from '../common/utils/logger.js';
import moment from 'moment-timezone';

/**
 * Alert Detection Service
 * Production-ready alert detection with:
 * - Batch processing for efficiency
 * - Deduplication to prevent alert spam
 * - Auto-resolution when issues clear
 * - Timeouts and error handling
 */

const DETECTION_CONFIG = {
  BATCH_SIZE: parseInt(process.env.ALERT_DETECTION_BATCH_SIZE) || 50,
  STUCK_THRESHOLD_MINUTES: 30,
  HIGH_ERROR_RATE_THRESHOLD: 0.3, // 30%
  ALERT_COOLDOWN_MINUTES: 60, // Don't re-alert for same issue within 1 hour
  QUERY_TIMEOUT_MS: parseInt(process.env.ALERT_QUERY_TIMEOUT_MS) || 5000
};

const CAMPAIGN_ALERT_TYPES = [
  'campaign_stuck',
  'all_accounts_disconnected',
  'campaign_accounts_degraded',
  'daily_limit_exhausted',
  'no_leads_remaining',
  'high_error_rate'
];

const TERMINAL_LEAD_STATUSES = [
  LeadStatus.Completed,
  LeadStatus.Complete,
  LeadStatus.Bounced,
  LeadStatus.Unsubscribe
];

/**
 * Detect campaign stuck (no sends in X minutes during active schedule)
 */
async function detectCampaignStuck(campaign, readiness) {
  try {
    if (!isCampaignSendReady(readiness)) {
      return null;
    }

    const schedule = await getDefaultSchedule(campaign._id);
    if (!schedule) {
      return null; // Not in schedule, not an issue
    }

    const now = getScheduleNow(schedule);
    const thresholdTime = new Date(now.toDate().getTime() - DETECTION_CONFIG.STUCK_THRESHOLD_MINUTES * 60 * 1000);

    if (!isWithinSchedule(schedule, now)) {
      return null; // Not in schedule, not an issue
    }

    const lastEmail = await CampaignEmail.findOne({ campaign_id: campaign._id })
      .sort({ createdAt: -1 })
      .select('createdAt')
      .lean()
      .maxTimeMS(DETECTION_CONFIG.QUERY_TIMEOUT_MS);

    const lastActivity =
      lastEmail?.createdAt ||
      campaign.lastEmailSent ||
      campaign.updatedAt ||
      campaign.createdAt;
    if (lastActivity > thresholdTime) {
      return null; // Recent activity, all good
    }

    return {
      type: 'campaign_stuck',
      severity: 'critical',
      message: `Campaign "${campaign.name}" has not sent emails in ${DETECTION_CONFIG.STUCK_THRESHOLD_MINUTES} minutes during active schedule`,
      details: {
        lastActivity,
        expectedSchedule: summarizeSchedule(schedule),
        currentTime: now.toDate()
      }
    };
  } catch (error) {
    logger.error('[Alert Detection] Error detecting stuck campaign', { campaignId: campaign._id, error: error.message });
    return null;
  }
}

/**
 * Detect all accounts disconnected/invalid
 */
async function detectAllAccountsDisconnected(campaign) {
  try {
    const campaignEmails = normalizeCampaignEmailAccounts(campaign?.options?.emailAccounts);
    if (campaignEmails.length === 0) {
      return {
        type: 'all_accounts_disconnected',
        severity: 'critical',
        message: `Campaign "${campaign.name}" has no email accounts configured`,
        details: { accountCount: 0 }
      };
    }

    const accounts = await Account.find({
      email: { $in: campaignEmails },
      workspaceId: campaign.workspaceId
    })
    .select('email status provider isPaused')
    .lean()
    .maxTimeMS(DETECTION_CONFIG.QUERY_TIMEOUT_MS);

    if (accounts.length === 0) {
      return {
        type: 'all_accounts_disconnected',
        severity: 'critical',
        message: `Campaign "${campaign.name}" has no email accounts configured`,
        details: { accountCount: 0 }
      };
    }

    const validAccounts = accounts.filter((acc) => isAccountOperational(acc));

    if (validAccounts.length === 0) {
      return {
        type: 'all_accounts_disconnected',
        severity: 'critical',
        message: `Campaign "${campaign.name}" has ${campaignEmails.length} accounts configured but none are operational`,
        details: {
          totalAccounts: campaignEmails.length,
          resolvedAccounts: accounts.length,
          validAccounts: 0,
          accountStatuses: accounts.map((a) => ({
            email: a.email,
            provider: a.provider,
            status: a.status,
            isPaused: Boolean(a.isPaused)
          }))
        }
      };
    }

    return null;
  } catch (error) {
    logger.error('[Alert Detection] Error detecting account disconnection', { campaignId: campaign._id, error: error.message });
    return null;
  }
}

async function detectAccountsDegraded(campaign) {
  try {
    const campaignEmails = normalizeCampaignEmailAccounts(campaign?.options?.emailAccounts);
    if (campaignEmails.length === 0) {
      return null;
    }

    const accounts = await Account.find({
      email: { $in: campaignEmails },
      workspaceId: campaign.workspaceId
    })
      .select('email status provider isPaused sendRoute accountError eEngineStatus inboundReplyHealth')
      .lean()
      .maxTimeMS(DETECTION_CONFIG.QUERY_TIMEOUT_MS);

    const degradedAccounts = accounts
      .map((account) => ({ account, health: getAdminAccountHealth(account) }))
      .filter(({ health }) => health.degraded);

    if (degradedAccounts.length === 0) {
      return null;
    }

    return {
      type: 'campaign_accounts_degraded',
      severity: degradedAccounts.length === campaignEmails.length ? 'critical' : 'high',
      message: `Campaign "${campaign.name}" has ${degradedAccounts.length}/${campaignEmails.length} degraded account(s)`,
      details: {
        totalAccounts: campaignEmails.length,
        degradedAccounts: degradedAccounts.map(({ account, health }) => ({
          email: account.email,
          provider: account.provider,
          status: account.status,
          reason: health.reason
        }))
      }
    };
  } catch (error) {
    logger.error('[Alert Detection] Error detecting degraded accounts', { campaignId: campaign._id, error: error.message });
    return null;
  }
}

/**
 * Detect daily limit exhausted early
 */
async function detectDailyLimitExhausted(campaign) {
  try {
    const dailyLimit = parseInt(campaign.options?.dailyMaxLimit || campaign.options?.dailyLimit || 0, 10) || 0;
    if (dailyLimit === 0) {
      return null; // No limit configured
    }

    const schedule = await getDefaultSchedule(campaign._id);
    if (!schedule) {
      return null;
    }

    const now = getScheduleNow(schedule);
    if (!isWithinSchedule(schedule, now)) {
      return null;
    }

    const today = now.clone().startOf('day').utc().toDate();

    const sentToday = await CampaignEmail.countDocuments({
      campaign_id: campaign._id,
      createdAt: { $gte: today }
    })
    .maxTimeMS(DETECTION_CONFIG.QUERY_TIMEOUT_MS);

    if (sentToday >= dailyLimit) {
      return {
        type: 'daily_limit_exhausted',
        severity: 'high',
        message: `Campaign "${campaign.name}" reached daily limit (${dailyLimit}) but schedule is still active`,
        details: {
          dailyLimit,
          sentToday,
          currentTime: now.toDate()
        }
      };
    }

    return null;
  } catch (error) {
    logger.error('[Alert Detection] Error detecting daily limit', { campaignId: campaign._id, error: error.message });
    return null;
  }
}

/**
 * Detect no leads remaining
 */
async function detectNoLeadsRemaining(campaign, readiness) {
  try {
    const remainingLeads = Number(readiness?.remainingLeadCount ?? 0);

    if (remainingLeads === 0 && campaign.status === 'active') {
      return {
        type: 'no_leads_remaining',
        severity: 'high',
        message: `Campaign "${campaign.name}" has no leads remaining but is still active`,
        details: { remainingLeads: 0 }
      };
    }

    return null;
  } catch (error) {
    logger.error('[Alert Detection] Error detecting leads remaining', { campaignId: campaign._id, error: error.message });
    return null;
  }
}

/**
 * Detect high error rate in last hour
 */
async function detectHighErrorRate(campaign) {
  try {
    const oneHourAgo = new Date(Date.now() - 60 * 60 * 1000);

    const [successCount, errorCount] = await Promise.all([
      CampaignEmail.countDocuments({
        campaign_id: campaign._id,
        createdAt: { $gte: oneHourAgo }
      }).maxTimeMS(DETECTION_CONFIG.QUERY_TIMEOUT_MS),
      LeadsCampaign.countDocuments({
        campaign: campaign._id,
        isFailed: true,
        updatedAt: { $gte: oneHourAgo }
      }).maxTimeMS(DETECTION_CONFIG.QUERY_TIMEOUT_MS)
    ]);

    const totalAttempts = successCount + errorCount;
    if (totalAttempts === 0) {
      return null; // No activity in last hour
    }

    const errorRate = errorCount / totalAttempts;
    if (errorRate >= DETECTION_CONFIG.HIGH_ERROR_RATE_THRESHOLD) {
      return {
        type: 'high_error_rate',
        severity: 'high',
        message: `Campaign "${campaign.name}" has high error rate: ${(errorRate * 100).toFixed(1)}% (${errorCount}/${totalAttempts}) in last hour`,
        details: {
          errorRate: errorRate.toFixed(3),
          errorCount,
          successCount,
          totalAttempts
        }
      };
    }

    return null;
  } catch (error) {
    logger.error('[Alert Detection] Error detecting error rate', { campaignId: campaign._id, error: error.message });
    return null;
  }
}

/**
 * Check if current time is within schedule
 */
function isWithinSchedule(schedule, now) {
  if (!schedule) {
    return false;
  }

  const tzNow = moment.isMoment(now)
    ? now.clone()
    : moment(now);
  const dayKey = tzNow.format('ddd').toLowerCase();
  if (!schedule?.[dayKey]) {
    return false;
  }

  const currentTimeMinutes = tzNow.hours() * 60 + tzNow.minutes();
  const startMinutes = parseScheduleMinutes(schedule?.from || schedule?.startTime || '09:00');
  const endMinutes = parseScheduleMinutes(schedule?.to || schedule?.endTime || '17:00');

  return currentTimeMinutes >= startMinutes && currentTimeMinutes <= endMinutes;
}

function parseScheduleMinutes(value) {
  const parsed = moment(value, ['h:mm A', 'hh:mm A', 'HH:mm'], true);
  if (!parsed.isValid()) return 0;
  return parsed.hours() * 60 + parsed.minutes();
}

function getScheduleNow(schedule) {
  const timezone = schedule?.timezone?.split(' ')[0] || 'UTC';
  return moment.tz(timezone);
}

async function getDefaultSchedule(campaignId) {
  return CampaignSchedule.findOne({
    campaign: campaignId,
    isDefault: true
  })
    .lean()
    .maxTimeMS(DETECTION_CONFIG.QUERY_TIMEOUT_MS);
}

function summarizeSchedule(schedule) {
  if (!schedule) return null;
  return {
    timezone: schedule.timezone,
    from: schedule.from,
    to: schedule.to,
    mon: Boolean(schedule.mon),
    tue: Boolean(schedule.tue),
    wed: Boolean(schedule.wed),
    thu: Boolean(schedule.thu),
    fri: Boolean(schedule.fri),
    sat: Boolean(schedule.sat),
    sun: Boolean(schedule.sun)
  };
}

function normalizeCampaignEmailAccounts(accounts = []) {
  return (Array.isArray(accounts) ? accounts : [])
    .map((value) => String(value || '').trim().toLowerCase())
    .filter((value) => value.includes('@'));
}

function isCampaignRunnable(campaign, now = new Date()) {
  if (!campaign || (campaign.status !== 'active' && campaign.status !== 'running')) {
    return false;
  }

  if (campaign.isLaunched !== true) {
    return false;
  }

  if (campaign.endDate && campaign.runUntilComplete !== true && new Date(campaign.endDate) < now) {
    return false;
  }

  return true;
}

async function getCampaignAlertReadiness(campaign) {
  const campaignEmails = normalizeCampaignEmailAccounts(campaign?.options?.emailAccounts);
  const [sequenceCount, remainingLeadCount] = await Promise.all([
    CampaignSequence.countDocuments({ campaign: campaign._id })
      .maxTimeMS(DETECTION_CONFIG.QUERY_TIMEOUT_MS),
    LeadsCampaign.countDocuments({
      campaign: campaign._id,
      status: { $nin: TERMINAL_LEAD_STATUSES }
    }).maxTimeMS(DETECTION_CONFIG.QUERY_TIMEOUT_MS)
  ]);

  return {
    isRunnable: isCampaignRunnable(campaign),
    emailAccountCount: campaignEmails.length,
    sequenceCount,
    remainingLeadCount
  };
}

function isCampaignSendReady(readiness) {
  return Boolean(
    readiness?.isRunnable &&
    readiness.emailAccountCount > 0 &&
    readiness.sequenceCount > 0 &&
    readiness.remainingLeadCount > 0
  );
}

function isAccountOperational(account) {
  const health = getAdminAccountHealth(account);
  return health.operational;
}

function getAdminAccountHealth(account) {
  const snapshot = getAccountArchitectureHealthSnapshot(account);
  const nativeInboundBroken = snapshot.hasNativeInboundBroken;
  const operational =
    (account?.status === 'active' || account?.status === 'connected') &&
    !account?.isPaused &&
    !snapshot.needsReconnect &&
    !nativeInboundBroken;

  let reason = null;
  if (account?.isPaused) {
    reason = 'paused';
  } else if (snapshot.needsReconnect) {
    reason = snapshot.reconnectReason || 'reconnect_required';
  } else if (nativeInboundBroken) {
    reason = account?.inboundReplyHealth?.statusReason || 'native_inbound_broken';
  } else if (account?.status !== 'active' && account?.status !== 'connected') {
    reason = account?.status || 'not_connected';
  }

  return {
    operational,
    degraded: !operational,
    reason
  };
}

/**
 * Check if alert should be fired (respects cooldown)
 */
async function shouldFireAlert(campaignId, alertType) {
  try {
    const state = await AlertDetectionState.findOne({
      campaignId,
      alertType
    }).lean();

    if (!state) {
      return true; // Never fired before, fire it
    }

    const cooldownTime = new Date(Date.now() - DETECTION_CONFIG.ALERT_COOLDOWN_MINUTES * 60 * 1000);
    return state.lastTriggeredAt < cooldownTime;
  } catch (error) {
    logger.error('[Alert Detection] Error checking alert cooldown', { campaignId, alertType, error: error.message });
    return false; // Safe default: don't fire on error
  }
}

/**
 * Record alert was fired
 */
async function recordAlertFired(campaignId, alertType) {
  try {
    await AlertDetectionState.findOneAndUpdate(
      { campaignId, alertType },
      {
        $set: { lastTriggeredAt: new Date() },
        $inc: { triggerCount: 1 }
      },
      { upsert: true }
    );
  } catch (error) {
    logger.error('[Alert Detection] Error recording alert fired', { campaignId, alertType, error: error.message });
  }
}

/**
 * Create or update alert (deduplication)
 */
async function createOrUpdateAlert(campaignId, workspaceId, alertData) {
  try {
    const existing = await AdminAlert.findOne({
      campaignId,
      alertType: alertData.type,
      status: 'active'
    });

    if (existing) {
      // Update existing alert
      existing.lastOccurredAt = new Date();
      existing.occurrenceCount += 1;
      existing.details = alertData.details;
      await existing.save();

      logger.info('[Alert Detection] Updated existing alert', {
        alertId: existing._id,
        type: alertData.type,
        occurrences: existing.occurrenceCount
      });

      return existing;
    }

    // Create new alert
    const alert = await AdminAlert.create({
      campaignId,
      workspaceId,
      alertType: alertData.type,
      severity: alertData.severity,
      message: alertData.message,
      details: alertData.details,
      status: 'active'
    });

    logger.info('[Alert Detection] Created new alert', {
      alertId: alert._id,
      type: alertData.type,
      severity: alertData.severity
    });

    return alert;
  } catch (error) {
    logger.error('[Alert Detection] Error creating/updating alert', {
      campaignId,
      type: alertData.type,
      error: error.message
    });
    return null;
  }
}

/**
 * Auto-resolve alerts when issue is fixed
 */
async function autoResolveAlerts(campaignId, alertType) {
  try {
    const result = await AdminAlert.updateMany(
      {
        campaignId,
        alertType,
        status: 'active'
      },
      {
        $set: {
          status: 'auto_resolved',
          resolvedAt: new Date()
        }
      }
    );

    if (result.modifiedCount > 0) {
      logger.info('[Alert Detection] Auto-resolved alerts', {
        campaignId,
        alertType,
        count: result.modifiedCount
      });
    }
  } catch (error) {
    logger.error('[Alert Detection] Error auto-resolving alerts', {
      campaignId,
      alertType,
      error: error.message
    });
  }
}

/**
 * Run all detection rules for a campaign
 */
async function detectCampaignIssues(campaign) {
  if (!isCampaignRunnable(campaign)) {
    for (const alertType of CAMPAIGN_ALERT_TYPES) {
      await autoResolveAlerts(campaign._id, alertType);
    }
    return 0;
  }

  const readiness = await getCampaignAlertReadiness(campaign);
  const detectors = [
    detectCampaignStuck,
    detectAllAccountsDisconnected,
    detectAccountsDegraded,
    detectDailyLimitExhausted,
    detectNoLeadsRemaining,
    detectHighErrorRate
  ];

  const results = await Promise.allSettled(
    detectors.map(detector => detector(campaign, readiness))
  );

  const alerts = results
    .filter(r => r.status === 'fulfilled' && r.value !== null)
    .map(r => r.value);

  // Track which alert types were NOT detected (for auto-resolution)
  const detectedTypes = new Set(alerts.map(a => a.type));
  const resolvedTypes = CAMPAIGN_ALERT_TYPES.filter(t => !detectedTypes.has(t));

  // Auto-resolve alerts that are no longer issues
  for (const alertType of resolvedTypes) {
    await autoResolveAlerts(campaign._id, alertType);
  }

  // Fire alerts that should be fired
  for (const alertData of alerts) {
    const shouldFire = await shouldFireAlert(campaign._id, alertData.type);
    if (shouldFire) {
      await createOrUpdateAlert(campaign._id, campaign.workspaceId, alertData);
      await recordAlertFired(campaign._id, alertData.type);
    }
  }

  return alerts.length;
}

async function autoResolveInvalidCampaignAlerts() {
  const activeCampaignAlerts = await AdminAlert.find({
    alertType: { $in: CAMPAIGN_ALERT_TYPES },
    status: 'active'
  })
    .select('campaignId alertType')
    .populate({
      path: 'campaignId',
      select: '_id status isLaunched endDate runUntilComplete options'
    })
    .lean()
    .maxTimeMS(DETECTION_CONFIG.QUERY_TIMEOUT_MS);

  let resolvedCount = 0;
  for (const alert of activeCampaignAlerts) {
    const campaign = alert.campaignId;
    if (!campaign) {
      continue;
    }

    if (!isCampaignRunnable(campaign)) {
      await autoResolveAlerts(campaign._id, alert.alertType);
      resolvedCount += 1;
      continue;
    }

    if (alert.alertType === 'campaign_stuck') {
      const readiness = await getCampaignAlertReadiness(campaign);
      if (!isCampaignSendReady(readiness)) {
        await autoResolveAlerts(campaign._id, 'campaign_stuck');
        resolvedCount += 1;
      }
    }
  }

  return resolvedCount;
}

/**
 * Main detection function - processes campaigns in batches
 */
export async function runAlertDetection() {
  const startTime = Date.now();
  logger.info('[Alert Detection] Starting alert detection run');

  try {
    const invalidCampaignAlertsResolved = await autoResolveInvalidCampaignAlerts();

    // Get count of active campaigns
    const totalCampaigns = await Campaign.countDocuments({
      status: { $in: ['active', 'running'] },
      isLaunched: true
    });

    logger.info('[Alert Detection] Found active launched campaigns', {
      count: totalCampaigns,
      invalidCampaignAlertsResolved
    });

    let processedCount = 0;
    let alertsGenerated = 0;
    let page = 0;

    while (processedCount < totalCampaigns) {
      const batch = await Campaign.find({
        status: { $in: ['active', 'running'] },
        isLaunched: true
      })
      .select('_id name status isLaunched workspaceId options createdAt updatedAt endDate runUntilComplete lastEmailSent')
      .skip(page * DETECTION_CONFIG.BATCH_SIZE)
      .limit(DETECTION_CONFIG.BATCH_SIZE)
      .lean()
      .maxTimeMS(DETECTION_CONFIG.QUERY_TIMEOUT_MS);

      if (batch.length === 0) break;

      // Process batch in parallel (but limited)
      const batchResults = await Promise.allSettled(
        batch.map(campaign => detectCampaignIssues(campaign))
      );

      const batchAlerts = batchResults
        .filter(r => r.status === 'fulfilled')
        .reduce((sum, r) => sum + r.value, 0);

      alertsGenerated += batchAlerts;
      processedCount += batch.length;
      page++;

      logger.info('[Alert Detection] Processed batch', {
        batch: page,
        campaignsInBatch: batch.length,
        alertsInBatch: batchAlerts,
        totalProcessed: processedCount,
        totalAlerts: alertsGenerated
      });
    }

    const duration = Date.now() - startTime;
    logger.info('[Alert Detection] Completed alert detection run', {
      totalCampaigns: processedCount,
      alertsGenerated,
      durationMs: duration
    });

    return {
      success: true,
      campaignsProcessed: processedCount,
      alertsGenerated,
      durationMs: duration
    };
  } catch (error) {
    const duration = Date.now() - startTime;
    logger.error('[Alert Detection] Alert detection run failed', {
      error: error.message,
      stack: error.stack,
      durationMs: duration
    });

    return {
      success: false,
      error: error.message,
      durationMs: duration
    };
  }
}

export default {
  runAlertDetection,
  detectCampaignIssues,
  DETECTION_CONFIG
};
