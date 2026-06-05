import AdminAlert from './model/admin-alert.model.js';
import AlertDetectionState from './model/alert-detection-state.model.js';
import '../workSpaces/models/workSpace.model.js';
import logger from '../common/utils/logger.js';
import { attachAlertPresentation, presentAlert, summarizePresentedAlerts } from './alert-presenter.service.js';

/**
 * Get all alerts with pagination and filtering
 * GET /admin/alerts
 */
export async function getAlerts(req, res) {
  try {
    const {
      page = 1,
      limit = 20,
      status,
      severity,
      alertType,
      campaignId,
      workspaceId,
      sortBy = 'createdAt',
      sortOrder = 'desc'
    } = req.query;

    const query = {};

    if (status) query.status = status;
    if (severity === 'priority') {
      query.severity = { $in: ['critical', 'high'] };
    } else if (severity) {
      query.severity = severity;
    }
    if (alertType) query.alertType = alertType;
    if (campaignId) query.campaignId = campaignId;
    if (workspaceId) query.workspaceId = workspaceId;

    const options = {
      page: parseInt(page),
      limit: parseInt(limit),
      sort: { [sortBy]: sortOrder === 'desc' ? -1 : 1 },
      populate: [
        {
          path: 'campaignId',
          select: 'name status isLaunched lastEmailSent createdBy workspaceId options',
          populate: [
            { path: 'createdBy', select: 'email' },
            { path: 'workspaceId', select: 'name' }
          ]
        },
        { path: 'workspaceId', select: 'name' },
        { path: 'acknowledgedBy', select: 'name email' }
      ],
      lean: true
    };

    const result = await AdminAlert.paginate(query, options);

    const docs = result.docs.map(attachAlertPresentation);

    res.json({
      success: true,
      data: docs,
      pagination: {
        currentPage: result.page,
        totalPages: result.totalPages,
        totalAlerts: result.totalDocs,
        hasNextPage: result.hasNextPage,
        hasPrevPage: result.hasPrevPage
      },
      meta: summarizePresentedAlerts(docs)
    });
  } catch (error) {
    logger.error('[Alert Controller] Error fetching alerts', { error: error.message });
    res.status(500).json({
      success: false,
      error: 'Failed to fetch alerts',
      message: error.message
    });
  }
}

/**
 * Get alert by ID
 * GET /admin/alerts/:id
 */
export async function getAlertById(req, res) {
  try {
    const { id } = req.params;

    const alert = await AdminAlert.findById(id)
      .populate({
        path: 'campaignId',
        select: 'name status isLaunched lastEmailSent createdBy workspaceId options',
        populate: [
          { path: 'createdBy', select: 'email' },
          { path: 'workspaceId', select: 'name' }
        ]
      })
      .populate('workspaceId', 'name')
      .populate('acknowledgedBy', 'name email')
      .lean();

    if (!alert) {
      return res.status(404).json({
        success: false,
        error: 'Alert not found'
      });
    }

    res.json({
      success: true,
      data: attachAlertPresentation(alert)
    });
  } catch (error) {
    logger.error('[Alert Controller] Error fetching alert by ID', { alertId: req.params.id, error: error.message });
    res.status(500).json({
      success: false,
      error: 'Failed to fetch alert',
      message: error.message
    });
  }
}

/**
 * Acknowledge alert
 * PUT /admin/alerts/:id/acknowledge
 */
