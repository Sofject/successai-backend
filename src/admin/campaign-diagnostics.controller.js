import * as campaignDiagnosticsService from './campaign-diagnostics.service.js';
import logger from '../common/utils/logger.js';
import {
  manuallyReconcileCampaignLeadRecovery,
  reevaluateCampaignRecoveryState,
} from '../campaign-v2/campaign-recovery.service.js';

/**
 * GET /api/admin/campaigns/:id/health
 * Get comprehensive health status for a campaign
 */
export async function getCampaignHealth(req, res) {
  try {
    const { id } = req.params;

    logger.info('[CampaignDiagnostics] Getting campaign health', {
      campaign_id: id,
      user_id: req.user?._id
    });

    const healthStatus = await campaignDiagnosticsService.getCampaignHealthStatus(id);

    res.status(200).json({
      success: true,
      data: healthStatus
    });
  } catch (error) {
    logger.error('[CampaignDiagnostics] Error getting campaign health', {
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
      message: 'Failed to get campaign health',
      error: error.message
    });
  }
}

/**
 * GET /api/admin/campaigns/status
 * Get status overview for all campaigns (optionally filtered by workspace, status, user)
 * Query params:
 *   - workspaceId: Filter by workspace ID
 *   - status: Filter by database status (active/paused/draft/etc)
 *   - operationalStatus: Filter by operational status (running/blocked/limited/paused)
 *   - userEmail: Filter by user email (partial match)
 */
export async function getAllCampaignsStatus(req, res) {
  try {
    const { workspaceId, status, operationalStatus, userEmail } = req.query;

    logger.info('[CampaignDiagnostics] Getting all campaigns status', {
      workspace_id: workspaceId || 'all',
      status_filter: status || 'all',
      operational_status_filter: operationalStatus || 'all',
      user_email_filter: userEmail || 'all',
      user_id: req.user?._id
    });

    let statusList = await campaignDiagnosticsService.getAllCampaignsStatus(workspaceId);

    // Apply additional filters
    if (status) {
      statusList = statusList.filter(c => c.db_status === status);
    }

    if (operationalStatus) {
      statusList = statusList.filter(c => c.operational_status === operationalStatus);
    }

    if (userEmail) {
      const emailLower = userEmail.toLowerCase();
      statusList = statusList.filter(c =>
        c.user_email?.toLowerCase().includes(emailLower)
      );
    }

    res.status(200).json({
      success: true,
      data: statusList,
      count: statusList.length,
      filters: { workspaceId, status, operationalStatus, userEmail }
    });
  } catch (error) {
    logger.error('[CampaignDiagnostics] Error getting campaigns status', {
      workspace_id: req.query.workspaceId,
      error: error.message
    });

    res.status(500).json({
      success: false,
      message: 'Failed to get campaigns status',
      error: error.message
    });
  }
}

/**
 * GET /api/admin/campaigns/:id/metrics
 * Get recent run metrics for a campaign
 */
export async function getCampaignMetrics(req, res) {
  try {
    const { id } = req.params;
    const { limit = 20 } = req.query;

    logger.info('[CampaignDiagnostics] Getting campaign metrics', {
      campaign_id: id,
      limit: parseInt(limit),
      user_id: req.user?._id
    });

    const metrics = await campaignDiagnosticsService.getCampaignRunMetrics(
      id,
      parseInt(limit)
    );

    res.status(200).json({
      success: true,
      data: metrics,
      count: metrics.length
    });
  } catch (error) {
    logger.error('[CampaignDiagnostics] Error getting campaign metrics', {
      campaign_id: req.params.id,
      error: error.message
    });

    res.status(500).json({
      success: false,
      message: 'Failed to get campaign metrics',
      error: error.message
    });
  }
}

/**
 * GET /api/admin/campaigns/:id/logs
 * Get campaign-specific logs
 */
export async function getCampaignLogs(req, res) {
  try {
    const { id } = req.params;
    const { limit = 100 } = req.query;

    logger.info('[CampaignDiagnostics] Getting campaign logs', {
      campaign_id: id,
      limit: parseInt(limit),
      user_id: req.user?._id
    });

    const logs = await campaignDiagnosticsService.getCampaignLogs(
      id,
      parseInt(limit)
    );

    res.status(200).json({
      success: true,
      data: logs,
      count: logs.length
    });
  } catch (error) {
    logger.error('[CampaignDiagnostics] Error getting campaign logs', {
      campaign_id: req.params.id,
      error: error.message
    });

    res.status(500).json({
      success: false,
      message: 'Failed to get campaign logs',
      error: error.message
    });
  }
}

/**
 * POST /api/admin/campaigns/:id/recovery/re-evaluate
 * Manually trigger safe campaign mailbox-capacity re-evaluation.
 */
export async function reevaluateCampaignRecovery(req, res) {
  try {
    const { id } = req.params;

    logger.info('[CampaignDiagnostics] Manually re-evaluating campaign recovery', {
      campaign_id: id,
      user_id: req.user?._id
    });

    const result = await reevaluateCampaignRecoveryState(id, {
      source: 'admin_manual_re_evaluate',
      adminUserId: req.user?._id?.toString?.() || null,
    });

    res.status(200).json({
      success: true,
      data: result
    });
  } catch (error) {
    logger.error('[CampaignDiagnostics] Error manually re-evaluating campaign recovery', {
      campaign_id: req.params.id,
      error: error.message
    });

    res.status(500).json({
      success: false,
      message: 'Failed to re-evaluate campaign recovery',
      error: error.message
    });
  }
}

/**
 * POST /api/admin/campaigns/leads/:leadId/recovery/reconcile
 * Manually trigger guarded lead recovery reconciliation.
 */
export async function reconcileCampaignLeadRecovery(req, res) {
  try {
    const { leadId } = req.params;

    logger.info('[CampaignDiagnostics] Manually reconciling campaign lead recovery', {
      lead_id: leadId,
      user_id: req.user?._id
    });

    const result = await manuallyReconcileCampaignLeadRecovery(leadId, {
      source: 'admin_manual_recovery',
      adminUserId: req.user?._id?.toString?.() || null,
    });

    res.status(200).json({
      success: true,
      data: result
    });
  } catch (error) {
    logger.error('[CampaignDiagnostics] Error manually reconciling campaign lead recovery', {
      lead_id: req.params.leadId,
      error: error.message
    });

    res.status(500).json({
      success: false,
      message: 'Failed to reconcile campaign lead recovery',
      error: error.message
    });
  }
}
