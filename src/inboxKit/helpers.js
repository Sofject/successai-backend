import InboxkitServices from "./inboxKit.services.js";
import DFYInfraSetUp from "../DFYInfraSetUp/models/DFYInfraSetup.model.js";
import { INBOXKIT, CONTACT_STATUS_RANK, MAILBOX_STATUS_MAP } from "./config.js";
import {
  recalculateAndPersistOrderStatus,
  updateContactFields,
  updateDomainFields,
} from "../DFYInfraSetUp/orderState.service.js";

export async function validateAndResolveDomains(orderDomains) {
  const entries = orderDomains.map((domainEntry) => ({
    domainEntry,
    currentDomain: domainEntry.domain,
    extras: [...(domainEntry.extraDomains || [])],
    resolved: false,
  }));

  while (true) {
    const pending = entries.filter((e) => !e.resolved);
    if (pending.length === 0) break;

    const results = await Promise.all(
      pending.map((e) => InboxkitServices.checkAvailability(e.currentDomain))
    );

    let hasNextRound = false;
    for (let i = 0; i < pending.length; i++) {
      if (results[i]?.available) {
        pending[i].resolved = true;
      } else if (pending[i].extras.length > 0) {
        pending[i].currentDomain = pending[i].extras.shift();
        hasNextRound = true;
      } else {
        throw new Error(
          `Domain "${pending[i].domainEntry.domain}" and all its alternates are unavailable`
        );
      }
    }

    if (!hasNextRound) break;
  }

  return entries.map((e) => {
    const originalDomain = e.domainEntry.domain;
    const resolvedDomain = e.currentDomain;
    const updated = { ...e.domainEntry, domain: resolvedDomain };

    if (resolvedDomain !== originalDomain && Array.isArray(updated.contactDetails)) {
      updated.contactDetails = updated.contactDetails.map((contact) => {
        if (!contact.email) return contact;
        const [username] = contact.email.split("@");
        return { ...contact, email: `${username}@${resolvedDomain}` };
      });
    }

    return updated;
  });
}

export async function handleDomainStatusChange(data) {
  const domainData = data.domain ?? data;
  const { name: rawName, tld, status: newStatus, uid: domainId } = domainData;
  // InboxKit may send name without TLD (name:"example", tld:"com") or full (name:"example.com")
  const domain = tld && rawName && !rawName.includes(".") ? `${rawName}.${tld}` : rawName;

  const order = await DFYInfraSetUp.findOne({ "domains.domain": domain }).lean();
  if (!order) return { success: true, message: "Order not found" };

  const domainEntry = order.domains?.find((entry) => entry.domain === domain);
  if (!domainEntry) return { success: true, message: "Domain not found in order" };

  const fields = {
    status: newStatus,
    inboxKitDomainId: domainId,
    purchaseDate: newStatus === "active" ? new Date() : undefined,
  };

  await updateDomainFields({
    orderId: order._id,
    domain,
    fields,
  });

  if (newStatus === "active") {
    await fetchAndSaveMailboxObjIds({ orderId: order._id, domain });
  }

  await recalculateAndPersistOrderStatus(order._id);
  return { success: true };
}

export async function handleMailboxStatusChange(data) {
  const mailboxData = data.mailbox ?? data;
  const { email, status: newStatus, uid: mailboxId, is_admin: isAdmin } = mailboxData;
  const mappedStatus = MAILBOX_STATUS_MAP[newStatus];
  if (!mappedStatus) return { success: true, message: "Unhandled mailbox status" };

  const order = await DFYInfraSetUp.findOne({ "domains.contactDetails.email": email }).lean();
  if (!order) return { success: true, message: "Order not found" };

  const domainEntry = order.domains?.find((d) =>
    d.contactDetails?.some((c) => c.email === email)
  );
  if (!domainEntry) return { success: true, message: "Mailbox not found in order" };

  const contact = domainEntry.contactDetails.find((c) => c.email === email);
  const currentRank = CONTACT_STATUS_RANK[contact.status];
  const newRank = CONTACT_STATUS_RANK[mappedStatus];
  if (currentRank !== undefined && newRank !== undefined && newRank <= currentRank) {
    return { success: true, message: "Status not advanced" };
  }

  await updateContactFields({
    orderId: order._id,
    domain: domainEntry.domain,
    email,
    fields: { status: mappedStatus, ...(mailboxId && { inboxKitMailboxId: mailboxId }) },
    pushLog: {
      action: `inboxkit:${newStatus}`,
      message: data.change_details?.reason || "",
    },
  });
  await recalculateAndPersistOrderStatus(order._id);

  if (mappedStatus === "purchased") {
    await onMailboxPurchased({ order, domainEntry, email, isAdmin });
  }

  return { success: true };
}

