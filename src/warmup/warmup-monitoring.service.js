import Account from "../account/models/account.model.js";
import WarmupEmail from "./models/warmup-email.model.js";
import Provider from "../account/enum/provider.enum.js";
import AccountStatus from "../account/enum/account-status.enum.js";
import WarmupStatus from "../account/enum/warmup-status.enum.js";
import { checkPoolBalance } from "./warmup-pool-manager.service.js";
import rollbar from "../common/utils/rollbar.js";
import moment from "moment";

// Constants
const SMTP_PROVIDERS = [Provider.Google_Imap_Smtp, Provider.Custom_Imap_Smtp];
const OAUTH_PROVIDERS = [Provider.Google_OAuth, Provider.Microsoft_OAuth];

/**
 * Get time range for queries
 * @param {string} timeRange - "24h", "7d", "30d"
 * @returns {Date} - Start date for queries
 */
function getTimeRangeDate(timeRange = "7d") {
  const now = new Date();
  switch (timeRange) {
    case "24h":
      return moment(now).subtract(1, "days").toDate();
    case "7d":
      return moment(now).subtract(7, "days").toDate();
    case "30d":
      return moment(now).subtract(30, "days").toDate();
    default:
      return moment(now).subtract(7, "days").toDate();
  }
}

function buildVerifiedWarmupReceiptQuery(accountId = null) {
  return {
    ...(accountId ? { to: accountId } : {}),
    $or: [
      { isOpen: true },
      { isSpamProtect: true },
      { isMarkImportant: true },
      { isSpamRescued: true },
    ],
  };
}

function buildVerifiedWarmupReceiptExpr() {
  return {
    $or: [
      { $eq: ["$isOpen", true] },
      { $eq: ["$isSpamProtect", true] },
      { $eq: ["$isMarkImportant", true] },
      { $eq: ["$isSpamRescued", true] },
    ],
  };
}

/**
 * Calculate traffic matrix showing who sends to whom
 * @param {Object} options - { timeRange: "24h"|"7d"|"30d", providerType: "oauth"|"smtp"|"all" }
 * @returns {Promise<Object>} - Traffic matrix data
 */
