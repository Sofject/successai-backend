import logger, { intercomLogger } from "../common/utils/logger.js";
import * as billingService from "./billing.service.js";
import HttpErrors from "http-errors";
import rollbar from "../common/utils/rollbar.js";
import User from "../user/models/user.model.js";
import Stripe from "stripe";
import { createIntercomAttribute, findUserFromIntercom } from "../intercom/intercom.service.js";
import Account from "../account/models/account.model.js";
import DFYInfraSetUp from "../DFYInfraSetUp/models/DFYInfraSetup.model.js";
import WorkspacePlan from "./models/workspace-plan.model.js";
import WorkSpace from "../workSpaces/models/workSpace.model.js";
import Plan from "../billing/models/plan.model.js";
import CustomPlan from "../whitelabel/custom-plans/model.js";
import PartnerPlans from "../whitelabel/partner-plans/model.js";
import { postMessage } from "../slack/slack.js";
import { Subject } from "../slack/slack.constant.js";
import  DefaultUsage from "./enum/default-usage.js";
import { getEarlyBirdPlanInfo } from "./enum/EarlyBird-usage.js";
import { getPlanInfo as getAppSumoPlanInfo } from "../appsumo/utils/getPlan.js";

const stripe = new Stripe(process.env.STRIPE_SECRET_KEY);

function buildUpgradeStatus(workspacePlan) {
  const pendingAttempts = (workspacePlan?.paymentMethodUpgradeAttempts || [])
    .filter((attempt) => attempt?.status === "pending");

  const createdAtValues = pendingAttempts
    .map((attempt) => attempt?.createdAt ? new Date(attempt.createdAt).getTime() : null)
    .filter((value) => Number.isFinite(value));

  const pendingPlanTypes = [...new Set(
    pendingAttempts.flatMap((attempt) => {
      if (Array.isArray(attempt?.planTypes) && attempt.planTypes.length > 0) {
        return attempt.planTypes;
      }

      const derivedTypes = [];
      if (
        attempt?.subscriptionId &&
        workspacePlan?.subscription?.leads?.id === attempt.subscriptionId
      ) {
        derivedTypes.push("leads");
      }
      if (
        attempt?.subscriptionId &&
        workspacePlan?.subscription?.sendingWarmup?.id === attempt.subscriptionId
      ) {
        derivedTypes.push("outreach");
      }
      return derivedTypes;
    })
  )];

  const pendingPlanLabels = pendingPlanTypes.map((type) =>
    type === "outreach"
      ? "Outreach"
      : type === "leads"
        ? "Leads"
        : type === "addons"
          ? "Add-ons"
          : type
  );

  return {
    isPending: pendingAttempts.length > 0,
    pendingCount: pendingAttempts.length,
    pendingSubscriptionIds: [...new Set(pendingAttempts.map((attempt) => attempt?.subscriptionId).filter(Boolean))],
    pendingPlanTypes,
    pendingPlanLabels,
    oldestPendingCreatedAt: createdAtValues.length > 0 ? new Date(Math.min(...createdAtValues)) : null,
  };
}

export async function getCurrentPlan(req, res) {
  const workspaceId = req?.workspace?._id;
  await billingService.reconcilePendingUpgradeAttempts(workspaceId);
  const userPlan = await billingService.getUserPlan({ workspace: workspaceId });
  if (!userPlan) throw new HttpErrors.NotFound("Plan not found");
  res.send({
    plan: userPlan,
    user: req.user,
    upgradeStatus: buildUpgradeStatus(userPlan),
  });
}

export async function getOutstandingInvoiceStatus(req, res) {
  const workspaceId = req?.workspace?._id;
  const scope = req?.query?.scope || "all";
  const result = await billingService.getOutstandingInvoiceStatus(workspaceId, scope);
  res.send(result);
}

export async function getUserDefaultPaymentMethod(req, res) {
  const workspaceId = req?.workspace?._id;
  const paymentMethods = await billingService.getUserPaymentMethod({
    user: req.user,
    workspace: workspaceId
  }); 
  
  if (!paymentMethods || paymentMethods.length == 0)
    throw new HttpErrors.NotFound("Payment method not found");
  res.send(paymentMethods);
}