export async function acknowledgeAlert(req, res) {
  try {
    const { id } = req.params;
    const adminId = req.user?.id || req.admin?.id;

    const alert = await AdminAlert.findById(id);

    if (!alert) {
      return res.status(404).json({
        success: false,
        error: 'Alert not found'
      });
    }

    if (alert.status === 'resolved' || alert.status === 'auto_resolved') {
      return res.status(400).json({
        success: false,
        error: 'Cannot acknowledge a resolved alert'
      });
    }

    alert.status = 'acknowledged';
    alert.acknowledgedBy = adminId;
    alert.acknowledgedAt = new Date();
    await alert.save();

    logger.info('[Alert Controller] Alert acknowledged', {
      alertId: id,
      adminId,
      alertType: alert.alertType
    });

    res.json({
      success: true,
      message: 'Alert acknowledged successfully',
      data: alert
    });
  } catch (error) {
    logger.error('[Alert Controller] Error acknowledging alert', { alertId: req.params.id, error: error.message });
    res.status(500).json({
      success: false,
      error: 'Failed to acknowledge alert',
      message: error.message
    });
  }
}

/**
 * Resolve alert manually
 * PUT /admin/alerts/:id/resolve
 */
export async function resolveAlert(req, res) {
  try {
    const { id } = req.params;
    const adminId = req.user?.id || req.admin?.id;

    const alert = await AdminAlert.findById(id);

    if (!alert) {
      return res.status(404).json({
        success: false,
        error: 'Alert not found'
      });
    }

    if (alert.status === 'resolved' || alert.status === 'auto_resolved') {
      return res.status(400).json({
        success: false,
        error: 'Alert is already resolved'
      });
    }

    alert.status = 'resolved';
    alert.resolvedAt = new Date();
    if (!alert.acknowledgedBy) {
      alert.acknowledgedBy = adminId;
      alert.acknowledgedAt = new Date();
    }
    await alert.save();

    logger.info('[Alert Controller] Alert resolved manually', {
      alertId: id,
      adminId,
      alertType: alert.alertType
    });

    res.json({
      success: true,
      message: 'Alert resolved successfully',
      data: alert
    });
  } catch (error) {
    logger.error('[Alert Controller] Error resolving alert', { alertId: req.params.id, error: error.message });
    res.status(500).json({
      success: false,
      error: 'Failed to resolve alert',
      message: error.message
    });
  }
}

/**
 * Get alert statistics
 * GET /admin/alerts/stats
 */
export async function getAlertStats(req, res) {
  try {
    const [
      totalActive,
      totalAcknowledged,
      totalResolved,
      bySeverity,
      byType,
      recentAlerts
    ] = await Promise.all([
      AdminAlert.countDocuments({ status: 'active' }),
      AdminAlert.countDocuments({ status: 'acknowledged' }),
      AdminAlert.countDocuments({ status: { $in: ['resolved', 'auto_resolved'] } }),

      // Group by severity
      AdminAlert.aggregate([
        { $match: { status: 'active' } },
        { $group: { _id: '$severity', count: { $sum: 1 } } }
      ]),

      // Group by type
      AdminAlert.aggregate([
        { $match: { status: 'active' } },
        { $group: { _id: '$alertType', count: { $sum: 1 } } }
      ]),

      // Recent alerts (last 24 hours)
      AdminAlert.countDocuments({
        createdAt: { $gte: new Date(Date.now() - 24 * 60 * 60 * 1000) }
      })
    ]);

    const severityMap = {};
    bySeverity.forEach(item => {
      severityMap[item._id] = item.count;
    });

    const typeMap = {};
    byType.forEach(item => {
      typeMap[item._id] = item.count;
    });

    const ownerSummary = byType.reduce((summary, item) => {
      const ownerTeam = presentAlert({ alertType: item._id }).ownerTeam;
      summary.byOwnerTeam[ownerTeam] = (summary.byOwnerTeam[ownerTeam] || 0) + item.count;
      return summary;
    }, { byOwnerTeam: {} });

    res.json({
      success: true,
      data: {
        summary: {
          active: totalActive,
          acknowledged: totalAcknowledged,
          resolved: totalResolved,
          recent24h: recentAlerts
        },
        bySeverity: {
          critical: severityMap.critical || 0,
          high: severityMap.high || 0,
          medium: severityMap.medium || 0,
          low: severityMap.low || 0
        },
        byType: typeMap,
        byOwnerTeam: ownerSummary.byOwnerTeam
      }
    });
  } catch (error) {
    logger.error('[Alert Controller] Error fetching alert stats', { error: error.message });
    res.status(500).json({
      success: false,
      error: 'Failed to fetch alert statistics',
      message: error.message
    });
  }
}