async function onMailboxPurchased({ order, domainEntry, email, isAdmin }) {
  const freshOrder = await DFYInfraSetUp.findById(order._id).lean();
  const freshDomain = freshOrder?.domains?.find((d) => d.domain === domainEntry.domain);
  if (!freshDomain) return;

  const isMicrosoft = domainEntry.provider === "microsoft";

  // Microsoft: no client ID request needed — send consent directly
  if (isMicrosoft) {
    try {
      await initiateConsentForContact({ orderId: order._id, domain: domainEntry.domain, email, domainEntry: freshDomain });
    } catch (err) {
      console.error(`Consent initiation failed for ${email}:`, err?.message || err);
    }
    return;
  }

  // Google: initiate client ID request only when admin mailbox is activated
  if (!freshDomain.clientIdRequestId && isAdmin) {
    try {
      const result = await InboxkitServices.initiateClientIdRequest(
        domainEntry.domain, domainEntry.provider, order._id.toString()
      );
      if (result?.data?.uid) {
        await updateDomainFields({
          orderId: order._id,
          domain: domainEntry.domain,
          extraMatch: { clientIdRequestId: { $in: [null, undefined] } },
          fields: {
            clientIdRequestId: result.data.uid,
            clientIdRequestStatus: result.data.status || "queued",
            clientIdResolvedValue: result.data.client_id || null,
          },
        });
      }
    } catch (err) {
      console.error(`Client ID request failed for domain ${domainEntry.domain}:`, err?.message || err);
    }
  }

  // If client ID already resolved, send consent immediately
  if (freshDomain.clientIdRequestStatus === "completed") {
    try {
      await initiateConsentForContact({ orderId: order._id, domain: domainEntry.domain, email, domainEntry: freshDomain });
    } catch (err) {
      console.error(`Consent initiation failed for ${email}:`, err?.message || err);
    }
  }
}

async function fetchAndSaveMailboxObjIds({ orderId, domain }) {
  try {
    const result = await InboxkitServices.listMailboxes(domain);
    const mailboxes = result?.mailboxes || [];
    if (mailboxes.length === 0) return;

    const bulkOps = mailboxes.map((mb) => ({
      updateOne: {
        filter: { _id: orderId, "domains.domain": domain },
        update: {
          $set: {
            "domains.$[domain].contactDetails.$[contact].inboxKitMailboxObjId": mb._id,
            ...(mb.uid && { "domains.$[domain].contactDetails.$[contact].inboxKitMailboxId": mb.uid }),
          },
        },
        arrayFilters: [
          { "domain.domain": domain },
          { "contact.email": `${mb.username}@${mb.domain_name}` },
        ],
      },
    }));

    await DFYInfraSetUp.bulkWrite(bulkOps);
  } catch (err) {
    console.error(`Failed to fetch mailbox list for domain ${domain}:`, err?.message || err);
  }
}

async function ensureMailboxObjId({ orderId, domain, email }) {
  await fetchAndSaveMailboxObjIds({ orderId, domain });

  const refreshed = await DFYInfraSetUp.findById(orderId).lean();
  return refreshed?.domains
    ?.find((d) => d.domain === domain)
    ?.contactDetails?.find((c) => c.email === email)
    ?.inboxKitMailboxObjId || null;
}

async function initiateConsentForContact({ orderId, domain, email, domainEntry }) {
  const isMicrosoft = domainEntry.provider === "microsoft";
  const clientId = isMicrosoft
    ? INBOXKIT.microsoftClientId
    : (domainEntry.clientIdResolvedValue || domainEntry.clientIdResolvedFromStatus);

  // Use domainEntry to check contact state — caller should pass fresh data
  const contact = domainEntry.contactDetails?.find((c) => c.email === email);
  
  if (!contact) return;

  const mailboxObjId = contact.inboxKitMailboxObjId || await ensureMailboxObjId({ orderId, domain, email });
  if (!mailboxObjId) {
    console.error(`Cannot initiate consent for ${email}: mailbox _id not available`);
    return;
  }

  const response = await InboxkitServices.initiateConsentRequest({
    email,
    provider: domainEntry.provider,
    clientId,
    orderId: orderId.toString(),
    domain,
  });

  if (!response?.data?.uid) {
    throw new Error(`InboxKit did not return a consent request uid for mailbox ${email}`);
  }

  await updateContactFields({
    orderId,
    domain,
    email,
    fields: {
      consentRequestId: response.data.uid,
      consentRequestStatus: response.data.status || "queued",
    }
  });
}

