import {
  isHardBounceError,
  isSenderOrProviderSideFailure,
  isTemporarySendLimitFailureError,
  isTemporarySendLimitFailureResult,
  isTemporarySendLimitMessage,
} from "./warmup-error-classifier.service.js";

describe("warmup error classifier", () => {
  it("classifies Gmail 550 5.4.5 daily limit as temporary sender limit, not hard bounce", () => {
    const message = [
      "Data command failed: 550-5.4.5 Daily user sending limit exceeded.",
      "550-5.4.5 sending limits go to",
      "550 5.4.5 https://support.google.com/a/answer/166852 - gsmtp",
    ].join("\n");

    expect(isTemporarySendLimitMessage(message)).toBe(true);
    expect(isHardBounceError(message)).toBe(false);
    expect(isTemporarySendLimitFailureResult({ errorMessage: message })).toBe(true);
    expect(isTemporarySendLimitFailureError({}, message)).toBe(true);
  });

  it("classifies explicit provider rate limits as temporary sender limits", () => {
    expect(isTemporarySendLimitFailureResult({ reasonCode: "daily_or_monthly_limit_exhausted" })).toBe(true);
    expect(isTemporarySendLimitFailureResult({ reasonCode: "provider_rate_limited" })).toBe(true);
    expect(isTemporarySendLimitFailureResult({ errorType: "rate_limited" })).toBe(true);
    expect(isTemporarySendLimitFailureResult({ providerResponseCode: 429 })).toBe(true);
    expect(isTemporarySendLimitFailureError({ response: { status: 429 } })).toBe(true);
  });

  it("still classifies true recipient failures as hard bounces", () => {
    expect(isHardBounceError("550 5.1.1 user unknown")).toBe(true);
    expect(isHardBounceError("Address not found")).toBe(true);
    expect(isHardBounceError("Recipient address rejected: invalid recipient")).toBe(true);
    expect(isHardBounceError("mailbox unavailable")).toBe(true);
  });

  it("does not classify generic provider 550 as hard bounce without recipient evidence", () => {
    expect(isHardBounceError("550 temporary provider failure")).toBe(false);
  });

  it("classifies sender/provider-side 550 errors without recipient evidence as non-recipient failures", () => {
    const suspiciousActivity = "Mail command failed: 550 This account has been disabled due to suspicious activity.";

    expect(isHardBounceError(suspiciousActivity)).toBe(false);
    expect(isSenderOrProviderSideFailure(suspiciousActivity)).toBe(true);
    expect(isSenderOrProviderSideFailure("Message failed: 550 Message discarded as high-probability spam")).toBe(true);
    expect(isSenderOrProviderSideFailure("550 5.1.1 user unknown")).toBe(false);
  });
});