export async function addPaymentMethod(req, res) {
  const workspaceId = req?.workspace?._id;
  if (!workspaceId) throw new HttpErrors.BadRequest("Workspace ID is required");

  const result = await billingService.createSetupIntent({
    workspace: workspaceId,
  });
  res.send(result);
}

export async function createStripPortalSession(req, res) {
  const workspaceId = req?.workspace?._id;
  const redirectUrl = await billingService.createStripeSession({
    user: req.user,
    workspace: workspaceId
  });
  if (!redirectUrl) throw new HttpErrors.NotFound("Something went wrong...");
  res.send({ url: redirectUrl });
}

export async function removePaymentMethod(req, res) {
  const { paymentMethodId } = req.body;
  const workspacePlan = await WorkspacePlan.findOne({ workspace: req?.workspace?._id }).lean();
  if (!workspacePlan?.stripeCustomerId) throw new HttpErrors.NotFound("Stripe customer not found");

  const paymentMethod = await stripe.paymentMethods.retrieve(paymentMethodId);
  if (paymentMethod.customer !== workspacePlan.stripeCustomerId) {
    throw new HttpErrors.Forbidden("Payment method does not belong to this workspace");
  }

  await stripe.paymentMethods.detach(paymentMethodId);
  res.send({ success: true, message: "Payment method removed" });
}

export async function setDefaultPaymentMethod(req, res) {
  const { paymentMethodId } = req.body;
  const workspacePlan = await WorkspacePlan.findOne({ workspace: req?.workspace?._id }).lean();
  if (!workspacePlan?.stripeCustomerId) throw new HttpErrors.NotFound("Stripe customer not found");

  await stripe.customers.update(workspacePlan.stripeCustomerId, {
    invoice_settings: { default_payment_method: paymentMethodId },
  });
  res.send({ success: true, message: "Default payment method updated" });
}

