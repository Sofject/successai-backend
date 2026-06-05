import AccountStatus from "../account/enum/account-status.enum.js";
import Account from "../account/models/account.model.js";
import { getAccountArchitectureHealthSnapshot } from "../account/account-architecture-health.service.js";
import { getSPFRecord, getDKIMRecord, getDMARCRecord } from "../common/utils/dnsCheck.js";
import { validateEmailContent } from "../common/services/openai.service.js";
import CampaignSequence from "../campaigns/models/campaign-sequence.model.js";
import SequenceVariant from "../campaigns/models/sequence-variant.model.js";
import { SequencesType } from "../campaigns/enum/campaign-sequences-type.enum.js";

export const CAMPAIGN_DELIVERABILITY_CATEGORY = Object.freeze({
  MAILBOX_HEALTH: "mailbox_health",
  AUTH_ALIGNMENT: "auth_alignment",
  CONTENT_RISK: "content_risk",
  SENDER_PROTECTION: "sender_protection",
  ROUTE_CONSISTENCY: "route_consistency",
});

export const CAMPAIGN_DELIVERABILITY_SEVERITY = Object.freeze({
  INFO: "info",
  WARNING: "warning",
  ERROR: "error",
});

export const CAMPAIGN_DELIVERABILITY_ACTION = Object.freeze({
  REVIEW: "review",
  FIX_SETUP: "fix_setup",
  MONITOR: "monitor",
  PAUSE_AND_REVIEW: "pause_and_review",
});

export const CAMPAIGN_DELIVERABILITY_VERDICT = Object.freeze({
  PASS: "pass",
  WARN: "warn",
  BLOCK: "block",
});

export const CAMPAIGN_DELIVERABILITY_POLICY = Object.freeze({
  VERSION: "campaign_v2_deliverability_policy_v1",
  ADVISORY_FIRST: true,
});

const SEVERITY_WEIGHT = Object.freeze({
  [CAMPAIGN_DELIVERABILITY_SEVERITY.INFO]: 1,
  [CAMPAIGN_DELIVERABILITY_SEVERITY.WARNING]: 2,
  [CAMPAIGN_DELIVERABILITY_SEVERITY.ERROR]: 3,
});

const AUTH_READINESS_CACHE_TTL_MS = Math.max(
  60 * 1000,
  Number(process.env.CAMPAIGN_DELIVERABILITY_AUTH_CACHE_MS || 15 * 60 * 1000)
);
const domainAuthReadinessCache = new Map();
const SUBJECT_PREFIX_PATTERN = /^(re|fwd|fw)\s*:/i;
const NON_EMAIL_SEQUENCE_SUBJECTS = new Set([
  "LINKEDIN INVITE",
  "LINKEDIN MESSAGE",
  "LINKEDIN INMAIL",
]);

function normalizeSeverity(value) {
  if (value === CAMPAIGN_DELIVERABILITY_SEVERITY.ERROR) {
    return CAMPAIGN_DELIVERABILITY_SEVERITY.ERROR;
  }
  if (value === CAMPAIGN_DELIVERABILITY_SEVERITY.WARNING) {
    return CAMPAIGN_DELIVERABILITY_SEVERITY.WARNING;
  }
  return CAMPAIGN_DELIVERABILITY_SEVERITY.INFO;
}

function normalizeAction(value) {
  return (
    value ||
    CAMPAIGN_DELIVERABILITY_ACTION.REVIEW
  );
}

function sortIssues(issues = []) {
  return [...issues].sort((left, right) => {
    const severityDelta =
      (SEVERITY_WEIGHT[right?.severity] || 0) -
      (SEVERITY_WEIGHT[left?.severity] || 0);
    if (severityDelta !== 0) return severityDelta;
    return String(left?.code || "").localeCompare(String(right?.code || ""));
  });
}

function uniqueEmails(rows = [], selector) {
  return Array.from(
    new Set(
      rows
        .map((row) => selector(row))
        .filter(Boolean)
        .map((value) => String(value).toLowerCase())
    )
  );
}

export function summarizeTopCampaignDeliverabilityIssues(readiness = null, limit = 3) {
  const issues = Array.isArray(readiness?.issues) ? readiness.issues : [];
  return issues.slice(0, Math.max(0, Number(limit || 0))).map((issue) => ({
    code: issue?.code || "unknown_issue",
    category: issue?.category || CAMPAIGN_DELIVERABILITY_CATEGORY.MAILBOX_HEALTH,
    severity: normalizeSeverity(issue?.severity),
    title: issue?.title || "Deliverability readiness issue",
    launchBlocking: issue?.launchBlocking === true,
  }));
}

function stripHtmlTags(content = "") {
  return String(content || "").replace(/<[^>]*>/g, " ");
}

function normalizePreviewText(content = "", maxLength = 160) {
  const cleaned = stripHtmlTags(content).replace(/\s+/g, " ").trim();
  if (!cleaned) return "";
  return cleaned.length > maxLength ? `${cleaned.slice(0, maxLength - 1)}…` : cleaned;
}

function getAccountSenderDomain(account = {}) {
  const explicitDomain = String(account?.domain || "").trim().toLowerCase();
  if (explicitDomain) return explicitDomain;

  const email = String(account?.email || "").trim().toLowerCase();
  const atIndex = email.indexOf("@");
  if (atIndex === -1) return null;
  return email.slice(atIndex + 1) || null;
}

function hasActiveRecipientFailureQuarantine(account = {}, now = new Date()) {
  const value = account?.warmup?.recipientFailureQuarantinedUntil;
  if (!value) return false;
  const dateValue = value instanceof Date ? value : new Date(value);
  return !Number.isNaN(dateValue.getTime()) && dateValue > now;
}

function buildAuthAlignmentCategory({
  domains = [],
  checkedDomains = [],
  missingSpfDomains = [],
  missingDkimDomains = [],
  missingDmarcDomains = [],
  missingBothDomains = [],
  cacheHits = 0,
}) {
  return {
    totalDomains: domains.length,
    checkedDomains,
    cacheHits,
    missingSpf: missingSpfDomains.length,
    missingDkim: missingDkimDomains.length,
    missingDmarc: missingDmarcDomains.length,
    missingBoth: missingBothDomains.length,
    missingSpfDomains,
    missingDkimDomains,
    missingDmarcDomains,
    missingBothDomains,
  };
}

function buildSenderProtectionCategory({
  warmupDisabledRows = [],
  warmupInvalidRows = [],
  recipientFailureQuarantinedRows = [],
} = {}) {
  return {
    warmupDisabled: warmupDisabledRows.length,
    warmupInvalid: warmupInvalidRows.length,
    recipientFailureQuarantined: recipientFailureQuarantinedRows.length,
    warmupDisabledEmails: uniqueEmails(warmupDisabledRows, (row) => row?.account?.email),
    warmupInvalidEmails: uniqueEmails(warmupInvalidRows, (row) => row?.account?.email),
    recipientFailureQuarantinedEmails: uniqueEmails(
      recipientFailureQuarantinedRows,
      (row) => row?.account?.email
    ),
  };
}

