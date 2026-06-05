import Account from "../account/models/account.model.js";
import Provider from "../account/enum/provider.enum.js";
import AccountStatus from "../account/enum/account-status.enum.js";
import WarmupStatus from "../account/enum/warmup-status.enum.js";
import rollbar from "../common/utils/rollbar.js";
import {
  getMailboxReadiness,
  getReadinessMessages,
} from "../account/mailbox-readiness.service.js";

// Constants
const SMTP_PROVIDERS = [Provider.Google_Imap_Smtp, Provider.Custom_Imap_Smtp];
const OAUTH_PROVIDERS = [Provider.Google_OAuth, Provider.Microsoft_OAuth];
const MAX_ACCOUNTS_PER_POOL = parseInt(process.env.WARMUP_MAX_ACCOUNTS_PER_POOL || "5", 10);
const POOL_IMBALANCE_RATIO = parseFloat(process.env.WARMUP_POOL_IMBALANCE_RATIO || "2.0");
const MIN_POOL_SIZE = parseInt(process.env.WARMUP_MIN_POOL_SIZE || "10", 10);

/**
 * Get the provider type category (OAuth or SMTP)
 * @param {string} provider - Provider enum value
 * @returns {string} - "oauth" or "smtp"
 */
function getProviderType(provider) {
  return SMTP_PROVIDERS.includes(provider) ? "smtp" : "oauth";
}

/**
 * Generate a new filterTag with timestamp-based naming
 * @returns {string} - New filterTag in format WARMUP_YYYYMM_XXX
 */
export function generateNewFilterTag() {
  const now = new Date();
  const year = now.getFullYear();
  const month = String(now.getMonth() + 1).padStart(2, "0");
  const random = Math.floor(Math.random() * 1000)
    .toString()
    .padStart(3, "0");
  return `WARMUP_${year}${month}_${random}`;
}

/**
 * Get current distribution of filterTags for a specific provider type
 * @param {string} providerType - "oauth" or "smtp"
 * @returns {Promise<Array>} - Array of { filterTag, count, providers, accountIds }
 */
export async function getPoolDistribution(providerType = "oauth") {
  try {
    const providers = providerType === "smtp" ? SMTP_PROVIDERS : OAUTH_PROVIDERS;

    const distribution = await Account.aggregate([
      {
        $match: {
          provider: { $in: providers },
          status: AccountStatus.Connected,
          "warmup.filterTag": { $exists: true, $ne: null, $ne: "" },
        },
      },
      {
        $group: {
          _id: "$warmup.filterTag",
          count: { $sum: 1 },
          providers: { $addToSet: "$provider" },
          accountIds: { $push: "$_id" },
        },
      },
      {
        $project: {
          _id: 0,
          filterTag: "$_id",
          count: 1,
          providers: 1,
          accountIds: 1,
        },
      },
      {
        $sort: { count: 1 }, // Sort by count ascending (least populated first)
      },
    ]);

    return distribution;
  } catch (error) {
    rollbar.error("Error getting pool distribution", { providerType, error });
    throw error;
  }
}

/**
 * Get the least populated filterTag pool for a provider type
 * @param {string} providerType - "oauth" or "smtp"
 * @returns {Promise<string|null>} - FilterTag of least populated pool or null if none exist
 */
async function getLeastPopulatedPool(providerType) {
  const distribution = await getPoolDistribution(providerType);

  if (distribution.length === 0) {
    return null;
  }

  // Find the first pool that hasn't reached MAX_ACCOUNTS_PER_POOL
  const availablePool = distribution.find((pool) => pool.count < MAX_ACCOUNTS_PER_POOL);

  if (availablePool) {
    return availablePool.filterTag;
  }

  // All pools are full
  return null;
}

/**
 * Automatically assign a filterTag to an account
 * @param {Object} account - Account document or account ID
 * @returns {Promise<string>} - Assigned filterTag
 */
export async function autoAssignFilterTag(account) {
  try {
    // Get full account if only ID provided
    if (typeof account === "string") {
      account = await Account.findById(account);
      if (!account) {
        throw new Error(`Account not found: ${account}`);
      }
    }

    const providerType = getProviderType(account.provider);

    // Get least populated pool
    let filterTag = await getLeastPopulatedPool(providerType);

    // If no available pool, create a new one
    if (!filterTag) {
      filterTag = generateNewFilterTag();
      console.log(`[WarmupPoolManager] Created new filterTag pool: ${filterTag} for provider type: ${providerType}`);
    } else {
      console.log(`[WarmupPoolManager] Assigned to existing pool: ${filterTag} for provider type: ${providerType}`);
    }

    // Update account with new filterTag
    await Account.findByIdAndUpdate(account._id, {
      "warmup.filterTag": filterTag,
    });

    return filterTag;
  } catch (error) {
    rollbar.error("Error auto-assigning filterTag", {
      accountId: account?._id || account,
      error,
    });
    throw error;
  }
}