export async function getLeadsCredits(req, res) {
  const workspaceId = req?.workspace?._id;
  const planUsage = await billingService.findUserPlanUsage(workspaceId);
  const { leadsCredits, activeLeads, aiWriterCredits, monthlyEmails, dailyLeadLimit, bounceCredit, linkedinCredits, emailAccountsLimit, savedContacts, plans, customPlanId, partnerPlanId, dealPipeline, buyerIntendDataTopiscs, addons } = planUsage;
  let assignedCredits = null;

  const accountsCount = await Account.countDocuments({
    workspaceId,
    deleted: false,
  });

  if (req?.user?.isWhiteLabelUser) {
    if (req?.user?.isPartner) {
      if (partnerPlanId) {
        assignedCredits = await PartnerPlans.findById(partnerPlanId).lean();
      }
      else {
        assignedCredits = {
          activeLeads: 1000,
          monthlyEmails: 300,
          aiWriterCredits: 300,
          linkedinCredits: 0,
          leadsCredits: 50,
          dailyLeadLimit: 100000,
          emailAccountsLimit: 2,
          bounceCredit: 10,
          savedContacts: 20000,
          dealPipeline: 1,
          dataEnrichmentCredits: 100,
          buyerIntendDataTopiscs: 12
        }
      }
    } else {
      assignedCredits = await CustomPlan.findById(customPlanId, { activeLeads: 1, aiWriterCredits: 1, leadsCredits: 1, linkedinCredits: 1, dailyLeadLimit: 1, emailAccountsLimit: 1, bounceCredit: 1, savedContacts: 1, monthlyEmails: 1, dealPipeline: 1, buyerIntendDataTopiscs: 1, _id: 0 }).lean();
    }
  } else {
    // Stack LTD credits for Early Bird users
     if (req?.user?.isEarlyBirdAccessUser && !req?.user?.isEarlyBirdDealRefund) {
      const ltdCredits = getEarlyBirdPlanInfo(req.user.EarlyBirdPlan);
      if (ltdCredits) {
        if (!assignedCredits) assignedCredits = {};
        console.log("ltdCredits",ltdCredits)
        assignedCredits.activeLeads = (assignedCredits.activeLeads || 0) + (ltdCredits.activeLeads || 0);
        assignedCredits.monthlyEmails = (assignedCredits.monthlyEmails || 0) + (ltdCredits.EmailsPerMonth || 0);
        assignedCredits.aiWriterCredits = (assignedCredits.aiWriterCredits || 0) + (ltdCredits.AIContentPerMonth || 0);
        assignedCredits.leadsCredits = (assignedCredits.leadsCredits || 0) + (ltdCredits.leadsCreditsPerMonth || 0);
        assignedCredits.linkedinCredits = (assignedCredits.linkedinCredits || 0) + (ltdCredits.linkedinCredits || 0);
        assignedCredits.emailAccountsLimit = (assignedCredits.emailAccountsLimit || 0) + (ltdCredits.emailAccountsLimit || 0);
        assignedCredits.bounceCredit = (assignedCredits.bounceCredit || 0) + (ltdCredits.bounceCredit || 0);
      }
    }
    else if (req?.user?.appSumoCode && !req?.user?.isAppSumoRefund) {
      const ltdCredits = getAppSumoPlanInfo(req.user.assignedPlan);
      if (ltdCredits) {
        if (!assignedCredits) assignedCredits = {};
        assignedCredits.activeLeads = (assignedCredits.activeLeads || 0) + (ltdCredits.activeLeads || 0);
        assignedCredits.monthlyEmails = (assignedCredits.monthlyEmails || 0) + (ltdCredits.EmailsPerMonth || 0);
        assignedCredits.aiWriterCredits = (assignedCredits.aiWriterCredits || 0) + (ltdCredits.AIContentPerMonth || 0);
        assignedCredits.leadsCredits = (assignedCredits.leadsCredits || 0) + (ltdCredits.leadsCreditsPerMonth || 0);
        assignedCredits.linkedinCredits = (assignedCredits.linkedinCredits || 0) + (ltdCredits.linkedinCredits || 0);
        assignedCredits.emailAccountsLimit = (assignedCredits.emailAccountsLimit || 0) + (ltdCredits.emailAccountsLimit || 0);
        assignedCredits.dailyLeadLimit = (assignedCredits.dailyLeadLimit || 0) + (ltdCredits.dailyLeadLimit || 0);
        assignedCredits.bounceCredit = (assignedCredits.bounceCredit || 0) + (ltdCredits.bounceCredit || 0);
      }
    }
    else if (plans?.length > 0) {
      const planDetails = await Plan.find(
        { priceId: { $in: plans } },
        { features: 1, _id: 0 }
      ).lean();

      assignedCredits = planDetails.reduce((acc, plan) => {
        const features = plan?.features || {};

        for (const [key, value] of Object.entries(features)) {
          if (typeof value === 'number') {
            acc[key] = (acc[key] || 0) + value;
          } else if (acc[key] === undefined) {
            acc[key] = value;
          }
        }

        return acc;
      }, {});

      // Replace Infinity with 1000000
      assignedCredits = Object.fromEntries(
        Object.entries(assignedCredits).map(([key, value]) => [
          key,
          value === Infinity ? 1000000 : value,
        ])
      );

      // Normalize key: plan features use "bounceCredits" but planUsage uses "bounceCredit"
      if ('bounceCredits' in assignedCredits) {
        assignedCredits.bounceCredit = assignedCredits.bounceCredits;
        delete assignedCredits.bounceCredits;
      }
    }

    // Fallback for trial users or users without active plans and no LTD
    if (!assignedCredits) {
      assignedCredits = {
        activeLeads: DefaultUsage.activeLeads,
        monthlyEmails: DefaultUsage.monthlyEmails,
        aiWriterCredits: DefaultUsage.aiWriterCredits,
        leadsCredits: DefaultUsage.leadsCredits,
        bounceCredit: DefaultUsage.bounceCredits,
        dailyLeadLimit: DefaultUsage.dailyLeadLimit,
        linkedinCredits: DefaultUsage.linkedinCredits,
        savedContacts: DefaultUsage.savedContacts,
        emailAccountsLimit: DefaultUsage.emailAccountsLimit,
        dataEnrichmentCredits: DefaultUsage.dataEnrichmentCredits,
        dealPipeline: DefaultUsage.dealPipeline,
        buyerIntendDataTopiscs: DefaultUsage.buyerIntendDataTopiscs,
      };
    }
  }


  // Add addons to assignedCredits
  if (addons && addons.length > 0 && assignedCredits) {
    const now = new Date();

    const normalize = s => s?.toLowerCase().trim();

    addons.forEach(addon => {
      // Check if addon is not expired
      if (addon.active !== false && addon.isLocked !== true && addon.expiresAt && new Date(addon.expiresAt) > now) {
        const addonName = addon.name;
        const addonQuantity = addon.quantity || 0;

        // find matching key ignoring case
        const matchedKey = Object.keys(assignedCredits)
          .find(k => normalize(k) === normalize(addon.name));

        // Add addon quantity to existing credit or initialize if doesn't exist

        if (matchedKey) {
          if (assignedCredits.hasOwnProperty(addonName)) {
            assignedCredits[addonName] = (assignedCredits[addonName] || 0) + addonQuantity;
          } else {
            assignedCredits[addonName] = addonQuantity;
          }
        }
      }
    });
  }

  // Build availableCredits (remaining credits from planUsage)
  const availableCredits = {
    leadsCredits: leadsCredits || 0,
    activeLeads: activeLeads || 0,
    aiWriterCredits: aiWriterCredits || 0,
    savedContacts: savedContacts || 0,
    dailyLeadLimit: dailyLeadLimit || 0,
    bounceCredit: bounceCredit || 0,
    linkedinCredits: linkedinCredits || 0,
    emailAccountsLimit: Math.max((emailAccountsLimit || 0) - accountsCount, 0),
    monthlyEmails: monthlyEmails || 0,
    dealPipeline: dealPipeline || 0,
    buyerIntendDataTopiscs: buyerIntendDataTopiscs || 0,
  };

  // Ensure assignedCredits accounts for carry-forward (available can exceed single-cycle assignment)
  if (assignedCredits) {
    for (const key of Object.keys(availableCredits)) {
      if (typeof assignedCredits[key] === 'number' && typeof availableCredits[key] === 'number') {
        assignedCredits[key] = Math.max(assignedCredits[key], availableCredits[key]);
      }
    }
  }

  // Build usedCredits (assigned - available)
  const usedCredits = {};
  if (assignedCredits) {
    for (const key of Object.keys(availableCredits)) {
      const assigned = assignedCredits[key] || 0;
      const available = availableCredits[key] || 0;
      usedCredits[key] = Math.max(assigned - available, 0);
    }
  }

  res.send({
    usedCredits,
    availableCredits,
    assignedCredits,
  });
}