function buildContentRiskCategory({
  evaluatedItems = 0,
  highRiskItems = 0,
  subjectPrefixWarnings = 0,
  spamWordWarnings = 0,
  gibberishWarnings = 0,
  excessiveLinkWarnings = 0,
  subjectPrefixItemIds = [],
  spamWordItemIds = [],
  gibberishItemIds = [],
  excessiveLinkItemIds = [],
}) {
  return {
    evaluatedItems,
    highRiskItems,
    subjectPrefixWarnings,
    spamWordWarnings,
    gibberishWarnings,
    excessiveLinkWarnings,
    subjectPrefixItemIds,
    spamWordItemIds,
    gibberishItemIds,
    excessiveLinkItemIds,
  };
}

function buildRouteConsistencyCategory({
  totalAccounts = 0,
  routerModeAccounts = 0,
  legacyRouteAccounts = 0,
  customTrackingDomainAccounts = 0,
  missingTrackingDomainAccounts = 0,
  replyToMismatchAccounts = 0,
  missingReplyToAccounts = 0,
  missingListUnsubscribeCoverage = 0,
  mixedRouteMode = false,
}) {
  return {
    totalAccounts,
    routerModeAccounts,
    legacyRouteAccounts,
    customTrackingDomainAccounts,
    missingTrackingDomainAccounts,
    replyToMismatchAccounts,
    missingReplyToAccounts,
    missingListUnsubscribeCoverage,
    mixedRouteMode,
  };
}

function buildMailboxHealthCategoryFromAccounts({
  emailAccounts = [],
  accountHealthRows = [],
} = {}) {
  const totalConfigured = Array.isArray(emailAccounts) ? emailAccounts.length : 0;
  const connectedRows = accountHealthRows.filter(
    (row) => row?.account?.status === AccountStatus.Connected
  );
  const operationalRows = accountHealthRows.filter((row) => row?.isOperational);
  const reconnectRequiredRows = accountHealthRows.filter((row) => row?.health?.needsReconnect);
  const quarantinedRows = accountHealthRows.filter((row) => row?.quarantine?.active);
  const pausedRows = accountHealthRows.filter(
    (row) =>
      row?.account?.isPaused === true ||
      row?.account?.status === AccountStatus.Paused ||
      row?.health?.connectionHealth === "paused"
  );
  const limitReachedRows = accountHealthRows.filter(
    (row) => row?.health?.connectionHealth === "limit_reached"
  );
  const inboundBrokenRows = accountHealthRows.filter((row) => row?.health?.hasNativeInboundBroken);
  const inboundDegradedRows = accountHealthRows.filter((row) => row?.health?.hasNativeInboundDegraded);

  const issues = [];

  if (totalConfigured === 0) {
    issues.push(
      createCampaignDeliverabilityIssue({
        code: "no_campaign_mailboxes_configured",
        category: CAMPAIGN_DELIVERABILITY_CATEGORY.MAILBOX_HEALTH,
        severity: CAMPAIGN_DELIVERABILITY_SEVERITY.ERROR,
        title: "No campaign mailboxes configured",
        detail: "Campaign has no configured sender mailboxes.",
        action: CAMPAIGN_DELIVERABILITY_ACTION.FIX_SETUP,
        launchBlocking: true,
      })
    );
  } else if (operationalRows.length === 0) {
    issues.push(
      createCampaignDeliverabilityIssue({
        code: "no_operational_campaign_mailboxes",
        category: CAMPAIGN_DELIVERABILITY_CATEGORY.MAILBOX_HEALTH,
        severity: CAMPAIGN_DELIVERABILITY_SEVERITY.ERROR,
        title: "No operational campaign mailboxes available",
        detail: "All configured campaign mailboxes are unavailable, paused, quarantined, or require reconnect.",
        action: CAMPAIGN_DELIVERABILITY_ACTION.FIX_SETUP,
        launchBlocking: true,
        metadata: {
          configured: totalConfigured,
          connected: connectedRows.length,
        },
      })
    );
  } else if (operationalRows.length < totalConfigured) {
    issues.push(
      createCampaignDeliverabilityIssue({
        code: "partial_mailbox_health_coverage",
        category: CAMPAIGN_DELIVERABILITY_CATEGORY.MAILBOX_HEALTH,
        severity: CAMPAIGN_DELIVERABILITY_SEVERITY.WARNING,
        title: "Some configured mailboxes are not healthy for campaign sending",
        detail: `${operationalRows.length}/${totalConfigured} configured mailboxes are currently operational.`,
        action: CAMPAIGN_DELIVERABILITY_ACTION.REVIEW,
        metadata: {
          configured: totalConfigured,
          operational: operationalRows.length,
        },
      })
    );
  }

  if (quarantinedRows.length > 0) {
    issues.push(
      createCampaignDeliverabilityIssue({
        code: "mailbox_quarantine_active",
        category: CAMPAIGN_DELIVERABILITY_CATEGORY.MAILBOX_HEALTH,
        severity: CAMPAIGN_DELIVERABILITY_SEVERITY.WARNING,
        title: "Mailbox quarantine is active",
        detail: `${quarantinedRows.length} campaign mailbox${quarantinedRows.length === 1 ? "" : "es"} currently quarantined.`,
        action: CAMPAIGN_DELIVERABILITY_ACTION.REVIEW,
        metadata: {
          emails: uniqueEmails(quarantinedRows, (row) => row?.account?.email),
        },
      })
    );
  }

  if (reconnectRequiredRows.length > 0) {
    issues.push(
      createCampaignDeliverabilityIssue({
        code: "mailbox_reconnect_required",
        category: CAMPAIGN_DELIVERABILITY_CATEGORY.MAILBOX_HEALTH,
        severity: CAMPAIGN_DELIVERABILITY_SEVERITY.WARNING,
        title: "Mailbox reconnect required",
        detail: `${reconnectRequiredRows.length} configured mailbox${reconnectRequiredRows.length === 1 ? "" : "es"} require reconnect before healthy sending can resume.`,
        action: CAMPAIGN_DELIVERABILITY_ACTION.FIX_SETUP,
        metadata: {
          emails: uniqueEmails(reconnectRequiredRows, (row) => row?.account?.email),
        },
      })
    );
  }

  if (pausedRows.length > 0) {
    issues.push(
      createCampaignDeliverabilityIssue({
        code: "mailbox_paused_for_campaign_sending",
        category: CAMPAIGN_DELIVERABILITY_CATEGORY.MAILBOX_HEALTH,
        severity: CAMPAIGN_DELIVERABILITY_SEVERITY.WARNING,
        title: "Paused mailboxes detected",
        detail: `${pausedRows.length} configured mailbox${pausedRows.length === 1 ? "" : "es"} are paused for sending.`,
        action: CAMPAIGN_DELIVERABILITY_ACTION.REVIEW,
        metadata: {
          emails: uniqueEmails(pausedRows, (row) => row?.account?.email),
        },
      })
    );
  }

  if (limitReachedRows.length > 0) {
    issues.push(
      createCampaignDeliverabilityIssue({
        code: "mailbox_daily_limit_reached",
        category: CAMPAIGN_DELIVERABILITY_CATEGORY.MAILBOX_HEALTH,
        severity: CAMPAIGN_DELIVERABILITY_SEVERITY.WARNING,
        title: "Mailbox daily limit active",
        detail: `${limitReachedRows.length} configured mailbox${limitReachedRows.length === 1 ? "" : "es"} are at a sending limit window.`,
        action: CAMPAIGN_DELIVERABILITY_ACTION.MONITOR,
        metadata: {
          emails: uniqueEmails(limitReachedRows, (row) => row?.account?.email),
        },
      })
    );
  }

  if (inboundBrokenRows.length > 0 || inboundDegradedRows.length > 0) {
    const affected = inboundBrokenRows.length + inboundDegradedRows.length;
    issues.push(
      createCampaignDeliverabilityIssue({
        code: "mailbox_inbound_health_degraded",
        category: CAMPAIGN_DELIVERABILITY_CATEGORY.MAILBOX_HEALTH,
        severity: CAMPAIGN_DELIVERABILITY_SEVERITY.INFO,
        title: "Inbound mailbox health is degraded",
        detail: `${affected} configured mailbox${affected === 1 ? "" : "es"} have degraded or broken inbound/reply health.`,
        action: CAMPAIGN_DELIVERABILITY_ACTION.MONITOR,
        metadata: {
          emails: uniqueEmails(
            [...inboundBrokenRows, ...inboundDegradedRows],
            (row) => row?.account?.email
          ),
          brokenCount: inboundBrokenRows.length,
          degradedCount: inboundDegradedRows.length,
        },
      })
    );
  }

  // Blacklisted accounts: accountError set by connect-time validator or audit script when DNSBL check fails.
  // Avoid live DNSBL lookup on every launch — read persisted accountError instead.
  const blacklistedRows = accountHealthRows.filter((row) => {
    const err = row?.account?.accountError || '';
    return err.includes('blacklisted') || err.includes('blacklist') || err.includes('dbl.spamhaus') || err.includes('surbl') || err.includes('spamcop');
  });
  if (blacklistedRows.length > 0) {
    issues.push(
      createCampaignDeliverabilityIssue({
        code: "mailbox_domain_blacklisted",
        category: CAMPAIGN_DELIVERABILITY_CATEGORY.MAILBOX_HEALTH,
        severity: CAMPAIGN_DELIVERABILITY_SEVERITY.WARNING,
        title: "Sender domain or IP is blacklisted",
        detail: `${blacklistedRows.length} configured mailbox${blacklistedRows.length === 1 ? "" : "es"} have a blacklisted sending domain or IP. Emails will likely land in spam.`,
        action: CAMPAIGN_DELIVERABILITY_ACTION.PAUSE_AND_REVIEW,
        metadata: {
          emails: uniqueEmails(blacklistedRows, (row) => row?.account?.email),
        },
      })
    );
  }

  return {
    issues,
    category: {
      totalConfigured,
      connected: connectedRows.length,
      operational: operationalRows.length,
      reconnectRequired: reconnectRequiredRows.length,
      quarantined: quarantinedRows.length,
      paused: pausedRows.length,
      limitReached: limitReachedRows.length,
      inboundBroken: inboundBrokenRows.length,
      inboundDegraded: inboundDegradedRows.length,
    },
  };
}

