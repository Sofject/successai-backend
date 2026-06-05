import mongoose from 'mongoose';

const Constants = {
  CAMPAIGN_STARTED: "Campaign_has_started",
  CAMPAIGN_STOP: "Campaign_stop_due_to_error",
  CAMPAIGN_SUCCESSFUL: "Campaign_successful",
  WARMUP_INITIATED: "Warmup_initiated",
  WARMUP_SUCCESSFUL: "Warmup_successful",
  WARMUP_STOP: "Warmup_stop_due_to_error",
  CRON_START: 'start',
  CRON_END: 'end'
};

function getUserModel() {
  return mongoose.model('User');
}

function escapeRegExp(str) {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function isV2AccessibleUserFromEnv(email) {
  const normalizedEmail = (email || '').trim().toLowerCase();
  if (!normalizedEmail) return false;

  const raw = process.env.V2_ACCESSIBLE_USERS;
  if (!raw) return false;

  try {
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return false;
    return parsed.some((item) => String(item || '').trim().toLowerCase() === normalizedEmail);
  } catch (error) {
    console.error('[V2 Access] Error parsing V2_ACCESSIBLE_USERS:', error.message);
    return false;
  }
}

// Check if V2 is enabled for a user based on v2CampaignAccess flag in DB
export async function isV2EnabledForUser(email) {
  const normalizedEmail = (email || '').trim();
  if (!normalizedEmail) return false;

  try {
    const User = getUserModel();
    const user = await User.findOne({
      email: new RegExp(`^${escapeRegExp(normalizedEmail)}$`, 'i'),
    }).select('v2CampaignAccess').lean();
    if (user?.v2CampaignAccess) return true;
    return isV2AccessibleUserFromEnv(normalizedEmail);
  } catch (error) {
    console.error('[V2 Access] Error checking V2 access for user:', error.message);
    return isV2AccessibleUserFromEnv(normalizedEmail);
  }
}

// Check if V2 is enabled for an account based on its owner's v2CampaignAccess flag
export async function isV2EnabledForAccount(account) {
  try {
    const User = getUserModel();

    // If createdBy is populated as an object with email
    if (account?.createdBy?.email) {
      return await isV2EnabledForUser(account.createdBy.email);
    }

    // If createdBy is an ObjectId, look up directly
    if (account?.createdBy) {
      const user = await User.findById(account.createdBy).select('v2CampaignAccess').lean();
      if (!user) return false;
      return !!user.v2CampaignAccess;
    }

    console.warn('[V2 Access] Could not find owner for account:', account?.email);
    return false;
  } catch (error) {
    console.error('[V2 Access] Error checking V2 access for account:', error.message);
    return false;
  }
}

export const defaultPartnerDetails = {
  theme: {
    colors: {
      light: '#EBEFFF',
      main: '#216fed',
      dark: '#004EEB',
      contrastText: '#FFFFFF',
      primaryText: '#28287B'
    },
    companyName: 'Success.ai',
    supportEmail: 'support@success.ai',
    companyAddress: '',
    companyWebsite: 'www.success.ai',
    logo: null,
    scriptContent: '',
    favicon: null
  },
  customDomain: {
    name: null,
    expiredDomains: []
  },
  seo: {
    title: null
  },
  configs: {
    calendlyURL: null
  }
}

export default Constants;
