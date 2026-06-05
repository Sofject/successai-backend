import axios from "axios";
import HttpErrors from 'http-errors';
import { INBOXKIT, CONTACT_DETAILS } from "./config.js";
import { throwInboxKitError } from "./error.config.js";

class InboxkitServices {
  constructor() {
    this.headers = {
      "Content-Type": "application/json",
      Authorization: `Bearer ${INBOXKIT.apiKey}`,
    };
  }

  async searchDomains(query) {
    try {
      const { page = 1, num = 10, keyword, provider } = query;
      const normalizedKeyword =
        typeof keyword === "string" ? keyword.trim().replace(/\s+/g, "") : keyword;

      const options = {
        url: `${INBOXKIT.baseUrl}/domains/search`,
        method: "POST",
        headers: this.headers,
        data: {
          page: parseInt(page),
          num: parseInt(num),
          keyword: normalizedKeyword,
          check_google_workspace_availability: provider === INBOXKIT.providers.GOOGLE,
          check_ms365_workspace_availability: provider === INBOXKIT.providers.MICROSOFT,
          tlds: query.tlds || []
        }
      }
      const response = await axios(options);
      return response.data;

    } catch (error) {
      throwInboxKitError(error, "searchDomains");
    }
  }

  async checkAvailability(domain) {
    try {
      const response = await axios({
        url: `${INBOXKIT.baseUrl}/domains/available`,
        method: "GET",
        headers: this.headers,
        params: { domain },
      });
      return response.data;
    } catch (error) {
      throwInboxKitError(error, "checkAvailability");
    }
  }

  async placeOrder(domains) {
    try {
      const PLATFORM_MAP = {
        google: "GOOGLE",
        microsoft: "MICROSOFT",
      };

      const response = await axios({
        url: `${INBOXKIT.baseUrl}/orders`,
        method: "POST",
        headers: { ...this.headers, "X-Workspace-Id": INBOXKIT.workspaceId },
        data: {
          contact_details: CONTACT_DETAILS,
          domains: domains.map((d) => ({
            name: d.domain,
            redirect_url: d.forwardDomain ? (d.forwardDomain.startsWith("http") ? d.forwardDomain : `https://${d.forwardDomain}`) : `https://${d.domain}`,
            registration_years: INBOXKIT.registrationYears,
            mailboxes: (d.contactDetails || []).map((c) => ({
              email: c.email,
              first_name: c.firstName,
              last_name: c.lastName,
              platform: PLATFORM_MAP[d.provider] || "GOOGLE",
            })),
          })),
        },
      });
      return response.data;
    } catch (error) {
      throwInboxKitError(error, "placeOrder");
    }
  }

  async initiateClientIdRequest(domain, provider, orderId) {
    try {
      const clientId = provider === "microsoft"
        ? INBOXKIT.microsoftClientId
        : INBOXKIT.googleClientId;

      const response = await axios({
        url: `${INBOXKIT.baseUrl}/mailboxes/client-id-request/initiate`,
        method: "POST",
        headers: { ...this.headers, "X-Workspace-Id": INBOXKIT.workspaceId },
        data: {
          domain,
          client_id: clientId,
          request_data: { orderId },
        },
      });
      return response.data;
    } catch (error) {
      throwInboxKitError(error, "initiateClientIdRequest");
    }
  }

  async getClientIdRequestStatus(requestId) {
    try {
      const response = await axios({
        url: `${INBOXKIT.baseUrl}/mailboxes/client-id-request/status/${requestId}`,
        method: "GET",
        headers: { ...this.headers, "X-Workspace-Id": INBOXKIT.workspaceId },
      });
      return response.data;
    } catch (error) {
      throwInboxKitError(error, "getClientIdRequestStatus");
    }
  }

  async listMailboxes(domain) {
    try {
      const response = await axios({
        url: `${INBOXKIT.baseUrl}/mailboxes/list`,
        method: "POST",
        headers: { ...this.headers, "X-Workspace-Id": INBOXKIT.workspaceId },
        data: { page: 1, limit: 100, domain },
      });
      return response.data;
    } catch (error) {
      throwInboxKitError(error, "listMailboxes");
    }
  }

  buildConsentUrl({ provider, clientId, email, orderId, domain }) {
    if (!clientId) {
      throw new HttpErrors.InternalServerError("Client ID is required to build consent URL");
    }

    const config = INBOXKIT.oauth[provider];
    if (!config) {
      throw new HttpErrors.InternalServerError(`Unsupported provider: ${provider}`);
    }

    if (!INBOXKIT.dfyConsentOauthRedirectUrl) {
      throw new HttpErrors.InternalServerError("DFY_CONSENT_OAUTH_REDIRECT_URL is not configured");
    }

    const state = Buffer.from(
      JSON.stringify({ orderId, domain, email, provider })
    ).toString("base64");

    const params = new URLSearchParams({
      client_id: clientId,
      redirect_uri: INBOXKIT.dfyConsentOauthRedirectUrl,
      ...config.params,
      state,
    });

    if (email) params.set("login_hint", email);

    return `${config.baseUrl}?${params}`;
  }

  async initiateConsentRequest({ email, provider, clientId, orderId, domain: orderDomain }) {
    try {
      if (!email || !email.includes("@")) {
        throw new Error("Valid mailbox email is required");
      }

      const [username, domain] = email.split("@");
      const consentUrl = this.buildConsentUrl({ provider, clientId, email, orderId, domain: orderDomain });

      const response = await axios({
        url: `${INBOXKIT.baseUrl}/mailboxes/consent-request/initiate`,
        method: "POST",
        headers: { ...this.headers, "X-Workspace-Id": INBOXKIT.workspaceId },
        data: {
          username,
          domain,
          consent_url: consentUrl,
          request_data: {
            client_id: clientId,
            orderId,
            email,
          },
        },
      });

      return response.data;
    } catch (error) {
      throwInboxKitError(error, "initiateConsentRequest");
    }
  }

}

export default new InboxkitServices();
