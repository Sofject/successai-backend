import * as shardDistributionService from './shard-distribution.service.js';
import logger from '../common/utils/logger.js';

/**
 * GET /api/admin/campaigns/shard-distribution
 * Get distribution of campaigns across shards
 */
export async function getShardDistribution(req, res) {
  try {
    logger.info('[ShardDistribution] Getting shard distribution', {
      user_id: req.user?._id
    });

    const distribution = await shardDistributionService.getShardDistribution();

    res.status(200).json({
      success: true,
      data: distribution
    });
  } catch (error) {
    logger.error('[ShardDistribution] Error getting shard distribution', {
      error: error.message
    });

    res.status(500).json({
      success: false,
      message: 'Failed to get shard distribution',
      error: error.message
    });
  }
}

/**
 * GET /api/admin/campaigns/balance-score
 * Get balance score for shard distribution
 */
export async function getBalanceScore(req, res) {
  try {
    logger.info('[ShardDistribution] Getting balance score', {
      user_id: req.user?._id
    });

    const balanceScore = await shardDistributionService.getBalanceScore();

    res.status(200).json({
      success: true,
      data: balanceScore
    });
  } catch (error) {
    logger.error('[ShardDistribution] Error getting balance score', {
      error: error.message
    });

    res.status(500).json({
      success: false,
      message: 'Failed to get balance score',
      error: error.message
    });
  }
}