export function buildCampaignDeliverabilityAccountHealthRows(accounts = []) {
  return (accounts || []).filter(Boolean).map((account) => {
    const health = getAccountArchitectureHealthSnapshot(account);
    const quarantine = health?.campaignMailboxQuarantine || null;
    const isOperational =
      account?.status === AccountStatus.Connected &&
      !account?.isPaused &&
      health.isOperationalForCampaigns &&
      !quarantine?.active;

    return {
      account,
      health,
      quarantine,
      nativeInboundBroken: health.hasNativeInboundBroken,
      isOperational,
    };
  });
}

async function getCachedDomainAuthSnapshot(domain = "") {
  const normalizedDomain = String(domain || "").trim().toLowerCase();
  if (!normalizedDomain) return null;

  const cached = domainAuthReadinessCache.get(normalizedDomain);
  const now = Date.now();
  if (cached && cached.expiresAt > now) {
    return {
      ...cached.value,
      fromCache: true,
    };
  }

  const [spfRecord, dkimRecord, dmarcRecord] = await Promise.all([
    getSPFRecord(normalizedDomain),
    getDKIMRecord(normalizedDomain),
    getDMARCRecord(normalizedDomain),
  ]);

  const hasSpf = Array.isArray(spfRecord) && spfRecord.length > 0 && spfRecord.join("").includes("v=spf1");
  const firstDkimRecord = Array.isArray(dkimRecord) ? dkimRecord[0] : null;
  const dkimSelectorKnown = firstDkimRecord?.selectorKnown !== false;
  const hasDkimRecord =
    Array.isArray(firstDkimRecord?.DkimRecord) &&
    firstDkimRecord.DkimRecord.length > 0;
  const hasDkim = hasDkimRecord ? true : (dkimSelectorKnown ? false : null);
  const hasDmarc = Array.isArray(dmarcRecord) && dmarcRecord.length > 0;

  const value = {
    domain: normalizedDomain,
    hasSpf,
    hasDkim,
    hasDmarc,
    checkedAt: new Date(),
    fromCache: false,
  };

  domainAuthReadinessCache.set(normalizedDomain, {
    value,
    expiresAt: now + AUTH_READINESS_CACHE_TTL_MS,
  });

  return value;
}