async function initiateConsentForPurchasedContacts({ order, domainEntry }) {
  for (const contact of domainEntry.contactDetails || []) {
    if (!contact?.email || contact.consentRequestId || contact.status !== "purchased") continue;
    await initiateConsentForContact({
      orderId: order._id,
      domain: domainEntry.domain,
      email: contact.email,
      domainEntry,
    });
  }
}

export async function handleClientIdRequestStatusChange(data) {
  const requestData = data.client_id_request ?? data;
  const { uid, status: newStatus, domain_name: domainName, client_id: resolvedClientId } = requestData;

  if (!uid) return { success: true, message: "Missing client ID request uid" };

  const order = await DFYInfraSetUp.findOne({ "domains.clientIdRequestId": uid }).lean();
  if (!order) return { success: true, message: "Order not found" };

  const domainEntry = order.domains?.find((d) => d.clientIdRequestId === uid);
  if (!domainEntry) return { success: true, message: "Domain not found in order" };

  // Webhook may not include client_id — fetch from API if completed and missing
  let finalClientId = resolvedClientId;
  if (newStatus === "completed" && !finalClientId) {
    try {
      const statusResult = await InboxkitServices.getClientIdRequestStatus(uid);
      finalClientId = statusResult?.data?.client_id;
    } catch (err) {
      console.error(`Failed to fetch client ID for request ${uid}:`, err?.message || err);
    }
  }

  await updateDomainFields({
    orderId: order._id,
    domain: domainEntry.domain,
    extraMatch: { clientIdRequestId: uid },
    fields: {
      clientIdRequestStatus: newStatus,
      clientIdResolvedFromStatus: finalClientId || undefined,
    },
  });

  if (newStatus === "completed") {
    const refreshed = await DFYInfraSetUp.findById(order._id).lean();
    const refreshedDomain = refreshed?.domains?.find((d) => d.clientIdRequestId === uid);
    if (refreshedDomain) {
      await initiateConsentForPurchasedContacts({ order: refreshed, domainEntry: refreshedDomain });
    }
  }

  await recalculateAndPersistOrderStatus(order._id);
  return { success: true };
}

const CONSENT_RETRY_STATUSES = ["failed", "errored"];
const CONSENT_SKIP_STATUSES = ["completed"];
const RETRY_ELIGIBLE_STATUSES = ["purchased", "setup_complete", "ready"];

export async function handleConsentRequestStatusChange(data) {
  const consentData = data.consent_request ?? data;
  const { uid, status: newStatus } = consentData;

  if (!uid) return { success: true, message: "Missing consent request data" };

  if (CONSENT_SKIP_STATUSES.includes(newStatus)) {
    return { success: true, message: "Consent completion is handled via OAuth callback" };
  }

  const mailboxObjId = data.metadata?.mailbox_id;
  const matchConditions = [{ "domains.contactDetails.consentRequestId": uid }];
  if (mailboxObjId) matchConditions.push({ "domains.contactDetails.inboxKitMailboxObjId": mailboxObjId });

  const order = await DFYInfraSetUp.findOne({ $or: matchConditions }).lean();
  if (!order) return { success: true, message: "Order not found" };

  const { contact, domainEntry } = findContactInOrder(order, uid, mailboxObjId);
  if (!contact) return { success: true, message: "Consent request not found in order" };

  if (contact.consentRequestStatus === "completed") {
    return { success: true, message: "Consent request already completed" };
  }

  await updateContactFields({
    orderId: order._id,
    domain: domainEntry.domain,
    email: contact.email,
    fields: { consentRequestId: uid, consentRequestStatus: newStatus },
    pushLog: { action: `consent:${newStatus}`, message: data.change_details?.reason || "" },
  });

  if (CONSENT_RETRY_STATUSES.includes(newStatus) && RETRY_ELIGIBLE_STATUSES.includes(contact.status)) {
    try {
      await initiateConsentForContact({
        orderId: order._id,
        domain: domainEntry.domain,
        email: contact.email,
        domainEntry,
      });
    } catch (err) {
      console.error(`Consent retry failed for ${contact.email}:`, err?.message || err);
    }
  }

  return { success: true };
}

function findContactInOrder(order, uid, mailboxObjId) {
  for (const d of order.domains || []) {
    const c = d.contactDetails?.find((c) => c.consentRequestId === uid || c.inboxKitMailboxObjId === mailboxObjId);
    if (c) return { contact: c, domainEntry: d };
  }
  return { contact: null, domainEntry: null };
}
