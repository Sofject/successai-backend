import Campaign from '../campaigns/models/campaign.model.js';
import CampaignEmail from '../campaigns/models/campaign-email.model.js';
import CampaignSequence from '../campaigns/models/campaign-sequence.model.js';
import CampaignSchedule from '../campaigns/models/campaign-schedule.model.js';
import LeadsCampaign from '../leads/models/leads-campaign.model.js';
import Account from '../account/models/account.model.js';
import AccountStatus from '../account/enum/account-status.enum.js';
import {
  buildCampaignDeliverabilityAccountHealthRows,
  buildCampaignDeliverabilityReadinessFromAccounts,
  summarizeTopCampaignDeliverabilityIssues,
} from '../campaign-v2/campaign-deliverability-readiness.service.js';
import AdminAlert from './model/admin-alert.model.js';
import moment from 'moment-timezone';
import logger from '../common/utils/logger.js';

/**
 * Get comprehensive health status for a campaign
 * @param {string} campaignId - Campaign ID
 * @returns {Promise<Object>} Health status with checks and blockers
 */
export async function getCampaignHealthStatus(campaignId) {
  try {
    const campaign = await Campaign.findById(campaignId)
      .populate('workspaceId', 'name')
      .lean();

    if (!campaign) {
      throw new Error('Campaign not found');
    }

    const healthChecks = await performHealthChecks(campaign);
    const blockers = identifyBlockers(healthChecks);
    const lastRun = await getLastRunInfo(campaignId);

    return {
      campaign_id: campaign._id,
      campaign_name: campaign.name,
      workspace_id: campaign.workspaceId?._id,
      workspace_name: campaign.workspaceId?.name,
      db_status: campaign.status,
      operational_status: determineOperationalStatus(campaign, healthChecks),
      status: determineOverallStatus(campaign, healthChecks), // Legacy field
      health_checks: healthChecks,
      deliverability_readiness: healthChecks?.deliverability_readiness || null,
      deliverability_top_issues: summarizeTopCampaignDeliverabilityIssues(
        healthChecks?.deliverability_readiness,
        3
      ),
      blockers,
      last_run: lastRun,
      generated_at: new Date()
    };
  } catch (error) {
    logger.error('[CampaignDiagnostics] Error getting health status', {
      campaignId,
      error: error.message
    });
    throw error;
  }
}

function parseScheduleMinutes(value) {
  const parsed = moment(value, ['h:mm A', 'hh:mm A', 'HH:mm'], true);
  if (!parsed.isValid()) return 0;
  return parsed.hours() * 60 + parsed.minutes();
}

function buildEmptyRecoveryDiagnostics() {
  return {
    blocked: 0,
    temporary: 0,
    manualAttention: 0,
    dueNow: 0,
    byState: {},
    byReason: {},
    byDispatchBlockReason: {},
  };
}

function summarizeRecoveryDiagnosticsRows(rows = []) {
  const summaryByCampaign = new Map();

  for (const row of rows || []) {
    const campaignId = String(row?._id?.campaign || '');
    if (!campaignId) continue;

    const current =
      summaryByCampaign.get(campaignId) || buildEmptyRecoveryDiagnostics();
    const count = Number(row?.count || 0);
    const dueCount = Number(row?.dueCount || 0);
    const recoveryState = row?._id?.recoveryState || 'unknown';
    const recoveryReasonCode = row?._id?.recoveryReasonCode || 'unknown';
    const dispatchBlockReason = row?._id?.dispatchBlockReason || 'none';
    const temporary = row?._id?.recoveryTemporary === true;

    current.blocked += count;
    current.dueNow += dueCount;
    if (temporary) {
      current.temporary += count;
    } else {
      current.manualAttention += count;
    }

    current.byState[recoveryState] = (current.byState[recoveryState] || 0) + count;
    current.byReason[recoveryReasonCode] = (current.byReason[recoveryReasonCode] || 0) + count;
    current.byDispatchBlockReason[dispatchBlockReason] =
      (current.byDispatchBlockReason[dispatchBlockReason] || 0) + count;

    summaryByCampaign.set(campaignId, current);
  }

  return summaryByCampaign;
}

function buildLeadAvailabilityCheck(leadFacts = {}) {
  const total = Number(leadFacts?.total || 0);
  const ready = Number(leadFacts?.ready || 0);
  const recovery = {
    ...buildEmptyRecoveryDiagnostics(),
    ...(leadFacts?.recovery || {}),
  };

  if (total === 0) {
    return {
      passed: false,
      message: 'No leads in campaign',
      details: {
        total: 0,
        ready: 0,
        recoveryBlocked: 0,
        recoveryTemporary: 0,
        recoveryManualAttention: 0,
        recoveryDueNow: 0,
        recoveryByState: {},
        recoveryByReason: {},
        recoveryByDispatchBlockReason: {},
      }
    };
  }

  const message = ready > 0
    ? recovery.blocked > 0
      ? `${ready} leads ready to send (${recovery.blocked} recovery-blocked)`
      : `${ready} leads ready to send`
    : recovery.blocked > 0
      ? `No leads ready (${total} total, ${recovery.blocked} recovery-blocked)`
      : `No leads ready (${total} total)`;

  return {
    passed: ready > 0,
    message,
    details: {
      total,
      ready,
      recoveryBlocked: recovery.blocked,
      recoveryTemporary: recovery.temporary,
      recoveryManualAttention: recovery.manualAttention,
      recoveryDueNow: recovery.dueNow,
      recoveryByState: recovery.byState,
      recoveryByReason: recovery.byReason,
      recoveryByDispatchBlockReason: recovery.byDispatchBlockReason,
    }
  };
}

