// Maximum monthly email limit for all LTD users (AppSumo)
const LTD_MONTHLY_EMAIL_LIMIT = 20000;

function capEmailLimit(tierLimit) {
  return Math.min(tierLimit, LTD_MONTHLY_EMAIL_LIMIT);
}

export { LTD_MONTHLY_EMAIL_LIMIT };

export function getPlanInfo(planName) {
  if (planName === "AppSumo Tier 1"  || planName === "successai_tier1") {
    return {
      activeLeads: 1200,
      EmailsPerMonth: capEmailLimit(6000),
      AIContentPerMonth: 2500,
      leadsCreditsPerMonth:30,
      };
  } else if (planName === "AppSumo Tier 2"   || planName === "successai_tier2") {
    return {
      activeLeads: 50000,
      EmailsPerMonth: capEmailLimit(200000),
      AIContentPerMonth: 7500,
      leadsCreditsPerMonth:60,
      };
  } else if (planName === "AppSumo Tier 3"   || planName === "successai_tier3") {
    return {
      activeLeads: 150000,
      EmailsPerMonth: capEmailLimit(400000),
      AIContentPerMonth: 15000,
      leadsCreditsPerMonth:100,
    };
  } else if (planName === "AppSumo Tier 4"   || planName === "successai_tier4") {
    return {
      activeLeads: 500000,
      EmailsPerMonth: capEmailLimit(1000000),
      AIContentPerMonth: 30000,
      leadsCreditsPerMonth:250,
    };
  } else if (planName === "successai_tier1_") {
    return {
      leadsCreditsPerMonth:1200,
      EmailsPerMonth: capEmailLimit(1000000),
      emailAccountsLimit: 2,
      activeLeads: 6000,
      AIContentPerMonth: 2500,
      dailyLeadLimit: 100000,
      bounceCredit: 10,
      buyerIntendData: false,
      advancedApis: false,
      multiChannelLinkedinOutreach: false,
      linkedinCredits: 0,
    };
  } else if (planName === "successai_tier2_") {
    return {
      leadsCreditsPerMonth:5000,
      EmailsPerMonth: capEmailLimit(1000000),
      emailAccountsLimit: 5,
      activeLeads: 100000,
      AIContentPerMonth: 10000,
      dailyLeadLimit: 100000,
      bounceCredit: 10,
      buyerIntendData: false,
      advancedApis: false,
      multiChannelLinkedinOutreach: false,
      linkedinCredits: 0,
    };
  } else if (planName === "successai_tier3_") {
    return {
      leadsCreditsPerMonth:1000000,
      EmailsPerMonth: capEmailLimit(1000000),
      emailAccountsLimit: 100,
      activeLeads: 250000,
      AIContentPerMonth: 20000,
      dailyLeadLimit: 100000,
      bounceCredit: 10,
      buyerIntendData: true,
      advancedApis: false,
      multiChannelLinkedinOutreach: false,
      linkedinCredits: 0,
    };
  } else if (planName === "successai_tier4_") {
    return {
      leadsCreditsPerMonth:1000000,
      EmailsPerMonth: capEmailLimit(1000000),
      emailAccountsLimit: 250,
      activeLeads: 500000,
      AIContentPerMonth: 30000,
      dailyLeadLimit: 100000,
      bounceCredit: 10,
      buyerIntendData: true,
      advancedApis: true,
      multiChannelLinkedinOutreach: true,
      linkedinCredits: 1,
    };
  } else if (planName === "successai_tier5_") {
    return {
      leadsCreditsPerMonth:1000000,
      EmailsPerMonth: capEmailLimit(1000000),
      emailAccountsLimit: 500,
      activeLeads: 1000000,
      AIContentPerMonth: 40000,
      dailyLeadLimit: 100000,
      bounceCredit: 10,
      buyerIntendData: true,
      advancedApis: true,
      multiChannelLinkedinOutreach: true,
      linkedinCredits: 1,
    };
  }  else {
    // Handle other cases or return null/undefined if no match
    return null;
  }
}

export const successTierPlans = { successai_tier1: "SuccessAi Tier 1", successai_tier2: "SuccessAi Tier 2", successai_tier3: "SuccessAi Tier 3", successai_tier4: "SuccessAi Tier 4" };