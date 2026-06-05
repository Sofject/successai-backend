import http from "https";
import mongoose, { isValidObjectId } from "mongoose";
import DFYInfraSetup from "./models/DFYInfraSetup.model.js";
import User from "../user/models/user.model.js";
import logger from "../common/utils/logger.js";
import { updateDfyMailboxLimits } from "../billing/billing.service.js";
import { parseOpsQuery } from "../common/utils/parseOpsQuery.js";
import { DFY_OPS_CONFIG } from "./config.js";
const keywords =
  "dev,bussiness,team,office,pro,work,app,site,online,web,net,store,shop,tech,digital,cloud,host,server,email,mail,inbox";
async function getDomainStatus(domain) {
  return new Promise((resolve, reject) => {
    const options = {
      method: "GET",
      hostname: "domainr.p.rapidapi.com",
      port: null,
      path: `/v2/status?domain=${domain}&keywords=${keywords}`,
      headers: {
        "x-rapidapi-key": process.env.RAPID_API_KEY,
        "x-rapidapi-host": "domainr.p.rapidapi.com",
      },
    };

    const req = http.request(options, (res) => {
      const chunks = [];
      res.on("data", (chunk) => {
        chunks.push(chunk);
      });
      res.on("end", () => {
        const body = Buffer.concat(chunks);
        try {
          const responseBody = JSON.parse(body.toString());
          resolve(responseBody.status[0].summary == "inactive" ? true : false);
        } catch (error) {
          reject(error);
        }
      });
    });

    req.on("error", (e) => {
      reject(e);
    });

    req.end();
  });
}

export async function searchDomainServices(req) {
  try {
    const currentUser = req.user;
    const isWhiteLabelUser = currentUser?.isWhiteLabelUser;
    const API_KEY = isWhiteLabelUser? currentUser?.domainrRapidApiKey : process.env.RAPID_API_KEY;
    let domain = req.params.domain.replace(/\s/g, "");
    const options = {
      method: "GET",
      hostname: "domainr.p.rapidapi.com",
      port: null,
      path: `/v2/search?query=${domain}&registrar=dnsimple.com&location=de`,
      headers: {
        "x-rapidapi-key": API_KEY,
        "x-rapidapi-host": "domainr.p.rapidapi.com",
      },
    };

    const newRequest = new Promise((resolve, reject) => {
      const req = http.request(options, (apiRes) => {
        const chunks = [];
        apiRes.on("data", (chunk) => {
          chunks.push(chunk);
        });
        apiRes.on("end", () => {
          const body = Buffer.concat(chunks);
          try {
            const responseBody = JSON.parse(body.toString());
            resolve(responseBody);
          } catch (error) {
            reject(error);
          }
        });
      });

      req.on("error", (e) => {
        reject(e);
      });

      req.end();
    });

    const responseBody = await newRequest;
    const domainStatusPromises = responseBody.results.map((result) =>
      getDomainStatus(result.domain)
    );
    const domainStatuses = await Promise.all(domainStatusPromises);

    const combinedResults = responseBody.results.map((result, index) => ({
      ...result,
      isAvailable: domainStatuses[index],
    }));

    const availableDomains = combinedResults.filter(
      (d) => d.isAvailable == true
    );

    return availableDomains;
  } catch (error) {
    console.error(`Error: ${error.message}`);
    throw new Error(error.message);
  }
}

export const placeOrderOfDFYInfraSetupService = async (req, res) => {
  try {
    const { type, domains, user, workspace, forwardDomain } = req.body;
    const newDFYInfraSetup = new DFYInfraSetup({
      domains,
      user,
      workspace,
      forwardDomain,
    });
    await newDFYInfraSetup.save();
    return res.status(200).json({ message: "DFYInfraSetup created successfully", status: true });
  } catch (error) {
    return res.status(500).json({ error: error.message });
  }
};