export async function getTrafficMatrix(options = {}) {
  try {
    const { timeRange = "7d", providerType = "all" } = options;
    const startDate = getTimeRangeDate(timeRange);

    // Aggregate traffic data
    const trafficData = await WarmupEmail.aggregate([
      {
        $match: {
          sentAt: { $gte: startDate },
        },
      },
      {
        $group: {
          _id: {
            from: "$from",
            to: "$to",
          },
          count: { $sum: 1 },
        },
      },
      {
        $sort: { count: -1 },
      },
    ]);

    if (trafficData.length === 0) {
      return {
        matrix: [],
        timeRange,
        providerType,
        startDate,
        endDate: new Date(),
        summary: {
          totalSenders: 0,
          avgConcentration: 0,
          highConcentrationCount: 0,
        },
        warnings: [],
      };
    }

    const accountIds = [
      ...new Set(
        trafficData.flatMap((record) => [record._id.from, record._id.to].filter(Boolean))
      ),
    ];
    const accounts = await Account.find({
      _id: { $in: accountIds },
    })
      .select("_id email provider warmup.filterTag status warmup.status")
      .lean();

    const accountMap = new Map(accounts.map((acc) => [String(acc._id), acc]));

    const providerAllowList =
      providerType === "oauth"
        ? OAUTH_PROVIDERS
        : providerType === "smtp"
          ? SMTP_PROVIDERS
          : null;

    // Build matrix structure
    const senderStats = new Map();

    for (const record of trafficData) {
      const fromId = String(record._id.from);
      const toId = String(record._id.to);
      const count = record.count;

      const fromAccount = accountMap.get(fromId);
      const toAccount = accountMap.get(toId);

      if (!fromAccount || !toAccount) continue;
      if (
        providerAllowList &&
        !providerAllowList.includes(fromAccount.provider)
      ) {
        continue;
      }

      if (!senderStats.has(fromId)) {
        senderStats.set(fromId, {
          sender: fromAccount.email,
          senderId: fromId,
          filterTag: fromAccount.warmup?.filterTag,
          provider: fromAccount.provider,
          recipients: [],
          totalSent: 0,
          uniqueRecipients: 0,
          concentrationScore: 0,
        });
      }

      const senderData = senderStats.get(fromId);
      senderData.recipients.push({
        email: toAccount.email,
        recipientId: toId,
        filterTag: toAccount.warmup?.filterTag,
        count,
        percentage: 0, // Will calculate after totals
      });
      senderData.totalSent += count;
    }

    // Calculate percentages and concentration scores
    const matrix = [];
    const warnings = [];

    for (const [senderId, data] of senderStats) {
      data.uniqueRecipients = data.recipients.length;

      // Calculate percentages
      for (const recipient of data.recipients) {
        recipient.percentage = parseFloat(
          ((recipient.count / data.totalSent) * 100).toFixed(2)
        );
      }

      // Sort recipients by count descending
      data.recipients.sort((a, b) => b.count - a.count);

      // Concentration score is the highest percentage to single recipient
      data.concentrationScore =
        data.recipients.length > 0 ? data.recipients[0].percentage : 0;

      // Add warning if concentration is too high
      if (data.concentrationScore > 30) {
        warnings.push(
          `${data.sender} sends ${data.concentrationScore}% of emails to a single recipient (${data.recipients[0].email})`
        );
      }

      matrix.push(data);
    }

    // Sort by concentration score descending (most problematic first)
    matrix.sort((a, b) => b.concentrationScore - a.concentrationScore);

    return {
      matrix,
      timeRange,
      providerType,
      startDate,
      endDate: new Date(),
      summary: {
        totalSenders: matrix.length,
        avgConcentration: parseFloat(
          (
            matrix.reduce((sum, s) => sum + s.concentrationScore, 0) /
            (matrix.length || 1)
          ).toFixed(2)
        ),
        highConcentrationCount: matrix.filter((s) => s.concentrationScore > 30)
          .length,
      },
      warnings,
    };
  } catch (error) {
    rollbar.error("Error calculating traffic matrix", { options, error });
    throw error;
  }
}

/**
 * Calculate diversity index (how evenly distributed senders are)
 * @param {Date} startDate - Start date for calculation
 * @returns {Promise<Object>} - Diversity metrics
 */
async function calculateDiversityIndex(startDate) {
  try {
    // Get all warmup-enabled accounts
    const accounts = await Account.find({
      status: AccountStatus.Connected,
      "warmup.status": WarmupStatus.Enabled,
    })
      .select("_id")
      .lean();

    const accountIds = accounts.map((acc) => acc._id);

    // For each recipient, count unique senders
    const recipientDiversity = await WarmupEmail.aggregate([
      {
        $match: {
          to: { $in: accountIds },
          sentAt: { $gte: startDate },
        },
      },
      {
        $group: {
          _id: "$to",
          uniqueSenders: { $addToSet: "$from" },
          totalReceived: { $sum: 1 },
          senders: {
            $push: "$from",
          },
        },
      },
      {
        $project: {
          _id: 1,
          uniqueSendersCount: { $size: "$uniqueSenders" },
          totalReceived: 1,
          senders: 1,
        },
      },
    ]);

    if (recipientDiversity.length === 0) {
      return {
        score: 0,
        status: "unknown",
        message: "No warmup data available",
        details: {
          avgSendersPerRecipient: 0,
          target: 5,
          maxConcentration: 0,
        },
      };
    }

    // Calculate average unique senders per recipient
    const avgSenders =
      recipientDiversity.reduce((sum, r) => sum + r.uniqueSendersCount, 0) /
      recipientDiversity.length;

    // Calculate max concentration (highest % from single sender to any recipient)
    let maxConcentration = 0;
    for (const recipient of recipientDiversity) {
      const senderCounts = new Map();
      for (const senderId of recipient.senders) {
        const key = String(senderId);
        senderCounts.set(key, (senderCounts.get(key) || 0) + 1);
      }

      const maxCount = Math.max(...senderCounts.values());
      const concentration = (maxCount / recipient.totalReceived) * 100;
      maxConcentration = Math.max(maxConcentration, concentration);
    }

    // Score calculation: 0-100 based on average senders (target: 5+)
    // 5+ senders = 100 points, scales down to 0
    const score = Math.min(100, (avgSenders / 5) * 100);

    let status = "excellent";
    let message = "Excellent sender diversity";
    if (score < 80) {
      status = "good";
      message = "Good sender diversity";
    }
    if (score < 60) {
      status = "warning";
      message = "Low sender diversity detected";
    }
    if (score < 40) {
      status = "critical";
      message = "Critical: Very low sender diversity";
    }

    return {
      score: parseFloat(score.toFixed(2)),
      status,
      message,
      details: {
        avgSendersPerRecipient: parseFloat(avgSenders.toFixed(2)),
        target: 5,
        maxConcentration: parseFloat(maxConcentration.toFixed(2)),
        totalRecipients: recipientDiversity.length,
      },
    };
  } catch (error) {
    rollbar.error("Error calculating diversity index", { error });
    throw error;
  }
}

