import WarmupPoolRebalancingHistory from "./models/warmup-pool-rebalancing-history.model.js";
import {
  checkPoolBalance,
  executeRebalancing,
  getPoolDistribution,
} from "./warmup-pool-manager.service.js";
import rollbar from "../common/utils/rollbar.js";

// Configuration from environment variables
const AUTO_REBALANCE_ENABLED =
  (process.env.WARMUP_AUTO_REBALANCE_ENABLED || "false").toLowerCase() === "true";
const AUTO_REBALANCE_THRESHOLD = parseFloat(
  process.env.WARMUP_AUTO_REBALANCE_THRESHOLD || "3.0"
);
const AUTO_REBALANCE_DRY_RUN_ONLY =
  (process.env.WARMUP_AUTO_REBALANCE_DRY_RUN_ONLY || "true").toLowerCase() === "true";

/**
 * Check if rebalancing is needed based on threshold
 * @param {Object} balance - Balance check result
 * @returns {boolean}
 */
function needsRebalancing(balance) {
  return !balance.balanced && balance.maxRatio >= AUTO_REBALANCE_THRESHOLD;
}

/**
 * Execute and log rebalancing operation
 * @param {Object} options - { providerType, dryRun, triggerType, triggeredBy, notes }
 * @returns {Promise<Object>} - Rebalancing result with history record
 */
export async function executeAndLogRebalancing(options = {}) {
  const {
    providerType = "oauth",
    dryRun = true,
    triggerType = "manual",
    triggeredBy = null,
    notes = "",
  } = options;

  const startTime = Date.now();

  // Create history record
  const historyRecord = new WarmupPoolRebalancingHistory({
    providerType,
    triggerType,
    triggeredBy,
    status: "initiated",
    dryRun,
    notes,
  });

  try {
    // Get pre-rebalance state
    const preBalance = await checkPoolBalance(providerType);
    const preDistribution = await getPoolDistribution(providerType);

    historyRecord.preRebalanceState = {
      poolCount: preBalance.distribution.length,
      totalAccounts: preBalance.distribution.reduce((sum, p) => sum + p.count, 0),
      maxRatio: preBalance.maxRatio,
      balanced: preBalance.balanced,
      distribution: preDistribution.map((p) => ({
        filterTag: p.filterTag,
        count: p.count,
      })),
    };

    historyRecord.status = "in_progress";
    await historyRecord.save();

    // Execute rebalancing
    const result = await executeRebalancing(providerType, dryRun);

    // Get post-rebalance state
    const postBalance = await checkPoolBalance(providerType);
    const postDistribution = await getPoolDistribution(providerType);

    historyRecord.postRebalanceState = {
      poolCount: postBalance.distribution.length,
      totalAccounts: postBalance.distribution.reduce((sum, p) => sum + p.count, 0),
      maxRatio: postBalance.maxRatio,
      balanced: postBalance.balanced,
      distribution: postDistribution.map((p) => ({
        filterTag: p.filterTag,
        count: p.count,
      })),
    };

    historyRecord.changes = result.changes;
    historyRecord.accountsMoved = result.changes.reduce((sum, c) => sum + c.count, 0);
    historyRecord.executionTimeMs = Date.now() - startTime;
    historyRecord.status = dryRun ? "dry_run" : "completed";

    await historyRecord.save();

    console.log(
      `[PoolRebalancing] ${dryRun ? "Dry run" : "Executed"} rebalancing for ${providerType}: ` +
        `moved ${historyRecord.accountsMoved} accounts, ` +
        `ratio ${preBalance.maxRatio}:1 → ${postBalance.maxRatio}:1`
    );

    return {
      success: true,
      historyId: historyRecord._id,
      ...result,
      preBalance,
      postBalance,
    };
  } catch (error) {
    historyRecord.status = "failed";
    historyRecord.error = {
      message: error.message,
      stack: error.stack,
    };
    historyRecord.executionTimeMs = Date.now() - startTime;
    await historyRecord.save();

    rollbar.error("Rebalancing execution failed", {
      providerType,
      dryRun,
      triggerType,
      error,
    });

    throw error;
  }
}

/**
 * Check pool health and auto-rebalance if needed
 * @param {Object} options - { providerType, forceRebalance }
 * @returns {Promise<Object>} - Health check and rebalancing results
 */
export async function checkAndRebalance(options = {}) {
  const { providerType = "oauth", forceRebalance = false } = options;

  try {
    console.log(`[PoolHealthCheck] Checking ${providerType} pool health...`);

    const balance = await checkPoolBalance(providerType);

    const result = {
      providerType,
      checked: true,
      balance,
      needsRebalancing: needsRebalancing(balance),
      autoRebalanceEnabled: AUTO_REBALANCE_ENABLED,
      threshold: AUTO_REBALANCE_THRESHOLD,
      rebalanced: false,
      rebalancingResult: null,
    };

    // Decide if we should rebalance
    const shouldRebalance =
      forceRebalance || (AUTO_REBALANCE_ENABLED && result.needsRebalancing);

    if (!shouldRebalance) {
      console.log(
        `[PoolHealthCheck] ${providerType} pool ${
          balance.balanced ? "is balanced" : "imbalanced but below threshold"
        } (ratio: ${balance.maxRatio}:1, threshold: ${AUTO_REBALANCE_THRESHOLD}:1)`
      );
      return result;
    }

    console.log(
      `[PoolHealthCheck] ${providerType} pool needs rebalancing (ratio: ${balance.maxRatio}:1)`
    );

    // Execute rebalancing (dry run or actual based on config)
    const dryRun = AUTO_REBALANCE_DRY_RUN_ONLY && !forceRebalance;

    const rebalancingResult = await executeAndLogRebalancing({
      providerType,
      dryRun,
      triggerType: forceRebalance ? "manual" : "automatic",
      notes: forceRebalance
        ? "Forced rebalancing via API"
        : "Automatic scheduled rebalancing",
    });

    result.rebalanced = true;
    result.rebalancingResult = rebalancingResult;

    if (dryRun) {
      console.log(
        `[PoolHealthCheck] ${providerType} pool rebalancing dry run completed: ` +
          `would move ${rebalancingResult.changes.reduce((sum, c) => sum + c.count, 0)} accounts`
      );
    } else {
      console.log(
        `[PoolHealthCheck] ${providerType} pool rebalanced: ` +
          `moved ${rebalancingResult.changes.reduce((sum, c) => sum + c.count, 0)} accounts`
      );
    }

    return result;
  } catch (error) {
    rollbar.error("Pool health check failed", { providerType, error });
    console.error(`[PoolHealthCheck] Error checking ${providerType} pool:`, error);
    throw error;
  }
}