async function buildAuthAlignmentFromAccounts(accountHealthRows = []) {
  const domains = Array.from(
    new Set(
      accountHealthRows
        .map((row) => getAccountSenderDomain(row?.account))
        .filter(Boolean)
    )
  );

  const snapshots = (await Promise.all(domains.map((domain) => getCachedDomainAuthSnapshot(domain))))
    .filter(Boolean);

  const issues = [];
  const checkedDomains = snapshots.map((snapshot) => snapshot.domain);
  const missingSpfDomains = snapshots.filter((snapshot) => !snapshot.hasSpf).map((snapshot) => snapshot.domain);
  const missingDkimDomains = snapshots.filter((snapshot) => snapshot.hasDkim === false).map((snapshot) => snapshot.domain);
  const missingDmarcDomains = snapshots.filter((snapshot) => !snapshot.hasDmarc).map((snapshot) => snapshot.domain);
  const missingBothDomains = snapshots
    .filter((snapshot) => !snapshot.hasSpf && snapshot.hasDkim === false)
    .map((snapshot) => snapshot.domain);

  if (domains.length === 0) {
    issues.push(
      createCampaignDeliverabilityIssue({
        code: "sender_domain_unresolved",
        category: CAMPAIGN_DELIVERABILITY_CATEGORY.AUTH_ALIGNMENT,
        severity: CAMPAIGN_DELIVERABILITY_SEVERITY.WARNING,
        title: "Sender domain could not be resolved",
        detail: "Configured campaign mailboxes do not expose a sender domain that can be checked for auth alignment.",
        action: CAMPAIGN_DELIVERABILITY_ACTION.REVIEW,
      })
    );
  }

  if (missingBothDomains.length > 0) {
    issues.push(
      createCampaignDeliverabilityIssue({
        code: "sender_domain_missing_spf_and_dkim",
        category: CAMPAIGN_DELIVERABILITY_CATEGORY.AUTH_ALIGNMENT,
        severity: CAMPAIGN_DELIVERABILITY_SEVERITY.ERROR,
        title: "Sender domain is missing SPF and DKIM",
        detail: `${missingBothDomains.length} sender domain${missingBothDomains.length === 1 ? "" : "s"} are missing both SPF and DKIM records.`,
        action: CAMPAIGN_DELIVERABILITY_ACTION.FIX_SETUP,
        launchBlocking: true,
        metadata: {
          domains: missingBothDomains,
        },
      })
    );
  }

  const spfOnlyMissingDomains = missingSpfDomains.filter((domain) => !missingBothDomains.includes(domain));
  if (spfOnlyMissingDomains.length > 0) {
    issues.push(
      createCampaignDeliverabilityIssue({
        code: "sender_domain_missing_spf",
        category: CAMPAIGN_DELIVERABILITY_CATEGORY.AUTH_ALIGNMENT,
        severity: CAMPAIGN_DELIVERABILITY_SEVERITY.WARNING,
        title: "Sender domain is missing SPF",
        detail: `${spfOnlyMissingDomains.length} sender domain${spfOnlyMissingDomains.length === 1 ? "" : "s"} are missing SPF.`,
        action: CAMPAIGN_DELIVERABILITY_ACTION.FIX_SETUP,
        metadata: {
          domains: spfOnlyMissingDomains,
        },
      })
    );
  }

  const dkimOnlyMissingDomains = missingDkimDomains.filter((domain) => !missingBothDomains.includes(domain));
  if (dkimOnlyMissingDomains.length > 0) {
    issues.push(
      createCampaignDeliverabilityIssue({
        code: "sender_domain_missing_dkim",
        category: CAMPAIGN_DELIVERABILITY_CATEGORY.AUTH_ALIGNMENT,
        severity: CAMPAIGN_DELIVERABILITY_SEVERITY.WARNING,
        title: "Sender domain is missing DKIM",
        detail: `${dkimOnlyMissingDomains.length} sender domain${dkimOnlyMissingDomains.length === 1 ? "" : "s"} are missing DKIM.`,
        action: CAMPAIGN_DELIVERABILITY_ACTION.FIX_SETUP,
        metadata: {
          domains: dkimOnlyMissingDomains,
        },
      })
    );
  }

  if (missingDmarcDomains.length > 0) {
    issues.push(
      createCampaignDeliverabilityIssue({
        code: "sender_domain_missing_dmarc",
        category: CAMPAIGN_DELIVERABILITY_CATEGORY.AUTH_ALIGNMENT,
        severity: CAMPAIGN_DELIVERABILITY_SEVERITY.INFO,
        title: "Sender domain is missing DMARC",
        detail: `${missingDmarcDomains.length} sender domain${missingDmarcDomains.length === 1 ? "" : "s"} are missing DMARC.`,
        action: CAMPAIGN_DELIVERABILITY_ACTION.REVIEW,
        metadata: {
          domains: missingDmarcDomains,
        },
      })
    );
  }

  return {
    issues,
    category: buildAuthAlignmentCategory({
      domains,
      checkedDomains,
      missingSpfDomains,
      missingDkimDomains,
      missingDmarcDomains,
      missingBothDomains,
      cacheHits: snapshots.filter((snapshot) => snapshot.fromCache === true).length,
    }),
  };
}

function buildSenderProtectionFromAccounts(accountHealthRows = [], now = new Date()) {
  const warmupDisabledRows = accountHealthRows.filter((row) => row?.account?.warmup?.warmupDisable === true);
  const warmupInvalidRows = accountHealthRows.filter((row) => row?.account?.warmup?.warmupInvalid === true);
  const recipientFailureQuarantinedRows = accountHealthRows.filter((row) =>
    hasActiveRecipientFailureQuarantine(row?.account, now)
  );
  const issues = [];

  if (warmupDisabledRows.length > 0) {
    issues.push(
      createCampaignDeliverabilityIssue({
        code: "sender_warmup_disabled",
        category: CAMPAIGN_DELIVERABILITY_CATEGORY.SENDER_PROTECTION,
        severity: CAMPAIGN_DELIVERABILITY_SEVERITY.WARNING,
        title: "Sender warmup protection is disabled by failure state",
        detail: `${warmupDisabledRows.length} configured mailbox${warmupDisabledRows.length === 1 ? "" : "es"} are warmup-disabled due to failure history.`,
        action: CAMPAIGN_DELIVERABILITY_ACTION.PAUSE_AND_REVIEW,
        metadata: {
          emails: uniqueEmails(warmupDisabledRows, (row) => row?.account?.email),
        },
      })
    );
  }

  if (warmupInvalidRows.length > 0) {
    issues.push(
      createCampaignDeliverabilityIssue({
        code: "sender_marked_invalid_by_warmup",
        category: CAMPAIGN_DELIVERABILITY_CATEGORY.SENDER_PROTECTION,
        severity: CAMPAIGN_DELIVERABILITY_SEVERITY.WARNING,
        title: "Sender mailbox is marked invalid by warmup safety checks",
        detail: `${warmupInvalidRows.length} configured mailbox${warmupInvalidRows.length === 1 ? "" : "es"} are marked invalid in warmup safety state.`,
        action: CAMPAIGN_DELIVERABILITY_ACTION.PAUSE_AND_REVIEW,
        metadata: {
          emails: uniqueEmails(warmupInvalidRows, (row) => row?.account?.email),
        },
      })
    );
  }

  if (recipientFailureQuarantinedRows.length > 0) {
    issues.push(
      createCampaignDeliverabilityIssue({
        code: "sender_under_recipient_failure_protection",
        category: CAMPAIGN_DELIVERABILITY_CATEGORY.SENDER_PROTECTION,
        severity: CAMPAIGN_DELIVERABILITY_SEVERITY.INFO,
        title: "Sender mailbox is under recipient-failure protection",
        detail: `${recipientFailureQuarantinedRows.length} configured mailbox${recipientFailureQuarantinedRows.length === 1 ? "" : "es"} are currently recipient-failure quarantined in warmup safety state.`,
        action: CAMPAIGN_DELIVERABILITY_ACTION.MONITOR,
        metadata: {
          emails: uniqueEmails(recipientFailureQuarantinedRows, (row) => row?.account?.email),
        },
      })
    );
  }

  return {
    issues,
    category: buildSenderProtectionCategory({
      warmupDisabledRows,
      warmupInvalidRows,
      recipientFailureQuarantinedRows,
    }),
  };
}