export const getOrderUsersService = async (req, res) => {
  try {
    const { limit = 10, page, query, status, sortBy } = req.query;
    let skip = 0;
    let currentPage = 1;
    if (page) {
      currentPage = parseInt(page);
    }
    if (limit && page !== undefined) {
      skip = parseInt(limit) * (parseInt(page) - 1);
    }
    if (limit && page === undefined) {
      skip = parseInt(limit) * 0;
      currentPage = 1;
    }
    let totalUsers = await DFYInfraSetup.distinct('user')
    let orderDateMap = {}
    for (let user of totalUsers) {
      const data = await DFYInfraSetup.find({ user }).sort({ createdAt: -1 }).limit(1);
      const userInfo = await User.findOne({ email: user });

      orderDateMap[user] = {
        startDate: data[0].startDate,
        userId: userInfo?._id,
      }
    }

    let uniqueUsers;
    if (query) {
      totalUsers = totalUsers.filter((user) => user.includes(query));
    }
    if (sortBy) {
      totalUsers = totalUsers.sort((a, b) => {
        const dateA = new Date(orderDateMap[a]?.startDate || 0);
        const dateB = new Date(orderDateMap[b]?.startDate || 0);
        return dateB - dateA; // Descending order
      });
    }
    uniqueUsers = totalUsers.slice(skip, skip + parseInt(limit));

    const userOrderStatusPromises = await Promise.all(uniqueUsers.map(async (user) => {
      const orders = await DFYInfraSetup.find({ user }).select("status").lean();
      const statuses = orders.map((order) => order?.status).filter(Boolean);

      if (!statuses.length) {
        return "pending";
      }

      const uniqueStatuses = new Set(statuses);
      if (uniqueStatuses.size === 1) {
        return statuses[0];
      }

      const priority = [
        "new_order",
        "purchased",
        "need_to_cancel",
        "pending",
        "accepted",
        "setup_complete",
        "ready",
        "cancelled",
      ];

      return priority.find((s) => uniqueStatuses.has(s)) || statuses[0];
    }));

    uniqueUsers = uniqueUsers.map((user, index) => {
      return {
        user,
        status: userOrderStatusPromises[index],
        createdAt: orderDateMap[user].startDate,
        userId: orderDateMap[user].userId,
        lastCompletedDate: orderDateMap[user].lastCompletedDate
      };
    });

    if (status) {
      uniqueUsers = uniqueUsers.filter((user) => user.status === status);
    }

    if (totalUsers) {
      return res.status(200).json({ data: uniqueUsers, status: true, total: totalUsers.length, page: currentPage });
    }

  } catch (error) {
    return res.status(500).json({ error: error.message });
  }
};

const sortLogsByCreatedAtDesc = (logs = []) =>
  [...(Array.isArray(logs) ? logs : [])].sort(
    (a, b) => new Date(b?.createdAt || 0) - new Date(a?.createdAt || 0)
  );

const sortOrderLogsByCreatedAtDesc = (order) => {
  if (!order || typeof order !== "object") return order;

  const nextOrder = order.toObject ? order.toObject() : { ...order };

  if (Array.isArray(nextOrder.domains)) {
    nextOrder.domains = nextOrder.domains.map((domain) => ({
      ...domain,
      contactDetails: Array.isArray(domain?.contactDetails)
        ? domain.contactDetails.map((contact) => ({
          ...contact,
          logs: sortLogsByCreatedAtDesc(contact?.logs),
        }))
        : domain?.contactDetails,
    }));
  }

  if (Array.isArray(nextOrder.contactDetails)) {
    nextOrder.contactDetails = nextOrder.contactDetails.map((contact) => ({
      ...contact,
      logs: sortLogsByCreatedAtDesc(contact?.logs),
    }));
  }

  return nextOrder;
};

export const getOrdersService = async (req, res) => {
  try {
    const { ops = [], page = 1, limit = 10, csv } = req.query;

    const workspaceFilter = req.workspace?._id ? { workspace: req.workspace._id } : {};
    const { match, sort } = parseOpsQuery(ops, DFY_OPS_CONFIG);

    const sortOption = sort || { createdAt: -1 };
    const hasMatch = Object.keys(match).length > 0;

    const dataQuery = DFYInfraSetup
      .find({ ...workspaceFilter, ...(hasMatch ? match : {}) })
      .sort(sortOption)
      .lean();

    if (!csv && page !== 'all') {
      const skip = parseInt(limit) * (parseInt(page) - 1);
      dataQuery.skip(skip).limit(Number(limit));
    }

    const combinedFilter = { ...workspaceFilter, ...(hasMatch ? match : {}) };

    const [data, totalResult] = await Promise.all([
      dataQuery,
      DFYInfraSetup.aggregate([
        ...(Object.keys(combinedFilter).length ? [{ $match: combinedFilter }] : []),
        { $project: { domainCount: { $size: { $ifNull: ['$domains', []] } } } },
        { $group: { _id: null, total: { $sum: '$domainCount' } } },
      ]),
    ]);

    const total = totalResult?.[0]?.total ?? 0;

    return res.status(200).json({
      data: data.map(sortOrderLogsByCreatedAtDesc),
      status: true,
      total,
    });
  } catch (error) {
    return res.status(500).json({ error: error.message });
  }
};