export async function createCheckoutSession(req, res) {
  const plan = await billingService.getPlan(req.body);
  if (!plan) throw new HttpErrors.NotFound("Plan not found");

  const session = await billingService.createCheckoutSession(req.user, plan);
  res.send({ url: session.url });
}

export async function updatePlan(req, res) {
  try {
    const { basePlans, addOns, planName, paymentMethodId, paymentMethodType, promoCode, couponCode } = req.body;
    const workspaceId = req?.workspace?._id.toString();
    if (!basePlans?.length || !workspaceId || !planName) {
      throw new HttpErrors.BadRequest("Missing required fields");
    }

    const priceIds = basePlans.map(item => item.priceId).filter(Boolean);
    const dbPlans = await Plan.find({ priceId: { $in: priceIds } }).lean();
    const planByPriceId = new Map(dbPlans.map(p => [p.priceId, p]));

    const plans = basePlans.map((item) => {
      const plan = planByPriceId.get(item.priceId);
      if (!plan) {
        throw new HttpErrors.NotFound(`Plan with priceId ${item.priceId} not found`);
      }
      return { ...plan, quantity: item.quantity || 1, category: plan.category || null };
    });

    const result = await billingService.updatePlan(
      req.user,
      plans,
      workspaceId,
      planName,
      paymentMethodId,
      paymentMethodType,
      { promoCode, couponCode }
    );
    if (result?.errorMsg) {
      if (result?.errorCode === "OUTSTANDING_INVOICE") {
        return res.status(409).json({
          success: false,
          error: result.errorMsg,
          errorCode: result.errorCode,
          paymentAction: result.paymentAction || null,
        });
      }
      const statusCode = result.errorMsg.startsWith("Failed") || result.errorMsg.startsWith("Issue") ? 500 : 400;
      return res.status(statusCode).json({ success: false, error: result.errorMsg });
    }
    res.send(result);
  } catch (error) {
    console.error("Error updating plan:", error);
    const statusCode = error?.status || 500;
    res.status(statusCode).json({ success: false, error: error.message || "Something went wrong" });
  }
}

