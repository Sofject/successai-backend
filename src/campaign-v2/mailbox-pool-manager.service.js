import Campaign from '../campaigns/models/campaign.model.js';
import Account from '../account/models/account.model.js';
import AccountStatus from '../account/enum/account-status.enum.js';
import logger from '../common/utils/logger.js';

/**
 * Mailbox Pool Configuration
 * Pools divide mailboxes into groups based on campaign volume
 */
export const MAILBOX_POOLS = {
  highVolume: {
    name: 'High Volume',
    min: 0,
    max: 400,
    description: '1000+ emails/day',
    dailyLimitThreshold: 1000
  },
  mediumVolume: {
    name: 'Medium Volume',
    min: 400,
    max: 700,
    description: '100-1000 emails/day',
    dailyLimitThreshold: 100
  },
  lowVolume: {
    name: 'Low Volume',
    min: 700,
    max: 900,
    description: '<100 emails/day',
    dailyLimitThreshold: 0
  },
  testing: {
    name: 'Testing',
    min: 900,
    max: 935,
    description: 'Test campaigns',
    dailyLimitThreshold: -1 // Special flag for test campaigns
  }
};

/**
 * Determine which pool a campaign belongs to based on daily limit
 * @param {Object} campaign - Campaign document
 * @returns {string} Pool name (highVolume, mediumVolume, lowVolume, testing)
 */
export function assignCampaignToPool(campaign) {
  const dailyLimit = campaign?.options?.dailyMaxLimit || 0;

  // Check if it's a test campaign (name contains "test" or "canary")
  const isTestCampaign =
    /test|canary|demo|trial/i.test(campaign?.name || '') || dailyLimit <= 20;

  if (isTestCampaign) {
    return 'testing';
  }

  if (dailyLimit >= 1000) {
    return 'highVolume';
  }

  if (dailyLimit >= 100) {
    return 'mediumVolume';
  }

  return 'lowVolume';
}

/**
 * Get mailboxes for a specific pool and workspace
 * @param {string} workspaceId - Workspace ID
 * @param {string} poolName - Pool name (highVolume, mediumVolume, lowVolume, testing)
 * @returns {Promise<Array>} Array of mailbox email addresses
 */
export async function getPoolMailboxes(workspaceId, poolName) {
  try {
    const pool = MAILBOX_POOLS[poolName];
    if (!pool) {
      throw new Error(`Invalid pool name: ${poolName}`);
    }

    // Get all connected, non-paused accounts for the workspace
    const accounts = await Account.find({
      workspaceId,
      status: AccountStatus.Connected,
      isPaused: false
    })
      .select('email')
      .lean();

    // Filter accounts within the pool range
    // For now, we're using a simple slice approach based on pool ranges
    // In production, you might want to use account metadata or tags
    const poolAccounts = accounts.slice(pool.min, pool.max);

    return poolAccounts.map((acc) => acc.email);
  } catch (error) {
    logger.error('[MailboxPoolManager] Error getting pool mailboxes', {
      workspaceId,
      poolName,
      error: error.message
    });
    throw error;
  }
}

/**
 * Auto-assign mailboxes to a campaign based on its volume pool
 * @param {string} campaignId - Campaign ID
 * @returns {Promise<Object>} Assignment result
 */
export async function autoAssignMailboxes(campaignId) {
  try {
    const campaign = await Campaign.findById(campaignId).lean();
    if (!campaign) {
      throw new Error('Campaign not found');
    }

    const poolName = assignCampaignToPool(campaign);
    const mailboxes = await getPoolMailboxes(campaign.workspaceId, poolName);

    // Check if campaign already has mailboxes assigned
    const currentMailboxes = campaign?.options?.emailAccounts || [];
    const hasManualAssignment = currentMailboxes.length > 0;

    // Only auto-assign if no manual assignment exists
    if (!hasManualAssignment && mailboxes.length > 0) {
      await Campaign.updateOne(
        { _id: campaignId },
        { $set: { 'options.emailAccounts': mailboxes } }
      );

      logger.info('[MailboxPoolManager] Auto-assigned mailboxes to campaign', {
        campaignId,
        poolName,
        mailboxCount: mailboxes.length
      });

      return {
        success: true,
        pool: poolName,
        mailboxes_assigned: mailboxes.length,
        mailboxes
      };
    }

    return {
      success: false,
      reason: hasManualAssignment ? 'Manual assignment exists' : 'No mailboxes available',
      pool: poolName,
      current_mailboxes: currentMailboxes.length
    };
  } catch (error) {
    logger.error('[MailboxPoolManager] Error auto-assigning mailboxes', {
      campaignId,
      error: error.message
    });
    throw error;
  }
}

