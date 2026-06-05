import { incrementCounter } from "../common/utils/runtime-metrics.js";

function toSafeLabel(value, fallback = "unknown") {
  if (value === undefined || value === null || value === "") return fallback;
  return String(value).toLowerCase();
}

export function recordLinkedinLifecycle({
  stage = "unknown",
  action = "unknown",
  reason = "none",
} = {}) {
  incrementCounter("linkedin_lifecycle_total", 1, {
    stage: toSafeLabel(stage),
    action: toSafeLabel(action),
    reason: toSafeLabel(reason, "none"),
  });
}

export function recordLinkedinAcceptanceSync({
  action = "unknown",
  reason = "none",
} = {}) {
  incrementCounter("linkedin_acceptance_sync_total", 1, {
    action: toSafeLabel(action),
    reason: toSafeLabel(reason, "none"),
  });
}

export function recordLinkedinAccountCapacity({
  action = "unknown",
  reason = "none",
} = {}) {
  incrementCounter("linkedin_account_capacity_total", 1, {
    action: toSafeLabel(action),
    reason: toSafeLabel(reason, "none"),
  });
}