export async function buyAddons(req, res) {
  const {
    priceId,
    quantity,
    basePlans,
    addOns,
    paymentMethodId,
    paymentMethodType,
    promoCode,
    couponCode
  } = req.body;
  const workspaceId = req?.workspace?._id?.toString();
  const planInputs = Array.isArray(basePlans) && basePlans.length > 0
    ? basePlans
    : Array.isArray(addOns) && addOns.length > 0
      ? addOns
      : priceId
        ? [{ priceId, quantity: quantity || 1 }]
        : [];

  if (!workspaceId) {
    throw new HttpErrors.BadRequest("Workspace ID is required");
  }

  if (planInputs.length === 0) {
    throw new HttpErrors.BadRequest("Provide add-ons as basePlans/addOns array or priceId");
  }

  const results = [];
  for (const item of planInputs) {
    if (!item?.priceId) {
      throw new HttpErrors.BadRequest("Each add-on must include priceId");
    }

    const plan = await billingService.getPlan({ priceId: item.priceId });
    if (!plan) {
      throw new HttpErrors.NotFound(`Plan with priceId ${item.priceId} not found`);
    }

    const result = await billingService.buyAddons(
      plan,
      workspaceId,
      item.quantity || 1,
      false,
      paymentMethodId,
      paymentMethodType,
      { promoCode, couponCode }
    );

    results.push({
      priceId: item.priceId,
      quantity: item.quantity || 1,
      ...result,
    });

    if (result?.requiresAction || result?.errorMsg) {
      break;
    }
  }

  const errorResult = results.find(r => r?.errorMsg);
  if (errorResult) {
    if (errorResult?.errorCode === "OUTSTANDING_INVOICE") {
      return res.status(409).json({
        success: false,
        error: errorResult.errorMsg,
        errorCode: errorResult.errorCode,
        paymentAction: errorResult.paymentAction || null,
      });
    }
    const statusCode = errorResult.errorMsg.startsWith("Failed") ? 500 : 400;
    return res.status(statusCode).json({ success: false, error: errorResult.errorMsg });
  }

  if (results.length === 1) {
    return res.send(results[0]);
  }

  return res.send({ results });
}

export async function bulkWorkspace(req, res) {
  const {priceId, quantity} = req.body;
  const plan = await billingService.getPlan({priceId});
  const result = await billingService.bulkWorkspace(plan, quantity, req?.user);
  res.send(result);
}

export async function stripeWebhook(req, res) {
  const stripe = billingService.getStripe();
  const signature = req.headers["stripe-signature"];

  let event;

  try {
    event = stripe.webhooks.constructEvent(
      req.body,
      signature,
      process.env.STRIPE_WEBHOOK_SECRET
    );
  } catch (err) {
    logger.error(err.message);
    throw new HttpErrors.BadRequest(`Webhook Error: ${err.message}`);
  }
  await billingService.handleWebhookEventDeals(event);
  // Return a 200 response to acknowledge receipt of the event
  res.send();
}

export async function cancelAllSubscriptions(req, res) {
  const redirectUrl = await billingService.cancelUserSubscriptions({
    user: req.user,
  });
  if (!redirectUrl) throw new HttpErrors.NotFound("Something went wrong...");
  res.send({ success: true });
}

