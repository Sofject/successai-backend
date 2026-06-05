export const INBOXKIT = {
  apiKey: process.env.INBOXKIT_API_KEY,
  baseUrl: "https://api.inboxkit.com/v1/api",
  workspaceId: process.env.INBOXKIT_WORKSPACE_ID,
  googleClientId: process.env.GOOGLE_OAUTH_CLIENT_ID,
  microsoftClientId: process.env.MICROSOFT_OAUTH_CLIENT_ID,
  dfyConsentOauthRedirectUrl: `${process.env.BACKEND_URL}/api/dfy-setup/oauth/callback`,
  registrationYears: 1,
  providers: {
    GOOGLE: "google",
    MICROSOFT: "microsoft",
  },
  oauth: {
    google: {
      baseUrl: "https://accounts.google.com/o/oauth2/v2/auth",
      params: {
        response_type: "code",
        access_type: "offline",
        prompt: "consent",
        scope: [
          'openid',
          'https://mail.google.com/',
          'https://www.googleapis.com/auth/userinfo.profile',
          'https://www.googleapis.com/auth/userinfo.email',
          'https://www.googleapis.com/auth/drive.readonly',
          'https://www.googleapis.com/auth/spreadsheets.readonly'
        ].join(' '),
      },
    },
    microsoft: {
      baseUrl: "https://login.microsoftonline.com/common/oauth2/v2.0/authorize",
      params: {
        response_type: "code",
        response_mode: "query",
        scope: [
          'openid',
          'email',
          'profile',
          'offline_access',
          'https://outlook.office.com/IMAP.AccessAsUser.All',
          'https://outlook.office.com/SMTP.Send'
        ].join(' '),
        prompt: "consent",
      },
    },
  },
}

export const DOMAIN_TO_ORDER_STATUS_MAP = {
  new_order: "new_order",
  active: "purchased",
  suspended: "need_to_cancel",
  renewal_required: "need_to_cancel",
  expired: "cancelled",
  cancelled: "cancelled",
};

// InboxKit mailbox status → internal contact status. "warming" is intentionally unmapped.
export const MAILBOX_STATUS_MAP = {
  pending: "pending",
  processing: "pending",
  active: "purchased",
  inactive: "need_to_cancel",
  suspended: "need_to_cancel",
  scheduled_for_cancellation: "need_to_cancel",
  cancelled: "cancelled",
  failed: "failed",
};

// Forward-progression rank: pending (pre-payment) → new_order (paid) → purchased → setup_complete → ready.
// Negative statuses (failed, need_to_cancel, cancelled) bypass this check.
export const CONTACT_STATUS_RANK = {
  pending: 0,
  new_order: 1,
  purchased: 2,
  setup_complete: 3,
  ready: 4,
};

// TODO: Populate this with static data of the success AI
export const CONTACT_DETAILS = {
  first_name: "Success",
  last_name: "Ai",
  email: "support@success.ai",
  phone: "(594) 797-0083",
  address_line1: "incididunt sunt minim",
  city: "Shannonview",
  state: "Oregon",
  country: "Japan",
  postal_code: "96538",
}