/**
 * Bulk acknowledge alerts
 * POST /admin/alerts/bulk-acknowledge
 */
export async function bulkAcknowledgeAlerts(req, res) {
  try {
    const { alertIds } = req.body;
    const adminId = req.user?.id || req.admin?.id;

    if (!alertIds || !Array.isArray(alertIds) || alertIds.length === 0) {
      return res.status(400).json({
        success: false,
        error: 'alertIds array is required'
      });
    }

    const result = await AdminAlert.updateMany(
      {
        _id: { $in: alertIds },
        status: 'active'
      },
      {
        $set: {
          status: 'acknowledged',
          acknowledgedBy: adminId,
          acknowledgedAt: new Date()
        }
      }
    );

    logger.info('[Alert Controller] Bulk acknowledge alerts', {
      adminId,
      requestedCount: alertIds.length,
      modifiedCount: result.modifiedCount
    });

    res.json({
      success: true,
      message: `Acknowledged ${result.modifiedCount} alerts`,
      data: {
        modifiedCount: result.modifiedCount
      }
    });
  } catch (error) {
    logger.error('[Alert Controller] Error bulk acknowledging alerts', { error: error.message });
    res.status(500).json({
      success: false,
      error: 'Failed to acknowledge alerts',
      message: error.message
    });
  }
}

/**
 * Bulk resolve alerts
 * POST /admin/alerts/bulk-resolve
 */
export async function bulkResolveAlerts(req, res) {
  try {
    const { alertIds } = req.body;
    const adminId = req.user?.id || req.admin?.id;

    if (!alertIds || !Array.isArray(alertIds) || alertIds.length === 0) {
      return res.status(400).json({
        success: false,
        error: 'alertIds array is required'
      });
    }

    const result = await AdminAlert.updateMany(
      {
        _id: { $in: alertIds },
        status: { $in: ['active', 'acknowledged'] }
      },
      {
        $set: {
          status: 'resolved',
          resolvedAt: new Date(),
          acknowledgedBy: adminId,
          acknowledgedAt: new Date()
        }
      }
    );

    logger.info('[Alert Controller] Bulk resolve alerts', {
      adminId,
      requestedCount: alertIds.length,
      modifiedCount: result.modifiedCount
    });

    res.json({
      success: true,
      message: `Resolved ${result.modifiedCount} alerts`,
      data: {
        modifiedCount: result.modifiedCount
      }
    });
  } catch (error) {
    logger.error('[Alert Controller] Error bulk resolving alerts', { error: error.message });
    res.status(500).json({
      success: false,
      error: 'Failed to resolve alerts',
      message: error.message
    });
  }
}

/**
 * Clear old resolved alerts (cleanup)
 * DELETE /admin/alerts/cleanup
 */
export async function cleanupResolvedAlerts(req, res) {
  try {
    const { daysOld = 30 } = req.query;
    const cutoffDate = new Date(Date.now() - parseInt(daysOld) * 24 * 60 * 60 * 1000);

    const result = await AdminAlert.deleteMany({
      status: { $in: ['resolved', 'auto_resolved'] },
      resolvedAt: { $lt: cutoffDate }
    });

    logger.info('[Alert Controller] Cleanup old resolved alerts', {
      daysOld,
      deletedCount: result.deletedCount
    });

    res.json({
      success: true,
      message: `Deleted ${result.deletedCount} old resolved alerts`,
      data: {
        deletedCount: result.deletedCount
      }
    });
  } catch (error) {
    logger.error('[Alert Controller] Error cleaning up alerts', { error: error.message });
    res.status(500).json({
      success: false,
      error: 'Failed to cleanup alerts',
      message: error.message
    });
  }
}
