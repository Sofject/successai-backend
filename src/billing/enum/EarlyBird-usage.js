// Maximum monthly email limit for all LTD users (Early Bird)
const LTD_MONTHLY_EMAIL_LIMIT = 20000;

function capEmailLimit(tierLimit) {
  return Math.min(tierLimit, LTD_MONTHLY_EMAIL_LIMIT);
}

export { LTD_MONTHLY_EMAIL_LIMIT };

export function getEarlyBirdPlanInfo(planName) {
  // console.log('planName',planName);
    if (planName === "EarlyBird Tier 1"  || planName == process.env.EARLY_BIRD_TIER_01_PRODUCT_ID ) {
      return {
        name :'EarlyBird Tier 1',
        activeLeads: 1200,
        EmailsPerMonth: capEmailLimit(6000),
        AIContentPerMonth: 2500,
        leadsCreditsPerMonth:600,
      };
    } else if (planName === "EarlyBird Tier 2"   || planName == process.env.EARLY_BIRD_TIER_02_PRODUCT_ID) {
      return {
        name :'EarlyBird Tier 2',
        activeLeads: 50000,
        EmailsPerMonth: capEmailLimit(200000),
        AIContentPerMonth: 7500,
        leadsCreditsPerMonth:1500,
      };
    } else if (planName === "EarlyBird Tier 3"   || planName == process.env.EARLY_BIRD_TIER_03_PRODUCT_ID) {
      return {
        name :'EarlyBird Tier 3',
        activeLeads: 150000,
        EmailsPerMonth: capEmailLimit(400000),
        AIContentPerMonth: 15000,
        leadsCreditsPerMonth:300,
      };
    } else if (planName === "EarlyBird Tier 4"   || planName == process.env.EARLY_BIRD_TIER_04_PRODUCT_ID) {
      return {
        name :'EarlyBird Tier 4',
        activeLeads: 500000,
        EmailsPerMonth: capEmailLimit(1000000),
        AIContentPerMonth: 30000,
        leadsCreditsPerMonth:5000,
      };
    } else if (planName === "EarlyBird Tier 5"   || planName == process.env.EARLY_BIRD_TIER_05_PRODUCT_ID) {
      return {
        name :'EarlyBird Tier 5',
        activeLeads: 1200,
        EmailsPerMonth: capEmailLimit(6000),
        AIContentPerMonth: 2500,
        leadsCreditsPerMonth:600,
      };
    } else if (planName === "EarlyBird Tier 6"   || planName == process.env.EARLY_BIRD_TIER_06_PRODUCT_ID) {
      return {
        name :'EarlyBird Tier 6',
        activeLeads: 50000,
        EmailsPerMonth: capEmailLimit(200000),
        AIContentPerMonth: 7500,
        leadsCreditsPerMonth:1500,
      };
    } else if (planName === "EarlyBird Tier 7"   || planName == process.env.EARLY_BIRD_TIER_07_PRODUCT_ID) {
      return {
        name :'EarlyBird Tier 7',
        activeLeads: 500000,
        EmailsPerMonth: capEmailLimit(1000000),
        AIContentPerMonth: 30000,
        leadsCreditsPerMonth:5000,
      };
    } else if (planName === "EarlyBird Tier 7x") {
      return {
        name :'EarlyBird Tier 7x',
        activeLeads: 1000000,
        EmailsPerMonth: capEmailLimit(2000000),
        AIContentPerMonth: 60000,
        leadsCreditsPerMonth: 10000,
      };
      
    } else if (planName === "EarlyBird Tier 8x") {
    return {
      name :'EarlyBird Tier 8x',
      activeLeads: 1000000,
      EmailsPerMonth: capEmailLimit(1000000),
      AIContentPerMonth: 30000,
      leadsCreditsPerMonth: 1000000,
    };
    }
    else if (planName === "EarlyBird Tier 10x") {
      return {
        name :'EarlyBird Tier 10x',
        activeLeads: 500000,
        EmailsPerMonth: capEmailLimit(1000000),
        AIContentPerMonth: 30000,
        leadsCreditsPerMonth: 50000,
      };
    } else if (planName === "EarlyBird Tier 2x") {
      return {
        name :'EarlyBird Tier 2x',
        activeLeads: 50000,
        EmailsPerMonth: capEmailLimit(200000),
        AIContentPerMonth: 7500,
        leadsCreditsPerMonth:10000,
      };
    } 
    else {
      // Handle other cases or return null/undefined if no match
      return null;
    }
  }
  
