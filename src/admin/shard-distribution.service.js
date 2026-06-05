import Campaign from '../campaigns/models/campaign.model.js';
import logger from '../common/utils/logger.js';
import { getCampaignShardingConfig } from '../workers/campaignQueue.js';

/**
 * Get shard index for a campaign
 * @param {string} campaignId - Campaign ID
 * @param {number} shardCount - Total number of shards
 * @returns {number} Shard index (0 to shardCount-1)
 */
function getCampaignShardIndex(campaignId, shardCount) {
  const normalized = String(campaignId || '');
  if (!normalized || shardCount <= 1) return 0;
  let hash = 0;
  for (let i = 0; i < normalized.length; i += 1) {
    hash = (hash * 31 + normalized.charCodeAt(i)) >>> 0;
  }
  return hash % shardCount;
}

/**
 * Get distribution of campaigns across shards
 * @returns {Promise<Object>} Shard distribution analytics
 */
export async function getShardDistribution() {
  try {
    const shardCount = getCampaignShardingConfig().shardCount;

    // Get all active campaigns
    const campaigns = await Campaign.find({
      isLaunched: true,
      status: 'active'
    })
      .select('_id name workspaceId')
      .populate('workspaceId', 'name')
      .lean();

    // Calculate distribution across shards
    const shardDistribution = {};
    const workspaceDistribution = {};

    for (let i = 0; i < shardCount; i++) {
      shardDistribution[i] = {
        shard_index: i,
        campaign_count: 0,
        campaigns: [],
        workspaces: new Set()
      };
    }

    campaigns.forEach((campaign) => {
      const campaignId = campaign._id.toString();
      const shardIndex = getCampaignShardIndex(campaignId, shardCount);
      const workspaceId = campaign.workspaceId?._id?.toString() || 'unknown';
      const workspaceName = campaign.workspaceId?.name || 'Unknown Workspace';

      shardDistribution[shardIndex].campaign_count++;
      shardDistribution[shardIndex].campaigns.push({
        id: campaignId,
        name: campaign.name,
        workspace_id: workspaceId,
        workspace_name: workspaceName
      });
      shardDistribution[shardIndex].workspaces.add(workspaceId);

      // Track workspace distribution
      if (!workspaceDistribution[workspaceId]) {
        workspaceDistribution[workspaceId] = {
          workspace_id: workspaceId,
          workspace_name: workspaceName,
          total_campaigns: 0,
          shard_distribution: {}
        };
      }
      workspaceDistribution[workspaceId].total_campaigns++;
      workspaceDistribution[workspaceId].shard_distribution[shardIndex] =
        (workspaceDistribution[workspaceId].shard_distribution[shardIndex] || 0) + 1;
    });

    // Convert workspaces Set to count
    Object.values(shardDistribution).forEach((shard) => {
      shard.workspace_count = shard.workspaces.size;
      delete shard.workspaces;
    });

    // Calculate balance score (0-100, where 100 is perfectly balanced)
    const campaignCounts = Object.values(shardDistribution).map((s) => s.campaign_count);
    const avgCampaigns = campaignCounts.reduce((a, b) => a + b, 0) / shardCount;
    const variance =
      campaignCounts.reduce((sum, count) => sum + Math.pow(count - avgCampaigns, 2), 0) /
      shardCount;
    const stdDev = Math.sqrt(variance);
    const coefficientOfVariation = avgCampaigns > 0 ? (stdDev / avgCampaigns) * 100 : 0;
    const balanceScore = Math.max(0, 100 - coefficientOfVariation);

    return {
      shard_count: shardCount,
      total_campaigns: campaigns.length,
      avg_campaigns_per_shard: avgCampaigns,
      balance_score: Math.round(balanceScore * 100) / 100,
      distribution: Object.values(shardDistribution),
      workspace_breakdown: Object.values(workspaceDistribution)
    };
  } catch (error) {
    logger.error('[ShardDistribution] Error getting shard distribution', {
      error: error.message
    });
    throw error;
  }
}

/**
 * Get balance score for current shard distribution
 * @returns {Promise<Object>} Balance metrics
 */
export async function getBalanceScore() {
  try {
    const distribution = await getShardDistribution();
    const shardCount = distribution.shard_count;

    // Calculate min, max, and median
    const campaignCounts = distribution.distribution.map((s) => s.campaign_count);
    const min = Math.min(...campaignCounts);
    const max = Math.max(...campaignCounts);
    const sorted = [...campaignCounts].sort((a, b) => a - b);
    const median =
      shardCount % 2 === 0
        ? (sorted[shardCount / 2 - 1] + sorted[shardCount / 2]) / 2
        : sorted[Math.floor(shardCount / 2)];

    return {
      balance_score: distribution.balance_score,
      total_campaigns: distribution.total_campaigns,
      avg_per_shard: distribution.avg_campaigns_per_shard,
      min_campaigns: min,
      max_campaigns: max,
      median_campaigns: median,
      variance: max - min,
      is_balanced: distribution.balance_score >= 90,
      recommendation:
        distribution.balance_score >= 90
          ? 'Shards are well balanced'
          : distribution.balance_score >= 75
          ? 'Minor imbalance, but acceptable'
          : 'Significant imbalance detected'
    };
  } catch (error) {
    logger.error('[ShardDistribution] Error getting balance score', {
      error: error.message
    });
    throw error;
  }
}