export const updateOrderStatusService = async (req, res) => {
  try {
    const { orderId } = req.params;
    const { email, status, updatedStatus, orders, msg } = req.body;

    const rawStatus = (updatedStatus ?? status)?.trim()?.toLowerCase();
    const isCompletedStatus = rawStatus === "completed";
    const normalizedStatus = isCompletedStatus ? "ready" : rawStatus;

    if (!normalizedStatus) {
      return res.status(400).json({
        message: "updatedStatus is required",
        status: false,
      });
    }

    const updateContactsInArray = (contacts, matcher, newStatus, logMessage) => {
      if (!Array.isArray(contacts)) return false;

      let updated = false;

      for (const contact of contacts) {
        if (matcher(contact)) {
          applyContactStatusUpdate(contact, newStatus, logMessage);
          updated = true;
        }
      }

      return updated;
    };

    const updateOrderContacts = (orderDoc, matcher, newStatus, logMessage) => {
      let updated = false;

      if (Array.isArray(orderDoc.domains)) {
        for (const domain of orderDoc.domains) {
          if (updateContactsInArray(domain?.contactDetails, matcher, newStatus, logMessage)) {
            if (normalizedStatus === "purchased" && !domain.purchaseDate) {
              domain.purchaseDate = new Date();
            }
            updated = true;
          }
        }

        if (updated) {
          orderDoc.markModified("domains");
        }
      }

      const rootContacts = orderDoc.get("contactDetails");
      if (updateContactsInArray(rootContacts, matcher, newStatus, logMessage)) {
        updated = true;
        orderDoc.markModified("contactDetails");
      }

      if (updated && isCompletedStatus) {
        orderDoc.lastCompletedDate = new Date();
      }

      return updated;
    };

    const finalizeOrder = async (orderDoc, forcedOrderStatus = null) => {
      const previousStatus = orderDoc.status;
      updateOrderLevelStatus(orderDoc);
      if (forcedOrderStatus) {
        orderDoc.status = forcedOrderStatus;
      }
      await orderDoc.save();

      if (orderDoc.workspace && previousStatus !== orderDoc.status) {
        const mailboxCount = (orderDoc.domains || []).reduce(
          (total, domain) => total + (domain?.contactDetails?.length || 0), 0
        );

        if (orderDoc.status === "setup_complete" && previousStatus !== "setup_complete") {
          await updateDfyMailboxLimits(orderDoc.workspace, mailboxCount);
        } else if (previousStatus === "setup_complete" && orderDoc.status !== "setup_complete") {
          await updateDfyMailboxLimits(orderDoc.workspace, -mailboxCount);
        }
      }
    };

    if (Array.isArray(orders) && orders.length > 0) {
      const orderEmails = orders.map(o => o.email).filter(Boolean);
      const orderIds = orders
        .map(o => o._id)
        .filter(Boolean)
        .map(id => new mongoose.Types.ObjectId(id));

      const affectedOrders = await DFYInfraSetup.find({
        $or: [
          { "domains.contactDetails._id": { $in: orderIds } },
          { "contactDetails._id": { $in: orderIds } },
          { "domains.contactDetails.email": { $in: orderEmails } },
          { "contactDetails.email": { $in: orderEmails } },
        ],
      });

      let affectedCount = 0;

      for (const orderDoc of affectedOrders) {
        const updated = updateOrderContacts(
          orderDoc,
          (contact) =>
            (contact?._id && orderIds.some(id => id.equals(contact._id))) ||
            (contact?.email && orderEmails.includes(contact.email)),
          normalizedStatus,
          msg
        );

        if (updated) {
          await finalizeOrder(orderDoc, normalizedStatus);
          affectedCount++;
        }
      }

      return res.status(200).json({
        status: true,
        mode: "bulk",
        affectedOrders: affectedCount,
      });
    }

    let order = null;

    if (isValidObjectId(orderId)) {
      order = await DFYInfraSetup.findById(orderId);
    }

    if (!order) {
      if (email) {
        order = await DFYInfraSetup.findOne({
          $or: [
            {
              subscriptionId: orderId,
              "contactDetails.email": email,
            },
            {
              subscriptionId: orderId,
              "domains.contactDetails.email": email,
            },
          ],
        });
      } else {
        order = await DFYInfraSetup.findOne({ subscriptionId: orderId });
      }
    }

    if (!order) {
      return res.status(404).json({
        message: "Order not found",
        status: false,
      });
    }

    const updated = updateOrderContacts(
      order,
      (contact) => (email ? contact?.email === email : true),
      normalizedStatus,
      msg
    );

    if (!updated) {
      return res.status(404).json({
        message: email ? "Contact not found" : "No contacts found in order",
        status: false,
      });
    }

    await finalizeOrder(order);

    return res.status(200).json({
      message: "Order updated successfully",
      status: true,
    });
  } catch (error) {
    console.error("updateOrderStatus error:", error?.message || error);
    if (!res.headersSent) {
      return res.status(error.status || 500).json({
        message: error.message || "Internal server error",
        status: false,
      });
    }
  }
};