/**
 * Calculate reply rate
 * @param {Date} startDate - Start date for calculation
 * @returns {Promise<Object>} - Reply rate metrics
 */
async function calculateReplyRate(startDate) {
  try {
    const stats = await WarmupEmail.aggregate([
      {
        $match: {
          sentAt: { $gte: startDate },
        },
      },
      {
        $group: {
          _id: null,
          totalReceived: { $sum: 1 },
          totalReplied: {
            $sum: { $cond: [{ $eq: ["$isReplied", true] }, 1, 0] },
          },
        },
      },
    ]);

    if (stats.length === 0 || stats[0].totalReceived === 0) {
      return {
        score: 0,
        status: "unknown",
        message: "No warmup data available",
        details: {
          totalReceived: 0,
          totalReplied: 0,
          percentage: 0,
        },
      };
    }

    const { totalReceived, totalReplied } = stats[0];
    const percentage = (totalReplied / totalReceived) * 100;

    // Score: target is 25%+ reply rate
    const score = Math.min(100, (percentage / 25) * 100);

    let status = "excellent";
    let message = "Excellent reply rate";
    if (score < 80) {
      status = "good";
      message = "Reply rate is healthy";
    }
    if (score < 60) {
      status = "warning";
      message = "Reply rate below target";
    }
    if (score < 40) {
      status = "critical";
      message = "Critical: Very low reply rate";
    }

    return {
      score: parseFloat(score.toFixed(2)),
      status,
      message,
      details: {
        totalReceived,
        totalReplied,
        percentage: parseFloat(percentage.toFixed(2)),
        target: 25,
      },
    };
  } catch (error) {
    rollbar.error("Error calculating reply rate", { error });
    throw error;
  }
}

/**
 * Calculate spam rescue rate
 * @param {Date} startDate - Start date for calculation
 * @returns {Promise<Object>} - Spam rescue metrics
 */