/**
 * Get status overview for all campaigns in a workspace
 * @param {string} workspaceId - Workspace ID (optional)
 * @returns {Promise<Array>} List of campaigns with status
 */
export async function getAllCampaignsStatus(workspaceId = null) {
  try {
    const query = {};
    if (workspaceId) {
      query.workspaceId = workspaceId;
    }

    const campaigns = await Campaign.find(query)
      .select('name status workspaceId createdBy lastEmailSent options createdAt')
      .populate('createdBy', 'email')
      .populate('workspaceId', 'name')
      .lean();

    const campaignFacts = await buildCampaignStatusFacts(campaigns);

    const statusList = campaigns.map((campaign) => {
      const campaignId = String(campaign._id);
      const healthChecks = buildHealthChecksFromFacts(campaign, campaignFacts, campaignId);
      const sentToday = campaignFacts.sentTodayByCampaign.get(campaignId) || 0;
      const issue = getMainIssue(healthChecks);
      const operationalStatus = determineOperationalStatus(campaign, healthChecks);

      return {
        campaign_id: campaign._id,
        campaign_name: campaign.name,
        workspace_id: campaign.workspaceId?._id,
        workspace_name: campaign.workspaceId?.name,
        user_email: campaign.createdBy?.email,
        db_status: campaign.status, // Actual database status (active/paused/draft/etc)
        operational_status: operationalStatus, // Runtime status (running/blocked/limited)
        status: operationalStatus, // Keep for backward compatibility
        status_indicator: getStatusIndicator(campaign, healthChecks),
        deliverability_verdict:
          healthChecks?.deliverability_readiness?.summary?.verdict || 'pass',
        deliverability_issue_count:
          Number(healthChecks?.deliverability_readiness?.summary?.issueCount || 0),
        deliverability_top_issues: summarizeTopCampaignDeliverabilityIssues(
          healthChecks?.deliverability_readiness,
          2
        ),
        issue: issue?.message || null,
        last_sent: campaign.lastEmailSent
          ? moment(campaign.lastEmailSent).fromNow()
          : 'Never',
        emails_today: sentToday,
        daily_limit: campaign.options?.dailyMaxLimit || 0
      };
    });

    return statusList;
  } catch (error) {
    logger.error('[CampaignDiagnostics] Error getting all campaigns status', {
      workspaceId,
      error: error.message
    });
    throw error;
  }
}

