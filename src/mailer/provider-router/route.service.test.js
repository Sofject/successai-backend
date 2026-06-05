import Provider from "../../account/enum/provider.enum.js";
import { determineSharedSendRoute } from "./route.service.js";

describe("provider router route selection", () => {
  it("never falls back to email_engine for router/v2 accounts", () => {
    const routerSmtpWithoutCreds = determineSharedSendRoute(
      {
        provider: Provider.Custom_Imap_Smtp,
        sendRoute: "router",
        smtp: {},
      },
      { allowFallback: true }
    );
    const unsupportedRouter = determineSharedSendRoute(
      {
        provider: "unsupported_provider",
        sendRoute: "v2",
      },
      { allowFallback: true }
    );

    expect(routerSmtpWithoutCreds.route).toBe("disabled");
    expect(unsupportedRouter.route).toBe("disabled");
  });

  it("uses mailbox-first provider routes for router accounts", () => {
    expect(determineSharedSendRoute({
      provider: Provider.Google_OAuth,
      sendRoute: "router",
    }).route).toBe("gmail_api");

    expect(determineSharedSendRoute({
      provider: Provider.Microsoft_OAuth,
      sendRoute: "router",
    }).route).toBe("graph");

    expect(determineSharedSendRoute({
      provider: Provider.Custom_Imap_Smtp,
      sendRoute: "router",
      smtp: {
        host: "smtp.example.com",
        port: 587,
        username: "user",
        password: "pass",
      },
    }).route).toBe("smtp_direct");
  });
});
