import Provider from "../account/enum/provider.enum.js";
import { determineSendRoute } from "./send-router.service.js";

describe("campaign v2 send router", () => {
  it("does not route router accounts to email_engine fallback", () => {
    const unsupported = determineSendRoute({
      provider: "unsupported_provider",
      sendRoute: "router",
    });
    const smtpMissingCreds = determineSendRoute({
      provider: Provider.Custom_Imap_Smtp,
      sendRoute: "router",
      smtp: {},
    });

    expect(unsupported.route).toBe("disabled");
    expect(smtpMissingCreds.route).toBe("disabled");
  });

  it("keeps router accounts on mailbox-first provider routes", () => {
    expect(determineSendRoute({
      provider: Provider.Google_OAuth,
      sendRoute: "router",
    }).route).toBe("gmail_api");

    expect(determineSendRoute({
      provider: Provider.Microsoft_OAuth,
      sendRoute: "router",
    }).route).toBe("graph");

    expect(determineSendRoute({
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
