import {
  getAccountArchitectureHealthSnapshot,
  getAccountArchitectureMode,
  ACCOUNT_ARCHITECTURE_MODE,
} from "./account-architecture-health.service.js";

export {
  ACCOUNT_ARCHITECTURE_MODE,
  ACCOUNT_HEALTH_STATE,
} from "./account-architecture-health.service.js";

export function usesNativeOrDirectHealth(account) {
  return getAccountArchitectureMode(account) !== ACCOUNT_ARCHITECTURE_MODE.LEGACY;
}

export function getAccountConnectionHealth(account) {
  const snapshot = getAccountArchitectureHealthSnapshot(account);
  return {
    needsReconnect: snapshot.needsReconnect,
    reason: snapshot.reconnectReason,
    source: snapshot.healthSource,
    hasDailyLimitWarning: snapshot.hasDailyLimitWarning,
    connectionHealth: snapshot.connectionHealth,
  };
}

export function enrichAccountConnectionHealth(account) {
  const snapshot = getAccountArchitectureHealthSnapshot(account);
  return {
    ...account,
    accountArchitectureMode: snapshot.architectureMode,
    isMailboxFirstAccount: snapshot.isMailboxFirst,
    connectionHealth: snapshot.connectionHealth,
    connectionHealthSource: snapshot.healthSource,
    needsReconnect: snapshot.needsReconnect,
    reconnectReason: snapshot.reconnectReason,
    hasDailyLimitWarning: snapshot.hasDailyLimitWarning,
    hasNativeInboundBroken: snapshot.hasNativeInboundBroken,
    hasNativeInboundDegraded: snapshot.hasNativeInboundDegraded,
    isOperationalForCampaigns: snapshot.isOperationalForCampaigns,
    isOperationalForWarmup: snapshot.isOperationalForWarmup,
    isOperationalForInbound: snapshot.isOperationalForInbound,
  };
}
