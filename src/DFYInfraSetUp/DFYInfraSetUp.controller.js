import * as DFYInfraSetupServices from "./DFYInfraSetUp.services.js";
import InboxkitServices from "../inboxKit/inboxKit.services.js";
import { INBOXKIT } from "../inboxKit/config.js";
import { handleDomainStatusChange, handleMailboxStatusChange, handleClientIdRequestStatusChange, handleConsentRequestStatusChange } from "../inboxKit/helpers.js";
import { classifyWebhookError } from "../inboxKit/error.config.js";
import { classifyDfyError } from "./error.config.js";
import {
  parseInboxKitWebhookPayload,
  verifyInboxKitWebhookSignature,
} from "../inboxKit/webhookSignature.js";
import DFYInfraSetUp from "./models/DFYInfraSetup.model.js";
import {
  connectGoogleAccount,
  connectMicrosoftAccount,
  createLabel,
  update as updateAccount,
} from "../account/account.service.js";
import WarmupStatus from "../account/enum/warmup-status.enum.js";
import WorkSpace from "../workSpaces/models/workSpace.model.js";
import User from "../user/models/user.model.js";
import {
  markDfyMailboxSetupComplete,
  recalculateAndPersistOrderStatus,
  updateContactFields,
} from "./orderState.service.js";

export async function searchDomain(req, res) {
  try {
    const tlds = Array.isArray(req.query?.tlds)
      ? req.query.tlds
      : typeof req.query?.tlds === "string" && req.query.tlds.length > 0
        ? req.query.tlds.split(",")
        : [];
    const data = await InboxkitServices.searchDomains({ ...req.query, tlds });

    const filteredDomains = (data.domains || []).filter(
      (domain) => domain.available !== false && domain.banned !== true && domain.is_premium !== true
    );

    return res.send({
      data: filteredDomains.map((d) => d.name),
      message: "Domains fetched successfully",
      success: true,
    });
  } catch (error) {
    const { status, message } = classifyDfyError(error);
    return res.status(status).send({ error: message, success: false });
  }
}

export async function checkDomainAvailability(req, res) {
  try {
    const data = await InboxkitServices.checkAvailability(req.query.domain);
    return res.send({ data, message: "Domain availability checked successfully", success: true });
  } catch (error) {
    const { status, message } = classifyDfyError(error);
    return res.status(status).send({ error: message, success: false });
  }
}

export async function placeOrderOfDFYInfraSetup(req, res) {
  return DFYInfraSetupServices.placeOrderOfDFYInfraSetupService(req, res);
}

export async function getOrders(req, res) {
  return DFYInfraSetupServices.getOrdersService(req, res);
}

export async function getOrderUsers(req, res) {
  return DFYInfraSetupServices.getOrderUsersService(req, res);
}

export async function updateOrderStatus(req, res) {
  return DFYInfraSetupServices.updateOrderStatusService(req, res);
}

export async function handleDfyOauthCallback(req, res) {
  try {
    const { code, state, reconnect } = req.query;
    if (!code || !state) {
      return res.status(400).json({ success: false, error: "Missing code or state parameter" });
    }

    let decoded;
    try {
      decoded = JSON.parse(Buffer.from(state, "base64").toString("utf-8"));
    } catch {
      return res.status(400).json({ success: false, error: "Invalid state parameter" });
    }

    const { orderId, domain, email, provider } = decoded;
    if (!orderId || !domain || !email || !provider) {
      return res.status(400).json({ success: false, error: "Incomplete state parameter" });
    }

    const order = await DFYInfraSetUp.findById(orderId).lean();
    if (!order) return res.status(404).json({ success: false, error: "Order not found" });

    const domainEntry = order.domains?.find((e) => e.domain === domain);
    if (!domainEntry) return res.status(404).json({ success: false, error: "Domain not found in order" });

    const contact = domainEntry.contactDetails?.find((c) => c.email === email);
    if (!contact) return res.status(404).json({ success: false, error: "Contact not found in domain" });

    const workspace = await WorkSpace.findById(order.workspace);
    const user = await User.findById(workspace?.createdBy);

    const dfyRedirectUri = INBOXKIT.dfyConsentOauthRedirectUrl;
    const connectAccount = provider === "microsoft" ? connectMicrosoftAccount : connectGoogleAccount;
    const account = await connectAccount(
      code,
      reconnect,
      provider === "microsoft" ? order.workspace : workspace,
      false,
      user,
      false,
      { redirectUri: dfyRedirectUri },
    );

    // Enable warmup on the newly connected account
    try {
      await createLabel(account);
    } catch (labelErr) {
      console.error(`[DFY OAuth] Failed to create warmup label for ${email}:`, labelErr?.message);
    }
    await updateAccount(account._id, {
      "warmup.status": WarmupStatus.Enabled,
      "warmup.warmupBounceCount": 0,
      "warmup.softBounceCount": 0,
      "warmup.warmupDisable": false,
    }, account.workspaceId);

    await updateContactFields({
      orderId, domain, email,
      fields: { consentRequestStatus: "completed" },
    });

    await markDfyMailboxSetupComplete({ orderId, domain, email });
    await recalculateAndPersistOrderStatus(orderId);

    return res.status(200).json({ success: true, message: "Consent completed successfully" });
  } catch (error) {
    const { status, message } = classifyDfyError(error);
    console.error(`DFY OAuth callback error [${status}]:`, error?.message || error);
    return res.status(status).json({ success: false, error: message });
  }
}

const WEBHOOK_HANDLERS = {
  "domain.status_changed": handleDomainStatusChange,
  "mailbox.status_changed": handleMailboxStatusChange,
  "client_id_request.status_changed": handleClientIdRequestStatusChange,
  "consent_request.status_changed": handleConsentRequestStatusChange,
};

export async function handleInboxKitWebhook(req, res) {
  try {
    const rawBody = verifyInboxKitWebhookSignature({
      headers: req.headers,
      rawBody: req.body,
      secret: process.env.INBOXKIT_API_KEY,
    });

    const { event, data } = parseInboxKitWebhookPayload(rawBody);
    const handler = WEBHOOK_HANDLERS[event];

    if (!handler) {
      return res.status(200).json({ success: true, message: "Unhandled event" });
    }

    const result = await handler(data);
    return res.status(200).json(result);
  } catch (error) {
    const { status, message } = classifyWebhookError(error);
    console.error(`InboxKit webhook error [${status}]:`, error?.message || "Unknown error");
    return res.status(status).json({ success: false, error: message });
  }
}
