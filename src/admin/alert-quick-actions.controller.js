import AdminAlert from './model/admin-alert.model.js';
import Campaign from '../campaigns/models/campaign.model.js';
import Account from '../account/models/account.model.js';
import LeadsCampaign from '../leads/models/leads-campaign.model.js';
import logger from '../common/utils/logger.js';
import { attachAlertPresentation } from './alert-presenter.service.js';

/**
 * Quick Actions Controller for Alerts
 * Provides admin quick actions to fix issues directly from alerts
 */

/**
 * Pause campaign from alert
 * POST /admin/alerts/:id/quick-actions/pause-campaign
 */
export async function pauseCampaignFromAlert(req, res) {
  try {
    const { id: alertId } = req.params;

    const alert = await AdminAlert.findById(alertId);
    if (!alert) {
      return res.status(404).json({
        success: false,
        error: 'Alert not found'
      });
    }

    if (!alert.campaignId) {
      return res.status(400).json({
        success: false,
        error: 'Alert has no associated campaign'
      });
    }

    const campaign = await Campaign.findById(alert.campaignId);
    if (!campaign) {
      return res.status(404).json({
        success: false,
        error: 'Campaign not found'
      });
    }

    // Pause campaign
    campaign.status = 'paused';
    await campaign.save();

    logger.info('[Alert Quick Action] Campaign paused from alert', {
      alertId,
      campaignId: campaign._id,
      campaignName: campaign.name,
      adminId: req.user?.id || req.admin?.id
    });

    res.json({
      success: true,
      message: `Campaign "${campaign.name}" paused successfully`,
      data: {
        campaignId: campaign._id,
        campaignStatus: campaign.status
      }
    });
  } catch (error) {
    logger.error('[Alert Quick Action] Error pausing campaign', {
      alertId: req.params.id,
      error: error.message
    });
    res.status(500).json({
      success: false,
      error: 'Failed to pause campaign',
      message: error.message
    });
  }
}

/**
 * Resume campaign from alert
 * POST /admin/alerts/:id/quick-actions/resume-campaign
 */
export async function resumeCampaignFromAlert(req, res) {
  try {
    const { id: alertId } = req.params;

    const alert = await AdminAlert.findById(alertId);
    if (!alert) {
      return res.status(404).json({
        success: false,
        error: 'Alert not found'
      });
    }

    if (!alert.campaignId) {
      return res.status(400).json({
        success: false,
        error: 'Alert has no associated campaign'
      });
    }

    const campaign = await Campaign.findById(alert.campaignId);
    if (!campaign) {
      return res.status(404).json({
        success: false,
        error: 'Campaign not found'
      });
    }

    // Resume campaign
    campaign.status = 'active';
    await campaign.save();

    logger.info('[Alert Quick Action] Campaign resumed from alert', {
      alertId,
      campaignId: campaign._id,
      campaignName: campaign.name,
      adminId: req.user?.id || req.admin?.id
    });

    res.json({
      success: true,
      message: `Campaign "${campaign.name}" resumed successfully`,
      data: {
        campaignId: campaign._id,
        campaignStatus: campaign.status
      }
    });
  } catch (error) {
    logger.error('[Alert Quick Action] Error resuming campaign', {
      alertId: req.params.id,
      error: error.message
    });
    res.status(500).json({
      success: false,
      error: 'Failed to resume campaign',
      message: error.message
    });
  }
}

/**
 * Get alert context (campaign metrics, accounts, recent activity)
 * GET /admin/alerts/:id/context
 */