export async function cancelSubscriptions(req, res) {
  const subscriptionId = req.params.id;
  const subscription = await billingService.cancelStripeSubscriptions(
    subscriptionId
  );
  if (!subscription) throw new HttpErrors.NotFound("Something went wrong...");
  res.send({ success: true });
}

export async function cancelUserSubscription(req, res) {
  await handleSubscriptionAction(req, billingService.cancelUserSubscription, res);
}

export async function reactivateUserSubscription(req, res) {
  await handleSubscriptionAction(req, billingService.reactivateUserSubscription, res);
}

async function handleSubscriptionAction(req, action, res) {
  const { subscriptionId, subscriptionType } = req.body;
  const workspaceId = req?.workspace?._id;

  const subscription = await action({
    workspaceId,
    subscriptionId,
    subscriptionType,
  });

  if (!subscription) throw new HttpErrors.NotFound("Something went wrong...");
  res.send({ success: true });
}

export async function removeAddons(req, res) {
  const AddOnId = req?.params?.id;
  const workspaceId = req?.workspace?._id;
  await billingService.removeAddon(AddOnId, workspaceId);

  res.send({
    success: true,
    message: "Addon removed successfully",
  });
}

export async function getUserInvoices(req, res) {
  const limit = Math.min(parseInt(req.query.limit) || 10, 100);
  const startingAfter = req.query.startingAfter || null;
  const invoices = await billingService.getAllUserInvoices(req.user, { limit, startingAfter });
  res.send(invoices);
}

export async function downloadUserInvoicesZip(req, res) {
  await billingService.streamAllUserInvoicesZip(req, res);
}

export async function previewInvoice(req, res) {
  const { basePlans, subscriptionId, couponCode, promoCode } = req.body;
  if (!Array.isArray(basePlans) || basePlans.length === 0) {
    throw new HttpErrors.BadRequest("basePlans is required");
  }
  const workspacePlan = await WorkspacePlan.findOne({ workspace:req?.workspace?._id}).lean();
  if (!workspacePlan?.stripeCustomerId) {
    throw new HttpErrors.NotFound("Stripe customer not found");
  }
  const subscriptionIdsByCategory = {
    sendingWarmup: workspacePlan?.subscription?.sendingWarmup?.id || null,
    sending_warmup: workspacePlan?.subscription?.sendingWarmup?.id || null,
    leads: workspacePlan?.subscription?.leads?.id || null,
  };

  const preview = await billingService.previewInvoice({
    basePlans,
    customerId: workspacePlan.stripeCustomerId,
    subscriptionId: subscriptionId || null,
    subscriptionIdsByCategory,
    couponCode,
    promoCode,
  });
  res.send(preview);
}

export async function stripeEarlyBirdAccess(req, res) {
  const stripe = billingService.getStripe();
  const signature = req.headers["stripe-signature"];

  let event;

  try {
    event = stripe.webhooks.constructEvent(
      req.body,
      signature,
      process.env.STRIPE_EARLY_BIRD_SECRET_KEY
    );
    await billingService.handleAddEarlyBirdAccessStripe(event);
  } catch (err) {
    // console.log("🚀 ~ stripeEarlyBirdAccess ~ err:", err)
    rollbar.error("🚀 ~ stripeEarlyBirdAccess ~ err:", err)
    // logger.error(err.message);
    throw new HttpErrors.BadRequest(`Webhook Error: ${err.message}`);
  }
  res.send();
}