/**
 * Check if warmup pools are balanced
 * @param {string} providerType - "oauth" or "smtp"
 * @returns {Promise<Object>} - { balanced: boolean, maxRatio: number, stats: Object }
 */
export async function checkPoolBalance(providerType = "oauth") {
  try {
    const distribution = await getPoolDistribution(providerType);

    if (distribution.length === 0) {
      return {
        balanced: true,
        maxRatio: 0,
        message: "No pools exist yet",
        distribution: [],
      };
    }

    if (distribution.length === 1) {
      return {
        balanced: true,
        maxRatio: 1,
        message: "Only one pool exists",
        distribution,
      };
    }

    // Calculate max ratio (largest pool / smallest pool)
    const counts = distribution.map((d) => d.count);
    const minCount = Math.min(...counts);
    const maxCount = Math.max(...counts);
    const maxRatio = minCount > 0 ? maxCount / minCount : maxCount;

    const balanced = maxRatio <= POOL_IMBALANCE_RATIO;

    return {
      balanced,
      maxRatio: parseFloat(maxRatio.toFixed(2)),
      message: balanced
        ? `Pools are balanced (ratio: ${maxRatio.toFixed(2)}:1)`
        : `Pools are imbalanced (ratio: ${maxRatio.toFixed(2)}:1, threshold: ${POOL_IMBALANCE_RATIO}:1)`,
      distribution,
      stats: {
        totalPools: distribution.length,
        minCount,
        maxCount,
        avgCount: parseFloat((counts.reduce((a, b) => a + b, 0) / counts.length).toFixed(2)),
      },
    };
  } catch (error) {
    rollbar.error("Error checking pool balance", { providerType, error });
    throw error;
  }
}

/**
 * Get warmup pool health status for both OAuth and SMTP
 * @returns {Promise<Object>} - Health status for both provider types
 */
export async function getWarmupPoolHealth() {
  try {
    const [oauthBalance, smtpBalance] = await Promise.all([
      checkPoolBalance("oauth"),
      checkPoolBalance("smtp"),
    ]);

    // Count total warmup-enabled accounts
    const [oauthCount, smtpCount] = await Promise.all([
      Account.countDocuments({
        provider: { $in: OAUTH_PROVIDERS },
        status: AccountStatus.Connected,
        "warmup.status": WarmupStatus.Enabled,
        "warmup.warmupDisable": { $ne: true },
      }),
      Account.countDocuments({
        provider: { $in: SMTP_PROVIDERS },
        status: AccountStatus.Connected,
        "warmup.status": WarmupStatus.Enabled,
        "warmup.warmupDisable": { $ne: true },
      }),
    ]);

    return {
      oauth: {
        ...oauthBalance,
        totalActiveAccounts: oauthCount,
        sufficientSize: oauthCount >= MIN_POOL_SIZE,
      },
      smtp: {
        ...smtpBalance,
        totalActiveAccounts: smtpCount,
        sufficientSize: smtpCount >= MIN_POOL_SIZE,
      },
      overall: {
        healthy: oauthBalance.balanced && smtpBalance.balanced && oauthCount >= MIN_POOL_SIZE && smtpCount >= MIN_POOL_SIZE,
        totalActiveAccounts: oauthCount + smtpCount,
      },
    };
  } catch (error) {
    rollbar.error("Error getting warmup pool health", { error });
    throw error;
  }
}

/**
 * Validate if an account is eligible for warmup (Enhanced with detailed pre-flight checks)
 * @param {Object} account - Account document
 * @returns {Promise<Object>} - { eligible: boolean, warnings: Array, recommendations: Array, details: Object }
 */
