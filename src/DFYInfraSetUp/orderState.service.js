import DFYInfraSetUp from "./models/DFYInfraSetup.model.js";
import { DOMAIN_TO_ORDER_STATUS_MAP } from "../inboxKit/config.js";

function buildSetFields(fields, prefix) {
  return Object.fromEntries(
    Object.entries(fields)
      .filter(([, value]) => value !== undefined)
      .map(([key, value]) => [`${prefix}.${key}`, value])
  );
}

export async function updateDomainFields({ orderId, domain, fields, extraMatch = {} }) {
  const $set = buildSetFields(fields, "domains.$");

  if (Object.keys($set).length === 0) {
    return { matchedCount: 0, modifiedCount: 0 };
  }

  return DFYInfraSetUp.updateOne(
    {
      _id: orderId,
      domains: { $elemMatch: { domain, ...extraMatch } },
    },
    { $set }
  );
}

export async function updateContactFields({
  orderId,
  domain,
  email,
  fields = {},
  pushLog,
  contactExtraMatch = {},
}) {
  const $set = buildSetFields(fields, "domains.$[domain].contactDetails.$[contact]");

  const update = {};
  if (Object.keys($set).length > 0) update.$set = $set;
  if (pushLog) {
    update.$push = {
      "domains.$[domain].contactDetails.$[contact].logs": pushLog,
    };
  }

  if (Object.keys(update).length === 0) {
    return { matchedCount: 0, modifiedCount: 0 };
  }

  const contactFilter = { "contact.email": email };
  for (const [key, value] of Object.entries(contactExtraMatch)) {
    contactFilter[`contact.${key}`] = value;
  }

  return DFYInfraSetUp.updateOne(
    { _id: orderId },
    update,
    { arrayFilters: [{ "domain.domain": domain }, contactFilter] }
  );
}

const WARMUP_DAYS = 21;

export async function markDfyMailboxSetupComplete({ orderId, domain, email }) {
  const startDate = new Date();
  const endDate = new Date(startDate);
  endDate.setDate(endDate.getDate() + WARMUP_DAYS);

  await updateContactFields({
    orderId,
    domain,
    email,
    fields: {
      status: "setup_complete",
      startDate,
      endDate,
      warmupDate: { startDate, endDate },
      warmupCompletionDate: endDate,
    },
    pushLog: {
      action: "setup_complete",
      createdAt: new Date(),
      message: "action is changed from purchased to setup_complete",
    },
  });
}

// When contacts have mixed statuses, first match in this list wins.
const CONTACT_STATUS_PRIORITY = [
  "failed", "need_to_cancel", "cancelled",
  "pending", "new_order",
  "purchased", "setup_complete", "ready",
];

export function computeOrderStatus(order) {
  if (!order?.domains?.length) return order?.status;

  const contactStatuses = order.domains.flatMap((entry) =>
    (entry.contactDetails || []).map((c) => c?.status).filter(Boolean)
  );

  if (contactStatuses.length > 0) {
    const uniqueStatuses = new Set(contactStatuses);
    if (uniqueStatuses.size === 1) return contactStatuses[0];

    for (const status of CONTACT_STATUS_PRIORITY) {
      if (uniqueStatuses.has(status)) return status;
    }
  }

  const mappedStatuses = order.domains.map((entry) => DOMAIN_TO_ORDER_STATUS_MAP[entry.status]);
  const firstMappedStatus = mappedStatuses[0];

  if (
    firstMappedStatus &&
    firstMappedStatus !== "purchased" &&
    mappedStatuses.every((s) => s === firstMappedStatus)
  ) {
    return firstMappedStatus;
  }

  if (order.domains.every((entry) => entry.status === "active")) return "purchased";

  return order.status;
}

const ORDER_NO_REGRESS = { new_order: "pending", purchased: "new_order" };

export async function recalculateAndPersistOrderStatus(orderId) {
  const order = await DFYInfraSetUp.findById(orderId).lean();
  if (!order) return null;

  const nextStatus = computeOrderStatus(order);
  if (!nextStatus || nextStatus === order.status) return nextStatus;
  if (ORDER_NO_REGRESS[order.status] === nextStatus) return order.status;

  await DFYInfraSetUp.updateOne(
    { _id: orderId, status: order.status },
    { $set: { status: nextStatus } }
  );

  return nextStatus;
}