export async function updateDueWarmupContactsToReady() {

  const now = new Date();
  const schedulerLogMessage = "action is changed from setup_complete to ready";
  let updatedOrders = 0;
  let updatedContacts = 0;

  const orders = await DFYInfraSetup.find({
    $or: [
      {
        "domains.contactDetails": {
          $elemMatch: {
            status: "setup_complete",
            $or: [
              { endDate: { $lte: now } },
              { "warmupDate.endDate": { $lte: now } },
              { warmupCompletionDate: { $lte: now } },
            ],
          },
        },
      },
      {
        contactDetails: {
          $elemMatch: {
            status: "setup_complete",
            $or: [
              { endDate: { $lte: now } },
              { "warmupDate.endDate": { $lte: now } },
              { warmupCompletionDate: { $lte: now } },
            ],
          },
        },
      },
    ],
  });
  for (const order of orders) {
    let orderUpdated = false;

    if (Array.isArray(order.domains)) {
      order.domains.forEach((domain) => {
        domain?.contactDetails?.forEach((contact) => {
          if (
            contact?.status === "setup_complete" &&
            ((contact?.endDate && contact.endDate <= now) ||
              (contact?.warmupDate?.endDate && contact.warmupDate.endDate <= now) ||
              (contact?.warmupCompletionDate && contact.warmupCompletionDate <= now))
          ) {
            applyContactStatusUpdate(contact, "ready", schedulerLogMessage);
            updatedContacts += 1;
            orderUpdated = true;
          }
        });
      });
      if (orderUpdated) {
        order.markModified("domains");
      }
    }

    const rootContacts = order.get("contactDetails");
    if (Array.isArray(rootContacts)) {
      rootContacts.forEach((contact) => {
        if (
          contact?.status === "setup_complete" &&
          ((contact?.endDate && contact.endDate <= now) ||
            (contact?.warmupDate?.endDate && contact.warmupDate.endDate <= now) ||
            (contact?.warmupCompletionDate && contact.warmupCompletionDate <= now))
        ) {
          applyContactStatusUpdate(contact, "ready", schedulerLogMessage);
          updatedContacts += 1;
          orderUpdated = true;
        }
      });

      if (orderUpdated) {
        order.markModified("contactDetails");
      }
    }

    if (!orderUpdated) continue;

    updateOrderLevelStatus(order);
    await order.save();
    updatedOrders += 1;
  }

  logger.log(
    `DFY warmup readiness cron completed. Updated ${updatedContacts} contact(s) across ${updatedOrders} order(s).`
  );

  return {
    updatedOrders,
    updatedContacts,
  };
}

function applyContactStatusUpdate(contact, status, message) {
  const previousStatus = contact?.status || "unknown";
  if (status === "setup_complete") {
    const warmupStartDate = new Date();
    const warmupEndDate = new Date(warmupStartDate);
    warmupEndDate.setDate(warmupEndDate.getDate() + 21);

    contact.startDate = warmupStartDate;
    contact.endDate = warmupEndDate;
    contact.warmupDate = {
      startDate: warmupStartDate,
      endDate: warmupEndDate,
    };
  }

  contact.status = status;
  appendContactLog(contact, previousStatus, status, message);
}

function appendContactLog(contact, previousStatus, nextStatus, message) {
  if (!Array.isArray(contact.logs)) {
    contact.logs = [];
  }

  contact.logs.push({
    action: `${nextStatus}`,
    createdAt: new Date(),
    message: message?.trim() || `action is changed from ${previousStatus} to ${nextStatus}`,
  });
}

const STATUS_PRIORITY = [
  'failed', 'need_to_cancel', 'past_due_cancel', 'cancelled',
  'pending', 'new_order', 'purchased', 'setup_complete', 'ready', 'completed',
];

const STATUS_NORMALIZE = { past_due_cancel: 'need_to_cancel', completed: 'ready' };
const NO_REGRESS = { new_order: 'pending', purchased: 'new_order' };

function updateOrderLevelStatus(order) {
  const allStatuses = [];

  for (const domain of order.domains || []) {
    for (const contact of domain?.contactDetails || []) {
      if (contact?.status) allStatuses.push(contact.status);
    }
  }

  const rootContacts = order.get?.('contactDetails');
  if (Array.isArray(rootContacts)) {
    for (const contact of rootContacts) {
      if (contact?.status) allStatuses.push(contact.status);
    }
  }

  if (allStatuses.length === 0) return;

  const previousStatus = order.status;
  const uniqueStatuses = new Set(allStatuses);

  if (uniqueStatuses.size === 1) {
    order.status = STATUS_NORMALIZE[allStatuses[0]] || allStatuses[0];
  } else {
    for (const s of STATUS_PRIORITY) {
      if (uniqueStatuses.has(s)) {
        order.status = STATUS_NORMALIZE[s] || s;
        break;
      }
    }
  }

  if (NO_REGRESS[previousStatus] === order.status) {
    order.status = previousStatus;
  }
}
