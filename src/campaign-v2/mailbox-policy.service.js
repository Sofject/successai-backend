import {
  buildMailboxSchedulerStats,
  orderCampaignsMailboxFirst,
} from "./mailbox-allocation.service.js";

function normalizeEmail(email) {
  if (!email || typeof email !== "string") return null;
  const normalized = email.trim().toLowerCase();
  return normalized || null;
}

function isMailboxPolicyV2Enabled() {
  return (process.env.MAILBOX_POLICY_V2_ENABLED || "false").toLowerCase() === "true";
}

function getMailboxRampupProfile() {
  return (process.env.MAILBOX_RAMPUP_PROFILE || "balanced").toLowerCase();
}

function isHourlyBudgetEnabled() {
  return (process.env.MAILBOX_HOURLY_BUDGET_ENABLED || "false").toLowerCase() === "true";
}

function isAdaptiveCooldownEnabled() {
  return (process.env.MAILBOX_ADAPTIVE_COOLDOWN_ENABLED || "false").toLowerCase() === "true";
}

function getBaseHourlyBudget() {
  const parsed = Number.parseInt(process.env.MAILBOX_BASE_HOURLY_BUDGET || "20", 10);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : 20;
}

function getCooldownLookbackMinutes() {
  const parsed = Number.parseInt(process.env.MAILBOX_COOLDOWN_LOOKBACK_MINUTES || "30", 10);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : 30;
}

function getCooldownErrorThreshold() {
  const parsed = Number.parseInt(process.env.MAILBOX_COOLDOWN_ERROR_THRESHOLD || "5", 10);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : 5;
}

function getRampupMultiplier(profile) {
  if (profile === "conservative") return 0.7;
  if (profile === "aggressive") return 1.3;
  return 1;
}

function getCampaignMailboxEmails(campaign) {
  const emails = Array.isArray(campaign?.options?.emailAccounts)
    ? campaign.options.emailAccounts
    : [];
  const unique = new Set();
  for (const email of emails) {
    const normalized = normalizeEmail(email);
    if (normalized) unique.add(normalized);
  }
  return Array.from(unique);
}

function calculateHourlyBudget({ dailyLimit, baseHourlyBudget, rampupMultiplier }) {
  const safeDailyLimit = Number.isFinite(dailyLimit) && dailyLimit > 0 ? dailyLimit : null;
  const profileBudget = Math.max(1, Math.floor(baseHourlyBudget * rampupMultiplier));
  if (!safeDailyLimit) return profileBudget;
  return Math.max(1, Math.min(safeDailyLimit, profileBudget));
}

function filterCampaignsByHourlyBudget(campaigns, context, options) {
  const usageByEmail = context?.mailboxHourlyUsageByEmail || {};
  const dailyLimitByEmail = context?.mailboxDailyLimitByEmail || {};
  const mailboxBudgetSummary = {};
  const droppedCampaignIds = [];

  const filtered = campaigns.filter((campaign) => {
    const campaignId = String(campaign?._id || "");
    const mailboxEmails = getCampaignMailboxEmails(campaign);
    if (!mailboxEmails.length) return true;

    let hasEligibleMailbox = false;
    for (const email of mailboxEmails) {
      const dailyLimit = Number(dailyLimitByEmail[email] || 0);
      const hourlyBudget = calculateHourlyBudget({
        dailyLimit,
        baseHourlyBudget: options.baseHourlyBudget,
        rampupMultiplier: options.rampupMultiplier,
      });
      const usedThisHour = Number(usageByEmail[email] || 0);
      const remaining = Math.max(0, hourlyBudget - usedThisHour);
      mailboxBudgetSummary[email] = {
        hourlyBudget,
        usedThisHour,
        remaining,
      };
      if (remaining > 0) hasEligibleMailbox = true;
    }

    if (!hasEligibleMailbox && campaignId) {
      droppedCampaignIds.push(campaignId);
      return false;
    }
    return true;
  });

  return {
    filteredCampaigns: filtered,
    droppedCampaignIds,
    mailboxBudgetSummary,
  };
}