export async function getAlertContext(req, res) {
  try {
    const { id: alertId } = req.params;

    const alert = await AdminAlert.findById(alertId)
      .populate('campaignId', 'name status options createdAt updatedAt')
      .populate('workspaceId', 'name')
      .lean();

    if (!alert) {
      return res.status(404).json({
        success: false,
        error: 'Alert not found'
      });
    }

    const context = {
      alert: attachAlertPresentation(alert),
      campaign: null,
      accounts: [],
      leads: {
        total: 0,
        pending: 0,
        sent: 0,
        failed: 0
      },
      recentActivity: []
    };

    // Get campaign details if available
    if (alert.campaignId) {
      const campaignId = alert.campaignId._id || alert.campaignId;

      // Get accounts
      const accounts = await Account.find({
        campaign: campaignId,
        warmup: false
      })
      .select('email provider status warmup dailySendLimit')
      .limit(20)
      .lean();

      context.accounts = accounts;

      // Get lead statistics
      const [total, pending, sent, failed] = await Promise.all([
        LeadsCampaign.countDocuments({ campaign: campaignId }),
        LeadsCampaign.countDocuments({ campaign: campaignId, status: { $in: ['pending', 'queued'] } }),
        LeadsCampaign.countDocuments({ campaign: campaignId, status: 'sent' }),
        LeadsCampaign.countDocuments({ campaign: campaignId, status: 'failed' })
      ]);

      context.leads = {
        total,
        pending,
        sent,
        failed
      };

      // Get recent campaign activity (last 10 sent emails)
      const recentActivity = await LeadsCampaign.find({
        campaign: campaignId,
        status: 'sent'
      })
      .select('email status updatedAt')
      .sort({ updatedAt: -1 })
      .limit(10)
      .lean();

      context.recentActivity = recentActivity;

      // Add campaign summary
      context.campaign = {
        ...alert.campaignId,
        accountCount: accounts.length,
        activeAccountCount: accounts.filter(a => a.status === 'active').length
      };
    }

    res.json({
      success: true,
      data: context
    });
  } catch (error) {
    logger.error('[Alert Quick Action] Error getting alert context', {
      alertId: req.params.id,
      error: error.message
    });
    res.status(500).json({
      success: false,
      error: 'Failed to get alert context',
      message: error.message
    });
  }
}

/**
 * Force health recheck for campaign
 * POST /admin/alerts/:id/quick-actions/recheck-health
 */
export async function recheckCampaignHealth(req, res) {
  try {
    const { id: alertId } = req.params;

    const alert = await AdminAlert.findById(alertId);
    if (!alert) {
      return res.status(404).json({
        success: false,
        error: 'Alert not found'
      });
    }

    if (!alert.campaignId) {
      return res.status(400).json({
        success: false,
        error: 'Alert has no associated campaign'
      });
    }

    // Import the detection service to trigger immediate check
    const { detectCampaignIssues } = await import('./alert-detection.service.js');

    const campaign = await Campaign.findById(alert.campaignId)
      .select('_id name status workspace options createdAt updatedAt')
      .lean();

    if (!campaign) {
      return res.status(404).json({
        success: false,
        error: 'Campaign not found'
      });
    }

    // Run immediate health check
    const alertsFound = await detectCampaignIssues(campaign);

    logger.info('[Alert Quick Action] Health recheck triggered', {
      alertId,
      campaignId: campaign._id,
      campaignName: campaign.name,
      alertsFound,
      adminId: req.user?.id || req.admin?.id
    });

    res.json({
      success: true,
      message: 'Health check completed',
      data: {
        campaignId: campaign._id,
        alertsFound,
        timestamp: new Date()
      }
    });
  } catch (error) {
    logger.error('[Alert Quick Action] Error rechecking health', {
      alertId: req.params.id,
      error: error.message
    });
    res.status(500).json({
      success: false,
      error: 'Failed to recheck health',
      message: error.message
    });
  }
}

/**
 * Get active alert count for badge
 * GET /admin/alerts/badge-count
 */
export async function getAlertBadgeCount(req, res) {
  try {
    const [activeCount, criticalCount, highCount] = await Promise.all([
      AdminAlert.countDocuments({ status: 'active' }),
      AdminAlert.countDocuments({ status: 'active', severity: 'critical' }),
      AdminAlert.countDocuments({ status: 'active', severity: 'high' })
    ]);
    const priorityCount = criticalCount + highCount;

    res.json({
      success: true,
      data: {
        total: activeCount,
        critical: criticalCount,
        high: highCount,
        priorityCount,
        displayCount: priorityCount,
        showBadge: priorityCount > 0,
        label: priorityCount > 0
          ? `${priorityCount} critical/high alert${priorityCount === 1 ? '' : 's'}`
          : 'No critical/high alerts',
        scope: 'critical_high_active'
      }
    });
  } catch (error) {
    logger.error('[Alert Quick Action] Error getting badge count', {
      error: error.message
    });
    res.status(500).json({
      success: false,
      error: 'Failed to get alert count',
      message: error.message
    });
  }
}