export const createSevenDaysFreePlan = async (req, res) => {
  try {
    const workspaceId = req?.workspace?._id;
    const planType = req?.body?.planType;
    const value = req?.body?.value;
    if (!workspaceId) {
      return res.status(400).json({
        success: false,
        message: "Workspace ID is required."
      });
    }
    if (!planType) {
      return res.status(400).json({
        success: false,
        message: "PlanType is required."
      });
    }

    const result = await billingService.createFreeSevenDaysPlanService(workspaceId, planType, value);

    return res.status(201).json({
      success: true,
      message: "7 Days Free Trial Plan created successfully.",
      data: result
    });

  } catch (error) {
    console.error('Error in createFreeForEverPlan:', error);

    return res.status(500).json({
      success: false,
      message: "An error occurred while creating the Free Forever Plan.",
      error: error.message
    });
  }
};
export const createFreeForEverPlan = async (req, res) => {
  try {
    const workspaceId = req?.workspace?._id;

    if (!workspaceId) {
      return res.status(400).json({
        success: false,
        message: "Workspace ID is required."
      });
    }

    const result = await billingService.createFreeForEverPlanService(workspaceId);

    return res.status(201).json({
      success: true,
      message: "Free Forever Plan created successfully.",
      data: result
    });

  } catch (error) {
    console.error('Error in createFreeForEverPlan:', error);

    return res.status(500).json({
      success: false,
      message: "An error occurred while creating the Free Forever Plan.",
      error: error.message
    });
  }
};

export const createDomainSubscription = async (req, res) => {
  try {
    const { userEmail, domains, type, forwardDomain, extraDomains, paymentMethodId, paymentMethodType } = req.body;
    const workspaceId = req?.workspace?._id;

    // Fetch user & plan
    const user = await User.findOne({ email: userEmail });
    if (!user) return res.status(404).json({ error: "User not found" });
    const userPlan = await billingService.getUserPlan({ user });
    const customerId = userPlan.stripeCustomerId;
    if (!customerId) return res.status(400).json({ error: "Customer ID is required" });

    // 3. Check for duplicate domains in DB
    const domainNames = domains.map(d => d.domain);

    const existingDomains = await DFYInfraSetUp.find({
      domains: {
        $elemMatch: {
          domain: { $in: domainNames },
          status: { $nin: ['pending', 'cancelled'] }
        }
      },
    }).select("domains.domain");

    if (existingDomains.length > 0) {
      // Flatten all existing domains
      const existingDomainNames = existingDomains.flatMap(d => d.domains.map(dd => dd.domain));
      const duplicates = domainNames.filter(d => existingDomainNames.includes(d));
      if (duplicates.length > 0) {
        return res.status(409).json({
          success: false,
          error: `${duplicates[0]} is already purchased`,
          existingDomains: duplicates
        });
      }
    }

    // 4. Fetch Stripe product prices
    const allProducts = await stripe.products.search({
      query: `active:'true' AND metadata['type']:'dfy'`,
    });

    const allProductsWithPrices = await Promise.all(
      allProducts.data.map(async (product) => {
        const prices = await stripe.prices.search({
          query: `active:'true' AND product:'${product.id}'`
        });
        return { ...product, prices: prices.data };
      })
    );

    let domainPriceId, domainSetupPriceId, emailPriceId, emailSetupPriceId;
    let domainProduct = null;
    let emailProduct = null;
    let domainSetupProduct = null;
    let emailSetupProduct = null;

    allProductsWithPrices.forEach(product => {
      const prices = product?.prices || [];

      if (product.name === "Domain") {
        domainProduct = product;
        domainPriceId = product.default_price;
      }
      if (product.name === "Email") {
        emailProduct = product;
        emailPriceId = product.default_price;
      }
      if (product.name === "Domain Setup") {
        domainSetupProduct = product;
        domainSetupPriceId = product.default_price;
      }
      if (product.name === "Email Setup") {
        emailSetupProduct = product;
        emailSetupPriceId = product.default_price;
      }
    });

    if (!domainPriceId || !emailPriceId || !domainSetupPriceId || !emailSetupPriceId) {
      return res.status(400).json({
        success: false,
        error: "Stripe price configuration missing for DFY products.",
      });
    }

    const emailsCount = domains.reduce((acc, d) => acc + d.contactDetails.length, 0);
    const pendingOrder = await DFYInfraSetUp.create({
      user: userEmail,
      workspace: workspaceId,
      vendor: "inboxkit",
      domains: domains.map((d) => ({
        domain: d.domain,
        provider: type,
        forwardDomain: forwardDomain,
        status: "pending",
        contactDetails: (d.contactDetails || []).map((c) => ({
          firstName: c.firstName,
          lastName: c.lastName,
          email: c.email,
        })),
        extraDomains: extraDomains || [],
      })),
      paymentStatus: "pending",
    });

    const subscription = await stripe.subscriptions.create({
      customer: customerId,
      billing_mode: { type: "flexible" },
      default_payment_method: paymentMethodId,
      items: [
        { price: domainPriceId, quantity: domains.length },
        { price: emailPriceId, quantity: emailsCount },
      ],
      add_invoice_items: [
        { price: domainSetupPriceId, quantity: domains.length },
        { price: emailSetupPriceId, quantity: emailsCount },
      ],
      payment_behavior: "default_incomplete",
      collection_method: "charge_automatically",
      expand: ["latest_invoice.payment_intent", "latest_invoice.confirmation_secret"],
      metadata: {
        version: "v1",
        flow: "dfy_domain_order",
        orderId: pendingOrder._id.toString(),
        userEmail,
        workspaceId: workspaceId?.toString() || "",
      },
    }, {
      apiVersion: "2025-06-30.basil",
    });

    const latestInvoice = subscription?.latest_invoice;
    const clientSecret =
      latestInvoice?.payment_intent?.client_secret ||
      latestInvoice?.confirmation_secret?.client_secret ||
      null;
    return res.json({
      success: true,
      subscriptionId: subscription.id,
      paymentMethodId: paymentMethodId,
      paymentMethodType,
      orderId: pendingOrder._id.toString(),
      clientSecret: clientSecret,
      requiresAction: true,
    });

  } catch (error) {
    console.error("Error creating DFY order", error);
    return res.status(400).json({ error: error.message });
  }
};