async function calculateSpamRescueRate(startDate) {
  try {
    const stats = await WarmupEmail.aggregate([
      {
        $match: {
          sentAt: { $gte: startDate },
          isSpamProtect: true,
        },
      },
      {
        $group: {
          _id: null,
          inSpam: { $sum: 1 },
          rescued: {
            $sum: { $cond: [{ $eq: ["$isSpamRescued", true] }, 1, 0] },
          },
        },
      },
    ]);

    if (stats.length === 0 || stats[0].inSpam === 0) {
      return {
        score: 100,
        status: "excellent",
        message: "No emails in spam (excellent)",
        details: {
          inSpam: 0,
          rescued: 0,
          percentage: 100,
        },
      };
    }

    const { inSpam, rescued } = stats[0];
    const percentage = (rescued / inSpam) * 100;

    // Score: target is 80%+ rescue rate
    const score = Math.min(100, (percentage / 80) * 100);

    let status = "excellent";
    let message = "Spam rescue working excellently";
    if (score < 90) {
      status = "good";
      message = "Spam rescue working well";
    }
    if (score < 70) {
      status = "warning";
      message = "Spam rescue rate below target";
    }
    if (score < 50) {
      status = "critical";
      message = "Critical: Low spam rescue rate";
    }

    return {
      score: parseFloat(score.toFixed(2)),
      status,
      message,
      details: {
        inSpam,
        rescued,
        percentage: parseFloat(percentage.toFixed(2)),
        target: 80,
      },
    };
  } catch (error) {
    rollbar.error("Error calculating spam rescue rate", { error });
    throw error;
  }
}

/**
 * Calculate pool balance score
 * @returns {Promise<Object>} - Pool balance metrics
 */
async function calculatePoolBalanceScore() {
  try {
    const [oauthBalance, smtpBalance] = await Promise.all([
      checkPoolBalance("oauth"),
      checkPoolBalance("smtp"),
    ]);

    // Score calculation: target ratio is <= 2.0
    // Perfect (1.0) = 100 points, scales down as ratio increases
    const oauthScore = Math.max(0, 100 - (oauthBalance.maxRatio - 1) * 50);
    const smtpScore = Math.max(0, 100 - (smtpBalance.maxRatio - 1) * 50);
    const avgScore = (oauthScore + smtpScore) / 2;

    let status = "excellent";
    let message = "Pools are well balanced";
    if (avgScore < 80) {
      status = "good";
      message = "Pools are mostly balanced";
    }
    if (avgScore < 60) {
      status = "warning";
      message = "Pools are imbalanced";
    }
    if (avgScore < 40) {
      status = "critical";
      message = "Critical: Pools severely imbalanced";
    }

    return {
      score: parseFloat(avgScore.toFixed(2)),
      status,
      message,
      details: {
        oauth: {
          ratio: oauthBalance.maxRatio,
          balanced: oauthBalance.balanced,
          score: parseFloat(oauthScore.toFixed(2)),
        },
        smtp: {
          ratio: smtpBalance.maxRatio,
          balanced: smtpBalance.balanced,
          score: parseFloat(smtpScore.toFixed(2)),
        },
      },
    };
  } catch (error) {
    rollbar.error("Error calculating pool balance score", { error });
    throw error;
  }
}

/**
 * Calculate overall warmup health score
 * @param {Object} options - { timeRange: "24h"|"7d"|"30d" }
 * @returns {Promise<Object>} - Complete health score
 */
export async function calculateHealthScore(options = {}) {
  try {
    const { timeRange = "7d" } = options;
    const startDate = getTimeRangeDate(timeRange);

    // Calculate all metrics in parallel
    const [diversity, replyRate, spamRescue, poolBalance] = await Promise.all([
      calculateDiversityIndex(startDate),
      calculateReplyRate(startDate),
      calculateSpamRescueRate(startDate),
      calculatePoolBalanceScore(),
    ]);

    // Weighted average: Diversity 25%, Reply 20%, Spam 20%, Pool 25%, Activity 10%
    // (Activity not implemented yet, so we'll use 90% total)
    const overallScore =
      diversity.score * 0.25 +
      replyRate.score * 0.2 +
      spamRescue.score * 0.2 +
      poolBalance.score * 0.25 +
      80 * 0.1; // Placeholder for activity rate

    let status = "excellent";
    if (overallScore < 80) status = "good";
    if (overallScore < 60) status = "warning";
    if (overallScore < 40) status = "critical";

    // Generate recommendations
    const recommendations = [];
    if (!poolBalance.details.oauth.balanced) {
      recommendations.push("Rebalance OAuth filterTag pools immediately");
    }
    if (!poolBalance.details.smtp.balanced) {
      recommendations.push("Rebalance SMTP filterTag pools immediately");
    }
    if (diversity.score < 60) {
      recommendations.push(
        "Add more warmup accounts to improve sender diversity"
      );
    }
    if (replyRate.score < 60) {
      recommendations.push("Check reply rate settings and ensure replies are being sent");
    }
    if (spamRescue.score < 70) {
      recommendations.push("Investigate spam rescue actions - may not be working properly");
    }
    if (overallScore < 60) {
      recommendations.push("Current warmup setup may harm sender reputation");
    }

    return {
      overall: {
        score: parseFloat(overallScore.toFixed(2)),
        status,
        lastUpdated: new Date(),
      },
      metrics: {
        diversityIndex: diversity,
        replyRate,
        spamRescueRate: spamRescue,
        poolBalance,
      },
      recommendations,
      timeRange,
    };
  } catch (error) {
    rollbar.error("Error calculating health score", { options, error });
    throw error;
  }
}