async function buildCampaignStatusFacts(campaigns = []) {
  const campaignIds = campaigns.map((campaign) => campaign._id);
  const campaignIdStrings = campaignIds.map((id) => String(id));
  const startOfDay = moment().startOf('day').toDate();
  const now = new Date();

  const uniqueAccountKeys = new Set();
  for (const campaign of campaigns) {
    const workspaceId = String(campaign.workspaceId?._id || campaign.workspaceId || '');
    const emailAccounts = campaign.options?.emailAccounts || [];
    for (const email of emailAccounts) {
      if (!workspaceId || !email) continue;
      uniqueAccountKeys.add(`${workspaceId}::${String(email).toLowerCase()}`);
    }
  }

  const accountFilters = Array.from(uniqueAccountKeys).map((key) => {
    const [workspaceId, email] = key.split('::');
    return { workspaceId, email };
  });

  const [accounts, schedules, leadsAgg, recoveryAgg, sequencesAgg, sentTodayAgg] = await Promise.all([
    accountFilters.length > 0
      ? Account.find({ $or: accountFilters }).lean()
      : Promise.resolve([]),
    CampaignSchedule.find({
      campaign: { $in: campaignIds },
      isDefault: true
    }).lean(),
    LeadsCampaign.aggregate([
      { $match: { campaign: { $in: campaignIds } } },
      {
        $group: {
          _id: '$campaign',
          total: { $sum: 1 },
          ready: {
            $sum: {
              $cond: [
                {
                  $or: [
                    { $in: ['$status', ['completed', 'unsubscribed', 'bounced']] },
                    { $ne: [{ $ifNull: ['$recoveryState', null] }, null] }
                  ]
                },
                0,
                1
              ]
            }
          }
        }
      }
    ]),
    LeadsCampaign.aggregate([
      {
        $match: {
          campaign: { $in: campaignIds },
          recoveryState: { $exists: true, $ne: null }
        }
      },
      {
        $project: {
          campaign: 1,
          recoveryState: '$recoveryState',
          recoveryReasonCode: { $ifNull: ['$recoveryReasonCode', 'unknown'] },
          dispatchBlockReason: { $ifNull: ['$dispatchBlockReason', 'none'] },
          recoveryTemporary: { $eq: ['$recoveryTemporary', true] },
          dueCount: {
            $cond: [
              {
                $and: [
                  { $eq: ['$recoveryTemporary', true] },
                  { $ne: [{ $ifNull: ['$recoveryEligibleAt', null] }, null] },
                  { $lte: ['$recoveryEligibleAt', now] }
                ]
              },
              1,
              0
            ]
          }
        }
      },
      {
        $group: {
          _id: {
            campaign: '$campaign',
            recoveryState: '$recoveryState',
            recoveryReasonCode: '$recoveryReasonCode',
            dispatchBlockReason: '$dispatchBlockReason',
            recoveryTemporary: '$recoveryTemporary',
          },
          count: { $sum: 1 },
          dueCount: { $sum: '$dueCount' }
        }
      }
    ]),
    CampaignSequence.aggregate([
      { $match: { campaign: { $in: campaignIds } } },
      {
        $group: {
          _id: '$campaign',
          count: { $sum: 1 },
          steps: { $push: '$step' }
        }
      }
    ]),
    CampaignEmail.aggregate([
      {
        $match: {
          campaign_id: { $in: campaignIdStrings },
          createdAt: { $gte: startOfDay }
        }
      },
      {
        $group: {
          _id: '$campaign_id',
          count: { $sum: 1 }
        }
      }
    ])
  ]);

  const accountsByWorkspaceEmail = new Map();
  for (const account of accounts) {
    const workspaceId = String(account.workspaceId || '');
    const email = String(account.email || '').toLowerCase();
    if (!workspaceId || !email) continue;
    accountsByWorkspaceEmail.set(`${workspaceId}::${email}`, account);
  }

  const schedulesByCampaign = new Map(
    schedules.map((schedule) => [String(schedule.campaign), schedule])
  );
  const leadsByCampaign = new Map(
    leadsAgg.map((row) => [String(row._id), { total: row.total || 0, ready: row.ready || 0 }])
  );
  const recoveryByCampaign = summarizeRecoveryDiagnosticsRows(recoveryAgg);
  const sequencesByCampaign = new Map(
    sequencesAgg.map((row) => [String(row._id), { count: row.count || 0, steps: row.steps || [] }])
  );
  const sentTodayByCampaign = new Map(
    sentTodayAgg.map((row) => [String(row._id), row.count || 0])
  );
  const deliverabilityByCampaign = new Map();

  const deliverabilityEntries = await Promise.all(campaigns.map(async (campaign) => {
    const campaignId = String(campaign._id);
    const workspaceId = String(campaign.workspaceId?._id || campaign.workspaceId || '');
    const emailAccounts = campaign.options?.emailAccounts || [];
    const accountHealthRows = buildCampaignDeliverabilityAccountHealthRows(
      emailAccounts
        .map((email) => accountsByWorkspaceEmail.get(`${workspaceId}::${String(email).toLowerCase()}`))
        .filter(Boolean)
    );

    const readiness = await buildCampaignDeliverabilityReadinessFromAccounts({
      emailAccounts,
      accountHealthRows,
    });
    return [campaignId, readiness];
  }));

  for (const [campaignId, readiness] of deliverabilityEntries) {
    deliverabilityByCampaign.set(campaignId, readiness);
  }

  return {
    accountsByWorkspaceEmail,
    schedulesByCampaign,
    leadsByCampaign,
    recoveryByCampaign,
    sequencesByCampaign,
    sentTodayByCampaign,
    deliverabilityByCampaign,
  };
}