/**
 * Daily pool health check for all provider types
 * Called by scheduled job
 * @returns {Promise<Object>} - Results for all provider types
 */
export async function dailyPoolHealthCheck() {
  console.log("[DailyPoolHealthCheck] Starting daily warmup pool health check...");

  try {
    const [oauthResult, smtpResult] = await Promise.all([
      checkAndRebalance({ providerType: "oauth" }),
      checkAndRebalance({ providerType: "smtp" }),
    ]);

    const summary = {
      timestamp: new Date(),
      oauth: {
        balanced: oauthResult.balance.balanced,
        ratio: oauthResult.balance.maxRatio,
        rebalanced: oauthResult.rebalanced,
      },
      smtp: {
        balanced: smtpResult.balance.balanced,
        ratio: smtpResult.balance.maxRatio,
        rebalanced: smtpResult.rebalanced,
      },
    };

    console.log(
      `[DailyPoolHealthCheck] Completed. OAuth: ${
        summary.oauth.balanced ? "balanced" : "imbalanced"
      } (${summary.oauth.ratio}:1), ` +
        `SMTP: ${summary.smtp.balanced ? "balanced" : "imbalanced"} (${
          summary.smtp.ratio
        }:1)`
    );

    return {
      success: true,
      summary,
      oauth: oauthResult,
      smtp: smtpResult,
    };
  } catch (error) {
    rollbar.error("Daily pool health check failed", { error });
    console.error("[DailyPoolHealthCheck] Failed:", error);
    throw error;
  }
}

/**
 * Get rebalancing history
 * @param {Object} options - { providerType, limit, offset, status, triggerType }
 * @returns {Promise<Object>} - Paginated history records
 */
export async function getRebalancingHistory(options = {}) {
  try {
    const {
      providerType = null,
      limit = 50,
      offset = 0,
      status = null,
      triggerType = null,
    } = options;

    const query = {};
    if (providerType) query.providerType = providerType;
    if (status) query.status = status;
    if (triggerType) query.triggerType = triggerType;

    const [records, total] = await Promise.all([
      WarmupPoolRebalancingHistory.find(query)
        .sort({ createdAt: -1 })
        .limit(limit)
        .skip(offset)
        .populate("triggeredBy", "name email")
        .lean(),
      WarmupPoolRebalancingHistory.countDocuments(query),
    ]);

    return {
      records,
      total,
      limit,
      offset,
      hasMore: offset + records.length < total,
    };
  } catch (error) {
    rollbar.error("Error getting rebalancing history", { options, error });
    throw error;
  }
}

/**
 * Get rebalancing statistics
 * @param {Object} options - { days }
 * @returns {Promise<Object>} - Statistics
 */
export async function getRebalancingStats(options = {}) {
  try {
    const { days = 30 } = options;
    const startDate = new Date();
    startDate.setDate(startDate.getDate() - days);

    const stats = await WarmupPoolRebalancingHistory.aggregate([
      {
        $match: {
          createdAt: { $gte: startDate },
        },
      },
      {
        $group: {
          _id: null,
          total: { $sum: 1 },
          completed: {
            $sum: { $cond: [{ $eq: ["$status", "completed"] }, 1, 0] },
          },
          dryRun: {
            $sum: { $cond: [{ $eq: ["$status", "dry_run"] }, 1, 0] },
          },
          failed: {
            $sum: { $cond: [{ $eq: ["$status", "failed"] }, 1, 0] },
          },
          automatic: {
            $sum: { $cond: [{ $eq: ["$triggerType", "automatic"] }, 1, 0] },
          },
          manual: {
            $sum: { $cond: [{ $eq: ["$triggerType", "manual"] }, 1, 0] },
          },
          totalAccountsMoved: { $sum: "$accountsMoved" },
          avgExecutionTimeMs: { $avg: "$executionTimeMs" },
        },
      },
    ]);

    if (stats.length === 0) {
      return {
        period: `Last ${days} days`,
        total: 0,
        completed: 0,
        dryRun: 0,
        failed: 0,
        automatic: 0,
        manual: 0,
        totalAccountsMoved: 0,
        avgExecutionTimeMs: 0,
      };
    }

    return {
      period: `Last ${days} days`,
      ...stats[0],
    };
  } catch (error) {
    rollbar.error("Error getting rebalancing stats", { options, error });
    throw error;
  }
}