/**
 * Get per-account warmup metrics
 * @param {string} accountId - Account ID
 * @param {Object} options - { includePartners: boolean }
 * @returns {Promise<Object>} - Account metrics
 */
export async function getAccountMetrics(accountId, options = {}) {
  try {
    const { includePartners = true } = options;

    // Get account details
    const account = await Account.findById(accountId)
      .select("email provider warmup status")
      .lean();

    if (!account) {
      throw new Error(`Account not found: ${accountId}`);
    }

    const now = new Date();
    const today = moment(now).startOf("day").toDate();
    const sevenDaysAgo = moment(now).subtract(7, "days").startOf("day").toDate();

    // Today's stats
    const todayStats = await WarmupEmail.aggregate([
      {
        $match: {
          $or: [{ from: account._id }, { to: account._id }],
          sentAt: { $gte: today },
        },
      },
      {
        $group: {
          _id: null,
          sent: {
            $sum: { $cond: [{ $eq: ["$from", account._id] }, 1, 0] },
          },
          received: {
            $sum: {
              $cond: [
                {
                  $and: [
                    { $eq: ["$to", account._id] },
                    buildVerifiedWarmupReceiptExpr(),
                  ],
                },
                1,
                0,
              ],
            },
          },
          replied: {
            $sum: {
              $cond: [
                {
                  $and: [
                    { $eq: ["$from", account._id] },
                    { $ne: ["$inReplyTo", null] },
                  ],
                },
                1,
                0,
              ],
            },
          },
          opened: {
            $sum: { $cond: [{ $eq: ["$isOpen", true] }, 1, 0] },
          },
          markedImportant: {
            $sum: { $cond: [{ $eq: ["$isMarkImportant", true] }, 1, 0] },
          },
          rescuedFromSpam: {
            $sum: { $cond: [{ $eq: ["$isSpamRescued", true] }, 1, 0] },
          },
        },
      },
    ]);

    const todayData = todayStats[0] || {
      sent: 0,
      received: 0,
      replied: 0,
      opened: 0,
      markedImportant: 0,
      rescuedFromSpam: 0,
    };

    // Last 7 days aggregated
    const last7DaysStats = await WarmupEmail.aggregate([
      {
        $match: {
          $or: [{ from: account._id }, { to: account._id }],
          sentAt: { $gte: sevenDaysAgo },
        },
      },
      {
        $group: {
          _id: null,
          sent: {
            $sum: { $cond: [{ $eq: ["$from", account._id] }, 1, 0] },
          },
          received: {
            $sum: {
              $cond: [
                {
                  $and: [
                    { $eq: ["$to", account._id] },
                    buildVerifiedWarmupReceiptExpr(),
                  ],
                },
                1,
                0,
              ],
            },
          },
          replied: {
            $sum: {
              $cond: [
                {
                  $and: [
                    { $eq: ["$from", account._id] },
                    { $ne: ["$inReplyTo", null] },
                  ],
                },
                1,
                0,
              ],
            },
          },
        },
      },
    ]);

    const last7DaysData = last7DaysStats[0] || {
      sent: 0,
      received: 0,
      replied: 0,
    };

    // Daily breakdown for last 7 days
    const dailyBreakdown = await WarmupEmail.aggregate([
      {
        $match: {
          $or: [{ from: account._id }, { to: account._id }],
          sentAt: { $gte: sevenDaysAgo },
        },
      },
      {
        $group: {
          _id: {
            date: {
              $dateToString: { format: "%Y-%m-%d", date: "$sentAt" },
            },
          },
          sent: {
            $sum: { $cond: [{ $eq: ["$from", account._id] }, 1, 0] },
          },
          received: {
            $sum: {
              $cond: [
                {
                  $and: [
                    { $eq: ["$to", account._id] },
                    buildVerifiedWarmupReceiptExpr(),
                  ],
                },
                1,
                0,
              ],
            },
          },
        },
      },
      {
        $sort: { "_id.date": -1 },
      },
    ]);

    const daily = dailyBreakdown.map((d) => ({
      date: d._id.date,
      sent: d.sent,
      received: d.received,
    }));

    // Partner analysis (if requested)
    let partners = null;
    if (includePartners) {
      const partnerStats = await WarmupEmail.aggregate([
        {
          $match: {
            sentAt: { $gte: sevenDaysAgo },
            ...buildVerifiedWarmupReceiptQuery(account._id),
          },
        },
        {
          $group: {
            _id: "$from",
            count: { $sum: 1 },
          },
        },
        {
          $sort: { count: -1 },
        },
        {
          $limit: 10,
        },
      ]);

      const partnerIds = partnerStats.map((p) => p._id);
      const partnerAccounts = await Account.find({ _id: { $in: partnerIds } })
        .select("email")
        .lean();

      const partnerMap = new Map(
        partnerAccounts.map((acc) => [String(acc._id), acc.email])
      );

      const totalReceived = partnerStats.reduce((sum, p) => sum + p.count, 0);
      const topSenders = partnerStats.map((p) => ({
        email: partnerMap.get(String(p._id)) || "Unknown",
        count: p.count,
        percentage: parseFloat(((p.count / totalReceived) * 100).toFixed(2)),
      }));

      partners = {
        uniqueSenders: partnerStats.length,
        topSenders,
      };
    }

    // Generate warnings
    const warnings = [];
    if (partners && partners.topSenders.length > 0) {
      const topSenderPercentage = partners.topSenders[0].percentage;
      if (topSenderPercentage > 50) {
        warnings.push(
          `Receiving ${topSenderPercentage}% of emails from single sender (${partners.topSenders[0].email})`
        );
      }
      if (partners.uniqueSenders < 5) {
        warnings.push(
          `Only ${partners.uniqueSenders} unique senders (recommended: 5+)`
        );
      }
    }

    return {
      account: {
        email: account.email,
        filterTag: account.warmup?.filterTag,
        warmupStatus: account.warmup?.status,
        provider: account.provider,
      },
      today: {
        sent: todayData.sent,
        received: todayData.received,
        replied: todayData.replied,
        actionsPerformed: {
          opened: todayData.opened,
          markedImportant: todayData.markedImportant,
          rescuedFromSpam: todayData.rescuedFromSpam,
        },
      },
      last7Days: {
        sent: last7DaysData.sent,
        received: last7DaysData.received,
        replied: last7DaysData.replied,
        daily,
      },
      limits: {
        currentDailyLimit: account.warmup?.basicSetting?.limitPerDay || 20,
        increasePerDay: account.warmup?.basicSetting?.increasePerDay || 1,
        replyRate: account.warmup?.basicSetting?.replyRate || 30,
      },
      partners,
      warnings,
    };
  } catch (error) {
    rollbar.error("Error getting account metrics", { accountId, error });
    throw error;
  }
}
