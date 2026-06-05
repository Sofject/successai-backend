import HttpErrors from "http-errors";

export const INBOXKIT_ERROR_MAP = {
  401: { status: 502, defaultMessage: "InboxKit API authentication failed" },
  400: { status: 400, defaultMessage: "Invalid request to InboxKit API" },
  402: { status: 402, defaultMessage: "Insufficient InboxKit wallet balance" },
  404: { status: 404, defaultMessage: "Resource not found on InboxKit" },
  409: { status: 409, defaultMessage: "InboxKit resource conflict" },
  429: { status: 429, defaultMessage: "InboxKit API rate limit exceeded" },
  500: { status: 502, defaultMessage: "InboxKit service error" },
  502: { status: 502, defaultMessage: "InboxKit service unavailable" },
  503: { status: 503, defaultMessage: "InboxKit service temporarily unavailable" },
};

export const INBOXKIT_ENDPOINT_ERRORS = {
  searchDomains: { defaultMessage: "Failed to search domains" },
  checkAvailability: { defaultMessage: "Failed to check domain availability" },
  placeOrder: {
    defaultMessage: "Failed to place domain order",
    402: "Insufficient wallet balance for domain order",
    409: "One or more domains are no longer available or already owned",
  },
  registerDomains: {
    defaultMessage: "Failed to register domains",
    402: "Insufficient wallet balance for domain registration",
    409: "Domain no longer available or already owned",
  },
  initiateClientIdRequest: {
    defaultMessage: "Failed to initiate client ID request",
    400: "Invalid client ID request",
    404: "Domain not found in InboxKit workspace",
  },
  getClientIdRequestStatus: {
    defaultMessage: "Failed to get client ID request status",
    404: "Client ID request not found",
  },
  initiateConsentRequest: {
    defaultMessage: "Failed to initiate consent request",
    400: "Consent request already in progress or invalid mailbox",
    404: "Mailbox not found for consent request",
  }
};

export function throwInboxKitError(error, endpoint) {
  const endpointConfig = INBOXKIT_ENDPOINT_ERRORS[endpoint] || {};
  const upstreamStatus = error.response?.status;
  const upstreamMessage = error.response?.data?.message;

  if (upstreamStatus) {
    const statusConfig = INBOXKIT_ERROR_MAP[upstreamStatus];
    const outStatus = statusConfig?.status || 502;
    const message =
      endpointConfig[upstreamStatus] ||
      upstreamMessage ||
      statusConfig?.defaultMessage ||
      endpointConfig.defaultMessage;

    throw new HttpErrors(outStatus, message);
  }

  if (error.code === "ECONNABORTED" || error.code === "ETIMEDOUT") {
    throw new HttpErrors(504, `InboxKit request timed out: ${endpointConfig.defaultMessage}`);
  }

  throw new HttpErrors(502, endpointConfig.defaultMessage || "InboxKit API request failed");
}

export function classifyWebhookError(error) {
  if (error.status >= 400 && error.status < 500) {
    return { status: error.status, message: error.message };
  }

  return {
    status: error.status || 500,
    message: error.expose ? error.message : "Internal server error",
  };
}
