export function isTemporarySendLimitMessage(message = "") {
  const raw = String(message || "").toLowerCase();
  return (
    raw.includes("daily limit") ||
    raw.includes("daily user sending limit exceeded") ||
    raw.includes("quota exceeded") ||
    raw.includes("activitylimitreached") ||
    raw.includes("5.4.5")
  );
}

export function isTemporarySendLimitFailureResult(info = {}) {
  const reasonCode = String(info?.reasonCode || "").toLowerCase();
  const errorType = String(info?.errorType || "").toLowerCase();
  const providerResponseCode = String(info?.providerResponseCode || "").toLowerCase();
  const errorMessage = String(info?.errorMessage || "").toLowerCase();

  return (
    reasonCode === "daily_or_monthly_limit_exhausted" ||
    reasonCode === "provider_rate_limited" ||
    errorType === "rate_limited" ||
    providerResponseCode === "429" ||
    isTemporarySendLimitMessage(errorMessage)
  );
}

export function isTemporarySendLimitFailureError(error = {}, message = "") {
  return error?.response?.status === 429 || isTemporarySendLimitMessage(message || error?.message);
}

export function isHardBounceError(message = "") {
  const raw = String(message || "").toLowerCase();
  if (!raw || isTemporarySendLimitMessage(raw)) return false;

  return (
    raw.includes("5.1.1") ||
    raw.includes("user unknown") ||
    raw.includes("no such user") ||
    raw.includes("recipient address rejected") ||
    raw.includes("invalid recipient") ||
    raw.includes("address not found") ||
    raw.includes("recipient not found") ||
    raw.includes("mailbox unavailable")
  );
}

export function isSenderOrProviderSideFailure(message = "") {
  const raw = String(message || "").toLowerCase();
  if (!raw || isHardBounceError(raw)) return false;

  return (
    isTemporarySendLimitMessage(raw) ||
    raw.includes("account has been disabled due to suspicious activity") ||
    raw.includes("disabled due to suspicious activity") ||
    raw.includes("message discarded as high-probability spam") ||
    raw.includes("message detected as spam")
  );
}