export async function validateWarmupEligibility(account) {
  try {
    const warnings = [];
    const recommendations = [];
    const blockers = [];
    const providerType = getProviderType(account.provider);
    const readiness = await getMailboxReadiness(account);
    const readinessMessages = getReadinessMessages(readiness);
    blockers.push(...readinessMessages.blockers);
    warnings.push(...readinessMessages.warnings);
    const WARMUP_ALLOW_CROSS_PROVIDER =
      (process.env.WARMUP_ALLOW_CROSS_PROVIDER || 'true').toLowerCase() === 'true';

    // 1. Check account status
    if (account.status !== AccountStatus.Connected) {
      blockers.push("Account is not connected. Please reconnect your account first.");
    }

    // 2. Check provider credentials
    const isOAuth = OAUTH_PROVIDERS.includes(account.provider);
    if (isOAuth) {
      if (!account.googleRefreshToken && !account.microsoftRefreshToken) {
        blockers.push("OAuth refresh token is missing. Please reconnect your account.");
      }
    } else {
      // SMTP account
      if (!account.smtp?.host || !account.smtp?.username) {
        blockers.push("SMTP credentials are incomplete. Please reconfigure your account.");
      }
    }

    // 3. Check if warmup is permanently disabled
    if (account.warmup?.warmupDisable === true) {
      blockers.push(
        "Warmup has been permanently disabled for this account due to previous issues. Please contact support."
      );
    }

    // 4. Check pool balance for account's provider type
    const balance = await checkPoolBalance(providerType);
    if (!balance.balanced) {
      warnings.push(
        `Warmup pool for ${providerType.toUpperCase()} is imbalanced (${balance.maxRatio}:1 ratio)`
      );
      recommendations.push(`Pool rebalancing is recommended for optimal warmup performance`);
    }

    // 5. Check available recipient pool size
    const providers = providerType === "smtp" ? SMTP_PROVIDERS : OAUTH_PROVIDERS;

    // Count potential recipients with different filterTags
    const potentialRecipients = await Account.countDocuments({
      provider: WARMUP_ALLOW_CROSS_PROVIDER
        ? { $exists: true }
        : { $in: providers },
      status: AccountStatus.Connected,
      "warmup.status": WarmupStatus.Enabled,
      "warmup.warmupDisable": { $ne: true },
      "warmup.filterTag": {
        $exists: true,
        $ne: null,
        $ne: "",
        $ne: account.warmup?.filterTag
      },
      _id: { $ne: account._id },
    });

    // Total active warmup accounts in same provider type
    const activeWarmupCount = await Account.countDocuments({
      provider: { $in: providers },
      status: AccountStatus.Connected,
      "warmup.status": WarmupStatus.Enabled,
      "warmup.warmupDisable": { $ne: true },
    });

    if (potentialRecipients < 5) {
      warnings.push(
        `Only ${potentialRecipients} potential warmup partners available (recommended minimum: 5)`
      );
      recommendations.push(
        `Enable warmup on more accounts in your workspace for better email diversity`
      );
    } else if (potentialRecipients < MIN_POOL_SIZE) {
      warnings.push(
        `${potentialRecipients} warmup partners available (optimal: ${MIN_POOL_SIZE}+)`
      );
    }

    if (activeWarmupCount < MIN_POOL_SIZE) {
      warnings.push(
        `Only ${activeWarmupCount} active ${providerType.toUpperCase()} warmup accounts exist (recommended minimum: ${MIN_POOL_SIZE})`
      );
      recommendations.push(
        `Enable warmup on more ${providerType.toUpperCase()} accounts for better diversity and results`
      );
    }

    // 6. Check if account already has a filterTag
    if (account.warmup?.filterTag) {
      warnings.push("Account already has a filterTag assigned - it will be reused");
    }

    // 7. Cross-provider warmup information
    if (WARMUP_ALLOW_CROSS_PROVIDER) {
      const otherProviderType = providerType === "oauth" ? "smtp" : "oauth";
      const otherProviders = otherProviderType === "smtp" ? SMTP_PROVIDERS : OAUTH_PROVIDERS;
      const otherProviderCount = await Account.countDocuments({
        provider: { $in: otherProviders },
        status: AccountStatus.Connected,
        "warmup.status": WarmupStatus.Enabled,
        "warmup.warmupDisable": { $ne: true },
      });

      if (otherProviderCount > 0) {
        recommendations.push(
          `Cross-provider warmup is enabled: This ${providerType.toUpperCase()} account can exchange warmup emails with ${otherProviderCount} ${otherProviderType.toUpperCase()} account(s)`
        );
      }
    }

    // 8. Calculate capacity information
    const expectedDailyLimit = account.warmup?.basicSetting?.limitPerDay || 20;
    const expectedIncrease = account.warmup?.basicSetting?.increasePerDay || 1;

    return {
      eligible: blockers.length === 0, // Only eligible if no blockers
      canEnable: blockers.length === 0,
      blockers,
      warnings,
      recommendations,
      readiness,
      poolHealth: balance,
      capacity: {
        potentialRecipients,
        activeWarmupAccounts: activeWarmupCount,
        expectedDailyLimit,
        expectedIncrease,
        crossProviderEnabled: WARMUP_ALLOW_CROSS_PROVIDER,
      },
      details: {
        providerType,
        hasFilterTag: !!account.warmup?.filterTag,
        accountStatus: account.status,
        poolBalanced: balance.balanced,
        poolRatio: balance.maxRatio,
      },
    };
  } catch (error) {
    rollbar.error("Error validating warmup eligibility", {
      accountId: account?._id,
      error,
    });
    throw error;
  }
}

