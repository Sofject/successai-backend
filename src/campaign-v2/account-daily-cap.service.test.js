import {
  shouldReconcileStaleCap,
  shouldReconcileStaleCapOnBlock,
} from "./daily-cap-reconciliation-policy.js";

describe("account daily cap stale reservation reconciliation", () => {
  const originalEnabled = process.env.CAMPAIGN_DAILY_CAP_RECONCILE_ENABLED;
  const originalMinDrift = process.env.CAMPAIGN_DAILY_CAP_RECONCILE_MIN_DRIFT;
  const originalBlockMinDrift =
    process.env.CAMPAIGN_DAILY_CAP_RECONCILE_BLOCK_MIN_DRIFT;
  const originalMinAge = process.env.CAMPAIGN_DAILY_CAP_RECONCILE_MIN_AGE_SECONDS;

  afterEach(() => {
    if (originalEnabled === undefined) {
      delete process.env.CAMPAIGN_DAILY_CAP_RECONCILE_ENABLED;
    } else {
      process.env.CAMPAIGN_DAILY_CAP_RECONCILE_ENABLED = originalEnabled;
    }

    if (originalMinDrift === undefined) {
      delete process.env.CAMPAIGN_DAILY_CAP_RECONCILE_MIN_DRIFT;
    } else {
      process.env.CAMPAIGN_DAILY_CAP_RECONCILE_MIN_DRIFT = originalMinDrift;
    }

    if (originalMinAge === undefined) {
      delete process.env.CAMPAIGN_DAILY_CAP_RECONCILE_MIN_AGE_SECONDS;
    } else {
      process.env.CAMPAIGN_DAILY_CAP_RECONCILE_MIN_AGE_SECONDS = originalMinAge;
    }

    if (originalBlockMinDrift === undefined) {
      delete process.env.CAMPAIGN_DAILY_CAP_RECONCILE_BLOCK_MIN_DRIFT;
    } else {
      process.env.CAMPAIGN_DAILY_CAP_RECONCILE_BLOCK_MIN_DRIFT = originalBlockMinDrift;
    }
  });

  it("reconciles only when Redis is at cap and sufficiently above DB baseline", () => {
    process.env.CAMPAIGN_DAILY_CAP_RECONCILE_ENABLED = "true";
    process.env.CAMPAIGN_DAILY_CAP_RECONCILE_MIN_DRIFT = "5";

    expect(
      shouldReconcileStaleCap({
        current: 30,
        baseline: 0,
        limit: 30,
      })
    ).toBe(true);

    expect(
      shouldReconcileStaleCap({
        current: 30,
        baseline: 28,
        limit: 30,
      })
    ).toBe(false);

    expect(
      shouldReconcileStaleCap({
        current: 20,
        baseline: 0,
        limit: 30,
      })
    ).toBe(false);
  });

  it("can be disabled by env", () => {
    process.env.CAMPAIGN_DAILY_CAP_RECONCILE_ENABLED = "false";

    expect(
      shouldReconcileStaleCap({
        current: 30,
        baseline: 0,
        limit: 30,
      })
    ).toBe(false);
  });

  it("is disabled by default when env is missing", () => {
    delete process.env.CAMPAIGN_DAILY_CAP_RECONCILE_ENABLED;

    expect(
      shouldReconcileStaleCap({
        current: 30,
        baseline: 0,
        limit: 30,
      })
    ).toBe(false);
  });

  it("does not reconcile fresh reservations that may still be in flight", () => {
    process.env.CAMPAIGN_DAILY_CAP_RECONCILE_ENABLED = "true";
    process.env.CAMPAIGN_DAILY_CAP_RECONCILE_MIN_AGE_SECONDS = "1800";

    expect(
      shouldReconcileStaleCap({
        current: 30,
        baseline: 0,
        limit: 30,
        ttlSeconds: 60 * 60 * 72 - 60,
        reservationTtlSeconds: 60 * 60 * 72,
      })
    ).toBe(false);

    expect(
      shouldReconcileStaleCap({
        current: 30,
        baseline: 0,
        limit: 30,
        ttlSeconds: 60 * 60 * 72 - 60 * 60,
        reservationTtlSeconds: 60 * 60 * 72,
      })
    ).toBe(true);
  });

  it("repairs a blocking cap immediately when Redis is far above DB baseline", () => {
    process.env.CAMPAIGN_DAILY_CAP_RECONCILE_ENABLED = "true";
    process.env.CAMPAIGN_DAILY_CAP_RECONCILE_BLOCK_MIN_DRIFT = "10";

    expect(
      shouldReconcileStaleCapOnBlock({
        current: 20,
        baseline: 3,
        limit: 20,
      })
    ).toBe(true);

    expect(
      shouldReconcileStaleCapOnBlock({
        current: 20,
        baseline: 16,
        limit: 20,
      })
    ).toBe(false);
  });
});
