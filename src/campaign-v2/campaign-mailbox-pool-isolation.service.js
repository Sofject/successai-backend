import Account from "../account/models/account.model.js";
import { getCampaignMailboxQuarantineSnapshot } from "./campaign-mailbox-quarantine.service.js";

const DEFAULT_POOL_ISOLATION_THRESHOLD = 2;
const DEFAULT_MIN_POOL_SIZE = 2;

const POOL_ISOLATION_REASON_CODES = new Set(["provider_mailbox_rejected"]);
const POOL_ISOLATION_FAILURE_CLASSES = new Set([
  "provider_rejection",
  "provider_mailbox_policy",
]);

function toPositiveInteger(value, fallback) {
  const parsed = Number.parseInt(value, 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

function normalizeValue(value) {
  return String(value || "").trim().toLowerCase();
}

function normalizeDomain(account = {}) {
  const explicitDomain = normalizeValue(account?.domain);
  if (explicitDomain) return explicitDomain;

  const email = normalizeValue(account?.email);
  const atIndex = email.indexOf("@");
  if (atIndex === -1) return null;

  const derived = email.slice(atIndex + 1).trim();
  return derived || null;
}

function normalizeWorkspaceId(value) {
  if (value && typeof value === "object") {
    const objectId = value._id || (typeof value.id === "string" ? value.id : null);
    if (objectId) {
      const normalizedObjectId = String(objectId).trim();
      return normalizedObjectId || null;
    }
  }
  const normalized = String(value || "").trim();
  return normalized || null;
}

function normalizeProvider(value) {
  const normalized = String(value || "").trim().toLowerCase();
  return normalized || null;
}

function buildInactiveSnapshot(identity = {}) {
  return {
    active: false,
    poolKey: identity?.poolKey || null,
    workspaceId: identity?.workspaceId || null,
    provider: identity?.provider || null,
    domain: identity?.domain || null,
    isolatedMailboxCount: 0,
    totalMailboxCount: 0,
    threshold: getPoolIsolationConfig().threshold,
    minimumPoolSize: getPoolIsolationConfig().minimumPoolSize,
    earliestBlockedUntil: null,
    reason: null,
  };
}

function getPoolIsolationConfig() {
  return {
    threshold: toPositiveInteger(
      process.env.CAMPAIGN_MAILBOX_POOL_ISOLATION_THRESHOLD,
      DEFAULT_POOL_ISOLATION_THRESHOLD
    ),
    minimumPoolSize: toPositiveInteger(
      process.env.CAMPAIGN_MAILBOX_POOL_MIN_SIZE,
      DEFAULT_MIN_POOL_SIZE
    ),
  };
}

function isPoolIsolationEligibleQuarantine(account = {}, now = new Date()) {
  const quarantine = getCampaignMailboxQuarantineSnapshot(account, now);
  if (!quarantine.active) return false;

  const reasonCode = normalizeValue(quarantine?.quarantineReason);
  const failureClass = normalizeValue(quarantine?.quarantineFailureClass);

  return (
    POOL_ISOLATION_REASON_CODES.has(reasonCode) ||
    POOL_ISOLATION_FAILURE_CLASSES.has(failureClass)
  );
}

export function getCampaignMailboxPoolIdentity(account = {}) {
  const workspaceId = normalizeWorkspaceId(account?.workspaceId);
  const provider = normalizeProvider(account?.provider);
  const domain = normalizeDomain(account);

  if (!workspaceId || !provider || !domain) {
    return {
      valid: false,
      poolKey: null,
      workspaceId,
      provider,
      domain,
    };
  }

  return {
    valid: true,
    poolKey: `${workspaceId}:${provider}:${domain}`,
    workspaceId,
    provider,
    domain,
  };
}

export async function getCampaignMailboxPoolIsolationSnapshotsForAccounts(
  accounts = [],
  now = new Date()
) {
  const accountList = Array.isArray(accounts) ? accounts.filter(Boolean) : [];
  const config = getPoolIsolationConfig();
  const identitiesByPoolKey = new Map();
  const accountIdentityById = new Map();
  const workspaceIds = new Set();
  const providers = new Set();

  for (const account of accountList) {
    const identity = getCampaignMailboxPoolIdentity(account);
    const accountId = account?._id?.toString?.();
    if (accountId) {
      accountIdentityById.set(accountId, identity);
    }
    if (!identity.valid) continue;
    identitiesByPoolKey.set(identity.poolKey, identity);
    workspaceIds.add(identity.workspaceId);
    providers.add(identity.provider);
  }

  if (!identitiesByPoolKey.size) {
    return new Map(
      Array.from(accountIdentityById.entries()).map(([accountId, identity]) => [
        accountId,
        buildInactiveSnapshot(identity),
      ])
    );
  }

  const poolStates = new Map(
    Array.from(identitiesByPoolKey.entries()).map(([poolKey, identity]) => [
      poolKey,
      {
        active: false,
        poolKey,
        workspaceId: identity.workspaceId,
        provider: identity.provider,
        domain: identity.domain,
        isolatedMailboxCount: 0,
        totalMailboxCount: 0,
        threshold: config.threshold,
        minimumPoolSize: config.minimumPoolSize,
        earliestBlockedUntil: null,
        reason: null,
      },
    ])
  );

  const poolMembers = await Account.find(
    {
      workspaceId: { $in: Array.from(workspaceIds) },
      provider: { $in: Array.from(providers) },
    },
    {
      workspaceId: 1,
      provider: 1,
      email: 1,
      domain: 1,
      campaignHealth: 1,
    }
  ).lean();

  for (const member of poolMembers) {
    const identity = getCampaignMailboxPoolIdentity(member);
    if (!identity.valid) continue;
    const state = poolStates.get(identity.poolKey);
    if (!state) continue;

    state.totalMailboxCount += 1;

    if (isPoolIsolationEligibleQuarantine(member, now)) {
      state.isolatedMailboxCount += 1;
      const quarantine = getCampaignMailboxQuarantineSnapshot(member, now);
      if (!state.reason) {
        state.reason = quarantine?.quarantineReason || quarantine?.quarantineFailureClass || null;
      }
      if (
        quarantine?.quarantinedUntil instanceof Date &&
        (!state.earliestBlockedUntil || quarantine.quarantinedUntil < state.earliestBlockedUntil)
      ) {
        state.earliestBlockedUntil = quarantine.quarantinedUntil;
      }
    }
  }

  for (const state of poolStates.values()) {
    state.active =
      state.totalMailboxCount >= state.minimumPoolSize &&
      state.isolatedMailboxCount >= state.threshold;
  }

  return new Map(
    Array.from(accountIdentityById.entries()).map(([accountId, identity]) => [
      accountId,
      identity?.valid ? { ...(poolStates.get(identity.poolKey) || buildInactiveSnapshot(identity)) } : buildInactiveSnapshot(identity),
    ])
  );
}