/**
 * Suggest rebalancing for imbalanced pools
 * @param {string} providerType - "oauth" or "smtp"
 * @returns {Promise<Object>} - Rebalancing suggestions
 */
export async function suggestRebalancing(providerType = "oauth") {
  try {
    const balance = await checkPoolBalance(providerType);

    if (balance.balanced) {
      return {
        needsRebalancing: false,
        message: "Pools are already balanced",
        suggestions: [],
      };
    }

    const suggestions = [];
    const { distribution } = balance;

    // Calculate target count per pool
    const totalAccounts = distribution.reduce((sum, pool) => sum + pool.count, 0);
    const targetPerPool = Math.ceil(totalAccounts / distribution.length);

    // Identify overpopulated and underpopulated pools
    const overpopulated = distribution.filter((pool) => pool.count > targetPerPool);
    const underpopulated = distribution.filter((pool) => pool.count < targetPerPool);

    for (const overPool of overpopulated) {
      const excess = overPool.count - targetPerPool;
      suggestions.push({
        action: "move",
        from: overPool.filterTag,
        accountsToMove: excess,
        suggestion: `Move ${excess} account(s) from ${overPool.filterTag} to less populated pools`,
      });
    }

    for (const underPool of underpopulated) {
      const needed = targetPerPool - underPool.count;
      suggestions.push({
        action: "receive",
        to: underPool.filterTag,
        accountsNeeded: needed,
        suggestion: `Pool ${underPool.filterTag} can receive ${needed} more account(s)`,
      });
    }

    return {
      needsRebalancing: true,
      message: `Pools are imbalanced (ratio: ${balance.maxRatio}:1)`,
      currentRatio: balance.maxRatio,
      targetRatio: POOL_IMBALANCE_RATIO,
      suggestions,
      distribution: balance.distribution,
    };
  } catch (error) {
    rollbar.error("Error suggesting rebalancing", { providerType, error });
    throw error;
  }
}

/**
 * Execute pool rebalancing (move accounts to balance pools)
 * @param {string} providerType - "oauth" or "smtp"
 * @param {boolean} dryRun - If true, only simulate without making changes
 * @returns {Promise<Object>} - Rebalancing results
 */
export async function executeRebalancing(providerType = "oauth", dryRun = true) {
  try {
    const balance = await checkPoolBalance(providerType);

    if (balance.balanced) {
      return {
        executed: false,
        message: "Pools are already balanced, no action taken",
        changes: [],
      };
    }

    const { distribution } = balance;
    const totalAccounts = distribution.reduce((sum, pool) => sum + pool.count, 0);
    const targetPerPool = Math.ceil(totalAccounts / distribution.length);
    const changes = [];

    // Sort pools by count
    const sortedPools = [...distribution].sort((a, b) => b.count - a.count);

    for (const overPool of sortedPools.filter((p) => p.count > targetPerPool)) {
      const excess = overPool.count - targetPerPool;
      const underPool = sortedPools.find((p) => p.count < targetPerPool);

      if (!underPool) break;

      const toMove = Math.min(excess, targetPerPool - underPool.count);
      const accountsToMove = overPool.accountIds.slice(0, toMove);

      changes.push({
        from: overPool.filterTag,
        to: underPool.filterTag,
        accountIds: accountsToMove,
        count: toMove,
      });

      if (!dryRun) {
        // Actually move accounts
        await Account.updateMany(
          { _id: { $in: accountsToMove } },
          { $set: { "warmup.filterTag": underPool.filterTag } }
        );
      }

      // Update local state for next iteration
      overPool.count -= toMove;
      underPool.count += toMove;
      overPool.accountIds = overPool.accountIds.slice(toMove);
    }

    return {
      executed: !dryRun,
      message: dryRun
        ? `Dry run: Would move ${changes.reduce((sum, c) => sum + c.count, 0)} accounts`
        : `Successfully moved ${changes.reduce((sum, c) => sum + c.count, 0)} accounts`,
      changes,
      previousRatio: balance.maxRatio,
      estimatedNewRatio: await (async () => {
        if (dryRun) {
          const newBalance = await checkPoolBalance(providerType);
          return newBalance.maxRatio;
        }
        return balance.maxRatio;
      })(),
    };
  } catch (error) {
    rollbar.error("Error executing rebalancing", { providerType, dryRun, error });
    throw error;
  }
}
