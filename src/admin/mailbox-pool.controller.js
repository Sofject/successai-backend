import * as mailboxPoolService from '../campaign-v2/mailbox-pool-manager.service.js';
import logger from '../common/utils/logger.js';

/**
 * GET /api/admin/campaigns/pool-analytics
 * Get analytics for mailbox pools in a workspace
 */
export async function getPoolAnalytics(req, res) {
  try {
    const { workspaceId } = req.query;

    if (!workspaceId) {
      return res.status(400).json({
        success: false,
        message: 'workspaceId query parameter is required'
      });
    }

    logger.info('[MailboxPool] Getting pool analytics', {
      workspace_id: workspaceId,
      user_id: req.user?._id
    });

    const analytics = await mailboxPoolService.analyzePoolUtilization(workspaceId);

    res.status(200).json({
      success: true,
      data: analytics
    });
  } catch (error) {
    logger.error('[MailboxPool] Error getting pool analytics', {
      workspace_id: req.query.workspaceId,
      error: error.message
    });

    res.status(500).json({
      success: false,
      message: 'Failed to get pool analytics',
      error: error.message
    });
  }
}

/**
 * POST /api/admin/campaigns/:id/assign-pool
 * Manually assign a campaign to a pool and update mailboxes
 */
export async function assignCampaignToPool(req, res) {
  try {
    const { id: campaignId } = req.params;

    logger.info('[MailboxPool] Assigning campaign to pool', {
      campaign_id: campaignId,
      user_id: req.user?._id
    });

    const result = await mailboxPoolService.autoAssignMailboxes(campaignId);

    if (result.success) {
      res.status(200).json({
        success: true,
        data: result
      });
    } else {
      res.status(200).json({
        success: false,
        message: result.reason,
        data: result
      });
    }
  } catch (error) {
    logger.error('[MailboxPool] Error assigning campaign to pool', {
      campaign_id: req.params.id,
      error: error.message
    });

    if (error.message === 'Campaign not found') {
      return res.status(404).json({
        success: false,
        message: 'Campaign not found'
      });
    }

    res.status(500).json({
      success: false,
      message: 'Failed to assign campaign to pool',
      error: error.message
    });
  }
}

/**
 * GET /api/admin/campaigns/pool-recommendations
 * Get recommendations for rebalancing mailbox pools
 */
export async function getPoolRecommendations(req, res) {
  try {
    const { workspaceId } = req.query;

    if (!workspaceId) {
      return res.status(400).json({
        success: false,
        message: 'workspaceId query parameter is required'
      });
    }

    logger.info('[MailboxPool] Getting pool recommendations', {
      workspace_id: workspaceId,
      user_id: req.user?._id
    });

    const recommendations = await mailboxPoolService.recommendRebalancing(workspaceId);

    res.status(200).json({
      success: true,
      data: recommendations
    });
  } catch (error) {
    logger.error('[MailboxPool] Error getting pool recommendations', {
      workspace_id: req.query.workspaceId,
      error: error.message
    });

    res.status(500).json({
      success: false,
      message: 'Failed to get pool recommendations',
      error: error.message
    });
  }
}