export async function updateMailBoxLimits(workspaceId, userEmail, mailBoxesToBeAdded){
    const emailAccounts = await Account.find({
      workspaceId
    })
    const dfyMailBoxes = await DFYInfraSetUp.find({
      user:userEmail
    })
    const workspacePlanInfo = await billingService.getUserPlan({
      workspace:workspaceId
    })
    
    const currentLimit = workspacePlanInfo?.planUsage?.emailAccountsLimit;
    const totalAccountsConnected = emailAccounts.length + dfyMailBoxes.length * 3
    if(currentLimit < totalAccountsConnected){
      await WorkspacePlan.updateMany(
        { workspace: workspaceId }, // Empty filter to select all documents
        {
          $set: { "planUsage.emailAccountsLimit": totalAccountsConnected }
        }
      );
    }
}


export async function getPlanInfo(req, res) {
  const plan = await billingService.getPlan({priceId: req?.body?.priceId});
  if (!plan) throw new HttpErrors.NotFound("Plan not found");

  res.send(plan);
}

export async function getPlanInfoV2(req, res, next) {
  try {
    const workspaceId = req?.workspace?._id;
    if (!workspaceId) {
      throw new HttpErrors.BadRequest('Workspace ID is required')
    }

    const workspacePlan = await WorkspacePlan.findOne({
      workspace: workspaceId,
    })
      .lean()
      .exec()

    if (!workspacePlan) {
      const userWorkspaceCount = await WorkSpace.countDocuments({ createdBy: req.user?._id });
      const assignedFreeTrial = userWorkspaceCount <= 1;
      await billingService.createUserPlan(req.user, req.user?.assignedPlan, workspaceId, assignedFreeTrial);
      return res.status(200).json({ plan: null, plans: [] });
    }

    const subscriptionPlanIds = [
      workspacePlan?.subscription?.sendingWarmup?.planId,
      workspacePlan?.subscription?.leads?.planId,
    ].filter(Boolean);

    let plans = [];
    if (subscriptionPlanIds.length > 0) {
      plans = await Plan.find({ priceId: { $in: subscriptionPlanIds } }).lean();
    }

    // Backward compatibility: keep `plan` while adding full `plans` list.
    res.status(200).json({
      plans: plans || [],
      upgradeStatus: buildUpgradeStatus(workspacePlan),
    });
  } catch (error) {
    next(error)
  }
}