function buildHealthChecksFromFacts(campaign, facts, campaignId) {
  const workspaceId = String(campaign.workspaceId?._id || campaign.workspaceId || '');
  const emailAccounts = campaign.options?.emailAccounts || [];
  const accounts = emailAccounts
    .map((email) => facts.accountsByWorkspaceEmail.get(`${workspaceId}::${String(email).toLowerCase()}`))
    .filter(Boolean);

  const accountHealthRows = buildCampaignDeliverabilityAccountHealthRows(accounts);

  const validAccounts = accountHealthRows.filter((row) => row.isOperational);
  const brokenNativeAccounts = accountHealthRows.filter((row) => row.nativeInboundBroken);
  const reconnectRequiredAccounts = accountHealthRows.filter((row) => row.health?.needsReconnect);
  const quarantinedAccounts = accountHealthRows.filter((row) => row.quarantine?.active);
  const degradedAccounts = accountHealthRows.filter((row) => !row.isOperational);
  const deliverabilityReadiness =
    facts.deliverabilityByCampaign.get(campaignId) || null;

  const accountsCheck = emailAccounts.length === 0
    ? {
        passed: false,
        message: 'No email accounts configured',
        details: { total: 0, valid: 0 }
      }
    : {
        passed: validAccounts.length > 0,
        message: validAccounts.length > 0
          ? degradedAccounts.length > 0
            ? `${validAccounts.length}/${emailAccounts.length} accounts valid (${degradedAccounts.length} degraded/unavailable)`
            : `${validAccounts.length}/${emailAccounts.length} accounts valid`
          : `All ${emailAccounts.length} accounts invalid`,
        details: {
          total: emailAccounts.length,
          valid: validAccounts.length,
          degraded: degradedAccounts.length,
          invalid: accountHealthRows.filter((row) => row.account?.status !== AccountStatus.Connected).length,
          paused: accountHealthRows.filter((row) => row.account?.isPaused).length,
          reconnectRequired: reconnectRequiredAccounts.length,
          quarantined: quarantinedAccounts.length,
          degradedAccounts: degradedAccounts.map((row) => ({
            email: row.account?.email,
            provider: row.account?.provider,
            connectionHealth: row.health?.connectionHealth || null,
            reconnectReason: row.health?.reconnectReason || null,
            quarantineReason: row.quarantine?.quarantineReason || null,
            quarantineFailureClass: row.quarantine?.quarantineFailureClass || null,
          })),
          quarantinedAccounts: quarantinedAccounts.map((row) => ({
            email: row.account?.email,
            provider: row.account?.provider,
            quarantineReason: row.quarantine?.quarantineReason || null,
            quarantineFailureClass: row.quarantine?.quarantineFailureClass || null,
            quarantinedAt: row.quarantine?.quarantinedAt || null,
            quarantinedUntil: row.quarantine?.quarantinedUntil || null,
          })),
          nativeInboundBroken: brokenNativeAccounts.length,
          nativeInboundBrokenAccounts: brokenNativeAccounts.map((row) => ({
            email: row.account?.email,
            provider: row.account?.provider,
            statusReason: row.health?.reconnectReason || row.account?.inboundReplyHealth?.statusReason || null
          }))
        }
      };

  const scheduleCheck = evaluateScheduleHealth(
    facts.schedulesByCampaign.get(campaignId) || null
  );

  const sentToday = facts.sentTodayByCampaign.get(campaignId) || 0;
  const dailyLimit = campaign.options?.dailyMaxLimit || 0;
  const dailyLimitCheck = dailyLimit === 0
    ? {
        passed: true,
        message: 'No daily limit set',
        details: { sent: 0, limit: 0 }
      }
    : {
        passed: sentToday < dailyLimit,
        message: sentToday < dailyLimit
          ? `${sentToday}/${dailyLimit} sent today`
          : `Daily limit reached (${sentToday}/${dailyLimit})`,
        details: {
          sent: sentToday,
          limit: dailyLimit,
          remaining: Math.max(0, dailyLimit - sentToday)
        }
      };

  const leadFacts = facts.leadsByCampaign.get(campaignId) || { total: 0, ready: 0 };
  const recoveryFacts = facts.recoveryByCampaign.get(campaignId) || buildEmptyRecoveryDiagnostics();
  const leadsCheck = buildLeadAvailabilityCheck({
    ...leadFacts,
    recovery: recoveryFacts,
  });

  const sequenceFacts = facts.sequencesByCampaign.get(campaignId) || { count: 0, steps: [] };
  const sequencesCheck = sequenceFacts.count > 0
    ? {
        passed: true,
        message: `${sequenceFacts.count} sequence step${sequenceFacts.count > 1 ? 's' : ''}`,
        details: {
          count: sequenceFacts.count,
          steps: sequenceFacts.steps
        }
      }
    : {
        passed: false,
        message: 'No sequences configured',
        details: {
          count: 0,
          steps: []
        }
      };

  return {
    has_valid_accounts: accountsCheck,
    within_schedule: scheduleCheck,
    below_daily_limit: dailyLimitCheck,
    has_leads: leadsCheck,
    has_sequences: sequencesCheck,
    deliverability_readiness: deliverabilityReadiness,
  };
}

function evaluateScheduleHealth(schedule) {
  if (!schedule) {
    return {
      passed: false,
      message: 'No schedule configured',
      details: null
    };
  }

  const timezone = schedule.timezone?.split(' ')[0] || 'UTC';
  const now = moment.tz(timezone);
  const currentDay = now.format('ddd').toLowerCase();
  const currentTimeMinutes = now.hours() * 60 + now.minutes();
  const scheduledDays = Array.isArray(schedule.days)
    ? schedule.days.map((day) => String(day || '').toLowerCase())
    : ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'].filter((day) => Boolean(schedule?.[day]));
  const isDayActive = scheduledDays.includes(currentDay);

  if (!isDayActive) {
    return {
      passed: false,
      message: `Not scheduled for ${currentDay}`,
      details: {
        current_day: currentDay,
        scheduled_days: scheduledDays,
        timezone
      }
    };
  }

  const startMinutes = parseScheduleMinutes(schedule.from);
  const endMinutes = parseScheduleMinutes(schedule.to);
  const isTimeInWindow = currentTimeMinutes >= startMinutes && currentTimeMinutes <= endMinutes;

  return {
    passed: isTimeInWindow,
    message: isTimeInWindow
      ? `Within schedule (${schedule.from}-${schedule.to})`
      : `Outside schedule (${schedule.from}-${schedule.to}, now: ${now.format('h:mm A')})`,
    details: {
      current_day: currentDay,
      current_time: now.format('h:mm A'),
      schedule_from: schedule.from,
      schedule_to: schedule.to,
      timezone
    }
  };
}

/**
 * Get recent run metrics for a campaign
 * @param {string} campaignId - Campaign ID
 * @param {number} limit - Number of recent runs to fetch
 * @returns {Promise<Array>} Recent run metrics
 */
