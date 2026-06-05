import Provider from "../account/enum/provider.enum.js";
import {
  __testables,
  computeReservedProviderFloor,
  derivePrimaryDispatchQueueAction,
  normalizeDispatchProvider,
} from "./send-rate-governor.service.js";

describe("send-rate-governor.service", () => {
  afterEach(() => {
    delete process.env.PRIMARY_DISPATCH_Q_SEND_SOFT_WATERMARK;
    delete process.env.PRIMARY_DISPATCH_Q_SEND_HARD_WATERMARK;
  });

  it("normalizes supported providers and falls back to unknown", () => {
    expect(normalizeDispatchProvider(Provider.Microsoft_OAuth)).toBe(
      Provider.Microsoft_OAuth
    );
    expect(normalizeDispatchProvider(" GOOGLE_OAUTH ")).toBe(Provider.Google_OAuth);
    expect(normalizeDispatchProvider("something-else")).toBe("unknown");
  });

  it("derives queue actions from soft and hard watermarks", () => {
    const config = {
      queueSoftWatermark: 40,
      queueHardWatermark: 80,
    };

    expect(
      derivePrimaryDispatchQueueAction(
        { waiting: 10, active: 5, delayed: 0, failed: 0 },
        config
      ).action
    ).toBe("allow");

    expect(
      derivePrimaryDispatchQueueAction(
        { waiting: 35, active: 5, delayed: 0, failed: 0 },
        config
      ).action
    ).toBe("soft_stop");

    expect(
      derivePrimaryDispatchQueueAction(
        { waiting: 70, active: 5, delayed: 5, failed: 0 },
        config
      ).action
    ).toBe("hard_stop");
  });

  it("reserves floor capacity for other active providers", () => {
    const reserved = computeReservedProviderFloor({
      providerCounts: {
        [Provider.Microsoft_OAuth]: 80,
        [Provider.Google_OAuth]: 3,
        [Provider.Custom_Imap_Smtp]: 1,
      },
      providerFloors: {
        [Provider.Microsoft_OAuth]: 0,
        [Provider.Google_OAuth]: 20,
        [Provider.Custom_Imap_Smtp]: 20,
      },
      activeProviders: [
        Provider.Microsoft_OAuth,
        Provider.Google_OAuth,
        Provider.Custom_Imap_Smtp,
      ],
      currentProvider: Provider.Microsoft_OAuth,
    });

    expect(reserved).toBe(36);
  });

  it("always includes the current provider in the active provider set", () => {
    const normalized = __testables.normalizeActiveProviders(
      [Provider.Google_OAuth],
      Provider.Custom_Imap_Smtp
    );

    expect(normalized).toEqual([
      Provider.Google_OAuth,
      Provider.Custom_Imap_Smtp,
    ]);
  });
});