function filterCampaignsByAdaptiveCooldown(campaigns, context, options) {
  const errorByEmail = context?.mailboxRecentErrorCountByEmail || {};
  const droppedCampaignIds = [];
  const cooledDownMailboxSummary = {};

  const filteredCampaigns = campaigns.filter((campaign) => {
    const campaignId = String(campaign?._id || "");
    const mailboxEmails = getCampaignMailboxEmails(campaign);
    if (!mailboxEmails.length) return true;

    let hasAvailableMailbox = false;
    for (const email of mailboxEmails) {
      const recentErrors = Number(errorByEmail[email] || 0);
      const inCooldown = recentErrors >= options.cooldownErrorThreshold;
      cooledDownMailboxSummary[email] = {
        recentErrors,
        threshold: options.cooldownErrorThreshold,
        inCooldown,
      };
      if (!inCooldown) hasAvailableMailbox = true;
    }

    if (!hasAvailableMailbox && campaignId) {
      droppedCampaignIds.push(campaignId);
      return false;
    }
    return true;
  });

  return {
    filteredCampaigns,
    droppedCampaignIds,
    cooledDownMailboxSummary,
  };
}

export function applyMailboxPolicy(campaigns = [], context = {}) {
  const policyEnabled = isMailboxPolicyV2Enabled();
  const rampupProfile = getMailboxRampupProfile();
  const hourlyBudgetEnabled = isHourlyBudgetEnabled();
  const adaptiveCooldownEnabled = isAdaptiveCooldownEnabled();
  const baseHourlyBudget = getBaseHourlyBudget();
  const cooldownLookbackMinutes = getCooldownLookbackMinutes();
  const cooldownErrorThreshold = getCooldownErrorThreshold();
  const rampupMultiplier = getRampupMultiplier(rampupProfile);
  const schedulerStats = buildMailboxSchedulerStats(campaigns);

  if (!policyEnabled) {
    return {
      campaigns,
      policy: {
        enabled: false,
        mode: "legacy",
        rampupProfile,
        hourlyBudgetEnabled: false,
        adaptiveCooldownEnabled: false,
        schedulerStats,
      },
    };
  }

  let policyCampaigns = campaigns;
  let droppedCampaignIdsByHourlyBudget = [];
  let droppedCampaignIdsByCooldown = [];
  let mailboxBudgetSummary = {};
  let cooledDownMailboxSummary = {};

  if (hourlyBudgetEnabled) {
    const filteredResult = filterCampaignsByHourlyBudget(campaigns, context, {
      baseHourlyBudget,
      rampupMultiplier,
    });
    policyCampaigns = filteredResult.filteredCampaigns;
    droppedCampaignIdsByHourlyBudget = filteredResult.droppedCampaignIds;
    mailboxBudgetSummary = filteredResult.mailboxBudgetSummary;
  }

  if (adaptiveCooldownEnabled) {
    const cooldownFiltered = filterCampaignsByAdaptiveCooldown(policyCampaigns, context, {
      cooldownErrorThreshold,
    });
    policyCampaigns = cooldownFiltered.filteredCampaigns;
    droppedCampaignIdsByCooldown = cooldownFiltered.droppedCampaignIds;
    cooledDownMailboxSummary = cooldownFiltered.cooledDownMailboxSummary;
  }

  const orderedCampaigns = orderCampaignsMailboxFirst(policyCampaigns);
  return {
    campaigns: orderedCampaigns,
    policy: {
      enabled: true,
      mode: "mailbox_first_v2",
      rampupProfile,
      hourlyBudgetEnabled,
      adaptiveCooldownEnabled,
      baseHourlyBudget,
      cooldownLookbackMinutes,
      cooldownErrorThreshold,
      rampupMultiplier,
      droppedCampaignIdsByHourlyBudget,
      droppedCampaignIdsByCooldown,
      droppedCampaignIds: [...droppedCampaignIdsByHourlyBudget, ...droppedCampaignIdsByCooldown],
      mailboxBudgetSummary,
      cooledDownMailboxSummary,
      schedulerStats,
    },
  };
}