export async function getCampaignRunMetrics(campaignId, limit = 20) {
  try {
    // For now, return recent sends as a proxy for run metrics
    // In production, you'd have a dedicated campaign_runs collection
    const recentSends = await CampaignEmail.find({ campaign_id: campaignId })
      .sort({ createdAt: -1 })
      .limit(limit)
      .select('createdAt status error')
      .lean();

    // Group by time windows (e.g., every 5 minutes)
    const metrics = groupSendsByTimeWindow(recentSends);

    return metrics;
  } catch (error) {
    logger.error('[CampaignDiagnostics] Error getting run metrics', {
      campaignId,
      error: error.message
    });
    throw error;
  }
}

/**
 * Get campaign-specific logs
 * @param {string} campaignId - Campaign ID
 * @param {number} limit - Number of log entries
 * @returns {Promise<Array>} Campaign logs
 */
export async function getCampaignLogs(campaignId, limit = 100) {
  try {
    const activityLimit = Math.max(20, Math.ceil(limit * 0.6));
    const leadIssueLimit = Math.max(10, Math.ceil(limit * 0.25));
    const alertLimit = Math.max(10, Math.ceil(limit * 0.2));

    const [emailLogs, leadIssues, alerts] = await Promise.all([
      CampaignEmail.find({ campaign_id: campaignId })
      .sort({ createdAt: -1 })
      .limit(activityLimit)
      .populate('lead_id', 'email firstName lastName')
      .populate('from', 'email')
      .select('createdAt subject sent_on email_opened email_replied email_bounced email_clicked sequence_step')
      .lean(),
      LeadsCampaign.find({
        campaign: campaignId,
        $or: [
          { isFailed: true },
          { errorCount: { $gt: 0 } },
          { dispatchBlockReason: { $exists: true, $ne: null } },
          { recoveryState: { $exists: true, $ne: null } },
          { errorMessage: { $exists: true, $ne: null } }
        ]
      })
      .sort({ updatedAt: -1 })
      .limit(leadIssueLimit)
      .select('updatedAt email firstName lastName errorMessage errorCount isFailed dispatchBlockReason recoveryState recoveryReasonCode recoveryEligibleAt recoveryTemporary currentSequence assignedMailboxId')
      .populate('assignedMailboxId', 'email')
      .lean(),
      AdminAlert.find({ campaignId })
      .sort({ createdAt: -1 })
      .limit(alertLimit)
      .select('createdAt alertType severity status message details occurrenceCount')
      .lean()
    ]);

    const normalizedEmailLogs = emailLogs.map((log) => {
      // Determine status
      let status = 'sent';
      let level = 'info';

      if (log.email_bounced) {
        status = 'bounced';
        level = 'error';
      } else if (log.email_replied) {
        status = 'replied';
        level = 'info';
      } else if (log.email_clicked) {
        status = 'clicked';
        level = 'info';
      } else if (log.email_opened) {
        status = 'opened';
        level = 'info';
      } else if (log.sent_on) {
        status = 'sent';
        level = 'info';
      } else {
        status = 'queued';
        level = 'info';
      }

      // Build recipient name
      const recipientEmail = log.lead_id?.email || 'Unknown';
      const recipientName = log.lead_id?.firstName
        ? `${log.lead_id.firstName} ${log.lead_id.lastName || ''}`.trim()
        : recipientEmail;

      // Build message
      const message = `Email ${status} to ${recipientName} (Step ${log.sequence_step || 1})`;

      return {
        timestamp: log.sent_on || log.createdAt,
        level,
        category: 'activity',
        message,
        campaign_id: campaignId,
        details: {
          status,
          to: recipientEmail,
          from: log.from?.email || 'Unknown',
          subject: log.subject || 'No subject',
          step: log.sequence_step
        }
      };
    });

    const normalizedLeadIssues = leadIssues.map((lead) => {
      const recipientEmail = lead.email || 'Unknown';
      const recipientName = lead.firstName
        ? `${lead.firstName} ${lead.lastName || ''}`.trim()
        : recipientEmail;
      const blockReason = lead.dispatchBlockReason ? ` (${lead.dispatchBlockReason})` : '';
      const message = lead.errorMessage
        ? `Lead delivery issue for ${recipientName}: ${lead.errorMessage}`
        : `Lead blocked for ${recipientName}${blockReason}`;

      return {
        timestamp: lead.updatedAt,
        level: 'error',
        category: 'lead_error',
        message,
        campaign_id: campaignId,
        details: {
          status: lead.isFailed ? 'failed' : 'blocked',
          to: recipientEmail,
          from: lead.assignedMailboxId?.email || 'Unknown',
          subject: null,
          step: lead.currentSequence || 0,
          errorCount: lead.errorCount || 0,
          dispatchBlockReason: lead.dispatchBlockReason || null,
          recoveryState: lead.recoveryState || null,
          recoveryReasonCode: lead.recoveryReasonCode || null,
          recoveryEligibleAt: lead.recoveryEligibleAt || null,
          recoveryTemporary:
            typeof lead.recoveryTemporary === 'boolean' ? lead.recoveryTemporary : null
        }
      };
    });

    const normalizedAlerts = alerts.map((alert) => ({
      timestamp: alert.createdAt,
      level: alert.severity === 'critical' || alert.severity === 'high' ? 'error' : 'warning',
      category: 'alert',
      message: alert.message,
      campaign_id: campaignId,
      details: {
        status: alert.status,
        alertType: alert.alertType,
        severity: alert.severity,
        occurrenceCount: alert.occurrenceCount || 1,
        context: alert.details || {}
      }
    }));

    return [...normalizedEmailLogs, ...normalizedLeadIssues, ...normalizedAlerts]
      .sort((a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime())
      .slice(0, limit);
  } catch (error) {
    logger.error('[CampaignDiagnostics] Error getting campaign logs', {
      campaignId,
      error: error.message
    });
    throw error;
  }
}

/**
 * Perform comprehensive health checks on a campaign
 * @param {Object} campaign - Campaign document
 * @returns {Promise<Object>} Health check results
 */
async function performHealthChecks(campaign) {
  const [
    accountsCheck,
    scheduleCheck,
    dailyLimitCheck,
    leadsCheck,
    sequencesCheck
  ] = await Promise.all([
    checkAccounts(campaign),
    checkSchedule(campaign),
    checkDailyLimit(campaign),
    checkLeads(campaign),
    checkSequences(campaign)
  ]);

  return {
    has_valid_accounts: accountsCheck,
    within_schedule: scheduleCheck,
    below_daily_limit: dailyLimitCheck,
    has_leads: leadsCheck,
    has_sequences: sequencesCheck,
    deliverability_readiness: accountsCheck?.deliverabilityReadiness || null,
  };
}

/**
 * Check if campaign has valid email accounts
 */
async function checkAccounts(campaign) {
  const emailAccounts = campaign.options?.emailAccounts || [];
  if (emailAccounts.length === 0) {
    const deliverabilityReadiness = await buildCampaignDeliverabilityReadinessFromAccounts({
      emailAccounts,
      accountHealthRows: [],
    });
    return {
      passed: false,
      message: 'No email accounts configured',
      details: { total: 0, valid: 0 },
      deliverabilityReadiness,
    };
  }

  const accounts = await Account.find({
    email: { $in: emailAccounts },
    workspaceId: campaign.workspaceId
  }).lean();

  const accountHealthRows = buildCampaignDeliverabilityAccountHealthRows(accounts);

  const validAccounts = accountHealthRows.filter((row) => row.isOperational);
  const reconnectRequiredAccounts = accountHealthRows.filter((row) => row.health?.needsReconnect);
  const quarantinedAccounts = accountHealthRows.filter((row) => row.quarantine?.active);
  const brokenNativeAccounts = accountHealthRows.filter((row) => row.nativeInboundBroken);
  const degradedAccounts = accountHealthRows.filter((row) => !row.isOperational);
  const deliverabilityReadiness = await buildCampaignDeliverabilityReadinessFromAccounts({
    emailAccounts,
    accountHealthRows,
  });

  const passed = validAccounts.length > 0;

  return {
    passed,
    message: passed
      ? degradedAccounts.length > 0
        ? `${validAccounts.length}/${emailAccounts.length} accounts valid (${degradedAccounts.length} degraded/unavailable)`
        : `${validAccounts.length}/${emailAccounts.length} accounts valid`
      : `All ${emailAccounts.length} accounts invalid`,
    details: {
      total: emailAccounts.length,
      valid: validAccounts.length,
      degraded: degradedAccounts.length,
      invalid: accountHealthRows.filter((row) => row.account?.status !== AccountStatus.Connected).length,
      paused: accountHealthRows.filter((row) => row.account?.isPaused).length,
      reconnectRequired: reconnectRequiredAccounts.length,
      quarantined: quarantinedAccounts.length,
      degradedAccounts: degradedAccounts.map((row) => ({
        email: row.account?.email,
        provider: row.account?.provider,
        connectionHealth: row.health?.connectionHealth || null,
        reconnectReason: row.health?.reconnectReason || null,
        quarantineReason: row.quarantine?.quarantineReason || null,
        quarantineFailureClass: row.quarantine?.quarantineFailureClass || null,
      })),
      quarantinedAccounts: quarantinedAccounts.map((row) => ({
        email: row.account?.email,
        provider: row.account?.provider,
        quarantineReason: row.quarantine?.quarantineReason || null,
        quarantineFailureClass: row.quarantine?.quarantineFailureClass || null,
        quarantinedAt: row.quarantine?.quarantinedAt || null,
        quarantinedUntil: row.quarantine?.quarantinedUntil || null,
      })),
      nativeInboundBroken: brokenNativeAccounts.length,
      nativeInboundBrokenAccounts: brokenNativeAccounts.map((row) => ({
        email: row.account?.email,
        provider: row.account?.provider,
        statusReason: row.health?.reconnectReason || row.account?.inboundReplyHealth?.statusReason || null
      }))
    },
    deliverabilityReadiness,
  };
}

/**
 * Check if campaign is within its schedule window
 */
async function checkSchedule(campaign) {
  const schedule = await CampaignSchedule.findOne({
    campaign: campaign._id,
    isDefault: true
  }).lean();

  if (!schedule) {
    return {
      passed: false,
      message: 'No schedule configured',
      details: null
    };
  }

  const timezone = schedule.timezone?.split(' ')[0] || 'UTC';
  const now = moment.tz(timezone);
  const currentDay = now.format('ddd').toLowerCase();
  const currentTime = now.format('HH:mm');

  const isDayActive = schedule.days?.some(
    (day) => day.toLowerCase() === currentDay
  );

  if (!isDayActive) {
    return {
      passed: false,
      message: `Not scheduled for ${currentDay}`,
      details: {
        current_day: currentDay,
        scheduled_days: schedule.days,
        timezone
      }
    };
  }

  const isTimeInWindow =
    currentTime >= schedule.from && currentTime <= schedule.to;

  return {
    passed: isTimeInWindow,
    message: isTimeInWindow
      ? `Within schedule (${schedule.from}-${schedule.to})`
      : `Outside schedule (${schedule.from}-${schedule.to}, now: ${currentTime})`,
    details: {
      current_day: currentDay,
      current_time: currentTime,
      schedule_from: schedule.from,
      schedule_to: schedule.to,
      timezone
    }
  };
}

/**
 * Check if campaign is below daily limit
 */
async function checkDailyLimit(campaign) {
  const dailyLimit = campaign.options?.dailyMaxLimit || 0;

  if (dailyLimit === 0) {
    return {
      passed: true,
      message: 'No daily limit set',
      details: { sent: 0, limit: 0 }
    };
  }

  const sentToday = await getEmailsSentToday(campaign._id);

  const passed = sentToday < dailyLimit;

  return {
    passed,
    message: passed
      ? `${sentToday}/${dailyLimit} sent today`
      : `Daily limit reached (${sentToday}/${dailyLimit})`,
    details: {
      sent: sentToday,
      limit: dailyLimit,
      remaining: Math.max(0, dailyLimit - sentToday)
    }
  };
}

/**
 * Check if campaign has leads to send
 */
async function checkLeads(campaign) {
  const now = new Date();
  const [totalLeads, readyLeads, recoveryAgg] = await Promise.all([
    LeadsCampaign.countDocuments({
      campaign: campaign._id
    }),
    LeadsCampaign.countDocuments({
      campaign: campaign._id,
      status: { $nin: ['completed', 'unsubscribed', 'bounced'] },
      recoveryState: null,
    }),
    LeadsCampaign.aggregate([
      {
        $match: {
          campaign: campaign._id,
          recoveryState: { $exists: true, $ne: null }
        }
      },
      {
        $project: {
          campaign: 1,
          recoveryState: '$recoveryState',
          recoveryReasonCode: { $ifNull: ['$recoveryReasonCode', 'unknown'] },
          dispatchBlockReason: { $ifNull: ['$dispatchBlockReason', 'none'] },
          recoveryTemporary: { $eq: ['$recoveryTemporary', true] },
          dueCount: {
            $cond: [
              {
                $and: [
                  { $eq: ['$recoveryTemporary', true] },
                  { $ne: [{ $ifNull: ['$recoveryEligibleAt', null] }, null] },
                  { $lte: ['$recoveryEligibleAt', now] }
                ]
              },
              1,
              0
            ]
          }
        }
      },
      {
        $group: {
          _id: {
            campaign: '$campaign',
            recoveryState: '$recoveryState',
            recoveryReasonCode: '$recoveryReasonCode',
            dispatchBlockReason: '$dispatchBlockReason',
            recoveryTemporary: '$recoveryTemporary',
          },
          count: { $sum: 1 },
          dueCount: { $sum: '$dueCount' }
        }
      }
    ])
  ]);

  const recovery = summarizeRecoveryDiagnosticsRows(recoveryAgg).get(String(campaign._id)) ||
    buildEmptyRecoveryDiagnostics();

  return buildLeadAvailabilityCheck({
    total: totalLeads,
    ready: readyLeads,
    recovery,
  });
}

/**
 * Check if campaign has sequences configured
 */
async function checkSequences(campaign) {
  const sequences = await CampaignSequence.find({
    campaign: campaign._id
  }).lean();

  const passed = sequences.length > 0;

  return {
    passed,
    message: passed
      ? `${sequences.length} sequence step${sequences.length > 1 ? 's' : ''}`
      : 'No sequences configured',
    details: {
      count: sequences.length,
      steps: sequences.map((s) => s.step)
    }
  };
}

/**
 * Get emails sent today for a campaign
 */
async function getEmailsSentToday(campaignId) {
  const startOfDay = moment().startOf('day').toDate();
  return CampaignEmail.countDocuments({
    campaign_id: campaignId,
    createdAt: { $gte: startOfDay }
  });
}

/**
 * Identify blockers from health checks
 */
function identifyBlockers(healthChecks) {
  const blockers = [];

  if (!healthChecks.has_valid_accounts.passed) {
    blockers.push({
      type: 'no_valid_accounts',
      severity: 'critical',
      message: healthChecks.has_valid_accounts.message,
      suggested_fix: 'Reconnect email accounts or assign valid accounts to campaign'
    });
  }

  if (!healthChecks.within_schedule.passed) {
    blockers.push({
      type: 'outside_schedule',
      severity: 'low',
      message: healthChecks.within_schedule.message,
      suggested_fix: 'Wait for schedule window or adjust campaign schedule'
    });
  }

  if (!healthChecks.below_daily_limit.passed) {
    blockers.push({
      type: 'daily_limit_reached',
      severity: 'low',
      message: healthChecks.below_daily_limit.message,
      suggested_fix: 'Wait until tomorrow or increase dailyMaxLimit'
    });
  }

  if (!healthChecks.has_leads.passed) {
    blockers.push({
      type: 'no_leads',
      severity: 'high',
      message: healthChecks.has_leads.message,
      suggested_fix: 'Add leads to campaign'
    });
  }

  if (!healthChecks.has_sequences.passed) {
    blockers.push({
      type: 'no_sequences',
      severity: 'high',
      message: healthChecks.has_sequences.message,
      suggested_fix: 'Create email sequences for campaign'
    });
  }

  return blockers;
}

/**
 * Determine overall campaign status (legacy - for backward compatibility)
 */
function determineOverallStatus(campaign, healthChecks) {
  if (campaign.status !== 'active' || !campaign.isLaunched) {
    return 'paused';
  }

  // Critical blockers
  if (
    !healthChecks.has_valid_accounts.passed ||
    !healthChecks.has_leads.passed ||
    !healthChecks.has_sequences.passed
  ) {
    return 'blocked';
  }

  // Temporary blockers
  if (
    !healthChecks.within_schedule.passed ||
    !healthChecks.below_daily_limit.passed
  ) {
    return 'limited';
  }

  const validAccounts = Number(healthChecks?.has_valid_accounts?.details?.valid || 0);
  const totalAccounts = Number(healthChecks?.has_valid_accounts?.details?.total || 0);
  if (validAccounts > 0 && totalAccounts > 0 && validAccounts < totalAccounts) {
    return 'degraded';
  }

  return 'running';
}

/**
 * Determine operational status based on health checks only
 * (Ignores database status field - focuses on whether campaign CAN run)
 */
function determineOperationalStatus(campaign, healthChecks) {
  // If not launched, it's truly paused
  if (!campaign.isLaunched) {
    return 'paused';
  }

  // If database status is explicitly paused, respect that
  if (campaign.status === 'paused') {
    return 'paused';
  }

  // Critical blockers (campaign cannot run)
  if (
    !healthChecks.has_valid_accounts.passed ||
    !healthChecks.has_leads.passed ||
    !healthChecks.has_sequences.passed
  ) {
    return 'blocked';
  }

  // Temporary blockers (campaign can run, but waiting)
  if (
    !healthChecks.within_schedule.passed ||
    !healthChecks.below_daily_limit.passed
  ) {
    return 'limited';
  }

  const validAccounts = Number(healthChecks?.has_valid_accounts?.details?.valid || 0);
  const totalAccounts = Number(healthChecks?.has_valid_accounts?.details?.total || 0);
  if (validAccounts > 0 && totalAccounts > 0 && validAccounts < totalAccounts) {
    return 'degraded';
  }

  return 'running';
}

/**
 * Get status indicator (emoji)
 */
function getStatusIndicator(campaign, healthChecks) {
  const status = determineOperationalStatus(campaign, healthChecks);

  if (status === 'degraded') {
    return 'Degraded';
  }

  const indicators = {
    running: '🟢 Running',
    blocked: '🔴 Blocked',
    limited: '🟡 Limited',
    paused: '⚪ Paused'
  };

  return indicators[status] || '⚪ Unknown';
}

/**
 * Get main issue (first blocker)
 */
function getMainIssue(healthChecks) {
  const blockers = identifyBlockers(healthChecks);
  return blockers[0] || null;
}

/**
 * Get last run information
 */
async function getLastRunInfo(campaignId) {
  const lastEmail = await CampaignEmail.findOne({ campaign_id: campaignId })
    .sort({ createdAt: -1 })
    .select('createdAt status')
    .lean();

  if (!lastEmail) {
    return {
      timestamp: null,
      emails_sent: 0,
      status: 'never_run'
    };
  }

  const emailsSentInLastRun = await CampaignEmail.countDocuments({
    campaign_id: campaignId,
    createdAt: {
      $gte: moment(lastEmail.createdAt).subtract(5, 'minutes').toDate(),
      $lte: lastEmail.createdAt
    }
  });

  return {
    timestamp: lastEmail.createdAt,
    emails_sent: emailsSentInLastRun,
    status: lastEmail.status
  };
}

/**
 * Group sends by time window for metrics
 */
function groupSendsByTimeWindow(sends) {
  const windowSize = 5 * 60 * 1000; // 5 minutes in ms
  const groups = {};

  sends.forEach((send) => {
    const windowStart = Math.floor(send.createdAt.getTime() / windowSize) * windowSize;
    const key = new Date(windowStart).toISOString();

    if (!groups[key]) {
      groups[key] = {
        timestamp: new Date(windowStart),
        emails_sent: 0,
        errors: 0
      };
    }

    groups[key].emails_sent++;
    if (send.error) {
      groups[key].errors++;
    }
  });

  return Object.values(groups).sort((a, b) => b.timestamp - a.timestamp);
}