/**
 * Analyze pool utilization for a workspace
 * @param {string} workspaceId - Workspace ID
 * @returns {Promise<Object>} Pool utilization analytics
 */
export async function analyzePoolUtilization(workspaceId) {
  try {
    // Get all active campaigns for the workspace
    const campaigns = await Campaign.find({
      workspaceId,
      isLaunched: true,
      status: 'active'
    })
      .select('name options')
      .lean();

    // Group campaigns by pool
    const poolAnalytics = {};

    Object.keys(MAILBOX_POOLS).forEach((poolName) => {
      poolAnalytics[poolName] = {
        pool_name: poolName,
        ...MAILBOX_POOLS[poolName],
        campaigns: [],
        campaign_count: 0,
        total_daily_limit: 0,
        avg_daily_limit: 0,
        capacity: MAILBOX_POOLS[poolName].max - MAILBOX_POOLS[poolName].min,
        mailboxes_assigned: 0,
        utilization_percent: 0
      };
    });

    // Categorize campaigns into pools
    campaigns.forEach((campaign) => {
      const poolName = assignCampaignToPool(campaign);
      const dailyLimit = campaign?.options?.dailyMaxLimit || 0;
      const mailboxCount = campaign?.options?.emailAccounts?.length || 0;

      poolAnalytics[poolName].campaigns.push({
        id: campaign._id.toString(),
        name: campaign.name,
        daily_limit: dailyLimit,
        mailbox_count: mailboxCount
      });
      poolAnalytics[poolName].campaign_count++;
      poolAnalytics[poolName].total_daily_limit += dailyLimit;
      poolAnalytics[poolName].mailboxes_assigned += mailboxCount;
    });

    // Calculate averages and utilization
    Object.values(poolAnalytics).forEach((pool) => {
      pool.avg_daily_limit =
        pool.campaign_count > 0 ? Math.round(pool.total_daily_limit / pool.campaign_count) : 0;
      pool.utilization_percent =
        pool.capacity > 0 ? Math.round((pool.mailboxes_assigned / pool.capacity) * 100) : 0;
    });

    return {
      workspace_id: workspaceId,
      pools: Object.values(poolAnalytics),
      total_campaigns: campaigns.length
    };
  } catch (error) {
    logger.error('[MailboxPoolManager] Error analyzing pool utilization', {
      workspaceId,
      error: error.message
    });
    throw error;
  }
}

/**
 * Recommend rebalancing if pools are overutilized
 * @param {string} workspaceId - Workspace ID
 * @returns {Promise<Object>} Rebalancing recommendations
 */
export async function recommendRebalancing(workspaceId) {
  try {
    const utilization = await analyzePoolUtilization(workspaceId);
    const recommendations = [];

    utilization.pools.forEach((pool) => {
      if (pool.utilization_percent >= 90) {
        recommendations.push({
          severity: 'high',
          pool: pool.pool_name,
          issue: `${pool.pool_name} pool is at ${pool.utilization_percent}% capacity`,
          recommendation: `Consider increasing pool capacity from ${pool.capacity} to ${Math.ceil(pool.capacity * 1.2)} mailboxes`,
          current_capacity: pool.capacity,
          suggested_capacity: Math.ceil(pool.capacity * 1.2)
        });
      } else if (pool.utilization_percent >= 75) {
        recommendations.push({
          severity: 'medium',
          pool: pool.pool_name,
          issue: `${pool.pool_name} pool is at ${pool.utilization_percent}% capacity`,
          recommendation: 'Monitor closely, may need expansion soon',
          current_capacity: pool.capacity,
          suggested_capacity: pool.capacity
        });
      }
    });

    return {
      workspace_id: workspaceId,
      needs_rebalancing: recommendations.length > 0,
      recommendations,
      current_utilization: utilization
    };
  } catch (error) {
    logger.error('[MailboxPoolManager] Error recommending rebalancing', {
      workspaceId,
      error: error.message
    });
    throw error;
  }
}