function isRouterModeAccount(account = {}) {
  return account?.sendRoute === "router" || account?.sendRoute === "v2";
}

function normalizeEmailAddress(value = "") {
  return String(value || "").trim().toLowerCase();
}

function buildRouteConsistencyFromCampaign({
  campaign = null,
  accounts = [],
} = {}) {
  const issues = [];
  const normalizedAccounts = (accounts || []).filter(Boolean);
  const routerModeAccounts = normalizedAccounts.filter((account) => isRouterModeAccount(account));
  const legacyRouteAccounts = normalizedAccounts.filter((account) => !isRouterModeAccount(account));
  const customTrackingDomainAccounts = normalizedAccounts.filter(
    (account) => account?.customDomain?.isEnable === true && String(account?.customDomain?.name || "").trim()
  );
  const missingTrackingDomainAccounts = normalizedAccounts.filter(
    (account) => !(account?.customDomain?.isEnable === true && String(account?.customDomain?.name || "").trim())
  );
  const missingReplyToAccounts = normalizedAccounts.filter(
    (account) => !normalizeEmailAddress(account?.replyTo)
  );
  const replyToMismatchAccounts = normalizedAccounts.filter((account) => {
    const replyTo = normalizeEmailAddress(account?.replyTo);
    return replyTo && replyTo !== normalizeEmailAddress(account?.email);
  });

  const globalTrackingLink = String(process.env.TRACKING_LINK || "").trim();
  const routeCategory = buildRouteConsistencyCategory({
    totalAccounts: normalizedAccounts.length,
    routerModeAccounts: routerModeAccounts.length,
    legacyRouteAccounts: legacyRouteAccounts.length,
    customTrackingDomainAccounts: customTrackingDomainAccounts.length,
    missingTrackingDomainAccounts: missingTrackingDomainAccounts.length,
    replyToMismatchAccounts: replyToMismatchAccounts.length,
    missingReplyToAccounts: missingReplyToAccounts.length,
    missingListUnsubscribeCoverage: globalTrackingLink ? 0 : normalizedAccounts.length,
    mixedRouteMode:
      routerModeAccounts.length > 0 && legacyRouteAccounts.length > 0,
  });

  if (!globalTrackingLink) {
    issues.push(
      createCampaignDeliverabilityIssue({
        code: "route_tracking_link_missing",
        category: CAMPAIGN_DELIVERABILITY_CATEGORY.ROUTE_CONSISTENCY,
        severity: CAMPAIGN_DELIVERABILITY_SEVERITY.ERROR,
        title: "Global tracking link is not configured",
        detail: "TRACKING_LINK is missing, so tracked unsubscribe and open-tracking hygiene cannot be guaranteed.",
        action: CAMPAIGN_DELIVERABILITY_ACTION.FIX_SETUP,
        launchBlocking: true,
      })
    );
  }

  if (routeCategory.mixedRouteMode) {
    issues.push(
      createCampaignDeliverabilityIssue({
        code: "route_mixed_send_modes",
        category: CAMPAIGN_DELIVERABILITY_CATEGORY.ROUTE_CONSISTENCY,
        severity: CAMPAIGN_DELIVERABILITY_SEVERITY.WARNING,
        title: "Campaign mailboxes use mixed send routes",
        detail: "Configured campaign mailboxes are split across router and legacy/email-engine send paths.",
        action: CAMPAIGN_DELIVERABILITY_ACTION.REVIEW,
        metadata: {
          routerModeAccounts: routerModeAccounts.map((account) => account.email),
          legacyRouteAccounts: legacyRouteAccounts.map((account) => account.email),
        },
      })
    );
  }

  if (missingTrackingDomainAccounts.length > 0) {
    issues.push(
      createCampaignDeliverabilityIssue({
        code: "route_custom_tracking_domain_missing",
        category: CAMPAIGN_DELIVERABILITY_CATEGORY.ROUTE_CONSISTENCY,
        severity: CAMPAIGN_DELIVERABILITY_SEVERITY.INFO,
        title: "Some campaign mailboxes are using the shared tracking domain",
        detail: `${missingTrackingDomainAccounts.length} configured mailbox${missingTrackingDomainAccounts.length === 1 ? "" : "es"} do not have a custom tracking domain configured.`,
        action: CAMPAIGN_DELIVERABILITY_ACTION.REVIEW,
        metadata: {
          emails: missingTrackingDomainAccounts.map((account) => account.email),
        },
      })
    );
  }

  if (missingReplyToAccounts.length > 0) {
    issues.push(
      createCampaignDeliverabilityIssue({
        code: "route_reply_to_missing",
        category: CAMPAIGN_DELIVERABILITY_CATEGORY.ROUTE_CONSISTENCY,
        severity: CAMPAIGN_DELIVERABILITY_SEVERITY.INFO,
        title: "Reply-To is not configured on some campaign mailboxes",
        detail: `${missingReplyToAccounts.length} configured mailbox${missingReplyToAccounts.length === 1 ? "" : "es"} do not define reply-to explicitly.`,
        action: CAMPAIGN_DELIVERABILITY_ACTION.MONITOR,
        metadata: {
          emails: missingReplyToAccounts.map((account) => account.email),
        },
      })
    );
  }

  if (replyToMismatchAccounts.length > 0) {
    issues.push(
      createCampaignDeliverabilityIssue({
        code: "route_reply_to_mismatch",
        category: CAMPAIGN_DELIVERABILITY_CATEGORY.ROUTE_CONSISTENCY,
        severity: CAMPAIGN_DELIVERABILITY_SEVERITY.WARNING,
        title: "Reply-To differs from sender mailbox",
        detail: `${replyToMismatchAccounts.length} configured mailbox${replyToMismatchAccounts.length === 1 ? "" : "es"} use a reply-to address that differs from the sender address.`,
        action: CAMPAIGN_DELIVERABILITY_ACTION.REVIEW,
        metadata: {
          entries: replyToMismatchAccounts.map((account) => ({
            email: account.email,
            replyTo: account.replyTo || null,
          })),
        },
      })
    );
  }

  if (globalTrackingLink && !/^https?:\/\//i.test(globalTrackingLink)) {
    issues.push(
      createCampaignDeliverabilityIssue({
        code: "route_tracking_link_not_normalized",
        category: CAMPAIGN_DELIVERABILITY_CATEGORY.ROUTE_CONSISTENCY,
        severity: CAMPAIGN_DELIVERABILITY_SEVERITY.WARNING,
        title: "Tracking link is not normalized as an absolute URL",
        detail: "TRACKING_LINK is configured but does not look like a normalized absolute URL.",
        action: CAMPAIGN_DELIVERABILITY_ACTION.FIX_SETUP,
      })
    );
  }

  if (campaign?.options?.trackOpen === true && !globalTrackingLink) {
    issues.push(
      createCampaignDeliverabilityIssue({
        code: "route_open_tracking_without_tracking_base",
        category: CAMPAIGN_DELIVERABILITY_CATEGORY.ROUTE_CONSISTENCY,
        severity: CAMPAIGN_DELIVERABILITY_SEVERITY.ERROR,
        title: "Open tracking enabled without tracking base URL",
        detail: "Campaign open tracking is enabled, but TRACKING_LINK is not configured.",
        action: CAMPAIGN_DELIVERABILITY_ACTION.FIX_SETUP,
        launchBlocking: true,
      })
    );
  }

  return {
    issues,
    category: routeCategory,
  };
}

function buildSequenceContentRiskItems({
  sequences = [],
  variants = [],
} = {}) {
  const items = [];

  for (const sequence of sequences || []) {
    items.push({
      id: `sequence:${String(sequence?._id || "")}`,
      sourceType: "sequence",
      step: Number(sequence?.step || 0),
      subject: String(sequence?.subject || ""),
      body: String(sequence?.body || ""),
    });
  }

  for (const variant of variants || []) {
    items.push({
      id: `variant:${String(variant?._id || "")}`,
      sourceType: "variant",
      sequenceId: String(variant?.sequenceId || ""),
      subject: String(variant?.subject || ""),
      body: String(variant?.body || ""),
      variantType: String(variant?.type || ""),
    });
  }

  return items;
}

function isEmailContentRiskEligible(item = {}) {
  if (NON_EMAIL_SEQUENCE_SUBJECTS.has(String(item?.subject || "").trim().toUpperCase())) {
    return false;
  }

  if (
    item?.variantType === SequencesType.LINKEDIN_CONNECT ||
    item?.variantType === SequencesType.LINKEDIN_MESSAGE ||
    item?.variantType === SequencesType.LINKEDIN_INMAIL
  ) {
    return false;
  }

  return true;
}

function analyzeCampaignContentRiskItems(items = []) {
  const issues = [];
  const subjectPrefixItemIds = [];
  const spamWordItemIds = [];
  const gibberishItemIds = [];
  const excessiveLinkItemIds = [];

  for (const item of items) {
    if (!isEmailContentRiskEligible(item)) {
      continue;
    }

    const subject = String(item?.subject || "").trim();
    const body = String(item?.body || "");
    const validation = validateEmailContent(subject, body);
    const bodyPreview = normalizePreviewText(body);
    const linkCount =
      (body.match(/https?:\/\//gi) || []).length +
      (body.match(/href\s*=/gi) || []).length;

    if (SUBJECT_PREFIX_PATTERN.test(subject)) {
      subjectPrefixItemIds.push(item.id);
      issues.push(
        createCampaignDeliverabilityIssue({
          code: "content_subject_reply_prefix",
          category: CAMPAIGN_DELIVERABILITY_CATEGORY.CONTENT_RISK,
          severity: CAMPAIGN_DELIVERABILITY_SEVERITY.WARNING,
          title: "Subject uses a reply/forward prefix",
          detail: `${item.sourceType} content uses a subject like "${subject}" which may look deceptive in cold outreach.`,
          action: CAMPAIGN_DELIVERABILITY_ACTION.REVIEW,
          metadata: {
            itemId: item.id,
            sourceType: item.sourceType,
            step: item.step || null,
            subject,
          },
        })
      );
    }

    if ((validation?.spamCount || 0) > 0) {
      spamWordItemIds.push(item.id);
      issues.push(
        createCampaignDeliverabilityIssue({
          code: "content_spam_words_detected",
          category: CAMPAIGN_DELIVERABILITY_CATEGORY.CONTENT_RISK,
          severity: (validation?.spamCount || 0) >= 5
            ? CAMPAIGN_DELIVERABILITY_SEVERITY.WARNING
            : CAMPAIGN_DELIVERABILITY_SEVERITY.INFO,
          title: "Spam-risk wording detected",
          detail: `${item.sourceType} content matched ${validation.spamCount} spam-risk term${validation.spamCount === 1 ? "" : "s"}.`,
          action: CAMPAIGN_DELIVERABILITY_ACTION.REVIEW,
          metadata: {
            itemId: item.id,
            sourceType: item.sourceType,
            step: item.step || null,
            spamCount: validation.spamCount,
            matchedSpamWords: validation.matchedSpamWords || [],
            subject,
            bodyPreview,
          },
        })
      );
    }

    if (validation?.gibberishDetected) {
      gibberishItemIds.push(item.id);
      issues.push(
        createCampaignDeliverabilityIssue({
          code: "content_gibberish_detected",
          category: CAMPAIGN_DELIVERABILITY_CATEGORY.CONTENT_RISK,
          severity: CAMPAIGN_DELIVERABILITY_SEVERITY.WARNING,
          title: "Suspicious or gibberish content detected",
          detail: `${item.sourceType} content contains suspicious text segments that may reduce trust or deliverability.`,
          action: CAMPAIGN_DELIVERABILITY_ACTION.REVIEW,
          metadata: {
            itemId: item.id,
            sourceType: item.sourceType,
            step: item.step || null,
            gibberishMatches: validation.gibberishMatches || [],
            subject,
            bodyPreview,
          },
        })
      );
    }

    if (linkCount >= 4) {
      excessiveLinkItemIds.push(item.id);
      issues.push(
        createCampaignDeliverabilityIssue({
          code: "content_excessive_link_density",
          category: CAMPAIGN_DELIVERABILITY_CATEGORY.CONTENT_RISK,
          severity: CAMPAIGN_DELIVERABILITY_SEVERITY.INFO,
          title: "High link density detected",
          detail: `${item.sourceType} content contains ${linkCount} links or tracked link references.`,
          action: CAMPAIGN_DELIVERABILITY_ACTION.REVIEW,
          metadata: {
            itemId: item.id,
            sourceType: item.sourceType,
            step: item.step || null,
            linkCount,
            subject,
            bodyPreview,
          },
        })
      );
    }
  }

  return {
    issues,
    category: buildContentRiskCategory({
      evaluatedItems: items.length,
      highRiskItems: Array.from(
        new Set([...subjectPrefixItemIds, ...gibberishItemIds])
      ).length,
      subjectPrefixWarnings: subjectPrefixItemIds.length,
      spamWordWarnings: spamWordItemIds.length,
      gibberishWarnings: gibberishItemIds.length,
      excessiveLinkWarnings: excessiveLinkItemIds.length,
      subjectPrefixItemIds,
      spamWordItemIds,
      gibberishItemIds,
      excessiveLinkItemIds,
    }),
  };
}

export async function buildCampaignContentRiskReadiness({ campaignId } = {}) {
  if (!campaignId) {
    return buildCampaignDeliverabilityReadiness({
      issues: [],
      contentRisk: buildContentRiskCategory(),
      checkedAt: new Date(),
    });
  }

  const sequenceIds = await CampaignSequence.find({ campaign: campaignId }).distinct("_id");
  const [sequences, variants] = await Promise.all([
    CampaignSequence.find({ campaign: campaignId }).lean(),
    SequenceVariant.find({
      sequenceId: { $in: sequenceIds },
      isActive: true,
    }).lean(),
  ]);

  const contentRisk = analyzeCampaignContentRiskItems(
    buildSequenceContentRiskItems({ sequences, variants })
  );

  return buildCampaignDeliverabilityReadiness({
    issues: contentRisk.issues,
    contentRisk: contentRisk.category,
    checkedAt: new Date(),
  });
}

export function buildInlineContentRiskAdvisories({ subject = "", body = "" } = {}) {
  const item = {
    id: "inline:compose",
    sourceType: "compose",
    step: 0,
    subject: String(subject || ""),
    body: String(body || ""),
  };

  const contentRisk = analyzeCampaignContentRiskItems([item]);

  return {
    validation: validateEmailContent(subject, body),
    readiness: buildCampaignDeliverabilityReadiness({
      issues: contentRisk.issues,
      contentRisk: contentRisk.category,
      checkedAt: new Date(),
    }),
  };
}

function buildMessageFromIssueCounts({ blockingIssueCount = 0, warningCount = 0, infoCount = 0 } = {}) {
  if (blockingIssueCount > 0) {
    return `${blockingIssueCount} launch-blocking deliverability issue${blockingIssueCount === 1 ? "" : "s"} found`;
  }
  if (warningCount > 0) {
    return `${warningCount} deliverability warning${warningCount === 1 ? "" : "s"} found`;
  }
  if (infoCount > 0) {
    return `${infoCount} informational deliverability signal${infoCount === 1 ? "" : "s"} found`;
  }
  return "No deliverability readiness issues detected";
}

export function createCampaignDeliverabilityIssue({
  code,
  category,
  severity,
  title,
  detail,
  action,
  launchBlocking = false,
  metadata = {},
}) {
  return {
    code: String(code || "unknown_issue"),
    category:
      category || CAMPAIGN_DELIVERABILITY_CATEGORY.MAILBOX_HEALTH,
    severity: normalizeSeverity(severity),
    title: String(title || "Deliverability readiness issue"),
    detail: detail ? String(detail) : null,
    action: normalizeAction(action),
    launchBlocking: launchBlocking === true,
    metadata,
  };
}

export function summarizeCampaignDeliverabilityIssues(issues = []) {
  const orderedIssues = sortIssues(issues);
  const countsBySeverity = {
    [CAMPAIGN_DELIVERABILITY_SEVERITY.INFO]: 0,
    [CAMPAIGN_DELIVERABILITY_SEVERITY.WARNING]: 0,
    [CAMPAIGN_DELIVERABILITY_SEVERITY.ERROR]: 0,
  };
  const countsByCategory = {};

  let highestSeverity = CAMPAIGN_DELIVERABILITY_SEVERITY.INFO;
  let blockingIssueCount = 0;

  for (const issue of orderedIssues) {
    const severity = normalizeSeverity(issue?.severity);
    countsBySeverity[severity] += 1;
    countsByCategory[issue?.category || "unknown"] =
      (countsByCategory[issue?.category || "unknown"] || 0) + 1;

    if ((SEVERITY_WEIGHT[severity] || 0) > (SEVERITY_WEIGHT[highestSeverity] || 0)) {
      highestSeverity = severity;
    }
    if (issue?.launchBlocking === true) {
      blockingIssueCount += 1;
    }
  }

  const warningCount = countsBySeverity[CAMPAIGN_DELIVERABILITY_SEVERITY.WARNING] || 0;
  const infoCount = countsBySeverity[CAMPAIGN_DELIVERABILITY_SEVERITY.INFO] || 0;
  const verdict =
    blockingIssueCount > 0
      ? CAMPAIGN_DELIVERABILITY_VERDICT.BLOCK
      : orderedIssues.length > 0
        ? CAMPAIGN_DELIVERABILITY_VERDICT.WARN
        : CAMPAIGN_DELIVERABILITY_VERDICT.PASS;

  return {
    verdict,
    highestSeverity,
    issueCount: orderedIssues.length,
    blockingIssueCount,
    warningCount,
    infoCount,
    countsBySeverity,
    countsByCategory,
    message: buildMessageFromIssueCounts({
      blockingIssueCount,
      warningCount,
      infoCount,
    }),
  };
}

export function buildCampaignDeliverabilityReadiness({
  issues = [],
  mailboxHealth = null,
  authAlignment = null,
  contentRisk = null,
  senderProtection = null,
  routeConsistency = null,
  checkedAt = new Date(),
  policyVersion = CAMPAIGN_DELIVERABILITY_POLICY.VERSION,
} = {}) {
  const orderedIssues = sortIssues(issues);
  const summary = summarizeCampaignDeliverabilityIssues(orderedIssues);

  return {
    policyVersion,
    advisoryFirst: CAMPAIGN_DELIVERABILITY_POLICY.ADVISORY_FIRST,
    checkedAt,
    summary,
    issues: orderedIssues,
    categories: {
      mailboxHealth,
      authAlignment,
      contentRisk,
      senderProtection,
      routeConsistency,
    },
  };
}

export function shouldBlockCampaignLaunchFromDeliverability(readiness = null) {
  return readiness?.summary?.verdict === CAMPAIGN_DELIVERABILITY_VERDICT.BLOCK;
}

export function buildCampaignLaunchReadinessSummary(readiness = null) {
  const summary = readiness?.summary || {};
  const topIssues = summarizeTopCampaignDeliverabilityIssues(readiness, 3);
  const verdict = summary?.verdict || CAMPAIGN_DELIVERABILITY_VERDICT.PASS;
  const blocking = shouldBlockCampaignLaunchFromDeliverability(readiness);

  let message = "Campaign is ready to launch";
  if (verdict === CAMPAIGN_DELIVERABILITY_VERDICT.BLOCK) {
    message =
      summary?.message ||
      "Campaign launch is blocked by deliverability readiness checks";
  } else if (verdict === CAMPAIGN_DELIVERABILITY_VERDICT.WARN) {
    message =
      summary?.message ||
      "Campaign launch has deliverability warnings";
  }

  return {
    verdict,
    blocking,
    advisoryFirst: readiness?.advisoryFirst !== false,
    message,
    summary,
    topIssues,
  };
}

export function buildMailboxHealthDeliverabilityReadiness({
  emailAccounts = [],
  accountHealthRows = [],
  checkedAt = new Date(),
} = {}) {
  const mailboxHealthReadiness = buildMailboxHealthCategoryFromAccounts({
    emailAccounts,
    accountHealthRows,
  });

  return buildCampaignDeliverabilityReadiness({
    issues: mailboxHealthReadiness.issues,
    mailboxHealth: mailboxHealthReadiness.category,
    checkedAt,
  });
}

export async function buildCampaignDeliverabilityReadinessFromAccounts({
  emailAccounts = [],
  accountHealthRows = [],
  checkedAt = new Date(),
} = {}) {
  const mailboxHealthReadiness = buildMailboxHealthCategoryFromAccounts({
    emailAccounts,
    accountHealthRows,
  });
  const authAlignmentReadiness = await buildAuthAlignmentFromAccounts(accountHealthRows);
  const senderProtectionReadiness = buildSenderProtectionFromAccounts(
    accountHealthRows,
    checkedAt,
  );

  return buildCampaignDeliverabilityReadiness({
    issues: [
      ...mailboxHealthReadiness.issues,
      ...authAlignmentReadiness.issues,
      ...senderProtectionReadiness.issues,
    ],
    mailboxHealth: mailboxHealthReadiness.category,
    authAlignment: authAlignmentReadiness.category,
    senderProtection: senderProtectionReadiness.category,
    checkedAt,
  });
}

export async function getCampaignDeliverabilityReadinessForCampaign(campaign = null) {
  if (!campaign?._id || !campaign?.workspaceId) {
    return buildCampaignDeliverabilityReadiness({
      issues: [
        createCampaignDeliverabilityIssue({
          code: "campaign_context_unavailable",
          category: CAMPAIGN_DELIVERABILITY_CATEGORY.MAILBOX_HEALTH,
          severity: CAMPAIGN_DELIVERABILITY_SEVERITY.WARNING,
          title: "Campaign context unavailable for deliverability readiness",
          detail: "Campaign workspace or sender context is missing, so deliverability readiness could not be evaluated completely.",
          action: CAMPAIGN_DELIVERABILITY_ACTION.REVIEW,
        }),
      ],
      checkedAt: new Date(),
    });
  }

  const workspaceId = String(campaign.workspaceId?._id || campaign.workspaceId || "");

  // Detect LinkedIn-only campaigns — they have no email sender mailboxes, so skip all
  // email-specific deliverability checks (mailbox health, auth alignment, sender protection,
  // route consistency) which would otherwise incorrectly block launch.
  const LINKEDIN_VARIANT_TYPES = new Set([
    SequencesType.LINKEDIN_CONNECT,
    SequencesType.LINKEDIN_MESSAGE,
    SequencesType.LINKEDIN_INMAIL,
  ]);
  const LINKEDIN_VARIANT_SUBJECTS = new Set(["LINKEDIN INVITE", "LINKEDIN MESSAGE", "LINKEDIN INMAIL"]);

  const campaignSequences = await CampaignSequence.find(
    { campaign: campaign._id },
    { _id: 1 }
  ).limit(1000).lean();

  if (campaignSequences.length > 0) {
    const sequenceIds = campaignSequences.map((s) => s._id);
    const variants = await SequenceVariant.find(
      { sequenceId: { $in: sequenceIds } },
      { type: 1, subject: 1 }
    ).limit(5000).lean();

    const isLinkedInOnly =
      variants.length === 0 ||
      variants.every((v) =>
        v.type ? LINKEDIN_VARIANT_TYPES.has(v.type) : LINKEDIN_VARIANT_SUBJECTS.has(v.subject)
      );

    if (isLinkedInOnly) {
      const contentRiskReadiness = await buildCampaignContentRiskReadiness({
        campaignId: campaign._id,
      });
      return buildCampaignDeliverabilityReadiness({
        issues: [...(contentRiskReadiness?.issues || [])],
        mailboxHealth: null,
        authAlignment: null,
        senderProtection: null,
        contentRisk: contentRiskReadiness?.categories?.contentRisk || null,
        routeConsistency: null,
        checkedAt: new Date(),
      });
    }
  }

  const emailAccounts = Array.isArray(campaign?.options?.emailAccounts)
    ? campaign.options.emailAccounts
    : [];

  const accounts =
    emailAccounts.length > 0
      ? await Account.find({
          workspaceId,
          email: { $in: emailAccounts },
        }).lean()
      : [];

  const accountHealthRows = buildCampaignDeliverabilityAccountHealthRows(accounts);
  const accountBasedReadiness = await buildCampaignDeliverabilityReadinessFromAccounts({
    emailAccounts,
    accountHealthRows,
    checkedAt: new Date(),
  });
  const contentRiskReadiness = await buildCampaignContentRiskReadiness({
    campaignId: campaign._id,
  });
  const routeConsistencyReadiness = buildRouteConsistencyFromCampaign({
    campaign,
    accounts,
  });

  return buildCampaignDeliverabilityReadiness({
    issues: [
      ...(accountBasedReadiness?.issues || []),
      ...(contentRiskReadiness?.issues || []),
      ...(routeConsistencyReadiness?.issues || []),
    ],
    mailboxHealth: accountBasedReadiness?.categories?.mailboxHealth || null,
    authAlignment: accountBasedReadiness?.categories?.authAlignment || null,
    senderProtection: accountBasedReadiness?.categories?.senderProtection || null,
    contentRisk: contentRiskReadiness?.categories?.contentRisk || null,
    routeConsistency: routeConsistencyReadiness?.category || null,
    checkedAt: new Date(),
  });
}
