import Stripe from "stripe";
import https from "https";
import archiver from "archiver";
import { Readable } from "stream";
import Plan from "./models/plan.model.js";
import BillingCategory from "./enum/billing-category.js";
import BillingPeriod from "./enum/billing-period.enum.js";
import DefaultUsage from "./enum/default-usage.js";
import moment from "moment";
import HttpErrors from "http-errors";
import { getPlanInfo } from "../appsumo/utils/getPlan.js";
import User from "../user/models/user.model.js";
import Productlicence from "../appsumo/models/productlicence.model.js";
import { generateIntercomEvent } from '../common/utils/intercom.js';
import * as intercomService from "../intercom/intercom.service.js";
import bcrypt from 'bcrypt';
import crypto from 'crypto';
import { getEarlyBirdPlanInfo } from "./enum/EarlyBird-usage.js";

import { appsumoUserSendEmail, generateRandomPassword, sendEarlyBirdUserAlreadyEmailExitsEmail, sendExistingUserPlanAssingedEmail, sendWelcomeEmail } from "./enum/utils.js";
import { pingSite24x7 } from "../common/utils/cronMonitorSite24x7.js";
import Constants from "../common/utils/constants.js";
import rollbar from "../common/utils/rollbar.js";
import { handleAddSummerOfferAccessStripe } from "./summerBilling.service.js";
import { addWorkSpace } from "../workSpaces/workSpace.service.js";
import WorkSpace from "../workSpaces/models/workSpace.model.js";
import { planNames } from "./enum/plan-names.js";
import RateLimits from "../workSpaces/models/api-rate-limits.model.js";
import WorkspacePlan from "./models/workspace-plan.model.js";
import { updateOnboardingAttributes } from '../common/utils/intercom.js';
import { whiteLabelPartnersCredits } from "./seeders/plan.seeder.js";
import { getPlanDetailsById } from "../whitelabel/custom-plans/service.js";
import InboxkitServices from "../inboxKit/inboxKit.services.js";
import { validateAndResolveDomains } from "../inboxKit/helpers.js";
import * as mailerService from "../mailer/mailer.service.js";
const stripe = new Stripe(process.env.STRIPE_SECRET_KEY);
import { sendFailedStripePayment } from '../common/services/smtp.service.js';
import {calculateCreditResetValue, findAddonLimit} from "./billing.util.js";
import DFYInfraSetUp from "../DFYInfraSetUp/models/DFYInfraSetup.model.js";
import Account from "../account/models/account.model.js";
import { postMessage } from "../slack/slack.js";
import { Subject } from "../slack/slack.constant.js";

const PLAN_ADDONS = {
  leads: ["leadsCredits", "bounceCredit"],
  sendingWarmup: ["aiWriterCredits", "linkedinCredits", "emailAccountsLimit"],
};

const WARMUP_PRICE_IDS = [
  process.env.SENDING_WARMUP_MONTHLY_90_PERCENT_GROWTH_PRICE_ID,
  process.env.SENDING_WARMUP_MONTHLY_40_PERCENT_GROWTH_PRICE_ID,
  process.env.SENDING_WARMUP_MONTHLY_40_PERCENT_SKYROCKET_PRICE_ID,
  process.env.SENDING_WARMUP_MONTHLY_40_PERCENT_SCALE_PRICE_ID,
  process.env.SENDING_WARMUP_YEARLY_40_PERCENT_GROWTH_PRICE_ID,
  process.env.SENDING_WARMUP_YEARLY_CUSTOM_GROWTH_PRICE_ID,
  process.env.SENDING_WARMUP_YEARLY_40_PERCENT_SKYROCKET_PRICE_ID,
  process.env.SENDING_WARMUP_YEARLY_40_PERCENT_SCALE_PRICE_ID,
  process.env.YEARLY_STARTER_WARMUP_7_DAY_FREE_TRIAL_PRICE_ID,
  process.env.YEARLY_GROWTH_WARMUP_7_DAY_FREE_TRIAL_PRICE_ID,
  process.env.YEARLY_INFINITY_WARMUP_7_DAY_FREE_TRIAL_PRICE_ID,
].filter(Boolean);

const OUTREACH_PRICE_IDS = [
  process.env.OUTREACH_STARTER_MONTHLY_PRICE_ID,
  process.env.OUTREACH_STARTER_YEARLY_PRICE_ID,
  process.env.OUTREACH_GROWTH_MONTHLY_PRICE_ID,
  process.env.OUTREACH_GROWTH_YEARLY_PRICE_ID,
  process.env.OUTREACH_INFINITY_MONTHLY_PRICE_ID,
  process.env.OUTREACH_INFINITY_YEARLY_PRICE_ID,
].filter(Boolean);


export function getStripe() {
  return stripe;
}

async function createStripeCheckoutSession(payload) {
  throw new Error("Checkout Session creation is disabled. Use subscription APIs with paymentMethodId.");
}

async function retrieveStripeCheckoutSession(sessionId, options = {}) {
  const retrieveSession = stripe?.checkout?.sessions?.retrieve?.bind(stripe.checkout.sessions);
  if (!retrieveSession) {
    throw new Error("Stripe checkout session API unavailable");
  }
  return await retrieveSession(sessionId, options);
}

export function getPlan(filter) {
  return Plan.findOne(filter).lean();
}

export async function getUserPlan(filter) {
  const plan = await WorkspacePlan.findOne(filter).lean();
  if (!plan) return plan;

  plan.addons = (plan.addons || []).map(addon => ({
    ...addon,
    active: addon.active ?? true,
    isLocked: addon.isLocked ?? false,
    lockReason: addon.lockReason ?? null,
    lockedCreditDeduction: Number(addon.lockedCreditDeduction || 0),
  }));

  return plan;
}

function buildStripeCustomerName(user, workspaceName) {
  const first = user?.name?.first?.trim() || "";
  const last = user?.name?.last?.trim() || "";
  const fullName = [first, last].filter(Boolean).join(" ");
  if (fullName && workspaceName) return `${fullName} (w - ${workspaceName})`;
  if (workspaceName) return `w - ${workspaceName}`;
  return fullName || "Unknown";
}

export async function createUserPlan(user, sumo, workspace, assignedFreeTrial = true) {
  let partnerPlan = null;
  const ws = await WorkSpace.findById(workspace).lean();
  const customer = await stripe.customers.create({
    name: buildStripeCustomerName(user, ws?.name),
    email: user.email,
    metadata: { customer_key: user?.email },
  });

  if (user?.partnerAccountId) {
    const partnerExists = await User.findById({ _id: user?.partnerAccountId });
    partnerPlan = await WorkspacePlan.findOne({ workspace: partnerExists.currentWorkspace });
  }
  const workspacePlan = await WorkspacePlan.create({
    user,
    stripeCustomerId: customer.id,
    freeTrialExpiresAt: assignedFreeTrial
      ? (
        partnerPlan
          ? partnerPlan.freeTrialExpiresAt
          : sumo
            ? moment(user.createdAt).add(5, "years")
            : moment(user.createdAt).add(7, "days")
      )
      : null,
    resetPlanDate: moment(user.createdAt).add(30, "days"),
    subscription: {
      sendingWarmup: null,
      leads: null,
    },
    workspace: workspace
  });
  if (workspacePlan) {
    try {
      if (user) {
        (async () => {
          try {
            const email = user.email;
            const value = 'Signed_Up';

            if (email) {
              await updateOnboardingAttributes(email, value, true);
            }
          } catch (error) {
            console.error('Error updating onboarding attributes:', error);
          }
        })();
      }
    } catch (error) {
      console.error('Error handling Signed_Up event:', error);
    }
  }

  await createUserUsage(user, sumo, workspace);
  return customer?.id;
}

export async function updateUserEmail(stripeCustomerId, email) {
  try {
    const customer = await stripe.customers.update(stripeCustomerId, {
      email: email,
      metadata: { customer_key: email },
    });

    return customer;
  } catch (error) {
    throw error;
  }
}

function hasActiveAccess(workspacePlan) {
  return false;
}

async function hasPaymentMethod(stripeCustomerId) {
  try {
    const customer = await stripe.customers.retrieve(stripeCustomerId);
    return !!(customer.invoice_settings?.default_payment_method || customer.default_source);
  } catch (error) {
    return false;
  }
}

/**
 * Resolve the payment method to use: prefer the provided one, fall back to
 * the customer's default, then to the most recent attached payment method.
 */
async function resolvePaymentMethodId(stripeCustomerId, providedPaymentMethodId) {
  if (providedPaymentMethodId) return providedPaymentMethodId;
  try {
    const customer = await stripe.customers.retrieve(stripeCustomerId);
    if (customer.invoice_settings?.default_payment_method) {
      return customer.invoice_settings.default_payment_method;
    }
    if (customer.default_source) {
      return customer.default_source;
    }
    const paymentMethods = await stripe.customers.listPaymentMethods(stripeCustomerId, { limit: 1 });
    return paymentMethods.data[0]?.id || null;
  } catch (error) {
    return null;
  }
}

async function findOutstandingInvoiceBlock(stripeCustomerId, targetCategories = []) {
  if (!stripeCustomerId) return null;

  const normalizedTargets = new Set(
    (targetCategories || []).map((value) => String(value || "").toLowerCase())
  );
  const problematicStatuses = new Set(["past_due", "incomplete", "incomplete_expired", "unpaid"]);

  try {
    const subscriptions = await stripe.subscriptions.list({
      customer: stripeCustomerId,
      status: "all",
      limit: 100,
      expand: ["data.latest_invoice", "data.items.data.price"],
    });

    const allPriceIds = [
      ...new Set(
        (subscriptions?.data || [])
          .flatMap((sub) => (sub?.items?.data || []).map((item) => item?.price?.id || item?.plan?.id))
          .filter(Boolean)
      ),
    ];
    const planDocs = allPriceIds.length > 0
      ? await Plan.find({ priceId: { $in: allPriceIds } }, { priceId: 1, category: 1 }).lean()
      : [];
    const categoryByPriceId = new Map(planDocs.map((plan) => [plan.priceId, String(plan?.category || "").toLowerCase()]));

    for (const sub of subscriptions?.data || []) {
      const status = String(sub?.status || "").toLowerCase();
      if (!problematicStatuses.has(status)) continue;

      const subCategories = new Set(
        (sub?.items?.data || [])
          .map((item) => categoryByPriceId.get(item?.price?.id || item?.plan?.id))
          .filter(Boolean)
      );
      const shouldBlock =
        normalizedTargets.size === 0 ||
        [...subCategories].some((category) => normalizedTargets.has(category));
      if (!shouldBlock) continue;

      const latestInvoice = typeof sub?.latest_invoice === "object" ? sub.latest_invoice : null;
      const productLabels = [
        ...new Set(
          (sub?.items?.data || [])
            .map((item) => {
              const category = categoryByPriceId.get(item?.price?.id || item?.plan?.id);
              if (category === String(BillingCategory.Leads || "").toLowerCase()) return "Leads Plan";
              if (category === String(BillingCategory.SendingWarmup || "").toLowerCase()) return "Outreach Plan";
              if (category === String(BillingCategory.AddOns || "").toLowerCase()) {
                return item?.price?.nickname || "Add-on";
              }
              return item?.price?.nickname || null;
            })
            .filter(Boolean)
        ),
      ];
      return {
        status,
        subscriptionId: sub?.id || null,
        invoiceId: latestInvoice?.id || null,
        invoiceNumber: latestInvoice?.number || null,
        hostedInvoiceUrl: latestInvoice?.hosted_invoice_url || null,
        amountDue: Number.isFinite(Number(latestInvoice?.amount_due))
          ? Number(latestInvoice.amount_due)
          : null,
        currency: latestInvoice?.currency ? String(latestInvoice.currency).toUpperCase() : null,
        products: productLabels,
      };
    }
    return null;
  } catch (error) {
    return null;
  }
}

export async function getOutstandingInvoiceStatus(workspaceId, scope = "all") {
  if (!workspaceId) {
    return { hasOutstanding: false, paymentAction: null };
  }

  const workspacePlan = await WorkspacePlan.findOne({ workspace: workspaceId }).lean();
  if (!workspacePlan?.stripeCustomerId) {
    return { hasOutstanding: false, paymentAction: null };
  }

  const scopeValue = String(scope || "all").toLowerCase();
  const scopeCategories = {
    plan: [
      String(BillingCategory.SendingWarmup || "").toLowerCase(),
      String(BillingCategory.Leads || "").toLowerCase(),
    ],
    addons: [String(BillingCategory.AddOns || "").toLowerCase()],
    all: [
      String(BillingCategory.SendingWarmup || "").toLowerCase(),
      String(BillingCategory.Leads || "").toLowerCase(),
      String(BillingCategory.AddOns || "").toLowerCase(),
    ],
  };

  const targetCategories = scopeCategories[scopeValue] || scopeCategories.all;
  const outstanding = await findOutstandingInvoiceBlock(workspacePlan.stripeCustomerId, targetCategories);

  return {
    hasOutstanding: Boolean(outstanding),
    paymentAction: outstanding || null,
  };
}

function getTargetUpgradePlanTargets(plansArray = [], workspacePlan = null) {
  const targets = [];
  const wantsWarmup = plansArray.some((p) => p?.category === BillingCategory.SendingWarmup);
  const wantsLeads = plansArray.some((p) => p?.category === BillingCategory.Leads);

  if (wantsWarmup && workspacePlan?.subscription?.sendingWarmup?.id) {
    targets.push({
      subscriptionId: workspacePlan.subscription.sendingWarmup.id,
      planType: "outreach",
    });
  }
  if (wantsLeads && workspacePlan?.subscription?.leads?.id) {
    targets.push({
      subscriptionId: workspacePlan.subscription.leads.id,
      planType: "leads",
    });
  }

  return targets;
}

async function upsertPendingPaymentMethodUpgradeAttempts({
  workspaceId,
  planTargets = [],
  selectedPaymentMethodId,
  previousDefaultPaymentMethodId = null,
}) {
  if (!workspaceId || !selectedPaymentMethodId || !Array.isArray(planTargets) || planTargets.length === 0) {
    return;
  }

  const workspacePlan = await WorkspacePlan.findOne({ workspace: workspaceId });
  if (!workspacePlan) return;

  const ids = new Set(planTargets.map((target) => target?.subscriptionId).filter(Boolean));
  const existing = (workspacePlan.paymentMethodUpgradeAttempts || []).filter(
    (attempt) => !ids.has(attempt?.subscriptionId)
  );

  const planTypesBySubscriptionId = new Map();
  for (const target of planTargets) {
    const subscriptionId = target?.subscriptionId;
    const planType = target?.planType;
    if (!subscriptionId || !planType) continue;
    const current = planTypesBySubscriptionId.get(subscriptionId) || new Set();
    current.add(planType);
    planTypesBySubscriptionId.set(subscriptionId, current);
  }

  const now = new Date();
  const nextAttempts = [...existing];
  for (const subscriptionId of ids) {
    const planTypes = [...(planTypesBySubscriptionId.get(subscriptionId) || new Set())];
    nextAttempts.push({
      subscriptionId,
      planTypes,
      selectedPaymentMethodId,
      previousDefaultPaymentMethodId: previousDefaultPaymentMethodId || null,
      status: "pending",
      createdAt: now,
      resolvedAt: null,
      reason: null,
    });
  }

  workspacePlan.paymentMethodUpgradeAttempts = nextAttempts;
  workspacePlan.markModified("paymentMethodUpgradeAttempts");
  await workspacePlan.save();
}

async function clearPaymentMethodUpgradeAttempts(workspaceId, subscriptionIds = []) {
  if (!workspaceId || !Array.isArray(subscriptionIds) || subscriptionIds.length === 0) {
    return;
  }

  const workspacePlan = await WorkspacePlan.findOne({ workspace: workspaceId });
  if (!workspacePlan) return;
  const ids = new Set(subscriptionIds.filter(Boolean));
  workspacePlan.paymentMethodUpgradeAttempts = (workspacePlan.paymentMethodUpgradeAttempts || []).filter(
    (attempt) => !ids.has(attempt?.subscriptionId)
  );
  workspacePlan.markModified("paymentMethodUpgradeAttempts");
  await workspacePlan.save();
}

async function restoreDefaultPaymentMethodFromPendingAttempt(userPlan, subscriptionId, reason = "payment_failed") {
  if (!userPlan || !subscriptionId) return false;

  const attempts = Array.isArray(userPlan.paymentMethodUpgradeAttempts)
    ? userPlan.paymentMethodUpgradeAttempts
    : [];
  const matchIndex = [...attempts]
    .reverse()
    .findIndex(
      (attempt) => attempt?.subscriptionId === subscriptionId && attempt?.status === "pending"
    );

  if (matchIndex === -1) return false;

  const actualIndex = attempts.length - 1 - matchIndex;
  const attempt = attempts[actualIndex];

  try {
    await stripe.customers.update(userPlan.stripeCustomerId, {
      invoice_settings: {
        default_payment_method: attempt?.previousDefaultPaymentMethodId || null,
      },
    });
  } catch (error) {
    rollbar.error("restoreDefaultPaymentMethodFromPendingAttempt", {
      message: error?.message || error,
      stripeCustomerId: userPlan?.stripeCustomerId,
      subscriptionId,
    });
  }

  userPlan.paymentMethodUpgradeAttempts[actualIndex] = {
    ...attempt,
    status: "rolled_back",
    reason,
    resolvedAt: new Date(),
  };
  userPlan.paymentMethodUpgradeAttempts = userPlan.paymentMethodUpgradeAttempts.filter(
    (item) => !(item?.subscriptionId === subscriptionId && item?.status !== "pending")
  );
  userPlan.markModified("paymentMethodUpgradeAttempts");
  await userPlan.save();
  return true;
}

async function resolvePendingUpgradeAttemptSuccess(userPlan, subscriptionId) {
  if (!userPlan || !subscriptionId) return false;
  const attempts = Array.isArray(userPlan.paymentMethodUpgradeAttempts)
    ? userPlan.paymentMethodUpgradeAttempts
    : [];
  const hasPending = attempts.some(
    (attempt) => attempt?.subscriptionId === subscriptionId && attempt?.status === "pending"
  );
  if (!hasPending) return false;

  userPlan.paymentMethodUpgradeAttempts = attempts.filter(
    (attempt) => !(attempt?.subscriptionId === subscriptionId && attempt?.status === "pending")
  );
  userPlan.markModified("paymentMethodUpgradeAttempts");
  await userPlan.save();
  return true;
}

export async function reconcilePendingUpgradeAttempts(workspaceId) {
  if (!workspaceId) return;

  const workspacePlan = await WorkspacePlan.findOne({ workspace: workspaceId });
  if (!workspacePlan) return;

  const attempts = Array.isArray(workspacePlan.paymentMethodUpgradeAttempts)
    ? workspacePlan.paymentMethodUpgradeAttempts
    : [];
  const pendingAttempts = attempts.filter(
    (attempt) => attempt?.status === "pending" && attempt?.subscriptionId
  );
  if (pendingAttempts.length === 0) return;

  const keepPendingOnlyStatuses = new Set(["incomplete"]);
  const subscriptionIdsToClear = new Set();

  for (const attempt of pendingAttempts) {
    const subscriptionId = attempt.subscriptionId;
    try {
      const sub = await stripe.subscriptions.retrieve(subscriptionId);
      const subStatus = String(sub?.status || "").toLowerCase();
      if (!keepPendingOnlyStatuses.has(subStatus)) {
        subscriptionIdsToClear.add(subscriptionId);
      }
    } catch (error) {
      // Subscription no longer retrievable in Stripe => stale pending row.
      subscriptionIdsToClear.add(subscriptionId);
    }
  }

  if (subscriptionIdsToClear.size === 0) return;

  workspacePlan.paymentMethodUpgradeAttempts = attempts.filter(
    (attempt) =>
      !(attempt?.status === "pending" && subscriptionIdsToClear.has(attempt?.subscriptionId))
  );
  workspacePlan.markModified("paymentMethodUpgradeAttempts");
  await workspacePlan.save();
}

export async function updatePlan(
  user,
  plans,
  workspaceId,
  planName,
  paymentMethodId = null,
  paymentMethodType = null,
  { promoCode = null, couponCode = null } = {}
) {

  let workspacePlan = await WorkspacePlan.findOne({ workspace: workspaceId });
  let previousDefaultPaymentMethodId = null;
  let selectedPaymentMethodSetAsDefault = false;
  let stripeCustomerId = workspacePlan?.stripeCustomerId || null;
  let pendingAttemptSubscriptionIds = [];


  if (workspacePlan?.subscription?.sendingWarmup?.planType === "weekly") {
    await WorkspacePlan.updateOne(
      { workspace: workspaceId },
      { $set: { "subscription.sendingWarmup": null } }
    );
    workspacePlan = await WorkspacePlan.findOne({ workspace: workspaceId });
  }

  const plansArray = Array.isArray(plans) ? plans : [plans];
  const plan = plansArray[0];
  const targetCategories = [...new Set(plansArray.map((item) => String(item?.category || "").toLowerCase()).filter(Boolean))];
  if (!paymentMethodId) {
    return {
      errorMsg: "paymentMethodId is required. Checkout Session flow is disabled for plan updates.",
    };
  }

  const userHasAccess = hasActiveAccess(workspacePlan);

  // const buildLineItems = () =>
  //   plansArray
  //     .filter(p => p?.priceId)
  //     .map(p => ({
  //       price: p.priceId,
  //       quantity: p.quantity || 1
  //     }));

  if (!userHasAccess && !paymentMethodId) {
    return {
      errorMsg: "paymentMethodId is required. Checkout Session flow is disabled for plan updates.",
    };
  }

  try {
    stripeCustomerId = workspacePlan?.stripeCustomerId || stripeCustomerId;
    const outstandingBlock = await findOutstandingInvoiceBlock(stripeCustomerId, targetCategories);
    if (outstandingBlock) {
      return {
        errorCode: "OUTSTANDING_INVOICE",
        errorMsg: "You have an unpaid invoice from a previous attempt. Please complete the pending payment before changing plans.",
        paymentAction: outstandingBlock,
      };
    }

    if (!stripeCustomerId) {
      stripeCustomerId = await createUserPlan(
        user,
        user?.assignedPlan,
        workspaceId,
        false
      );
      workspacePlan = await WorkspacePlan.findOne({ workspace: workspaceId });
    }

    let userHasPaymentMethod = await hasPaymentMethod(stripeCustomerId);
    if (paymentMethodId) {
      try {
        const customerBeforeUpdate = await stripe.customers.retrieve(stripeCustomerId);
        previousDefaultPaymentMethodId =
          customerBeforeUpdate?.invoice_settings?.default_payment_method || null;

        await stripe.paymentMethods.attach(paymentMethodId, { customer: stripeCustomerId }).catch(() => {});
        if (previousDefaultPaymentMethodId !== paymentMethodId) {
          await stripe.customers.update(stripeCustomerId, {
            invoice_settings: { default_payment_method: paymentMethodId }
          });
          selectedPaymentMethodSetAsDefault = true;
        }
        userHasPaymentMethod = true;
      } catch (attachError) {
        rollbar.error("updatePlan:attachPaymentMethod", attachError);
      }
    }

    if (!userHasPaymentMethod && !paymentMethodId) {
      return {
        errorMsg: "paymentMethodId is required. Checkout Session flow is disabled for plan updates.",
      };
    }

    const restorePreviousDefaultPaymentMethodIfNeeded = async () => {
      if (!stripeCustomerId || !selectedPaymentMethodSetAsDefault) return;

      try {
        await stripe.customers.update(stripeCustomerId, {
          invoice_settings: {
            default_payment_method: previousDefaultPaymentMethodId || null,
          },
        });
      } catch (restoreError) {
        rollbar.error("updatePlan:restorePreviousDefaultPaymentMethod", restoreError);
      }

      if (pendingAttemptSubscriptionIds.length > 0) {
        await clearPaymentMethodUpgradeAttempts(workspaceId, pendingAttemptSubscriptionIds);
      }
    };

    // Expire free trial immediately when user buys a plan
    if (workspacePlan?.freeTrialExpiresAt && new Date(workspacePlan.freeTrialExpiresAt) > new Date()) {
      await WorkspacePlan.updateOne(
        { workspace: workspaceId },
        { $set: { freeTrialExpiresAt: new Date() } }
      );
      workspacePlan = await WorkspacePlan.findOne({ workspace: workspaceId });
    }

    // Strip EarlyBird/AppSumo flags instantly when purchasing a base plan
    const hasSendingWarmup = plansArray.some(p => p?.category === BillingCategory.SendingWarmup);
    const hasLeads = plansArray.some(p => p?.category === BillingCategory.Leads);
    if (hasSendingWarmup || hasLeads) {
      if (user?.isEarlyBirdAccessUser && !user?.isEarlyBirdDealRefund) {
        await User.findByIdAndUpdate(user._id, { isEarlyBirdAccessUser: false });
        await WorkSpace.findByIdAndUpdate(workspaceId, { isEarlyBirdAccessUser: false });
      }
      if (user?.appSumoCode && !user?.isAppSumoRefund) {
        await User.findByIdAndUpdate(user._id, { isAppSumoRefund: true });
        await WorkSpace.findByIdAndUpdate(workspaceId, { isAppSumoRefund: true });
      }
    }

    if (selectedPaymentMethodSetAsDefault) {
      const pendingPlanTargets = getTargetUpgradePlanTargets(plansArray, workspacePlan);
      pendingAttemptSubscriptionIds = [...new Set(pendingPlanTargets.map((target) => target?.subscriptionId).filter(Boolean))];
      if (pendingAttemptSubscriptionIds.length > 0) {
        await upsertPendingPaymentMethodUpgradeAttempts({
          workspaceId,
          planTargets: pendingPlanTargets,
          selectedPaymentMethodId: paymentMethodId,
          previousDefaultPaymentMethodId,
        });
      }
    }

    let result;
    if (plansArray.length > 1) {
      result = await processMultiplePlans(
        user,
        plansArray,
        workspacePlan,
        workspaceId,
        planName,
        paymentMethodId,
        paymentMethodType,
        { promoCode, couponCode }
      );
    } else if (plansArray.length === 1) {
      if (plan?.category === BillingCategory.SendingWarmup) {
        try {
          result = await processWarmupPlanUpdate(
            user,
            plan,
            workspacePlan,
            workspaceId,
            paymentMethodId,
            paymentMethodType,
            { promoCode, couponCode }
          );
        } catch (e) {
          try {
            result = await processNewSubscription(
              user,
              plan,
              workspacePlan,
              workspaceId,
              planName,
              "",
              paymentMethodId,
              paymentMethodType,
              { promoCode, couponCode }
            );
          } catch {
            throw e;
          }
        }
      } else if (plan?.category === BillingCategory.Leads) {
        if (workspacePlan?.subscription?.leads?.id) {
          result = await processLeadsPlanUpdate(
            user,
            plan,
            workspacePlan,
            workspaceId,
            paymentMethodId,
            paymentMethodType,
            { promoCode, couponCode }
          );
        } else {
          result = await processNewSubscription(
            user,
            plan,
            workspacePlan,
            workspaceId,
            planName,
            "",
            paymentMethodId,
            paymentMethodType,
            { promoCode, couponCode }
          );
        }
      } else if (plan?.category === BillingCategory.AddOns) {
        result = await buyAddons(
          plan,
          workspaceId,
          plan?.quantity || 1,
          false,
          paymentMethodId,
          paymentMethodType
        );
      } else {
        result = await processNewSubscription(
          user,
          plan,
          workspacePlan,
          workspaceId,
          planName,
          "",
          paymentMethodId,
          paymentMethodType,
          { promoCode, couponCode }
        );
      }
    } else {
      result = { errorMsg: "No plans provided for update" };
    }

    if (result?.errorMsg) {
      await restorePreviousDefaultPaymentMethodIfNeeded();
    }
    if (
      pendingAttemptSubscriptionIds.length > 0 &&
      !result?.errorMsg &&
      !result?.requiresAction
    ) {
      await clearPaymentMethodUpgradeAttempts(workspaceId, pendingAttemptSubscriptionIds);
    }

    return result;
  } catch (e) {
    if (stripeCustomerId && selectedPaymentMethodSetAsDefault) {
      try {
        await stripe.customers.update(stripeCustomerId, {
          invoice_settings: {
            default_payment_method: previousDefaultPaymentMethodId || null,
          },
        });
      } catch (restoreError) {
        rollbar.error("updatePlan:restorePreviousDefaultPaymentMethod", restoreError);
      }

      if (pendingAttemptSubscriptionIds.length > 0) {
        await clearPaymentMethodUpgradeAttempts(workspaceId, pendingAttemptSubscriptionIds);
      }
    }
    rollbar.error("updatePlan", e);
    return {
      errorMsg: `Issue in updating plan: ${e.message}. Contact support.`,
    };
  }
}

async function processMultiplePlans(
  user,
  plans,
  workspacePlan,
  workspaceId,
  planName,
  paymentMethodId = null,
  paymentMethodType = null,
  { promoCode = null, couponCode = null } = {}
) {
  let stripeCustomerId;

  if (workspacePlan?.stripeCustomerId) {
    stripeCustomerId = workspacePlan.stripeCustomerId;
  } else if (!workspacePlan && user?.appSumoCode && user?.assignedPlan) {
    stripeCustomerId = await createUserPlan(user, user?.assignedPlan, workspaceId);
  } else if (!workspacePlan && user?.isEarlyBirdAccessUser) {
    stripeCustomerId = await createUserPlan(user, user?.assignedPlan, workspaceId);
  } else if (!workspacePlan) {
    stripeCustomerId = await createUserPlan(user, user?.assignedPlan, workspaceId, false);
  }

  const warmupPlans = plans.filter(p => p?.category === BillingCategory.SendingWarmup);
  const leadsPlans = plans.filter(p => p?.category === BillingCategory.Leads);
  const addonPlans = plans.filter(p => p?.category === BillingCategory.AddOns);
  const otherPlans = plans.filter(
    p =>
      p?.category !== BillingCategory.SendingWarmup &&
      p?.category !== BillingCategory.Leads &&
      p?.category !== BillingCategory.AddOns
  );

  const hasWarmupSubscription = workspacePlan?.subscription?.sendingWarmup?.id;
  const hasLeadsSubscription = workspacePlan?.subscription?.leads?.id;
  const useManualFlow = Boolean(paymentMethodId);
  const results = [];
  const deferredAddonPlans = [];
  // Handle updates to existing subscriptions
  const isSameSubscription =
    hasWarmupSubscription &&
    hasLeadsSubscription &&
    hasWarmupSubscription === hasLeadsSubscription &&
    warmupPlans.length > 0 &&
    leadsPlans.length > 0;

  if (isSameSubscription) {
    // Combined update: warmup + leads + addons on the same subscription → one Stripe call
    const warmupPlan = warmupPlans[0];
    const leadsPlan = leadsPlans[0];
    if (!warmupPlan?.priceId || !leadsPlan?.priceId) {
      results.push({ errorMsg: 'Invalid plan: priceId is required' });
    } else {
      const result = await processCombinedPlanUpdate(
        user, warmupPlan, leadsPlan, workspacePlan, workspaceId, paymentMethodId, paymentMethodType, addonPlans, { promoCode, couponCode }
      );
      if (result?.requiresAction) return result;
      results.push(result);
    }
  } else {
    if (hasWarmupSubscription && warmupPlans.length > 0) {
      for (const plan of warmupPlans) {
        if (!plan?.priceId) {
          results.push({ errorMsg: 'Invalid warmup plan: priceId is required' });
          continue;
        }
        const result = await processWarmupPlanUpdate(
          user, plan, workspacePlan, workspaceId, paymentMethodId, paymentMethodType
        );
        if (result?.requiresAction) return result;
        results.push(result);
      }
    }

    if (hasLeadsSubscription && leadsPlans.length > 0) {
      for (const plan of leadsPlans) {
        if (!plan?.priceId) {
          results.push({ errorMsg: 'Invalid leads plan: priceId is required' });
          continue;
        }
        const result = await processLeadsPlanUpdate(
          user, plan, workspacePlan, workspaceId, paymentMethodId, paymentMethodType
        );
        if (result?.requiresAction) return result;
        results.push(result);
      }
    }
  }

  // Handle add-ons (skip if already included in combined update)
  if (addonPlans.length > 0 && !isSameSubscription) {
    for (const plan of addonPlans) {
      if (!plan?.priceId) {
        results.push({ errorMsg: 'Invalid add-on plan: priceId is required' });
        continue;
      }

      if (useManualFlow) {
        const hasMasterSubscription =
          workspacePlan?.subscription?.sendingWarmup?.id ||
          workspacePlan?.subscription?.leads?.id;

        if (!hasMasterSubscription) {
          deferredAddonPlans.push(plan);
          continue;
        }

        const result = await buyAddons(
          plan,
          workspaceId,
          plan?.quantity || 1,
          false,
          paymentMethodId,
          paymentMethodType
        );
        if (result?.errorMsg) {
          results.push(result);
        } else if (result?.requiresAction) {
          return result;
        } else if (result?.url) {
          results.push({ url: result.url });
        } else {
          results.push({ success: true, addon: result });
        }
        continue;
      }

      const result = await buyAddons(plan, workspaceId, plan?.quantity || 1, true);
      if (result?.errorMsg) {
        results.push(result);
      } else {
        results.push({ success: true, addon: result });
      }
    }
  }

  const addOnPlansList = results.filter(plan => plan.success && plan?.addon?.plan?.category === BillingCategory.AddOns).map(plan => {
      return {
        priceId: plan?.addon?.plan.priceId,
        quantity: plan?.addon?.quantity || 1,
        ...plan?.addon?.plan
      };
    });
    
  const newPlans = [
    ...(hasWarmupSubscription ? [] : warmupPlans),
    ...addOnPlansList,
    ...(hasLeadsSubscription ? [] : leadsPlans),
    ...otherPlans
  ];

  if (useManualFlow) {
    const newCorePlans = [
      ...(hasWarmupSubscription ? [] : warmupPlans),
      ...(hasLeadsSubscription ? [] : leadsPlans),
      ...otherPlans
    ];

    const shouldCreateCombinedManualSubscription =
      newCorePlans.length > 0 &&
      (newCorePlans.length > 1 || deferredAddonPlans.length > 0);
    const plansForManualSubscription = shouldCreateCombinedManualSubscription
      ? [...newCorePlans, ...deferredAddonPlans]
      : newCorePlans;
    const deferredAddonsHandledInCombinedFlow =
      shouldCreateCombinedManualSubscription && deferredAddonPlans.length > 0;

    if (plansForManualSubscription.length > 1) {
      const result = await processNewCorePlansSubscription(
        user,
        plansForManualSubscription,
        workspacePlan,
        workspaceId,
        paymentMethodId,
        paymentMethodType,
        { promoCode, couponCode }
      );
      if (result?.errorMsg) {
        results.push(result);
      } else if (result?.requiresAction) {
        return result;
      } else {
        results.push(result);
      }
    } else {
      for (const plan of newCorePlans) {
        const result = await processNewSubscription(
          user,
          plan,
          workspacePlan,
          workspaceId,
          planName,
          "",
          paymentMethodId,
          paymentMethodType
        );
        if (result?.errorMsg) {
          results.push(result);
        } else if (result?.requiresAction) {
          return result;
        } else {
          results.push(result);
        }
      }
    }

    if (deferredAddonPlans.length > 0 && !deferredAddonsHandledInCombinedFlow) {
      for (const plan of deferredAddonPlans) {
        const addonResult = await buyAddons(
          plan,
          workspaceId,
          plan?.quantity || 1,
          false,
          paymentMethodId,
          paymentMethodType
        );
        if (addonResult?.errorMsg) {
          results.push(addonResult);
        } else if (addonResult?.requiresAction) {
          return addonResult;
        } else if (addonResult?.url) {
          results.push({ url: addonResult.url });
        } else {
          results.push({ success: true, addon: addonResult });
        }
      }
    }
  } else if (newPlans.length > 0) {
    results.push({
      errorMsg: "paymentMethodId is required. Checkout Session flow is disabled for plan updates.",
    });
  }

  // Handle errors
  const errors = results.filter(r => r?.errorMsg).map(r => r.errorMsg);
  if (errors.length > 0) {
    return { errorMsg: errors.join(', ') };
  }

  const actionRequired = results.find(r => r?.requiresAction);
  if (actionRequired) {
    return actionRequired;
  }

  const urls = results.filter(r => r?.url).map(r => r.url);
  if (urls.length > 0) {
    return { url: urls[0] };
  }

  // Return the first successful structured response, or a generic success
  const successResult = results.find(r => r?.success);
  return successResult || { success: true };
}


function getSubscriptionActionRequiredResponse(subscription) {
  const paymentIntent = subscription?.latest_invoice?.payment_intent;
  // basil may return confirmation_secret instead of client_secret on payment_intent
  const confirmationSecret = subscription?.latest_invoice?.confirmation_secret;
  const status = paymentIntent?.status;

  // Fallback: if subscription is incomplete but we can't find payment_intent (e.g. basil response),
  // still return action required
  if (subscription?.status === "incomplete" && !paymentIntent) {
    return {
      requiresAction: true,
      subscriptionId: subscription?.id,
      subscriptionStatus: subscription?.status,
      paymentIntentStatus: "requires_payment_method",
      clientSecret: confirmationSecret?.client_secret || null,
    };
  }

  if (!paymentIntent || !status) return null;

  if (["requires_action", "requires_confirmation", "requires_payment_method"].includes(status)) {
    return {
      requiresAction: true,
      subscriptionId: subscription?.id,
      subscriptionStatus: subscription?.status,
      paymentIntentStatus: status,
      clientSecret: paymentIntent?.client_secret || confirmationSecret?.client_secret || null,
    };
  }

  return null;
}

function getAddonQuantityFromMetadata(metadata) {
  const qty = Number(metadata?.addon_quantity ?? 0);
  if (!Number.isInteger(qty) || qty <= 0) return 0;
  return qty;
}

function getAddonTxnIdFromMetadata(metadata) {
  const txnId = String(metadata?.addon_txn_id || "").trim();
  return txnId || null;
}

function normalizeAddonPlanType(period) {
  const normalized = String(period || "").toLowerCase();
  if (normalized === "year" || normalized === "yearly") return "yearly";
  if (normalized === "month" || normalized === "monthly") return "monthly";
  return normalized || "monthly";
}

async function updateSubscriptionWithFlexibleBilling(subscriptionId, updateParams) {
  try {
    return await stripe.subscriptions.update(subscriptionId, updateParams);
  } catch (e) {
    if (e.message && e.message.includes("same `recurring.interval`")) {
      await stripe.subscriptions.update(subscriptionId, { billing_mode: { type: "flexible" } }, { apiVersion: "2025-06-30.basil" });
      return await stripe.subscriptions.update(subscriptionId, updateParams);
    }
    throw e;
  }
}

function sumActiveAddonCredits(addons = []) {
  return {};
}

async function getSubscriptionItemIdSet(subscriptionId) {
  if (!subscriptionId) return new Set();
  try {
    const subscription = await stripe.subscriptions.retrieve(subscriptionId, {
      expand: ["items.data"],
    });
    const ids = (subscription?.items?.data || [])
      .map((item) => item?.id)
      .filter(Boolean);
    return new Set(ids);
  } catch (error) {
    return new Set();
  }
}

async function updateAddonLockStateForSubscription(
  userPlan,
  subscriptionId,
  { mode = "lock", reason = null } = {}
) {
  if (!userPlan || !subscriptionId || !Array.isArray(userPlan?.addons) || userPlan.addons.length === 0) {
    return false;
  }

  const subscriptionItemIds = await getSubscriptionItemIdSet(subscriptionId);
  if (subscriptionItemIds.size === 0) return false;
  if (!userPlan.planUsage || typeof userPlan.planUsage !== "object") {
    userPlan.planUsage = {};
  }

  let changed = false;

  for (const addon of userPlan.addons) {
    if (!addon?.subscriptionId || !subscriptionItemIds.has(addon.subscriptionId) || addon?.active === false) {
      continue;
    }

    const addonName = addon?.name;
    if (!addonName) continue;

    if (mode === "lock") {
      if (addon?.isLocked) continue;
      const currentCredits = Number(userPlan?.planUsage?.[addonName] || 0);
      const deduction = Math.max(0, Math.min(currentCredits, Number(addon?.quantity || 0)));
      userPlan.planUsage[addonName] = currentCredits - deduction;
      addon.lockedCreditDeduction = deduction;
      addon.isLocked = true;
      addon.lockReason = reason || "Payment failed. Please update your payment method to unlock features.";
      changed = true;
      continue;
    }

    if (mode === "unlock") {
      if (!addon?.isLocked) continue;
      const restoreCredits = Math.max(0, Number(addon?.lockedCreditDeduction || 0));
      const currentCredits = Number(userPlan?.planUsage?.[addonName] || 0);
      if (restoreCredits > 0) {
        userPlan.planUsage[addonName] = currentCredits + restoreCredits;
      }
      addon.lockedCreditDeduction = 0;
      addon.isLocked = false;
      addon.lockReason = null;
      changed = true;
      continue;
    }

    if (mode === "deactivate") {
      const currentCredits = Number(userPlan?.planUsage?.[addonName] || 0);
      const quantity = Math.max(0, Number(addon?.quantity || 0));
      const alreadyDeducted = Math.max(0, Number(addon?.lockedCreditDeduction || 0));
      const remainingToDeduct = Math.max(0, quantity - alreadyDeducted);
      const deduction = Math.max(0, Math.min(currentCredits, remainingToDeduct));
      if (deduction > 0) {
        userPlan.planUsage[addonName] = currentCredits - deduction;
      }
      addon.lockedCreditDeduction = 0;
      addon.isLocked = false;
      addon.lockReason = null;
      addon.active = false;
      changed = true;
    }
  }

  if (!changed) return false;
  userPlan.markModified("addons");
  userPlan.markModified("planUsage");
  return true;
}

async function hasActiveAddonsForSubscription(userPlan, subscriptionId) {
  if (!userPlan || !subscriptionId || !Array.isArray(userPlan?.addons) || userPlan.addons.length === 0) {
    return false;
  }
  const subscriptionItemIds = await getSubscriptionItemIdSet(subscriptionId);
  if (subscriptionItemIds.size === 0) return false;
  return userPlan.addons.some(
    (addon) => addon?.active !== false && addon?.subscriptionId && subscriptionItemIds.has(addon.subscriptionId)
  );
}

/**
 * Top-up planUsage with ceiling cap.
 * newValue[key] = min(current[key] + triggerCredits[key], ceiling[key])
 * ceiling = sum of all non-expired plan features + non-expired addon quantities
 */
async function topUpPlanUsage(workspace, triggerCredits = {}, oldCredits = null) {
  const workspacePlan = await WorkspacePlan.findOne({ workspace }).lean();
  if (!workspacePlan) return null;

  const now = new Date();
  const ceiling = {};

  // Add non-expired base plan features to ceiling
  const warmupSub = workspacePlan?.subscription?.sendingWarmup;
  const leadsSub = workspacePlan?.subscription?.leads;

  if (warmupSub?.planId && warmupSub?.expiresAt && new Date(warmupSub.expiresAt) > now) {
    const warmupPlan = await Plan.findOne({ priceId: warmupSub.planId }).lean();
    for (const [key, val] of Object.entries(warmupPlan?.features || {})) {
      if (val == null || val === 0 || val === false) continue;
      const mapped = key === "monthlyLeads" ? "leadsCredits" : key;
      ceiling[mapped] = (ceiling[mapped] || 0) + val;
    }
  }

  if (leadsSub?.planId && leadsSub?.expiresAt && new Date(leadsSub.expiresAt) > now) {
    const leadsPlan = await Plan.findOne({ priceId: leadsSub.planId }).lean();
    for (const [key, val] of Object.entries(leadsPlan?.features || {})) {
      if (val == null || val === 0 || val === false) continue;
      const mapped = key === "monthlyLeads" ? "leadsCredits" : key;
      ceiling[mapped] = (ceiling[mapped] || 0) + val;
    }
  }

  // Add non-expired addon quantities to ceiling
  for (const addon of (workspacePlan.addons || [])) {
    if (!addon.name || !addon.expiresAt || new Date(addon.expiresAt) <= now) continue;
    ceiling[addon.name] = (ceiling[addon.name] || 0) + (addon.quantity || 0);
  }

  // Calculate new values
  // Renewal: min(current + trigger, ceiling)
  // Upgrade: min(current - oldCredits + trigger, ceiling)
  const setObj = {};
  const currentUsage = workspacePlan.planUsage || {};
  for (const [key, triggerVal] of Object.entries(triggerCredits)) {
    if (triggerVal == null || triggerVal === 0 || triggerVal === false) continue;
    const mapped = key === "monthlyLeads" ? "leadsCredits" : key;
    const current = currentUsage[mapped] || 0;
    const cap = ceiling[mapped] || 0;
    const oldVal = oldCredits ? (oldCredits[key] || oldCredits[mapped] || 0) : 0;
    const newVal = oldCredits
      ? Math.min(Math.max(current - oldVal + triggerVal, 0), cap)
      : Math.min(current + triggerVal, cap);
    if (newVal !== current) {
      setObj[`planUsage.${mapped}`] = newVal;
    }
  }

  if (Object.keys(setObj).length === 0) return workspacePlan;

  return await WorkspacePlan.findOneAndUpdate(
    { workspace },
    { $set: setObj },
    { new: true }
  );
}

function buildAddonMetadata(validPlans, subscription) {
  const addonPlans = (validPlans || []).filter(
    (plan) => plan?.category === BillingCategory.AddOns && plan?.priceId
  );
  if (!addonPlans.length) return null;

  const addonPriceIds = [...new Set(addonPlans.map((plan) => plan.priceId))];
  const addonItemIds = (subscription?.items?.data || [])
    .filter((item) => addonPriceIds.includes(item?.price?.id))
    .map((item) => item?.id)
    .filter(Boolean);

  return {
    version: "v1",
    flow: "plan_and_usage",
  };
}

async function processNewCorePlansSubscription(
  user,
  plans,
  workspacePlan,
  workspaceId,
  paymentMethodId = null,
  paymentMethodType = null,
  { promoCode = null, couponCode = null } = {}
) {
  try {
    if (!Array.isArray(plans) || plans.length < 2) {
      return { errorMsg: "At least two plans are required for combined subscription flow" };
    }

    const validPlans = plans.filter(plan => plan?.priceId);
    if (validPlans.length !== plans.length) {
      return { errorMsg: "Invalid plan: priceId is required" };
    }

    let activeWorkspacePlan = workspacePlan;
    let stripeCustomerId = activeWorkspacePlan?.stripeCustomerId;

    if (!stripeCustomerId) {
      stripeCustomerId = await createUserPlan(
        user,
        user?.assignedPlan,
        workspaceId,
        false
      );
      activeWorkspacePlan = await WorkspacePlan.findOne({ workspace: workspaceId });
    }

    if (!activeWorkspacePlan) {
      return { errorMsg: "Workspace plan not found for combined subscription" };
    }

    const lineItems = validPlans.map(plan => {
      const rawQty = plan.quantity || 1;
      const isYearlyAddon =
        plan?.category === BillingCategory.AddOns &&
        plan?.billingPeriod === BillingPeriod.Yearly;
      return {
        price: plan.priceId,
        quantity: isYearlyAddon ? rawQty * 12 : rawQty
      };
    });

    const resolvedCoupon = await resolveCouponCode(couponCode, promoCode);
    paymentMethodId = await resolvePaymentMethodId(stripeCustomerId, paymentMethodId);

    // Create with basil to enable flexible billing (monthly+yearly in same sub)
    const createdSub = await stripe.subscriptions.create({
      customer: stripeCustomerId,
      items: lineItems,
      billing_mode: { type: "flexible" },
      ...(paymentMethodId ? { default_payment_method: paymentMethodId } : {}),
      ...(resolvedCoupon ? { discounts: [resolvedCoupon?.promotion_code ? { promotion_code: resolvedCoupon.promotion_code } : { coupon: resolvedCoupon }] } : {}),
      payment_behavior: "default_incomplete",
      payment_settings: {
        save_default_payment_method: "on_subscription",
        payment_method_types: null,
      },
      metadata: {
        version: "v1",
        flow: "plan_and_usage"
      }
    }, {
      apiVersion: "2025-06-30.basil",
    });

    // Re-retrieve with default API version so expand works correctly
    const subscription = await stripe.subscriptions.retrieve(createdSub.id, {
      expand: ["latest_invoice.payment_intent"],
    });



    const addonMetadata = buildAddonMetadata(validPlans, subscription);
    if (addonMetadata) {
      await stripe.subscriptions.update(subscription.id, {
        metadata: addonMetadata,
      });
      const addonPriceIds = validPlans
        .filter((plan) => plan?.category === BillingCategory.AddOns && plan?.priceId)
        .map((plan) => plan.priceId);
      const addonQuantityByPriceId = new Map(
        validPlans
          .filter((plan) => plan?.category === BillingCategory.AddOns && plan?.priceId)
          .map((plan) => [plan.priceId, Number(plan?.quantity || 1)])
      );
      const addonTxnIdByPriceId = new Map(
        validPlans
          .filter((plan) => plan?.category === BillingCategory.AddOns && plan?.priceId)
          .map((plan) => [plan.priceId, crypto.randomUUID()])
      );
      const addonPriceIdSet = new Set(addonPriceIds);
      for (const item of subscription?.items?.data || []) {
        const itemId = item?.id;
        const priceId = item?.price?.id || item?.plan?.id || "";
        const nickname = item?.price?.nickname ?? item?.plan?.nickname ?? null;
        if (!itemId) continue;
        if (!addonPriceIdSet.has(priceId) && nickname != null) continue;
        await stripe.subscriptionItems.update(itemId, {
          metadata: {
            version: "v1",
            flow: "buy_addons",
            addon_price_id: priceId,
            addon_subscription_item_id: itemId,
            addon_quantity: String(addonQuantityByPriceId.get(priceId) || 1),
            addon_txn_id: addonTxnIdByPriceId.get(priceId) || "",
          },
        });
      }
    }

    const actionRequiredResponse = getSubscriptionActionRequiredResponse(subscription);
    if (actionRequiredResponse) {
      return {
        ...actionRequiredResponse,
        paymentMethodId: paymentMethodId || null,
        paymentMethodType: paymentMethodType || null
      };
    }

    const warmupPlan = validPlans.find(plan => plan?.category === BillingCategory.SendingWarmup);
    const leadsPlan = validPlans.find(plan => plan?.category === BillingCategory.Leads);

    const expiresAt = new Date(subscription.current_period_end * 1000);

    if (warmupPlan) {
      activeWorkspacePlan.subscription.sendingWarmup = {
        id: subscription.id,
        planId: warmupPlan.priceId,
        active: subscription.status === "active",
        expiresAt,
        resetDate: moment().add(30, "days").toDate(),
        planType: warmupPlan.billingPeriod || "monthly",
      };
    }

    if (leadsPlan) {
      activeWorkspacePlan.subscription.leads = {
        id: subscription.id,
        planId: leadsPlan.priceId,
        active: subscription.status === "active",
        expiresAt,
        resetDate: moment().add(30, "days").toDate(),
        planType: leadsPlan.billingPeriod || "monthly",
      };
    }

    const createdPlans = await Plan.find({
      priceId: { $in: validPlans.map(plan => plan.priceId) }
    });
    const planUsageByUser = await findUserPlanUsage(activeWorkspacePlan?.workspace);
    const addonCredits = sumActiveAddonCredits(planUsageByUser?.addons);
    const planFeature = (key) =>
      Math.max(...createdPlans.map(plan => plan?.features?.[key] ?? 0)) + (addonCredits[key] || 0);

    const updateData = {
      activeLeads: planFeature("activeLeads"),
      savedContacts: planFeature("savedContacts"),
      dealPipeline: planFeature("dealPipeline"),
      emailAccountsLimit: planFeature("emailAccountsLimit"),
      dataEnrichmentCredits: planFeature("dataEnrichmentCredits"),
      buyerIntendDataTopiscs: planFeature("buyerIntendDataTopiscs"),
      monthlyEmails: planFeature("monthlyEmails"),
      aiWriterCredits: planFeature("aiWriterCredits"),
      emailWarmup:
        createdPlans.some(plan => plan?.features?.emailWarmup === true) ||
        Boolean(planUsageByUser?.emailWarmup),
      premiumSupport:
        createdPlans.some(plan => plan?.features?.premiumSupport === true) ||
        Boolean(planUsageByUser?.premiumSupport),
      linkedinCredits: planFeature("linkedinCredits"),
    };

    await updateUserUsage(activeWorkspacePlan?.workspace, updateData);
    activeWorkspacePlan.updatedAt = new Date();
    await activeWorkspacePlan.save();

    const paymentIntent = subscription?.latest_invoice?.payment_intent || null;
    const requiresAction =
      ["requires_action", "requires_confirmation", "requires_payment_method"].includes(
        paymentIntent?.status
      );

    return {
      success: true,
      subscriptionId: subscription.id,
      paymentMethodId: paymentMethodId || null,
      paymentMethodType: paymentMethodType || null,
      clientSecret: paymentIntent?.client_secret || null,
      requiresAction
    };
  } catch (error) {
    rollbar.error("processNewCorePlansSubscription", error);
    return { errorMsg: `Failed to create combined subscription: ${error.message}` };
  }
}

async function processWarmupPlanUpdate(
  user,
  plan,
  workspacePlan,
  workspaceId,
  paymentMethodId = null,
  paymentMethodType = null,
  { promoCode = null, couponCode = null } = {}
) {
  if (!workspacePlan?.subscription?.sendingWarmup?.id) {
    throw new Error("No existing warmup subscription found for update");
    }

  try {
    const subscription = await stripe.subscriptions.retrieve(
      workspacePlan.subscription.sendingWarmup.id
    );

    const currentPlan = await Plan.findOne({ priceId: workspacePlan?.subscription?.sendingWarmup?.planId });
    const subscriptionItems = subscription?.items?.data || [];
    const subscriptionPriceIds = subscriptionItems.map((item) => item?.price?.id).filter(Boolean);
    const itemPlans = await Plan.find({ priceId: { $in: subscriptionPriceIds } }).lean();
    const itemCategoryByPriceId = new Map(itemPlans.map((p) => [p.priceId, p.category]));
    const normalizeCategory = (value = "") =>
      String(value).toLowerCase().replace(/[^a-z]/g, "");
    const WARMUP_CATEGORY_NORMALIZED = normalizeCategory(BillingCategory.SendingWarmup);

    const matchedWarmupItem =
      subscriptionItems.find((item) => item?.price?.id === workspacePlan?.subscription?.sendingWarmup?.planId) ||
      subscriptionItems.find((item) => item?.price?.id === plan?.priceId) ||
      subscriptionItems.find(
        (item) => normalizeCategory(itemCategoryByPriceId.get(item?.price?.id)) === WARMUP_CATEGORY_NORMALIZED
      ) ||
      (workspacePlan?.subscription?.leads?.planId
        ? subscriptionItems.find((item) => item?.price?.id !== workspacePlan.subscription.leads.planId)
        : null) ||
      (subscriptionItems.length === 1 ? subscriptionItems[0] : null);
    const subscriptionItemId = matchedWarmupItem?.id;

    if (!subscriptionItemId) {
      return { errorMsg: "Invalid subscription item for warmup plan update" };
    }

    const resolvedCoupon = await resolveCouponCode(couponCode, promoCode);
    paymentMethodId = await resolvePaymentMethodId(workspacePlan.stripeCustomerId, paymentMethodId);
    const updated = await updateSubscriptionWithFlexibleBilling(
      workspacePlan.subscription.sendingWarmup.id,
      {
        items: [{
          id: subscriptionItemId,
          price: plan?.priceId,
          quantity: 1
        }],
        ...(resolvedCoupon ? { discounts: [resolvedCoupon?.promotion_code ? { promotion_code: resolvedCoupon.promotion_code } : { coupon: resolvedCoupon }] } : {}),
        expand: ["latest_invoice.payment_intent"],
        payment_behavior: "pending_if_incomplete",
        proration_behavior: 'create_prorations',
        billing_cycle_anchor: 'now'
      }
    );

    const actionRequiredResponse = getSubscriptionActionRequiredResponse(updated);
    if (actionRequiredResponse) {
      return {
        ...actionRequiredResponse,
        paymentMethodId: paymentMethodId || null,
        paymentMethodType: paymentMethodType || null
      };
    }

    workspacePlan.subscription.sendingWarmup.planId = plan?.priceId ?? workspacePlan.subscription.sendingWarmup.planId;
    workspacePlan.subscription.sendingWarmup.active = updated?.status === "active";
    workspacePlan.subscription.sendingWarmup.expiresAt = updated?.current_period_end
      ? new Date(updated.current_period_end * 1000)
      : workspacePlan.subscription.sendingWarmup.expiresAt;
    workspacePlan.subscription.sendingWarmup.resetDate = moment().add(30, "days").toDate();
    workspacePlan.subscription.sendingWarmup.planType = plan?.billingPeriod ?? workspacePlan.subscription.sendingWarmup.planType;

    const newPlan = await Plan.findOne({ priceId: plan?.priceId });
    const planUsageByUser = await findUserPlanUsage(workspacePlan?.workspace);
    const addonCredits = sumActiveAddonCredits(planUsageByUser?.addons);

    const updateData = {
      activeLeads: (newPlan?.features?.activeLeads ?? 0) + (addonCredits.activeLeads || 0),
      savedContacts: (newPlan?.features?.savedContacts ?? 0) + (addonCredits.savedContacts || 0),
      dealPipeline: (newPlan?.features?.dealPipeline ?? 0) + (addonCredits.dealPipeline || 0),
      emailAccountsLimit: (newPlan?.features?.emailAccountsLimit ?? 0) + (addonCredits.emailAccountsLimit || 0),
      dataEnrichmentCredits: (newPlan?.features?.dataEnrichmentCredits ?? 0) + (addonCredits.dataEnrichmentCredits || 0),
      buyerIntendDataTopiscs: (newPlan?.features?.buyerIntendDataTopiscs ?? 0) + (addonCredits.buyerIntendDataTopiscs || 0),
      monthlyEmails: (newPlan?.features?.monthlyEmails ?? 0) + (addonCredits.monthlyEmails || 0),
      aiWriterCredits: (newPlan?.features?.aiWriterCredits ?? 0) + (addonCredits.aiWriterCredits || 0),
      emailWarmup: newPlan?.features?.emailWarmup ?? planUsageByUser?.emailWarmup ?? false,
      premiumSupport: newPlan?.features?.premiumSupport ?? planUsageByUser?.premiumSupport ?? false,
      linkedinCredits: (newPlan?.features?.linkedinCredits ?? 0) + (addonCredits.linkedinCredits || 0),
    };

    await updateUserUsage(workspacePlan?.workspace, updateData);
    workspacePlan.updatedAt = new Date(); // Update timestamp
    await workspacePlan.save();

    const paymentIntent = updated?.latest_invoice?.payment_intent || null;
    return {
      success: true,
      subscriptionId: updated?.id,
      paymentMethodId: paymentMethodId || null,
      paymentMethodType: paymentMethodType || null,
      clientSecret: paymentIntent?.client_secret || null,
      requiresAction: false
    };
  } catch (e) {
    rollbar.error('processWarmupPlanUpdate', e);
    if (e.code === 'resource_missing') {
            return await processNewSubscription(
              user,
              plan,
              workspacePlan,
              workspaceId,
              null,
              "",
              paymentMethodId,
              paymentMethodType
            );
             }
      throw e;  }
}

async function processLeadsPlanUpdate(
  user,
  plan,
  workspacePlan,
  workspaceId,
  paymentMethodId = null,
  paymentMethodType = null,
  { promoCode = null, couponCode = null } = {}
) {
  if (!workspacePlan?.subscription?.leads?.id) {
    return { errorMsg: "No existing leads subscription found for update" };
  }

  try {
    const subscription = await stripe.subscriptions.retrieve(
      workspacePlan.subscription.leads.id
    );

    const subscriptionItems = subscription?.items?.data || [];
    const subscriptionPriceIds = subscriptionItems.map((item) => item?.price?.id).filter(Boolean);
    const itemPlans = await Plan.find({ priceId: { $in: subscriptionPriceIds } }).lean();
    const itemCategoryByPriceId = new Map(itemPlans.map((p) => [p.priceId, p.category]));
    const normalizeCategory = (value = "") =>
      String(value).toLowerCase().replace(/[^a-z]/g, "");
    const LEADS_CATEGORY_NORMALIZED = normalizeCategory(BillingCategory.Leads);

    const matchedLeadsItem =
      subscriptionItems.find((item) => item?.price?.id === workspacePlan?.subscription?.leads?.planId) ||
      subscriptionItems.find((item) => item?.price?.id === plan?.priceId) ||
      subscriptionItems.find(
        (item) => normalizeCategory(itemCategoryByPriceId.get(item?.price?.id)) === LEADS_CATEGORY_NORMALIZED
      ) ||
      (workspacePlan?.subscription?.sendingWarmup?.planId
        ? subscriptionItems.find((item) => item?.price?.id !== workspacePlan.subscription.sendingWarmup.planId)
        : null) ||
      (subscriptionItems.length === 1 ? subscriptionItems[0] : null);
    const subscriptionItemId = matchedLeadsItem?.id;

    if (!subscriptionItemId) {
      return { errorMsg: "Invalid subscription item for leads plan update" };
    }

    const resolvedCoupon = await resolveCouponCode(couponCode, promoCode);
    paymentMethodId = await resolvePaymentMethodId(workspacePlan.stripeCustomerId, paymentMethodId);
    const updated = await updateSubscriptionWithFlexibleBilling(
      workspacePlan.subscription.leads.id,
      {
        items: [{
          id: subscriptionItemId,
          price: plan?.priceId,
          quantity: 1
        }],
        ...(resolvedCoupon ? { discounts: [resolvedCoupon?.promotion_code ? { promotion_code: resolvedCoupon.promotion_code } : { coupon: resolvedCoupon }] } : {}),
        expand: ["latest_invoice.payment_intent"],
        payment_behavior: "pending_if_incomplete",
        proration_behavior: 'create_prorations',
        billing_cycle_anchor: 'now'
      }
    );

    const actionRequiredResponse = getSubscriptionActionRequiredResponse(updated);
    if (actionRequiredResponse) {
      return {
        ...actionRequiredResponse,
        paymentMethodId: paymentMethodId || null,
        paymentMethodType: paymentMethodType || null
      };
    }

    workspacePlan.subscription.leads.planId = plan?.priceId ?? workspacePlan.subscription.leads.planId;
    workspacePlan.subscription.leads.active = updated?.status === "active";
    workspacePlan.subscription.leads.expiresAt = updated?.current_period_end
      ? new Date(updated.current_period_end * 1000)
      : workspacePlan.subscription.leads.expiresAt;
    workspacePlan.subscription.leads.resetDate = moment().add(30, "days").toDate();
    workspacePlan.subscription.leads.planType = plan?.billingPeriod ?? workspacePlan.subscription.leads.planType;

    const newPlan = await Plan.findOne({ priceId: plan?.priceId });
    const planUsageByUser = await findUserPlanUsage(workspacePlan?.workspace);
    const addonCredits = sumActiveAddonCredits(planUsageByUser?.addons);

    await updateUserUsage(workspacePlan?.workspace, {
      leadsCredits: (newPlan?.features?.leadsCredits ?? newPlan?.features?.monthlyLeads ?? 0) + (addonCredits.leadsCredits || 0),
    });

    workspacePlan.updatedAt = new Date();
    await workspacePlan.save();

    const paymentIntent = updated?.latest_invoice?.payment_intent || null;
    return {
      success: true,
      subscriptionId: updated?.id,
      paymentMethodId: paymentMethodId || null,
      paymentMethodType: paymentMethodType || null,
      clientSecret: paymentIntent?.client_secret || null,
      requiresAction: false
    };
  } catch (e) {
    return { errorMsg: `Failed to update leads plan: ${e.message}` };
  }
}

async function processCombinedPlanUpdate(
  user, warmupPlan, leadsPlan, workspacePlan, workspaceId, paymentMethodId = null, paymentMethodType = null, addonPlans = [], { promoCode = null, couponCode = null } = {}
) {
  const subscriptionId = workspacePlan.subscription.sendingWarmup.id;
  const resolvedCoupon = await resolveCouponCode(couponCode, promoCode);

  try {
    const subscription = await stripe.subscriptions.retrieve(subscriptionId);
    const subscriptionItems = subscription?.items?.data || [];
    const subscriptionPriceIds = subscriptionItems.map((item) => item?.price?.id).filter(Boolean);
    const itemPlans = await Plan.find({ priceId: { $in: subscriptionPriceIds } }).lean();
    const itemCategoryByPriceId = new Map(itemPlans.map((p) => [p.priceId, p.category]));
    const normalizeCategory = (value = "") => String(value).toLowerCase().replace(/[^a-z]/g, "");

    // Match warmup item
    const warmupItemId = (
      subscriptionItems.find((i) => i?.price?.id === workspacePlan.subscription.sendingWarmup.planId) ||
      subscriptionItems.find((i) => normalizeCategory(itemCategoryByPriceId.get(i?.price?.id)) === normalizeCategory(BillingCategory.SendingWarmup))
    )?.id;

    // Match leads item
    const leadsItemId = (
      subscriptionItems.find((i) => i?.price?.id === workspacePlan.subscription.leads.planId) ||
      subscriptionItems.find((i) => normalizeCategory(itemCategoryByPriceId.get(i?.price?.id)) === normalizeCategory(BillingCategory.Leads))
    )?.id;

    if (!warmupItemId || !leadsItemId) {
      return { errorMsg: "Could not match subscription items for combined update" };
    }

    // Build add-on items for the same update call
    const addonItems = [];
    const addonMeta = []; // track metadata for DB updates after payment
    for (const addon of addonPlans) {
      if (!addon?.priceId) continue;
      const addonPlan = await Plan.findOne({ priceId: addon.priceId }).lean();
      if (!addonPlan) continue;

      const isYearly = addonPlan.billingPeriod === BillingPeriod.Yearly;
      const adjustedQuantity = isYearly ? (addon.quantity || 1) * 12 : (addon.quantity || 1);
      const addonTxnId = crypto.randomUUID();
      const addonFeatureName = addonPlan?.features ? Object.keys(addonPlan.features)[0] : null;

      const existingItem = subscriptionItems.find((i) => i?.price?.id === addon.priceId);

      addonItems.push(existingItem
        ? {
            id: existingItem.id,
            price: addon.priceId,
            quantity: (existingItem.quantity || 0) + adjustedQuantity,
            metadata: {
              version: "v1", flow: "buy_addons",
              addon_price_id: addonPlan.priceId,
              addon_quantity: String(addon.quantity || 1),
              addon_txn_id: addonTxnId,
            },
          }
        : {
            price: addon.priceId,
            quantity: adjustedQuantity,
            metadata: {
              version: "v1", flow: "buy_addons",
              addon_price_id: addonPlan.priceId,
              addon_quantity: String(addon.quantity || 1),
              addon_txn_id: addonTxnId,
            },
          }
      );

      if (addonFeatureName) {
        addonMeta.push({
          priceId: addonPlan.priceId,
          featureName: addonFeatureName,
          quantity: addon.quantity || 1,
          addonTxnId,
          billingPeriod: addonPlan.billingPeriod,
        });
      }
    }

    const hasAddonItems = addonItems.length > 0;
    paymentMethodId = await resolvePaymentMethodId(workspacePlan.stripeCustomerId, paymentMethodId);
    const updated = await updateSubscriptionWithFlexibleBilling(subscriptionId, {
      items: [
        { id: warmupItemId, price: warmupPlan.priceId, quantity: 1 },
        { id: leadsItemId, price: leadsPlan.priceId, quantity: 1 },
        ...addonItems,
      ],
      ...(resolvedCoupon ? { discounts: [resolvedCoupon?.promotion_code ? { promotion_code: resolvedCoupon.promotion_code } : { coupon: resolvedCoupon }] } : {}),
      expand: ["latest_invoice.payment_intent"],
      payment_behavior: hasAddonItems ? "default_incomplete" : "pending_if_incomplete",
      proration_behavior: "create_prorations",
      billing_cycle_anchor: "now",
    });

    const actionRequiredResponse = getSubscriptionActionRequiredResponse(updated);
    if (actionRequiredResponse) {
      return {
        ...actionRequiredResponse,
        paymentMethodId: paymentMethodId || null,
        paymentMethodType: paymentMethodType || null,
      };
    }

    // Write add-on credits to DB (payment succeeded inline, no SCA needed)
    for (const meta of addonMeta) {
      const addonSubItem = updated.items.data.find((i) => i.price.id === meta.priceId);
      if (addonSubItem) {
        await stripe.subscriptionItems.update(addonSubItem.id, {
          metadata: {
            version: "v1", flow: "buy_addons",
            addon_price_id: meta.priceId,
            addon_subscription_item_id: addonSubItem.id,
            addon_quantity: String(meta.quantity),
            addon_txn_id: meta.addonTxnId,
          },
        });
        await WorkspacePlan.findOneAndUpdate(
          { workspace: workspaceId },
          {
            $push: {
              addons: {
                planId: meta.priceId,
                name: meta.featureName,
                quantity: meta.quantity,
                expiresAt: moment.unix(updated.current_period_end).toDate(),
                resetDate: moment().add(30, "days").toDate(),
                planType: normalizeAddonPlanType(meta.billingPeriod),
                subscriptionId: addonSubItem.id,
                addonTxnId: meta.addonTxnId,
              },
            },
            $inc: { [`planUsage.${meta.featureName}`]: meta.quantity },
          },
          { new: true }
        );
      }
    }

    // Update warmup subscription state
    workspacePlan.subscription.sendingWarmup.planId = warmupPlan.priceId;
    workspacePlan.subscription.sendingWarmup.active = updated?.status === "active";
    workspacePlan.subscription.sendingWarmup.expiresAt = updated?.current_period_end
      ? new Date(updated.current_period_end * 1000)
      : workspacePlan.subscription.sendingWarmup.expiresAt;
    workspacePlan.subscription.sendingWarmup.resetDate = moment().add(30, "days").toDate();
    workspacePlan.subscription.sendingWarmup.planType = warmupPlan?.billingPeriod ?? workspacePlan.subscription.sendingWarmup.planType;

    // Update leads subscription state
    workspacePlan.subscription.leads.planId = leadsPlan.priceId;
    workspacePlan.subscription.leads.active = updated?.status === "active";
    workspacePlan.subscription.leads.expiresAt = updated?.current_period_end
      ? new Date(updated.current_period_end * 1000)
      : workspacePlan.subscription.leads.expiresAt;
    workspacePlan.subscription.leads.resetDate = moment().add(30, "days").toDate();
    workspacePlan.subscription.leads.planType = leadsPlan?.billingPeriod ?? workspacePlan.subscription.leads.planType;

    // Update usage credits
    const newWarmupPlan = await Plan.findOne({ priceId: warmupPlan.priceId });
    const newLeadsPlan = await Plan.findOne({ priceId: leadsPlan.priceId });
    const planUsageByUser = await findUserPlanUsage(workspacePlan?.workspace);
    const addonCredits = sumActiveAddonCredits(planUsageByUser?.addons);

    const updateData = {
      activeLeads: (newWarmupPlan?.features?.activeLeads ?? 0) + (addonCredits.activeLeads || 0),
      savedContacts: (newWarmupPlan?.features?.savedContacts ?? 0) + (addonCredits.savedContacts || 0),
      dealPipeline: (newWarmupPlan?.features?.dealPipeline ?? 0) + (addonCredits.dealPipeline || 0),
      emailAccountsLimit: (newWarmupPlan?.features?.emailAccountsLimit ?? 0) + (addonCredits.emailAccountsLimit || 0),
      dataEnrichmentCredits: (newWarmupPlan?.features?.dataEnrichmentCredits ?? 0) + (addonCredits.dataEnrichmentCredits || 0),
      buyerIntendDataTopiscs: (newWarmupPlan?.features?.buyerIntendDataTopiscs ?? 0) + (addonCredits.buyerIntendDataTopiscs || 0),
      monthlyEmails: (newWarmupPlan?.features?.monthlyEmails ?? 0) + (addonCredits.monthlyEmails || 0),
      aiWriterCredits: (newWarmupPlan?.features?.aiWriterCredits ?? 0) + (addonCredits.aiWriterCredits || 0),
      emailWarmup: newWarmupPlan?.features?.emailWarmup ?? planUsageByUser?.emailWarmup ?? false,
      premiumSupport: newWarmupPlan?.features?.premiumSupport ?? planUsageByUser?.premiumSupport ?? false,
      linkedinCredits: (newWarmupPlan?.features?.linkedinCredits ?? 0) + (addonCredits.linkedinCredits || 0),
      leadsCredits: (newLeadsPlan?.features?.monthlyLeads ?? 0) + (addonCredits.leadsCredits || 0),
    };

    await updateUserUsage(workspacePlan?.workspace, updateData);
    workspacePlan.updatedAt = new Date();
    await workspacePlan.save();

    const paymentIntent = updated?.latest_invoice?.payment_intent || null;
    return {
      success: true,
      subscriptionId: updated?.id,
      paymentMethodId: paymentMethodId || null,
      paymentMethodType: paymentMethodType || null,
      clientSecret: paymentIntent?.client_secret || null,
      requiresAction: false
    };
  } catch (e) {
    rollbar.error("processCombinedPlanUpdate", e);
    return { errorMsg: `Failed to update combined plan: ${e.message}` };
  }
}

async function processNewSubscription(
  user,
  plan,
  workspacePlan,
  workspaceId,
  planName,
  redirectPath = "",
  paymentMethodId = null,
  paymentMethodType = null,
  { promoCode = null, couponCode = null } = {}
) {
  let stripeCustomerId;

  if (workspacePlan?.stripeCustomerId) {
    stripeCustomerId = workspacePlan.stripeCustomerId;
  } else if (!workspacePlan && user?.appSumoCode && user?.assignedPlan) {
    stripeCustomerId = await createUserPlan(user, user?.assignedPlan, workspaceId);
  } else if (!workspacePlan && user?.isEarlyBirdAccessUser) {
    stripeCustomerId = await createUserPlan(user, user?.assignedPlan, workspaceId);
  } else if (!workspacePlan) {
    stripeCustomerId = await createUserPlan(user, user?.assignedPlan, workspaceId, false);
  }

  if (!plan?.priceId) {
    return { errorMsg: 'Invalid plan: priceId is required' };
  }

  const resolvedCoupon = await resolveCouponCode(couponCode, promoCode);
  paymentMethodId = await resolvePaymentMethodId(stripeCustomerId, paymentMethodId);

  if (plan?.category === BillingCategory.SendingWarmup) {
  // if (plan?.category === BillingCategory.SendingWarmup && workspacePlan?.subscription?.leads?.id) {
    try {
      const newPlan = await Plan.findOne({ priceId: plan.priceId });
      const createdSub = await stripe.subscriptions.create({
        customer: stripeCustomerId,
        items: [{ price: plan.priceId, quantity: 1 }],
        ...(paymentMethodId ? { default_payment_method: paymentMethodId } : {}),
        ...(resolvedCoupon ? { discounts: [resolvedCoupon?.promotion_code ? { promotion_code: resolvedCoupon.promotion_code } : { coupon: resolvedCoupon }] } : {}),
        billing_mode: { type: "flexible" },
        payment_behavior: "default_incomplete",
        payment_settings: {
          save_default_payment_method: "on_subscription",
          payment_method_types: null,
        },
        metadata: {
          version: "v1",
          flow: "plan_and_usage"
        }
      }, {
        apiVersion: "2025-06-30.basil",
      });

      // Re-retrieve with default API version so expand works correctly
      const subscription = await stripe.subscriptions.retrieve(createdSub.id, {
        expand: ["latest_invoice.payment_intent"],
      });

      const actionRequiredResponse = getSubscriptionActionRequiredResponse(subscription);
      if (actionRequiredResponse) {
        return {
          ...actionRequiredResponse,
          paymentMethodId: paymentMethodId || null,
          paymentMethodType: paymentMethodType || null
        };
      }

      workspacePlan.subscription.sendingWarmup = {
        id: subscription.id,
        planId: plan.priceId,
        active: subscription.status === 'active',
        expiresAt: new Date(subscription.current_period_end * 1000),
        resetDate: moment().add(30, "days").toDate(),
        planType: plan.billingPeriod || 'monthly',
      };

      const planUsageByUser = await findUserPlanUsage(workspacePlan?.workspace);
      const addonCredits = sumActiveAddonCredits(planUsageByUser?.addons);
      const updateData = {
        activeLeads: (newPlan?.features?.activeLeads ?? 0) + (addonCredits.activeLeads || 0),
        savedContacts: (newPlan?.features?.savedContacts ?? 0) + (addonCredits.savedContacts || 0),
        dealPipeline: (newPlan?.features?.dealPipeline ?? 0) + (addonCredits.dealPipeline || 0),
        emailAccountsLimit: (newPlan?.features?.emailAccountsLimit ?? 0) + (addonCredits.emailAccountsLimit || 0),
        dataEnrichmentCredits: (newPlan?.features?.dataEnrichmentCredits ?? 0) + (addonCredits.dataEnrichmentCredits || 0),
        buyerIntendDataTopiscs: (newPlan?.features?.buyerIntendDataTopiscs ?? 0) + (addonCredits.buyerIntendDataTopiscs || 0),
        monthlyEmails: (newPlan?.features?.monthlyEmails ?? 0) + (addonCredits.monthlyEmails || 0),
        aiWriterCredits: (newPlan?.features?.aiWriterCredits ?? 0) + (addonCredits.aiWriterCredits || 0),
        emailWarmup: newPlan?.features?.emailWarmup ?? planUsageByUser?.emailWarmup ?? false,
        premiumSupport: newPlan?.features?.premiumSupport ?? planUsageByUser?.premiumSupport ?? false,
        linkedinCredits: (newPlan?.features?.linkedinCredits ?? 0) + (addonCredits.linkedinCredits || 0),
      };

      await updateUserUsage(workspacePlan?.workspace, updateData);
      workspacePlan.updatedAt = new Date();
      await workspacePlan.save();

      const paymentIntent = subscription?.latest_invoice?.payment_intent || null;
      const requiresAction =
        ["requires_action", "requires_confirmation", "requires_payment_method"].includes(
          paymentIntent?.status
        );
      return {
        success: true,
        subscriptionId: subscription.id,
        paymentMethodId: paymentMethodId || null,
        paymentMethodType: paymentMethodType || null,
        clientSecret: paymentIntent?.client_secret || null,
        requiresAction
      };
    } catch (error) {
      rollbar.error('processNewSubscription: sending_warmup', error);
      return { errorMsg: `Failed to create sending_warmup subscription: ${error.message}` };
    }
  }

  if (plan?.category === BillingCategory.Leads) {
    try {
      const newPlan = await Plan.findOne({ priceId: plan.priceId });
      const createdSub = await stripe.subscriptions.create({
        customer: stripeCustomerId,
        items: [{ price: plan.priceId, quantity: 1 }],
        ...(paymentMethodId ? { default_payment_method: paymentMethodId } : {}),
        ...(resolvedCoupon ? { discounts: [resolvedCoupon?.promotion_code ? { promotion_code: resolvedCoupon.promotion_code } : { coupon: resolvedCoupon }] } : {}),
        billing_mode: { type: "flexible" },
        payment_behavior: "default_incomplete",
        payment_settings: {
          save_default_payment_method: "on_subscription",
          payment_method_types: null,
        },
        metadata: {
          version: "v1",
          flow: "plan_and_usage"
        }
      }, {
        apiVersion: "2025-06-30.basil",
      });

      // Re-retrieve with default API version so expand works correctly
      const subscription = await stripe.subscriptions.retrieve(createdSub.id, {
        expand: ["latest_invoice.payment_intent"],
      });

      const actionRequiredResponse = getSubscriptionActionRequiredResponse(subscription);
      if (actionRequiredResponse) {
        return {
          ...actionRequiredResponse,
          paymentMethodId: paymentMethodId || null,
          paymentMethodType: paymentMethodType || null
        };
      }

      workspacePlan.subscription.leads = {
        id: subscription.id,
        planId: plan.priceId,
        active: subscription.status === 'active',
        expiresAt: new Date(subscription.current_period_end * 1000),
        resetDate: moment().add(30, "days").toDate(),
        planType: plan.billingPeriod || 'monthly',
      };

      const planUsageByUser = await findUserPlanUsage(workspacePlan?.workspace);
      const addonCredits = sumActiveAddonCredits(planUsageByUser?.addons);
      const updateData = {
        activeLeads: (newPlan?.features?.activeLeads ?? 0) + (addonCredits.activeLeads || 0),
        savedContacts: (newPlan?.features?.savedContacts ?? 0) + (addonCredits.savedContacts || 0),
        dealPipeline: (newPlan?.features?.dealPipeline ?? 0) + (addonCredits.dealPipeline || 0),
        emailAccountsLimit: (newPlan?.features?.emailAccountsLimit ?? 0) + (addonCredits.emailAccountsLimit || 0),
        dataEnrichmentCredits: (newPlan?.features?.dataEnrichmentCredits ?? 0) + (addonCredits.dataEnrichmentCredits || 0),
        buyerIntendDataTopiscs: (newPlan?.features?.buyerIntendDataTopiscs ?? 0) + (addonCredits.buyerIntendDataTopiscs || 0),
        monthlyEmails: (newPlan?.features?.monthlyEmails ?? 0) + (addonCredits.monthlyEmails || 0),
        aiWriterCredits: (newPlan?.features?.aiWriterCredits ?? 0) + (addonCredits.aiWriterCredits || 0),
        emailWarmup: newPlan?.features?.emailWarmup ?? planUsageByUser?.emailWarmup ?? false,
        premiumSupport: newPlan?.features?.premiumSupport ?? planUsageByUser?.premiumSupport ?? false,
        linkedinCredits: (newPlan?.features?.linkedinCredits ?? 0) + (addonCredits.linkedinCredits || 0),
      };

      await updateUserUsage(workspacePlan?.workspace, updateData);
      workspacePlan.updatedAt = new Date();
      await workspacePlan.save();

      const paymentIntent = subscription?.latest_invoice?.payment_intent || null;
      const requiresAction =
        ["requires_action", "requires_confirmation", "requires_payment_method"].includes(
          paymentIntent?.status
        );
      return {
        success: true,
        subscriptionId: subscription.id,
        paymentMethodId: paymentMethodId || null,
        paymentMethodType: paymentMethodType || null,
        clientSecret: paymentIntent?.client_secret || null,
        requiresAction
      };
    } catch (error) {
      rollbar.error('processNewSubscription: leads', error);
      return { errorMsg: `Failed to create leads subscription: ${error.message}` };
    }
  }

  return {
    errorMsg: "paymentMethodId is required. Checkout Session flow is disabled for plan updates.",
  };
}

export async function buyAddons(
  plan,
  workspaceId,
  quantity,
  isPartOfMultiPlan = false,
  paymentMethodId = null,
  paymentMethodType = null,
  { promoCode = null, couponCode = null } = {}
) {
  let userPlan; // Declare userPlan at the function scope
  let previousDefaultPaymentMethodId = null;
  let selectedPaymentMethodSetAsDefault = false;
  let pendingAttemptSubscriptionIds = [];
  try {
    if (!plan?.priceId || typeof plan.priceId !== 'string') {
      throw new Error("Invalid add-on plan: priceId is required and must be a string");
    }
    if (!workspaceId || typeof workspaceId !== 'string') {
      throw new Error("Invalid workspaceId: must be a non-empty string");
    }
    userPlan = await WorkspacePlan.findOne({ workspace: workspaceId }).lean(); // Assign to the scoped variable
    if (!userPlan) {
      throw new Error("Workspace plan not found for add-ons");
    }
    paymentMethodId = await resolvePaymentMethodId(userPlan.stripeCustomerId, paymentMethodId);

    const sendingWarmupSubscriptionId = userPlan?.subscription?.sendingWarmup?.id;
    const leadsSubscriptionId = userPlan?.subscription?.leads?.id;
    const masterSubscriptionId = sendingWarmupSubscriptionId || leadsSubscriptionId;

    const addonPlan = await Plan.findOne({ priceId: plan.priceId }).lean();
    if (!addonPlan || !addonPlan.priceId) {
      throw new Error("Add-on plan not found or missing priceId");
    }

    const outstandingBlock = await findOutstandingInvoiceBlock(userPlan?.stripeCustomerId, [
      String(BillingCategory.AddOns || "").toLowerCase(),
      String(BillingCategory.Leads || "").toLowerCase(),
      String(BillingCategory.SendingWarmup || "").toLowerCase(),
    ]);
    if (outstandingBlock) {
      return {
        errorCode: "OUTSTANDING_INVOICE",
        errorMsg: "You have an unpaid invoice from a previous attempt. Please complete the pending payment before buying add-ons.",
        paymentAction: outstandingBlock,
      };
    }

    const resolvedCoupon = await resolveCouponCode(couponCode, promoCode);

    // Direct addon purchase: always create a standalone addon subscription
    if (!isPartOfMultiPlan) {
      const isYearly = addonPlan.billingPeriod === BillingPeriod.Yearly;
      const adjustedQuantity = isYearly ? quantity * 12 : quantity;
      const addonTxnId = crypto.randomUUID();
      const addonFeatureName = addonPlan?.features ? Object.keys(addonPlan.features)[0] : null;
      const resetDate = moment().add(30, 'days').toDate();

      if (!addonFeatureName) {
        throw new Error("Add-on plan has no valid features defined");
      }

      if (paymentMethodId) {
        const customerBeforeUpdate = await stripe.customers.retrieve(userPlan.stripeCustomerId);
        previousDefaultPaymentMethodId =
          customerBeforeUpdate?.invoice_settings?.default_payment_method || null;

        await stripe.paymentMethods.attach(paymentMethodId, { customer: userPlan.stripeCustomerId }).catch(() => {});
        if (previousDefaultPaymentMethodId !== paymentMethodId) {
          await stripe.customers.update(userPlan.stripeCustomerId, {
            invoice_settings: { default_payment_method: paymentMethodId },
          });
          selectedPaymentMethodSetAsDefault = true;
        }
      }

      const createdAddonSub = await stripe.subscriptions.create({
        customer: userPlan.stripeCustomerId,
        items: [{
          price: plan.priceId,
          quantity: adjustedQuantity,
          metadata: {
            version: "v1",
            flow: "buy_addons",
            addon_price_id: addonPlan.priceId,
            addon_quantity: String(quantity),
            addon_txn_id: addonTxnId,
          },
        }],
        metadata: {
          version: "v1",
          flow: "buy_addons",
        },
        billing_mode: { type: "flexible" },
        ...(resolvedCoupon ? { discounts: [resolvedCoupon?.promotion_code ? { promotion_code: resolvedCoupon.promotion_code } : { coupon: resolvedCoupon }] } : {}),
        default_payment_method: paymentMethodId || undefined,
        payment_behavior: paymentMethodId ? "default_incomplete" : "default_incomplete",
        proration_behavior: "always_invoice",
      }, {
        apiVersion: "2025-06-30.basil",
      });

      // Re-retrieve with default API version so expand works correctly
      const newSubscription = await stripe.subscriptions.retrieve(createdAddonSub.id, {
        expand: ["latest_invoice.payment_intent"],
      });

      if (
        selectedPaymentMethodSetAsDefault &&
        newSubscription?.metadata?.version === "v1" &&
        newSubscription?.metadata?.flow === "buy_addons"
      ) {
        pendingAttemptSubscriptionIds = [newSubscription.id];
        await upsertPendingPaymentMethodUpgradeAttempts({
          workspaceId,
          planTargets: [{ subscriptionId: newSubscription.id, planType: "addons" }],
          selectedPaymentMethodId: paymentMethodId,
          previousDefaultPaymentMethodId,
        });
      }

      const paymentIntent = newSubscription?.latest_invoice?.payment_intent || null;
      const isInvoicePaid =
        newSubscription?.latest_invoice?.status === "paid" ||
        paymentIntent?.status === "succeeded";
      const requiresAction = ["requires_action", "requires_confirmation", "requires_payment_method"].includes(
        paymentIntent?.status
      );
      if (requiresAction) {
        return {
          requiresAction: true,
          subscriptionId: newSubscription.id,
          paymentMethodId: paymentMethodId || null,
          paymentMethodType: paymentMethodType || null,
          clientSecret: paymentIntent?.client_secret || null,
        };
      }

      if (!isInvoicePaid) {
        return {
          success: true,
          paymentPending: true,
          subscriptionId: newSubscription.id,
          paymentMethodId: paymentMethodId || null,
          paymentMethodType: paymentMethodType || null,
          clientSecret: paymentIntent?.client_secret || null,
        };
      }

      const addonSubscriptionItemId =
        newSubscription.items.data.find(item => item.price.id === addonPlan.priceId)?.id || "";
      let addonQuantityFromMetadata = 0;

      if (addonSubscriptionItemId) {
        const updatedAddonItem = await stripe.subscriptionItems.update(addonSubscriptionItemId, {
          metadata: {
            version: "v1",
            flow: "buy_addons",
            addon_price_id: addonPlan.priceId,
            addon_subscription_item_id: addonSubscriptionItemId,
            addon_quantity: String(quantity),
            addon_txn_id: addonTxnId,
          },
        });
        addonQuantityFromMetadata = getAddonQuantityFromMetadata(updatedAddonItem?.metadata);
      }
      if (!addonQuantityFromMetadata) {
        throw new Error("Missing add-on quantity metadata on Stripe subscription item");
      }

      const addonUpdate = {
        planId: addonPlan.priceId,
        name: addonFeatureName,
        quantity: addonQuantityFromMetadata,
        expiresAt: moment.unix(newSubscription.current_period_end).toDate(),
        resetDate,
        planType: normalizeAddonPlanType(addonPlan.billingPeriod),
        subscriptionId: addonSubscriptionItemId,
        addonTxnId,
      };

      await WorkspacePlan.findOneAndUpdate(
        { workspace: workspaceId, "addons.addonTxnId": { $ne: addonTxnId } },
        {
          $push: { addons: addonUpdate },
          $inc: { [`planUsage.${addonFeatureName}`]: addonQuantityFromMetadata },
        },
        { new: true }
      );

      if (pendingAttemptSubscriptionIds.length > 0) {
        await clearPaymentMethodUpgradeAttempts(workspaceId, pendingAttemptSubscriptionIds);
      }

      return {
        success: true,
        paymentMethodId: paymentMethodId || null,
        paymentMethodType: paymentMethodType || null,
        clientSecret: paymentIntent?.client_secret || null,
      };
    }

    // Part of multi-plan flow (update-plan) — return plan data for combined subscription
    return { plan: addonPlan, quantity };
  } catch (error) {
    if (selectedPaymentMethodSetAsDefault) {
      try {
        await stripe.customers.update(userPlan?.stripeCustomerId, {
          invoice_settings: {
            default_payment_method: previousDefaultPaymentMethodId || null,
          },
        });
      } catch (restoreError) {
        rollbar.error("buyAddons:restorePreviousDefaultPaymentMethod", restoreError);
      }

      if (pendingAttemptSubscriptionIds.length > 0) {
        await clearPaymentMethodUpgradeAttempts(workspaceId, pendingAttemptSubscriptionIds);
      }
    }
    rollbar.error('buyAddons', error);
    if (error.code === "resource_missing") {
      return { errorMsg: "Master subscription not found for add-ons. Please subscribe to a base plan first." };
    }
    console.error("Error processing add-on purchase:", error);
    return { errorMsg: `Failed to process the add-on purchase: ${error.message}` };
  }
}

export async function bulkWorkspace(plan, quantity, user,redirectPath = "") {
  try {
    const workspacePlan = await WorkspacePlan.findOne({ user: user._id })
      .sort({ createdAt: 1 })
      .exec();

    if (!workspacePlan) {
      throw new Error('No WorkspacePlan found for the user');
    }

    const stripeCustomerId = workspacePlan.stripeCustomerId;

       const baseUrl = process.env.STRIPE_REDIRECT_URL;

       const finalRedirect =
         redirectPath && redirectPath.trim() !== ""
          ? redirectPath
          : `${baseUrl}`;

    

    const session = await createStripeCheckoutSession({
      customer: stripeCustomerId,
      mode: "subscription",
      line_items: [
        {
          price: plan?.priceId,
          quantity: quantity,
        },
      ],
      allow_promotion_codes: true,
      success_url: `${finalRedirect}?success=true`,
      cancel_url: `${finalRedirect}?success=false`,
    });

    return { url: session.url };
  } catch (error) {
    console.error('Error creating session:', error.message);
    throw error; // Re-throw for higher-level error handling
  }
}

export async function createCheckoutSession(customerId, priceId, planName,  redirectPath = "") {

  try{
        const baseUrl = process.env.STRIPE_REDIRECT_URL;

        const finalRedirect =
           redirectPath && redirectPath.trim() !== ""
            ? redirectPath
             : `${baseUrl}`;

  
  const session = await createStripeCheckoutSession({
    customer: customerId,
    mode: "subscription",
    line_items: [
      {
        price: priceId,
        quantity: 1,
      },
    ],
    allow_promotion_codes: true,
    success_url: `${finalRedirect}?success=true`,
    cancel_url: `${finalRedirect}?success=false`,
    subscription_data: {
      metadata: {
        version: "v1",
        flow: "plan_and_usage"
      }
    },
  });
  return session;
}  
catch (error) {
    console.error("Stripe checkout error:", error);
    throw new Error("Unable to create checkout session");
  }
} 


export async function addCouponsToStripe(coupons) {
  const session = await stripe.coupons.create({});
}

export async function addProductToSubscription(subscriptionId, priceId) {
  try {
    const subscription = await stripe.subscriptions.retrieve(subscriptionId);

    const updatedSubscription = await stripe.subscriptions.update(
      subscriptionId,
      {
        items: [
          ...subscription.items.data.map(item => ({
            id: item.id,
            price: item.price.id
          })),
          {
            price: priceId
          }
        ],
        proration_behavior: 'create_prorations',
        billing_cycle_anchor: 'now'
      }
    );

    return updatedSubscription;
  } catch (error) {
    console.error('Add Product to Subscription Error:', error);
    throw new Error(`Failed to add product to subscription: ${error.message}`);
  }
}

/**
 * Handles different types of webhook events from Stripe.
 *
 * @param {object} event - The event object received from Stripe.
 * @returns {Promise} - A promise that resolves when the event is handled.
 */
export async function handleWebhookEventDeals(event) {
  const eventType = event.type;
  const data = event?.data;
  if (eventType === "checkout.session.completed") {
    try {
      const session = event.data.object;

      const stripe = getStripe();

      // Fetch full session with payment details
      const fullSession = await retrieveStripeCheckoutSession(session.id, {
        expand: ["payment_intent", "invoice"]
      });
      let isPaid = false;
      if (fullSession.payment_intent) {
        isPaid = fullSession.payment_intent.status === "succeeded";
      }
      if (!isPaid && fullSession.invoice) {
        isPaid = fullSession.invoice.status === "paid";
      }
      const userId = fullSession.metadata?.userId;
      if (!isPaid) {
        if (userId) {
          const user = await getUserById(userId);
          await sendFailedStripePayment({
            user: user,
            userEmail: user?.email
          });
        }
        console.warn(`Payment failed or blocked for session ${session.id}, no credits added.`);
        return;
      }
      if (userId) {
        const user = await getUserById(userId);
        if (user?.stripeStatus === "blocked") {
          console.warn(`Blocked user ${userId} attempted payment`);
          return;
        }
      }

      // Sync payment method to customer-level default after successful checkout
      // This ensures the payment method is detectable for future upgrades
      try {
        const customerId = fullSession.customer;
        const subscriptionId = fullSession.subscription;

        if (customerId && subscriptionId) {
          const subscription = await stripe.subscriptions.retrieve(subscriptionId);
          const subscriptionPaymentMethod = subscription.default_payment_method;

          if (subscriptionPaymentMethod) {
            // Retrieve customer to check if they already have a default payment method
            const customer = await stripe.customers.retrieve(customerId);

            if (!customer.invoice_settings?.default_payment_method) {
              // Set the subscription's payment method as the customer's default
              await stripe.customers.update(customerId, {
                invoice_settings: {
                  default_payment_method: subscriptionPaymentMethod,
                },
              });
            }
          }
        }
      } catch (syncError) {
        // Log but don't fail the webhook - payment method sync is best-effort
        console.error('Failed to sync payment method to customer:', syncError.message);
      }

      await handleAddSummerOfferAccessStripe(event);
    } catch (error) {
      console.error(error);
    }
  } else if (eventType === "invoice.payment_succeeded") {
    try {
      await handleAddSummerOfferAccessStripe(event);
    } catch (error) {
      console.error("invoice.payment_succeeded summer handler failed:", error?.message || error);
    }

    // Unlock v1 subscriptions when invoice is paid (e.g. delayed bank payments)
    try {
      const invoice = event?.data?.object;
      const subscriptionId = invoice?.subscription;
      if (subscriptionId) {
        const sub = await stripe.subscriptions.retrieve(subscriptionId, {
          expand: ["items.data.price"],
        });
        const meta = sub?.metadata || {};
          if (meta.version === "v1" && ["plan_and_usage", "buy_addons"].includes(meta.flow)) {
            let userPlan = await WorkspacePlan.findOne({ stripeCustomerId: invoice?.customer });
            if (userPlan) {
              let changed = false;
              let addonApplied = false;
            if (userPlan.subscription?.sendingWarmup?.id === subscriptionId && userPlan.subscription.sendingWarmup.isLocked && !userPlan.subscription.sendingWarmup.lockReason?.includes("dispute")) {
              userPlan.subscription.sendingWarmup.isLocked = false;
              userPlan.subscription.sendingWarmup.lockReason = null;
              changed = true;
            }
            if (userPlan.subscription?.leads?.id === subscriptionId && userPlan.subscription.leads.isLocked && !userPlan.subscription.leads.lockReason?.includes("dispute")) {
              userPlan.subscription.leads.isLocked = false;
              userPlan.subscription.leads.lockReason = null;
              changed = true;
            }
              const addonUnlocked = await updateAddonLockStateForSubscription(userPlan, subscriptionId, {
                mode: "unlock",
              });
              changed = changed || addonUnlocked;
              if (changed) {
                await userPlan.save();
              }

              const subItems = Array.isArray(sub?.items?.data) ? sub.items.data : [];
              if (subItems.length > 0) {
                const subPriceIds = subItems
                  .map((item) => item?.price?.id || item?.plan?.id)
                  .filter(Boolean);
                const plans = await Plan.find(
                  { priceId: { $in: subPriceIds } },
                  { priceId: 1, category: 1 }
                ).lean();
                const addOnPriceIds = new Set(
                  plans
                    .filter((plan) => plan?.category === BillingCategory.AddOns)
                    .map((plan) => plan.priceId)
                );

                for (const item of subItems) {
                  const priceId = item?.price?.id || item?.plan?.id;
                  if (!priceId || !addOnPriceIds.has(priceId)) continue;

                  const metadataQty = getAddonQuantityFromMetadata(item?.metadata);
                  const addonTxnId = getAddonTxnIdFromMetadata(item?.metadata);
                  if (metadataQty <= 0 || !addonTxnId) continue;

                  const txnAlreadyProcessed = Array.isArray(userPlan?.addons)
                    && userPlan.addons.some((addon) => addon?.addonTxnId === addonTxnId);
                  if (txnAlreadyProcessed) continue;

                  await createAddons(
                    userPlan?.workspace,
                    priceId,
                    metadataQty,
                    item?.id,
                    addonTxnId,
                    { fromMetadata: true }
                  );
                  addonApplied = true;
                }

                if (addonApplied) {
                  const refreshedPlan = await WorkspacePlan.findById(userPlan?._id);
                  if (refreshedPlan) {
                    userPlan = refreshedPlan;
                  }
                }
              }

              await resolvePendingUpgradeAttemptSuccess(userPlan, subscriptionId);

              // Send payment success email on every v1 payment
              const user = await User.findById(userPlan?.user);
            if (user) {
              mailerService.sendPaymentSuccessMail(user).catch(err =>
                console.error("[invoice.payment_succeeded] Failed to send email:", err.message)
              );
            }
          }
        }
      }
    } catch (unlockError) {
      console.error("[invoice.payment_succeeded] Error unlocking v1 subscription:", unlockError?.message || unlockError);
    }
  } else if (eventType === "payment_intent.payment_failed") {
    try {
      const paymentIntent = event?.data?.object;
      const invoiceId = paymentIntent?.invoice;
      if (typeof invoiceId === "string") {
        const invoice = await stripe.invoices.retrieve(invoiceId);
        const subscriptionId = invoice?.subscription;
        if (subscriptionId && invoice?.customer) {
          const subscription = await stripe.subscriptions.retrieve(subscriptionId);
          const metadata = subscription?.metadata || {};
          const isV1PlanAndUsageFlow =
            metadata?.version === "v1" &&
            ["plan_and_usage", "buy_addons"].includes(metadata?.flow);
          if (!isV1PlanAndUsageFlow) {
            return;
          }
          const userPlan = await WorkspacePlan.findOne({ stripeCustomerId: invoice.customer });
          if (userPlan) {
            await restoreDefaultPaymentMethodFromPendingAttempt(
              userPlan,
              subscriptionId,
              "payment_intent_failed"
            );
            const addonLocked = await updateAddonLockStateForSubscription(userPlan, subscriptionId, {
              mode: "lock",
              reason: "Payment failed. Please update your payment method to unlock add-ons.",
            });
            if (addonLocked) {
              await userPlan.save();
            }
          }
        }
      }
    } catch (rollbackError) {
      console.error("[payment_intent.payment_failed] rollback handler failed:", rollbackError?.message || rollbackError);
    }
  } else if (
    eventType === "charge.dispute.created" ||
    eventType === "charge.dispute.closed"
  ) {
    try {
      const dispute = event?.data?.object;
      const chargeId = typeof dispute?.charge === "string" ? dispute.charge : dispute?.charge?.id;

      if (!chargeId) {
        console.error("No charge ID found in dispute event");
        return;
      }

      const charge = await stripe.charges.retrieve(chargeId, { expand: ["invoice.lines"] });
      const invoice = charge?.invoice;
      const subscriptionId = invoice?.subscription;
      const customerId = charge?.customer;

      if (!customerId) {
        console.error("No customer ID found for charge", chargeId);
        return;
      }

      const userPlan = await WorkspacePlan.findOne({ stripeCustomerId: customerId });
      if (!userPlan) {
        console.error("No WorkspacePlan found for customer", customerId);
        return;
      }

      const leadsSubId = userPlan.subscription?.leads?.id;
      const warmupSubId = userPlan.subscription?.sendingWarmup?.id;
      const sameSubscription = leadsSubId && warmupSubId && leadsSubId === warmupSubId;

      let lockLeads = false;
      let lockSendingWarmup = false;
      const lockAddons = await hasActiveAddonsForSubscription(userPlan, subscriptionId);

      if (sameSubscription && subscriptionId === leadsSubId) {
        const invoicePriceIds = (invoice?.lines?.data || [])
          .filter(line => line?.amount > 0)
          .map(line => line?.price?.id)
          .filter(Boolean);
        const disputedPlans = await Plan.find({ priceId: { $in: invoicePriceIds } }, { category: 1, priceId: 1 }).lean();
        const categories = disputedPlans.map(p => p?.category);

        lockLeads = categories.includes(BillingCategory.Leads);
        lockSendingWarmup = categories.includes(BillingCategory.SendingWarmup);

        if (!lockLeads && !lockSendingWarmup) {
          const currentSub = await stripe.subscriptions.retrieve(subscriptionId);
          const currentPriceIds = (currentSub?.items?.data || []).map(i => i?.price?.id).filter(Boolean);
          const currentPlans = await Plan.find({ priceId: { $in: currentPriceIds } }, { priceId: 1, category: 1 }).lean();
          const leadsPlanId = userPlan.subscription?.leads?.planId;
          const warmupPlanId = userPlan.subscription?.sendingWarmup?.planId;

          for (const cp of currentPlans) {
            if (cp.category === BillingCategory.Leads && cp.priceId !== leadsPlanId) {
              lockLeads = true;
            }
            if (cp.category === BillingCategory.SendingWarmup && cp.priceId !== warmupPlanId) {
              lockSendingWarmup = true;
            }
          }

          if (!lockLeads && !lockSendingWarmup) {
            lockLeads = true;
            lockSendingWarmup = true;
          }
        }
      } else {
        lockLeads = leadsSubId === subscriptionId;
        lockSendingWarmup = warmupSubId === subscriptionId;
      }

      if (!lockLeads && !lockSendingWarmup && !lockAddons) {
        console.error("Dispute subscription", subscriptionId, "does not match any active subscription for customer", customerId);
        return;
      }

      if (eventType === "charge.dispute.closed") {
        if (dispute?.status === "won") {
          let changed = false;
          if (lockLeads && userPlan.subscription.leads?.isLocked) {
            userPlan.subscription.leads.isLocked = false;
            userPlan.subscription.leads.lockReason = null;
            changed = true;
          }
          if (lockSendingWarmup && userPlan.subscription.sendingWarmup?.isLocked) {
            userPlan.subscription.sendingWarmup.isLocked = false;
            userPlan.subscription.sendingWarmup.lockReason = null;
            changed = true;
          }
          if (lockAddons) {
            const addonUnlocked = await updateAddonLockStateForSubscription(userPlan, subscriptionId, {
              mode: "unlock",
            });
            changed = changed || addonUnlocked;
          }
          if (changed) {
            await userPlan.save();
          }
          if (subscriptionId) {
            await clearPaymentMethodUpgradeAttempts(userPlan?.workspace, [subscriptionId]);
          }
        } else if (dispute?.status === "lost") {
          if (sameSubscription) {
            const subscription = await stripe.subscriptions.retrieve(subscriptionId);
            const items = subscription?.items?.data || [];

            const disputedPlanIds = new Set();
            if (lockLeads && userPlan.subscription?.leads?.planId) {
              disputedPlanIds.add(userPlan.subscription.leads.planId);
            }
            if (lockSendingWarmup && userPlan.subscription?.sendingWarmup?.planId) {
              disputedPlanIds.add(userPlan.subscription.sendingWarmup.planId);
            }

            const itemsToDelete = items.filter(item => disputedPlanIds.has(item?.price?.id));
            const remainingItems = items.length - itemsToDelete.length;
            const allItemIds = items.map(i => i?.id).filter(Boolean);

            const addonNamesToRemove = [
              ...(lockLeads ? PLAN_ADDONS.leads : []),
              ...(lockSendingWarmup ? PLAN_ADDONS.sendingWarmup : []),
            ];

            if (remainingItems <= 0) {
              await removeMatchingAddons(userPlan, [], allItemIds);
              userPlan.subscription.leads = null;
              userPlan.subscription.sendingWarmup = null;
              await userPlan.save();
              await stripe.subscriptions.cancel(subscriptionId);
            } else {
              for (const item of itemsToDelete) {
                await stripe.subscriptionItems.del(item.id);
              }
              await removeMatchingAddons(userPlan, [...disputedPlanIds], itemsToDelete.map(i => i.id));
              if (lockLeads && userPlan.subscription.leads) {
                userPlan.subscription.leads = null;
              }
              if (lockSendingWarmup && userPlan.subscription.sendingWarmup) {
                userPlan.subscription.sendingWarmup = null;
              }
            }

            if (addonNamesToRemove.length > 0 && Array.isArray(userPlan.addons)) {
              const addonsToKeep = [];
              for (const addon of userPlan.addons) {
                if (addon.active !== false && addonNamesToRemove.includes(addon.name)) {
                  if (addon.subscriptionId) {
                    try {
                      await stripe.subscriptionItems.del(addon.subscriptionId);
                    } catch (err) {
                      console.warn("Could not remove addon item", addon.subscriptionId, err.message);
                    }
                  }
                } else {
                  addonsToKeep.push(addon);
                }
              }
              userPlan.addons = addonsToKeep;
              userPlan.markModified("addons");
            }

            const usageReset = {};
            if (lockLeads) {
              usageReset.leadsCredits = 0;
              usageReset.bounceCredit = 0;
            }
            if (lockSendingWarmup) {
              usageReset.activeLeads = 0;
              usageReset.monthlyEmails = 0;
              usageReset.aiWriterCredits = 0;
              usageReset.linkedinCredits = 0;
            }
            if (Object.keys(usageReset).length > 0) {
              await updateUserUsage(userPlan?.workspace, usageReset);
            }

            if (lockAddons) {
              await updateAddonLockStateForSubscription(userPlan, subscriptionId, {
                mode: "deactivate",
              });
            }

            await userPlan.save();
          } else {
            if (lockAddons) {
              await updateAddonLockStateForSubscription(userPlan, subscriptionId, {
                mode: "deactivate",
              });
              await userPlan.save();
            }
            await stripe.subscriptions.cancel(subscriptionId);
          }
          if (subscriptionId) {
            await clearPaymentMethodUpgradeAttempts(userPlan?.workspace, [subscriptionId]);
          }
        }
      } else {
        const lockReason = "Payment dispute received. Access locked pending resolution.";
        let changed = false;

        if (lockLeads && userPlan.subscription.leads) {
          userPlan.subscription.leads.isLocked = true;
          userPlan.subscription.leads.lockReason = lockReason;
          changed = true;
        }
        if (lockSendingWarmup && userPlan.subscription.sendingWarmup) {
          userPlan.subscription.sendingWarmup.isLocked = true;
          userPlan.subscription.sendingWarmup.lockReason = lockReason;
          changed = true;
        }
        if (lockAddons) {
          const addonLocked = await updateAddonLockStateForSubscription(userPlan, subscriptionId, {
            mode: "lock",
            reason: lockReason,
          });
          changed = changed || addonLocked;
        }
        if (changed) {
          await userPlan.save();
        }
      }
    } catch (error) {
      console.error("Error handling dispute webhook:", error?.message || error);
    }
  } else {
    await handleWebhookEvent(event);
  }
}

async function webhookUpdatePlan(eventType, event, data) {
  let isLocked = false;
  let lockReason = null;
  let isInvoicePaid = false;

  if (["customer.subscription.created", "customer.subscription.updated"].includes(eventType)) {
    const { shouldProcess, invoicePaid } = await shouldProcessSubscriptionWebhook(data);
    if (!shouldProcess) {
      return {
        success: true,
        skipped: true,
        reason: `Subscription not paid/active yet (status: ${data?.status ?? "unknown"})`,
      };
    }
    isInvoicePaid = Boolean(invoicePaid);
    if (!invoicePaid) {
      isLocked = true;
      lockReason = "Payment is being processed. Your features will unlock once payment is confirmed.";
    }
  }

  const plansData = Array.isArray(data?.items?.data)
  ? data.items.data
  : data?.items?.data
  ? [data.items.data]
  : [];
  if (!plansData.length) {
  return { success: false, error: 'No plans found in event data' };
  }
  const priceIds = plansData.map(item => item?.plan?.id).filter(Boolean);
  const plans = await Plan.find({ priceId: { $in: priceIds } });
  const planMap = new Map(plans.map(plan => [plan.priceId, plan]));
  const activeBasePriceIds = new Set(
    priceIds.filter((id) => {
      const plan = planMap.get(id);
      return (
        plan?.category === BillingCategory.SendingWarmup ||
        plan?.category === BillingCategory.Leads
      );
    })
  );
  let shouldUpdateIntercom = false;

  let userPlan = await WorkspacePlan.findOne({
    stripeCustomerId: data?.customer,
  });

  if (!userPlan) {
    return { success: false, error: `No WorkspacePlan found for customer ${data?.customer ?? 'unknown'}` };
  }

  if (!userPlan.subscription) {
    userPlan.subscription = { sendingWarmup: null, leads: null, AddOns: null };
  }

  function getExistingSubscriptionByCategory(category) {
    if (category === BillingCategory.SendingWarmup) return userPlan?.subscription?.sendingWarmup || null;
    if (category === BillingCategory.Leads) return userPlan?.subscription?.leads || null;
    if (category === BillingCategory.AddOns) return userPlan?.subscription?.AddOns || null;
    return null;
  }

  function resolveLockStateForPlan(plan) {
    if (!(eventType === "customer.subscription.updated" && isLocked)) {
      return { isLocked, lockReason };
    }

    const existingSubscription = getExistingSubscriptionByCategory(plan?.category);
    if (!existingSubscription) {
      return { isLocked, lockReason };
    }

    const sameSubscription = existingSubscription?.id === data?.id;
    const samePlan = existingSubscription?.planId === plan?.priceId;

    // Keep existing lock state for unchanged plan items in the same subscription.
    if (sameSubscription && samePlan) {
      return {
        isLocked: Boolean(existingSubscription?.isLocked),
        lockReason: existingSubscription?.lockReason || null,
      };
    }

    return { isLocked, lockReason };
  }

  const user = await User.findById(userPlan?.user);
  if (!user) {
    return { success: false, error: `No User found for userId ${userPlan?.user ?? 'unknown'}` };
  }

  let apiRateLimits = userPlan.apiRateLimit || {};
  if (!apiRateLimits.limits) {
    apiRateLimits.limits = {};
  }
  let sendingWarmupPlanId = null;

  // Check if this subscription update includes an add-on item
  // If so, we'll preserve existing add-on credits instead of overwriting
  let hasAddOnInUpdate = false;
  if (eventType === "customer.subscription.updated") {
  hasAddOnInUpdate = plans.some(p => p?.category === BillingCategory.AddOns);
  }

  // For add-on topups, write DB only after payment is finalized.
  // `pending_update` means the payment/update is still in-progress, so we skip.
  if (eventType === "customer.subscription.updated") {
    const currentItems = Array.isArray(data?.items?.data) ? data.items.data : [];
    const hasPendingUpdate = Boolean(data?.pending_update);
    if (!hasPendingUpdate && !isLocked && isInvoicePaid && currentItems.length > 0) {
      for (const currentItem of currentItems) {
        const currentPriceId = currentItem?.plan?.id || currentItem?.price?.id;
        if (!currentPriceId) continue;

        const currentPlan = planMap.get(currentPriceId);
        if (!currentPlan || currentPlan?.category !== BillingCategory.AddOns) continue;

        const metadataQty = getAddonQuantityFromMetadata(currentItem?.metadata);
        if (metadataQty <= 0) continue;
        const addonTxnId = getAddonTxnIdFromMetadata(currentItem?.metadata);
        if (!addonTxnId) continue;
        const txnAlreadyProcessed = Array.isArray(userPlan?.addons) && userPlan.addons.some(
          (addon) => addon?.addonTxnId === addonTxnId
        );
        if (txnAlreadyProcessed) continue;

        await createAddons(
          userPlan?.workspace,
          currentPriceId,
          metadataQty,
          currentItem?.id,
          addonTxnId,
          { fromMetadata: true }
        );

        const refreshedPlan = await WorkspacePlan.findById(userPlan?._id);
        if (refreshedPlan) {
          userPlan = refreshedPlan;
        }
      }
    }
  }

  const results = [];

  for (const item of plansData) {
    try {
      const plan = planMap.get(item?.plan?.id);
      if (!plan) {
        return { success: false, error: `No Plan found for priceId ${item?.plan?.id ?? 'unknown'}` };
      }

      const leadCount = plan?.features?.leadsCredits ?? 0;
      const interval = item?.plan?.interval;
      const sendingWarmup = userPlan?.subscription?.sendingWarmup;

      if (interval === "week" && sendingWarmup && sendingWarmup?.planType !== "weekly") {
        return { success: true, planId: item?.plan?.id };
      }

      let limits;

      switch (eventType) {
        case "customer.subscription.created":
          const createdLockState = resolveLockStateForPlan(plan);
          const subscriptionCreate = {
            id: data?.id,
            planId: item?.plan?.id,
            active: item?.plan?.active ?? false,
            resetDate: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000),
            planType: plan?.billingPeriod,
            expiresAt: data?.current_period_end ? new Date(data?.current_period_end * 1000) : null,
            isLocked: createdLockState.isLocked,
            lockReason: createdLockState.lockReason,
          };
          if (createdLockState.isLocked) {
            if (
              plan?.category === BillingCategory.SendingWarmup &&
              userPlan?.subscription?.sendingWarmup?.id === data?.id
            ) {
              userPlan.subscription.sendingWarmup.isLocked = true;
              userPlan.subscription.sendingWarmup.lockReason = createdLockState.lockReason;
            }
            if (
              plan?.category === BillingCategory.Leads &&
              userPlan?.subscription?.leads?.id === data?.id
            ) {
              userPlan.subscription.leads.isLocked = true;
              userPlan.subscription.leads.lockReason = createdLockState.lockReason;
            }
            if (plan?.category === BillingCategory.AddOns && data?.id) {
              await updateAddonLockStateForSubscription(userPlan, data.id, {
                mode: "lock",
                reason: createdLockState.lockReason,
              });
            }
            break;
          }
          let isAppSumoUser = false;
          let activeLeadsOnCreate = plan?.features?.activeLeads ?? 0;
          let listRecordLimits = plan?.features?.listRecordLimits ?? 0;
          let savedContactsOnCreateplan = plan?.features?.savedContacts ?? 0;
          let dealPipelineOnCreateplan = plan?.features?.dealPipeline ?? false;
          let emailAccountsLimitOnCreateplan = plan?.features?.emailAccountsLimit ?? 0;
          let dataEnrichmentCreditsOnCreateplan = plan?.features?.dataEnrichmentCredits ?? 0;
          let buyerIntendDataOnCreateplan = plan?.features?.buyerIntendDataTopiscs ?? 0;
          let monthlyEmailsOnCreate = plan?.features?.monthlyEmails ?? 0;
          let aiWriterCreditsOnCreate = plan?.features?.aiWriterCredits ?? 0;
          let monthlyLeadsOnCreate = plan?.features?.monthlyLeads ?? 0;

          if (plan?.category === BillingCategory.SendingWarmup) {
            const workspaces = [];

            if (item?.quantity > 1) {
              const quantityArray = Array.from({ length: item?.quantity ?? 1 });
              for (const [index] of quantityArray.entries()) {
                const uniqueWorkspaceName = `my_workspace_${Date.now()}_${index + 1}`;
                const workspace = await WorkSpace.create({
                  name: uniqueWorkspaceName,
                  createdBy: user,
                });
                workspaces.push(workspace);

                const stripeCustomer = await stripe.customers.create({
                  name: buildStripeCustomerName(user, uniqueWorkspaceName),
                  email: user?.email?.toLowerCase(),
                  metadata: {
                    workspaceId: workspace?._id,
                    userId: user?._id,
                  },
                });
                const workspacePlan = await WorkspacePlan.create({
                  user,
                  stripeCustomerId: stripeCustomer?.id,
                  freeTrialExpiresAt: moment(user?.createdAt).add(5, "years"),
                  resetPlanDate: moment(user?.createdAt).add(30, "days"),
                  subscription: {
                    sendingWarmup: null,
                    leads: null,
                    AddOns: null,
                  },
                  workspace: workspace?._id,
                });
                workspacePlan.subscription.sendingWarmup = subscriptionCreate;
                sendingWarmupPlanId = workspacePlan?.subscription?.sendingWarmup?.planId;

                const updateData = WARMUP_PRICE_IDS.includes(item?.plan?.id)
                  ? {
                    activeLeads: activeLeadsOnCreate,
                    savedContacts: savedContactsOnCreateplan,
                    dealPipeline: dealPipelineOnCreateplan,
                    emailAccountsLimit: emailAccountsLimitOnCreateplan,
                    dataEnrichmentCredits: dataEnrichmentCreditsOnCreateplan,
                    buyerIntendDataTopiscs: buyerIntendDataOnCreateplan,
                    monthlyEmails: monthlyEmailsOnCreate,
                    aiWriterCredits: aiWriterCreditsOnCreate,
                    leadsCredits: leadCount ?? userPlan?.planUsage?.leadsCredits,
                    linkedinCredits: plan?.features?.linkedinCredits ?? 0,
                    dailyLeadLimit: userPlan?.planUsage?.dailyLeadLimit ?? DefaultUsage?.dailyLeadLimit ?? 0,
                    bounceCredit: DefaultUsage?.bounceCredits ?? 0,
                  } :
                  OUTREACH_PRICE_IDS.includes(item?.plan?.id)
                    ? {
                      dealPipeline: dealPipelineOnCreateplan,
                      emailAccountsLimit: emailAccountsLimitOnCreateplan,
                      monthlyEmails: monthlyEmailsOnCreate,
                      aiWriterCredits: aiWriterCreditsOnCreate,
                      listRecordLimits: listRecordLimits,
                      linkedinCredits: plan?.features?.linkedinCredits ?? 0,
                      activeLeads: activeLeadsOnCreate
                    }
                    : {
                      activeLeads: activeLeadsOnCreate,
                      savedContacts: savedContactsOnCreateplan,
                      dealPipeline: dealPipelineOnCreateplan,
                      emailAccountsLimit: emailAccountsLimitOnCreateplan,
                      dataEnrichmentCredits: dataEnrichmentCreditsOnCreateplan,
                      buyerIntendDataTopiscs: buyerIntendDataOnCreateplan,
                      monthlyEmails: monthlyEmailsOnCreate,
                      aiWriterCredits: aiWriterCreditsOnCreate,
                      dailyLeadLimit: userPlan?.planUsage?.dailyLeadLimit ?? DefaultUsage?.dailyLeadLimit ?? 0,
                      bounceCredit: DefaultUsage?.bounceCredits ?? 0,
                    };

                const updateUsage = await updateUserUsage(workspacePlan?.workspace, updateData);

                if (!updateUsage) {
                  await createUsageForPlan(workspacePlan?.user, {
                    activeLeads: activeLeadsOnCreate,
                    savedContacts: savedContactsOnCreateplan,
                    dealPipeline: dealPipelineOnCreateplan,
                    emailAccountsLimit: emailAccountsLimitOnCreateplan,
                    dataEnrichmentCredits: dataEnrichmentCreditsOnCreateplan,
                    buyerIntendDataTopiscs: buyerIntendDataOnCreateplan,
                    monthlyEmails: monthlyEmailsOnCreate,
                    aiWriterCredits: aiWriterCreditsOnCreate,
                    linkedinCredits: plan?.features?.linkedinCredits ?? 0,
                    leadsCredits: DefaultUsage?.leadsCredits ?? 0,
                    bounceCredit: DefaultUsage?.bounceCredits ?? 0,
                  }, workspacePlan?.workspace);
                }
                limits = await getRateLimits(sendingWarmupPlanId);
                if (!workspacePlan.apiRateLimit) {
                  workspacePlan.apiRateLimit = {};
                }
                if (!workspacePlan.apiRateLimit.limits) {
                  workspacePlan.apiRateLimit.limits = {};
                }
                workspacePlan.apiRateLimit.limits.perMin = limits?.perMin ?? 0;
                workspacePlan.apiRateLimit.limits.perHour = limits?.perHour ?? 0;
                workspacePlan.apiRateLimit.limits.perDay = limits?.perDay ?? 0;
                await workspacePlan.save();
                shouldUpdateIntercom = true;
              }
            }
            userPlan.subscription.sendingWarmup = subscriptionCreate;
          }

          if (plan?.category === BillingCategory.Leads) {
            userPlan.subscription.leads = subscriptionCreate;
            const addonCredits = sumActiveAddonCredits(userPlan?.addons);
            const updateUsage = await updateUserUsage(userPlan?.workspace, {
              leadsCredits: (plan?.features?.leadsCredits ?? 0) + (addonCredits.leadsCredits || 0),
              activeLeads: (plan?.features?.activeLeads ?? 0) + (addonCredits.activeLeads || 0),
              buyerIntendDataTopiscs: (plan?.features?.buyerIntendDataTopiscs ?? 0) + (addonCredits.buyerIntendDataTopiscs || 0),
              monthlyEmails: (plan?.features?.monthlyEmails ?? 0) + (addonCredits.monthlyEmails || 0),
            });

            if (!updateUsage) {
              await createUsageForPlan(userPlan?.user, {
                leadsCredits: monthlyLeadsOnCreate || 0,
                activeLeads: DefaultUsage?.activeLeads ?? 0,
                savedContacts: DefaultUsage?.savedContacts ?? 0,
                dealPipeline: DefaultUsage?.dealPipeline ?? false,
                emailAccountsLimit: DefaultUsage?.emailAccountsLimit ?? 0,
                dataEnrichmentCredits: DefaultUsage?.dataEnrichmentCredits ?? 0,
                buyerIntendDataTopiscs: DefaultUsage?.buyerIntendDataTopiscs ?? 0,
                monthlyEmails: DefaultUsage?.monthlyEmails ?? 0,
                aiWriterCredits: DefaultUsage?.aiWriterCredits ?? 0,
                bounceCredit: DefaultUsage?.bounceCredits ?? 0,
              }, userPlan?.workspace);
            }
          }

          if (plan?.category === BillingCategory.AddOns) {
            userPlan.subscription.AddOns = subscriptionCreate;
            const subscriptionItemId = item?.id;
            // which fires a new customer.subscription.updated webhook, causing an infinite loop.
            // Metadata is already set by buyAddons() at purchase time.
            const metadataQty = getAddonQuantityFromMetadata(item?.metadata);
            const addonTxnId = getAddonTxnIdFromMetadata(item?.metadata);
            const txnAlreadyProcessed = addonTxnId
              ? (Array.isArray(userPlan?.addons) && userPlan.addons.some((addon) => addon?.addonTxnId === addonTxnId))
              : false;
            if (!createdLockState.isLocked && metadataQty > 0 && addonTxnId && !txnAlreadyProcessed) {
              await createAddons(userPlan?.workspace, plan?.priceId, metadataQty, subscriptionItemId, addonTxnId, { fromMetadata: true });
            }
          }

          // Strip EarlyBird/AppSumo flags — user is now a normal subscription user
          if (plan?.category === BillingCategory.SendingWarmup || plan?.category === BillingCategory.Leads) {
            if (user?.isEarlyBirdAccessUser && !user?.isEarlyBirdDealRefund) {
              user.isEarlyBirdAccessUser = false;
              await user.save();
              await WorkSpace.findByIdAndUpdate(userPlan?.workspace, {
                isEarlyBirdAccessUser: false,
              });
            }
            if (user?.appSumoCode && !user?.isAppSumoRefund) {
              user.isAppSumoRefund = true;
              await user.save();
              await WorkSpace.findByIdAndUpdate(userPlan?.workspace, {
                isAppSumoRefund: true,
              });
            }
          }

          sendingWarmupPlanId = userPlan?.subscription?.sendingWarmup?.planId;
          limits = await getRateLimits(sendingWarmupPlanId);
          apiRateLimits.limits.perMin = limits?.perMin ?? 0;
          apiRateLimits.limits.perHour = limits?.perHour ?? 0;
          apiRateLimits.limits.perDay = limits?.perDay ?? 0;
          shouldUpdateIntercom = true;
          break;

        case "customer.subscription.updated":
          const updatedLockState = resolveLockStateForPlan(plan);
          if (updatedLockState.isLocked) {
            if (
              plan?.category === BillingCategory.SendingWarmup &&
              userPlan?.subscription?.sendingWarmup?.id === data?.id
            ) {
              userPlan.subscription.sendingWarmup.isLocked = true;
              userPlan.subscription.sendingWarmup.lockReason = updatedLockState.lockReason;
            }
            if (
              plan?.category === BillingCategory.Leads &&
              userPlan?.subscription?.leads?.id === data?.id
            ) {
              userPlan.subscription.leads.isLocked = true;
              userPlan.subscription.leads.lockReason = updatedLockState.lockReason;
            }
            if (plan?.category === BillingCategory.AddOns && data?.id) {
              await updateAddonLockStateForSubscription(userPlan, data.id, {
                mode: "lock",
                reason: updatedLockState.lockReason,
              });
            }
            // Do not apply plan/add-on entitlement changes while payment is pending/unpaid.
            break;
          }
          const isPlanAndUsageFlow =
            data?.metadata?.version === "v1" &&
            data?.metadata?.flow === "plan_and_usage";
          if (isPlanAndUsageFlow && Array.isArray(userPlan?.addons)) {
            const removedItemIdsRaw = data?.metadata?.removed_item_ids;
            const removedPriceIdsRaw = data?.metadata?.removed_price_ids;

            if (removedItemIdsRaw) {
              // Prefer subscription item ID matching — only removes addons that belong to the canceled subscription items
              let removedItemIds = [];
              try {
                removedItemIds = JSON.parse(removedItemIdsRaw);
              } catch {
                removedItemIds = String(removedItemIdsRaw)
                  .split(",")
                  .map((id) => id.trim())
                  .filter(Boolean);
              }

              if (removedItemIds.length > 0) {
                const removedSet = new Set(removedItemIds);
                for (const addon of userPlan.addons) {
                  if (removedSet.has(addon?.subscriptionId) && addon.active !== false) {
                    addon.active = false;
                  }
                }
                userPlan.markModified("addons");
              }
            } else if (removedPriceIdsRaw) {
              // Fallback to priceId matching for older subscriptions without removed_item_ids
              let removedPriceIds = [];
              try {
                removedPriceIds = JSON.parse(removedPriceIdsRaw);
              } catch {
                removedPriceIds = String(removedPriceIdsRaw)
                  .split(",")
                  .map((id) => id.trim())
                  .filter(Boolean);
              }

              if (removedPriceIds.length > 0) {
                const removedSet = new Set(removedPriceIds);
                for (const addon of userPlan.addons) {
                  if (removedSet.has(addon?.planId) && addon.active !== false) {
                    addon.active = false;
                  }
                }
                userPlan.markModified("addons");
              }
            }
          }
          // Skip add-on processing in webhook - buyAddons already handles credit updates
          if (plan?.category === BillingCategory.AddOns) {
            const isBuyAddonsFlow = (item?.metadata?.version === "v1" && item?.metadata?.flow === "buy_addons") || (data?.metadata?.version === "v1" && data?.metadata?.flow === "buy_addons");
            if (isBuyAddonsFlow) {
              const subscriptionItemId = item?.id;
              // which fires a new customer.subscription.updated webhook, causing an infinite loop.
              // Metadata is already set by buyAddons() at purchase time.
              const alreadyExists = Array.isArray(userPlan?.addons) && userPlan.addons.some(
                (addon) =>
                  (subscriptionItemId && addon?.subscriptionId === subscriptionItemId) ||
                  (addon?.planId === plan?.priceId && addon?.active !== false)
              );

              if (!alreadyExists) {
                const metadataQty = getAddonQuantityFromMetadata(item?.metadata);
                const addonTxnId = getAddonTxnIdFromMetadata(item?.metadata);
                const txnAlreadyProcessed = addonTxnId
                  ? (Array.isArray(userPlan?.addons) && userPlan.addons.some((addon) => addon?.addonTxnId === addonTxnId))
                  : false;
                if (!updatedLockState.isLocked && metadataQty > 0 && addonTxnId && !txnAlreadyProcessed) {
                  await createAddons(userPlan?.workspace, plan?.priceId, metadataQty, subscriptionItemId, addonTxnId, { fromMetadata: true });
                }
                const refreshedPlan = await WorkspacePlan.findById(userPlan?._id);
                if (refreshedPlan) {
                  userPlan = refreshedPlan;
                }
              } else {
                // Addon already exists — update expiresAt and resetDate
                const addonPeriodEnd = item?.current_period_end || data?.current_period_end;
                if (addonPeriodEnd && subscriptionItemId) {
                  // Detect renewal vs fresh purchase echo: if new period end > current expiresAt, it's a renewal
                  const matchedAddon = (userPlan.addons || []).find(
                    (a) => a.subscriptionId === subscriptionItemId
                  );
                  const isAddonRenewal = matchedAddon?.expiresAt &&
                    new Date(addonPeriodEnd * 1000) > new Date(matchedAddon.expiresAt);

                  await WorkspacePlan.updateOne(
                    { _id: userPlan._id, "addons.subscriptionId": subscriptionItemId, "addons.active": { $ne: false } },
                    {
                      $set: {
                        "addons.$.expiresAt": new Date(addonPeriodEnd * 1000),
                        "addons.$.resetDate": moment().add(30, "days").toDate(),
                      },
                    }
                  );

                  // Top-up only on renewal, not on fresh purchase (buyAddons already did $inc)
                  if (isAddonRenewal && matchedAddon?.name && matchedAddon?.quantity) {
                    await topUpPlanUsage(userPlan?.workspace, { [matchedAddon.name]: matchedAddon.quantity });
                    const refreshed = await WorkspacePlan.findById(userPlan._id);
                    if (refreshed) userPlan = refreshed;
                  }
                }
              }
            } else {
              const subscriptionItemId = item?.id;

              // Check if this addon was scheduled for cancellation at period end
              const cancelledAddon = Array.isArray(userPlan?.addons) && userPlan.addons.find(
                (addon) =>
                  addon?.active === false &&
                  ((subscriptionItemId && addon?.subscriptionId === subscriptionItemId) ||
                    addon?.planId === plan?.priceId)
              );

              if (cancelledAddon) {
                // Deactivate the addon and remove its line item from the master subscription
                const addonName = cancelledAddon.name;
                const addonQuantity = cancelledAddon.quantity || 0;

                // Remove line item from Stripe master subscription.
                // Guard: only delete if item is still present in THIS webhook's payload.
                // After deletion, the next webhook won't contain this item → no re-trigger → no loop.
                if (subscriptionItemId && data?.id) {
                  const itemStillOnSub = Array.isArray(data?.items?.data) &&
                    data.items.data.some(i => i?.id === subscriptionItemId);
                  if (itemStillOnSub) {
                    try {
                      await stripe.subscriptionItems.del(subscriptionItemId, {
                        proration_behavior: "none",
                      });
                    } catch (err) {
                      console.warn(`Could not remove addon item ${subscriptionItemId} from subscription:`, err.message);
                    }
                  }
                }

                // Deactivate addon and decrement planUsage in MongoDB
                await WorkspacePlan.updateOne(
                  {
                    _id: userPlan?._id,
                    "addons._id": cancelledAddon._id,
                  },
                  {
                    $set: { "addons.$.active": false },
                    ...(addonName ? { $inc: { [`planUsage.${addonName}`]: -addonQuantity } } : {}),
                  }
                );
              } else {
                // Normal renewal — extend expiresAt, resetDate, and top-up credits
                const nextExpiresAt = item?.current_period_end
                  ? new Date(item.current_period_end * 1000)
                  : data?.current_period_end
                    ? new Date(data.current_period_end * 1000)
                    : null;
                const nextResetDate = moment().add(30, "days").toDate();

                if (nextExpiresAt) {
                  let refreshed = false;
                  if (subscriptionItemId) {
                    const updateBySubItem = await WorkspacePlan.updateOne(
                      {
                        _id: userPlan?._id,
                        workspace: userPlan?.workspace,
                      },
                      {
                        $set: {
                          "addons.$[addon].expiresAt": nextExpiresAt,
                          "addons.$[addon].resetDate": nextResetDate,
                          "addons.$[addon].active": true,
                        },
                      },
                      {
                        arrayFilters: [{ "addon.subscriptionId": subscriptionItemId, "addon.active": { $ne: false } }],
                      }
                    );
                    refreshed = updateBySubItem?.matchedCount > 0;
                  }

                  if (!refreshed) {
                    await WorkspacePlan.updateOne(
                      {
                        _id: userPlan?._id,
                        workspace: userPlan?.workspace,
                      },
                      {
                        $set: {
                          "addons.$[addon].expiresAt": nextExpiresAt,
                          "addons.$[addon].resetDate": nextResetDate,
                          "addons.$[addon].active": true,
                        },
                      },
                      {
                        arrayFilters: [{ "addon.planId": plan?.priceId, "addon.active": { $ne: false } }],
                      }
                    );
                  }

                  // Top-up addon credits on renewal with ceiling cap (for non-buyAddons flow addons)
                  const renewedAddon = (userPlan.addons || []).find(
                    (a) => (subscriptionItemId && a.subscriptionId === subscriptionItemId) || a.planId === plan?.priceId
                  );
                  if (renewedAddon?.name && renewedAddon?.quantity) {
                    await topUpPlanUsage(userPlan?.workspace, { [renewedAddon.name]: renewedAddon.quantity });
                    const refreshedPlan = await WorkspacePlan.findById(userPlan._id);
                    if (refreshedPlan) userPlan = refreshedPlan;
                  }
                }
              }
            }
            break;
          }

          const subscription = {
            id: data?.id,
            planId: item?.plan?.id,
            active: (item?.quantity ?? 1) > 0 && (item?.plan?.active ?? false),
            resetDate: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000),
            planType: plan?.billingPeriod,
            expiresAt: data?.current_period_end ? new Date(data.current_period_end * 1000) : null,
            isLocked: updatedLockState.isLocked,
            lockReason: updatedLockState.lockReason,
          };
          const currentUserUsage = await findUserPlanUsage(userPlan?.workspace);
          let activeLeads = 0;
          let savedContacts = 0;
          let dealPipeline = 0;
          let emailAccountsLimit = 0;
          let dataEnrichmentCredits = 0;
          let buyerIntendDataTopiscs = 0;
          let monthlyEmails = 0;
          let aiWriterCredits = 0;
          let monthlyLeads = 0;

          if (data?.status !== "canceled") {

            if (event?.metadata?.type === "Manually") {
              const manualAddonCredits = sumActiveAddonCredits(currentUserUsage?.addons);
              activeLeads = (plan?.features?.activeLeads ?? 0) + (manualAddonCredits.activeLeads || 0);
              savedContacts = (plan?.features?.savedContacts ?? 0) + (manualAddonCredits.savedContacts || 0);
              dealPipeline = plan?.features?.dealPipeline ?? false;
              emailAccountsLimit = (plan?.features?.emailAccountsLimit ?? 0) + (manualAddonCredits.emailAccountsLimit || 0);
              dataEnrichmentCredits = (plan?.features?.dataEnrichmentCredits ?? 0) + (manualAddonCredits.dataEnrichmentCredits || 0);
              buyerIntendDataTopiscs = (plan?.features?.buyerIntendDataTopiscs ?? 0) + (manualAddonCredits.buyerIntendDataTopiscs || 0);
              monthlyEmails = (plan?.features?.monthlyEmails ?? 0) + (manualAddonCredits.monthlyEmails || 0);
              aiWriterCredits = (plan?.features?.aiWriterCredits ?? 0) + (manualAddonCredits.aiWriterCredits || 0);
              monthlyLeads = (plan?.features?.monthlyLeads ?? 0) + (manualAddonCredits.leadsCredits || 0);
              listRecordLimits = (plan?.features?.listRecordLimits ?? 0) + (manualAddonCredits.listRecordLimits || 0);
              linkedinCredits = (plan?.features?.linkedinCredits ?? 0) + (manualAddonCredits.linkedinCredits || 0);
            } else {
              activeLeads = plan?.features?.activeLeads ?? 0;
              savedContacts = plan?.features?.savedContacts ?? 0;
              dealPipeline = plan?.features?.dealPipeline ?? false;
              emailAccountsLimit = plan?.features?.emailAccountsLimit ?? 0;
              dataEnrichmentCredits = plan?.features?.dataEnrichmentCredits ?? 0;
              buyerIntendDataTopiscs = plan?.features?.buyerIntendDataTopiscs ?? 0;
              monthlyEmails = plan?.features?.monthlyEmails ?? 0;
              aiWriterCredits = plan?.features?.aiWriterCredits ?? 0;
              monthlyLeads = plan?.features?.leadsCredits ?? 0;
            }
          }

          // Detect plan change vs renewal vs addon-only update
          const existingWarmupPlanId = userPlan?.subscription?.sendingWarmup?.planId;
          const existingLeadsPlanId = userPlan?.subscription?.leads?.planId;
          const basePlanChanged =
            (plan?.category === BillingCategory.SendingWarmup && item?.plan?.id !== existingWarmupPlanId) ||
            (plan?.category === BillingCategory.Leads && item?.plan?.id !== existingLeadsPlanId);

          // Detect renewal: same plan but new billing period started
          // Use current_period_start (not end) — addon purchases don't change period start
          const newPeriodStart = data?.current_period_start ? new Date(data.current_period_start * 1000) : null;
          const currentExpiresAt = plan?.category === BillingCategory.SendingWarmup
            ? userPlan?.subscription?.sendingWarmup?.expiresAt
            : userPlan?.subscription?.leads?.expiresAt;
          // Renewal = new period started AFTER the old period was supposed to end
          const isRenewal = !basePlanChanged && newPeriodStart && currentExpiresAt
            && newPeriodStart.getTime() >= new Date(currentExpiresAt).getTime();

          // Helper: get all active addon credits from DB
          const getAllAddonCredits = async () => {
            const fresh = await WorkspacePlan.findOne({ workspace: userPlan?.workspace }).lean();
            const credits = {};
            if (Array.isArray(fresh?.addons)) {
              const now = new Date();
              for (const addon of fresh.addons) {
                const isValid = addon.name && (addon.active !== false || (addon.expiresAt && new Date(addon.expiresAt) > now));
                if (isValid) {
                  credits[addon.name] = (credits[addon.name] || 0) + (addon.quantity || 0);
                }
              }
            }
            return credits;
          };

          if (plan?.category === BillingCategory.SendingWarmup) {
            const freshPlan = await WorkspacePlan.findById(userPlan._id, { "subscription.sendingWarmup": 1 }).lean();
            if (!freshPlan?.subscription?.sendingWarmup && !basePlanChanged) break;

            const prevWarmupLock = freshPlan?.subscription?.sendingWarmup;
            userPlan.subscription.sendingWarmup = data?.status !== "canceled" ? subscription : null;
            if (userPlan.subscription.sendingWarmup && !basePlanChanged && prevWarmupLock?.isLocked && prevWarmupLock?.lockReason?.includes("dispute")) {
              userPlan.subscription.sendingWarmup.isLocked = true;
              userPlan.subscription.sendingWarmup.lockReason = prevWarmupLock.lockReason;
            }

            if (basePlanChanged || isRenewal) {
              // Save subscription first, then reset outreach usage to new entitlement (+active addon credits).
              // This avoids carrying old consumption into upgraded/renewed outreach plan.
              await userPlan.save();
              const activeAddonCredits = await getAllAddonCredits();
              const resetSet = {};
              for (const [key, rawVal] of Object.entries(plan?.features || {})) {
                if (typeof rawVal !== "number" || !Number.isFinite(rawVal)) continue;
                const mapped = key === "monthlyLeads" ? "leadsCredits" : key;
                const baseVal = Number(rawVal || 0);
                const addonVal = Number(activeAddonCredits?.[mapped] || 0);
                resetSet[`planUsage.${mapped}`] = Math.max(0, baseVal + addonVal);
              }
              if (Object.keys(resetSet).length > 0) {
                await WorkspacePlan.updateOne(
                  { workspace: userPlan?.workspace },
                  { $set: resetSet }
                );
              }
              // Refresh userPlan so the later save() doesn't overwrite planUsage
              const refreshed = await WorkspacePlan.findById(userPlan._id);
              if (refreshed) userPlan = refreshed;
            }
          }

          if (plan?.category === BillingCategory.Leads) {
            const freshPlan = await WorkspacePlan.findById(userPlan._id, { "subscription.leads": 1 }).lean();
            if (!freshPlan?.subscription?.leads && !basePlanChanged) break;

            const prevLeadsLock = freshPlan?.subscription?.leads;
            userPlan.subscription.leads = data?.status !== "canceled" ? subscription : null;
            if (userPlan.subscription.leads && !basePlanChanged && prevLeadsLock?.isLocked && prevLeadsLock?.lockReason?.includes("dispute")) {
              userPlan.subscription.leads.isLocked = true;
              userPlan.subscription.leads.lockReason = prevLeadsLock.lockReason;
            }

            if (basePlanChanged || isRenewal) {
              // Save subscription first, then reset leads credits to new entitlement (+active addon credits).
              // This avoids carrying old consumption into upgraded/renewed leads plan.
              await userPlan.save();
              const activeAddonCredits = await getAllAddonCredits();
              const baseLeadsCredits = Number(
                plan?.features?.leadsCredits ?? plan?.features?.monthlyLeads ?? 0
              );
              const addonLeadsCredits = Number(activeAddonCredits?.leadsCredits || 0);
              const resetLeadsCredits = Math.max(0, baseLeadsCredits + addonLeadsCredits);
              await WorkspacePlan.updateOne(
                { workspace: userPlan?.workspace },
                { $set: { "planUsage.leadsCredits": resetLeadsCredits } }
              );
              // Refresh userPlan so the later save() doesn't overwrite planUsage
              const refreshed = await WorkspacePlan.findById(userPlan._id);
              if (refreshed) userPlan = refreshed;
            }
          }

          // Strip EarlyBird/AppSumo flags — user is now a normal subscription user
          if (plan?.category === BillingCategory.SendingWarmup || plan?.category === BillingCategory.Leads) {
            if (user?.isEarlyBirdAccessUser && !user?.isEarlyBirdDealRefund) {
              user.isEarlyBirdAccessUser = false;
              await user.save();
              await WorkSpace.findByIdAndUpdate(userPlan?.workspace, {
                isEarlyBirdAccessUser: false,
              });
            }
            if (user?.appSumoCode && !user?.isAppSumoRefund) {
              user.isAppSumoRefund = true;
              await user.save();
              await WorkSpace.findByIdAndUpdate(userPlan?.workspace, {
                isAppSumoRefund: true,
              });
            }
          }

          // Update addon expiresAt and resetDate per-addon using each item's own period from Stripe
          {
            const webhookItemMap = new Map(plansData.map(i => [i?.id, i]).filter(([id]) => id));
            const activeAddons = (userPlan?.addons || []).filter(a => a.active !== false && a.subscriptionId);
            for (const addon of activeAddons) {
              try {
                let addonPeriodEnd = null;

                // Check if addon's subscriptionId is directly in the webhook items
                const webhookItem = webhookItemMap.get(addon.subscriptionId);
                if (webhookItem) {
                  addonPeriodEnd = webhookItem.current_period_end;
                } else {
                  // Addon might be on this subscription but not directly matched — retrieve from Stripe
                  const subItem = await stripe.subscriptionItems.retrieve(addon.subscriptionId);
                  if (subItem?.subscription === data?.id) {
                    addonPeriodEnd = subItem.current_period_end;
                  }
                }

                if (!addonPeriodEnd) {
                  continue;
                }

                const newExpiresAt = new Date(addonPeriodEnd * 1000);
                const newResetDate = moment().add(30, "days").toDate();

                const updateResult = await WorkspacePlan.updateOne(
                  { _id: userPlan._id, "addons._id": addon._id },
                  {
                    $set: {
                      "addons.$.expiresAt": newExpiresAt,
                      "addons.$.resetDate": newResetDate,
                    },
                  }
                );
              } catch (err) {
                console.warn("[webhookUpdatePlan] addon date update failed:", addon.name, addon.subscriptionId, err.message);
              }
            }
          }

          sendingWarmupPlanId = userPlan?.subscription?.sendingWarmup?.planId;
          limits = await getRateLimits(sendingWarmupPlanId);
          apiRateLimits.limits.perMin = limits?.perMin ?? 0;
          apiRateLimits.limits.perHour = limits?.perHour ?? 0;
          apiRateLimits.limits.perDay = limits?.perDay ?? 0;
          shouldUpdateIntercom = true;
          break;

        case "customer.subscription.deleted":
          const planId = item?.plan?.id;
          const status = data?.status;
          const quantity = item?.quantity ?? 1;
          let activeLeadsOnDelete = 0;
          let monthlyEmailsOnDelete = 0;
          let aiWriterCreditsOnDelete = 0;
          let monthlyLeadsOnDelete = 0;

          if ((user?.appSumoCode && !user?.isAppSumoRefund) || (user?.isEarlyBirdAccessUser && !user?.isEarlyBirdDealRefund)) {
            const appsumoUsage = getPlanInfo(user?.assignedPlan);
            const earlyBirdUsage = getEarlyBirdPlanInfo(user?.EarlyBirdPlan);
            const usage = earlyBirdUsage || appsumoUsage;
            activeLeadsOnDelete = usage?.activeLeads ?? 0;
            monthlyEmailsOnDelete = usage?.EmailsPerMonth ?? 0;
            aiWriterCreditsOnDelete = usage?.AIContentPerMonth ?? 0;
            monthlyLeadsOnDelete = usage?.leadsCreditsPerMonth ?? 0;
          }

          if (plan?.category === BillingCategory.SendingWarmup) {
            userPlan.subscription.sendingWarmup = null;
            const updateUsage = await updateUserUsage(userPlan?.workspace, {
              activeLeads: activeLeadsOnDelete,
              monthlyEmails: monthlyEmailsOnDelete,
              aiWriterCredits: aiWriterCreditsOnDelete,
              leadsCredits: monthlyLeadsOnDelete,
              linkedinCredits: 0,
            });

            if (!updateUsage) {
              await createUsageForPlan(userPlan?.user, {
                activeLeads: activeLeadsOnDelete,
                monthlyEmails: monthlyEmailsOnDelete,
                aiWriterCredits: aiWriterCreditsOnDelete,
                leadsCredits: monthlyLeadsOnDelete,
                linkedinCredits: 0,
              }, userPlan?.workspace);
            }
          }

          if (plan?.category === BillingCategory.Leads) {
            userPlan.subscription.leads = null;
            const updateUsage = await updateUserUsage(userPlan?.workspace, {
              leadsCredits: monthlyLeadsOnDelete,
            });

            if (!updateUsage) {
              await createUsageForPlan(userPlan?.user, {
                activeLeads: activeLeadsOnDelete,
                monthlyEmails: monthlyEmailsOnDelete,
                aiWriterCredits: aiWriterCreditsOnDelete,
                leadsCredits: monthlyLeadsOnDelete,
              }, userPlan?.workspace);
            }
          }

          const deletedSubItemIds = (data?.items?.data || []).map(i => i?.id).filter(Boolean);
          await removeMatchingAddons(userPlan, [planId], deletedSubItemIds, user);

          if (plan?.category === BillingCategory.AddOns) {
            await deleteAddOn(planId, status, quantity, userPlan, item?.id, user);
          }
          shouldUpdateIntercom = true;
          break;

        case "invoice.payment_failed":
          if (userPlan) {
            try {
              const user = await User.findById(userPlan?.user);

              if (user) {
                (async () => {
                  try {
                    const email = user?.email;
                    const value = 'payment_failed';

                    if (email) {
                      await updateOnboardingAttributes(email, value, true);
                    }
                  } catch (error) {
                    console.error('Error updating onboarding attributes:', error);
                  }
                })();
              }

              const failedSubId = data?.subscription || data?.id;
              const failReason = "Payment failed. Please update your payment method to unlock features.";

              if (userPlan.subscription?.sendingWarmup?.id === failedSubId) {
                userPlan.subscription.sendingWarmup.isLocked = true;
                userPlan.subscription.sendingWarmup.lockReason = failReason;
                userPlan.subscription.sendingWarmup.expiresAt = moment().add(5, 'days').toDate();
              }
              if (userPlan.subscription?.leads?.id === failedSubId) {
                userPlan.subscription.leads.isLocked = true;
                userPlan.subscription.leads.lockReason = failReason;
                userPlan.subscription.leads.expiresAt = moment().add(5, 'days').toDate();
              }

              // Fallback: if no specific match, lock whichever exists
              if (failedSubId == null) {
                const subscription = userPlan?.subscription?.sendingWarmup ?? userPlan?.subscription?.leads;
                if (subscription) {
                  subscription.isLocked = true;
                  subscription.lockReason = failReason;
                  subscription.expiresAt = moment().add(5, 'days').toDate();
                }
              }

              if (failedSubId) {
                await restoreDefaultPaymentMethodFromPendingAttempt(
                  userPlan,
                  failedSubId,
                  "invoice_payment_failed"
                );
                await updateAddonLockStateForSubscription(userPlan, failedSubId, {
                  mode: "lock",
                  reason: failReason,
                });
              }

            } catch (error) {
              console.error('Error handling invoice.payment_failed event:', error);
            }
          }
          break;

        case "charge.refunded":
          const email = data?.billing_details?.email?.toLowerCase();
          user = await User.findOne({ email });

          if (user?.isEarlyBirdAccessUser) {
            user.isEarlyBirdDealRefund = true;

            let leadsPlan;
            let sendingWarmupPlan;
            if (userPlan?.subscription?.leads?.active) {
              leadsPlan = await Plan.findOne({
                priceId: userPlan?.subscription?.leads?.planId,
              });
            }
            if (userPlan?.subscription?.sendingWarmup?.active) {
              sendingWarmupPlan = await Plan.findOne({
                priceId: userPlan?.subscription?.sendingWarmup?.planId,
              });
            }

            await logService.saveCreditUsageLog({
              oldCredits: {},
              newCredits: {
                "activeLeads": sendingWarmupPlan?.features?.activeLeads ?? DefaultUsage?.activeLeads ?? 0,
                "monthlyEmails": sendingWarmupPlan?.features?.monthlyEmails ?? DefaultUsage?.monthlyEmails ?? 0,
                "aiWriterCredits": sendingWarmupPlan?.features?.aiWriterCredits ?? DefaultUsage?.aiWriterCredits ?? 0,
                "leadsCredits": leadsPlan?.features?.monthlyLeads ?? DefaultUsage?.leadsCredits ?? 0,
                "dailyLeadLimit": DefaultUsage?.dailyLeadLimit ?? 0,
                "bounceCredit": DefaultUsage?.bounceCredits ?? 0
              },
              userId: user?._id,
              workspaceId: userPlan?.workspace,
              updatedBy: null,
              action: "creditRefilled",
              note: "Create free credit usage",
              planName: {}
            });

            await WorkspacePlan.findOneAndUpdate(
              { user: user?._id, workspace: userPlan?.workspace },
              {
                activeLeads: sendingWarmupPlan?.features?.activeLeads ?? DefaultUsage?.activeLeads ?? 0,
                monthlyEmails: sendingWarmupPlan?.features?.monthlyEmails ?? DefaultUsage?.monthlyEmails ?? 0,
                aiWriterCredits: sendingWarmupPlan?.features?.aiWriterCredits ?? DefaultUsage?.aiWriterCredits ?? 0,
                leadsCredits: leadsPlan?.features?.monthlyLeads ?? DefaultUsage?.leadsCredits ?? 0,
                dailyLeadLimit: DefaultUsage?.dailyLeadLimit ?? 0,
                bounceCredit: DefaultUsage?.bounceCredits ?? 0,
                freeTrialExpiresAt: moment().add(7, "days"),
              }
            );
            await user.save();
            await intercomService.updateIntercomUsers(user?._id, true);
            await WorkSpace.findOneAndUpdate(
              { _id: userPlan?.workspace, isEarlyBirdAccessUser: true },
              { isEarlyBirdDealRefund: true }
            );
          } else if (user?.appSumoCode && !user?.isAppSumoRefund) {
            user.isAppSumoRefund = true;

            let leadsPlan;
            let sendingWarmupPlan;
            if (userPlan?.subscription?.leads?.active) {
              leadsPlan = await Plan.findOne({
                priceId: userPlan?.subscription?.leads?.planId,
              });
            }
            if (userPlan?.subscription?.sendingWarmup?.active) {
              sendingWarmupPlan = await Plan.findOne({
                priceId: userPlan?.subscription?.sendingWarmup?.planId,
              });
            }

            await logService.saveCreditUsageLog({
              oldCredits: {},
              newCredits: {
                "activeLeads": sendingWarmupPlan?.features?.activeLeads ?? DefaultUsage?.activeLeads ?? 0,
                "monthlyEmails": sendingWarmupPlan?.features?.monthlyEmails ?? DefaultUsage?.monthlyEmails ?? 0,
                "aiWriterCredits": sendingWarmupPlan?.features?.aiWriterCredits ?? DefaultUsage?.aiWriterCredits ?? 0,
                "leadsCredits": leadsPlan?.features?.monthlyLeads ?? DefaultUsage?.leadsCredits ?? 0,
                "dailyLeadLimit": DefaultUsage?.dailyLeadLimit ?? 0,
                "bounceCredit": DefaultUsage?.bounceCredits ?? 0
              },
              userId: user?._id,
              workspaceId: userPlan?.workspace,
              updatedBy: null,
              action: "creditRefilled",
              note: "Create free credit usage",
              planName: {}
            });

            await WorkspacePlan.findOneAndUpdate(
              { user: user?._id, workspace: userPlan?.workspace },
              {
                activeLeads: sendingWarmupPlan?.features?.activeLeads ?? DefaultUsage?.activeLeads ?? 0,
                monthlyEmails: sendingWarmupPlan?.features?.monthlyEmails ?? DefaultUsage?.monthlyEmails ?? 0,
                aiWriterCredits: sendingWarmupPlan?.features?.aiWriterCredits ?? DefaultUsage?.aiWriterCredits ?? 0,
                leadsCredits: leadsPlan?.features?.monthlyLeads ?? DefaultUsage?.leadsCredits ?? 0,
                dailyLeadLimit: DefaultUsage?.dailyLeadLimit ?? 0,
                bounceCredit: DefaultUsage?.bounceCredits ?? 0,
                freeTrialExpiresAt: moment().add(7, "days"),
              }
            );
            await user.save();
            await intercomService.updateIntercomUsers(user?._id, true);
            await WorkSpace.findOneAndUpdate(
              { _id: userPlan?.workspace, appSumoCode: { $ne: null } },
              { isAppSumoRefund: true }
            );
          }
          break;

        case "payment_intent.canceled":
          if (data?.status !== 'canceled') {
            return;
          }
          const userEmail = data?.receipt_email?.toLowerCase();
          user = await User.findOne({ email: userEmail });
          if (!user) {
            return { success: false, error: `No User found for email ${userEmail ?? 'unknown'}` };
          }

          userPlan = await WorkspacePlan.findOne({ user: user?._id });
          if (!userPlan) {
            return {
              success: false,
              error: `No WorkspacePlan found for user ${user?._id ?? 'unknown'}`,
            };
          }
          let getPlanName;
          if (user?.isEarlyBirdDealRefund) {
            getPlanName = getEarlyBirdPlanInfo(user?.EarlyBirdPlan);
          } else if (user?.isAppSumoRefund) {
            getPlanName = getPlanInfo(user?.assignedPlan);
          }

          await logService.saveCreditUsageLog({
            oldCredits: {},
            newCredits: {
              "activeLeads": getPlanName?.activeLeads ?? DefaultUsage?.activeLeads ?? 0,
              "monthlyEmails": getPlanName?.EmailsPerMonth ?? DefaultUsage?.monthlyEmails ?? 0,
              "aiWriterCredits": getPlanName?.AIContentPerMonth ?? DefaultUsage?.aiWriterCredits ?? 0,
              "leadsCredits": getPlanName?.leadsCreditsPerMonth ?? DefaultUsage?.leadsCredits ?? 0,
              "dailyLeadLimit": DefaultUsage?.dailyLeadLimit ?? 0,
              "bounceCredit": DefaultUsage?.bounceCredits ?? 0,
            },
            userId: userPlan?.user,
            workspaceId: userPlan?.workspace,
            updatedBy: null,
            action: "creditRefilled",
            note: "Create free credit usage",
            planName: {}
          });
          await WorkspacePlan.findOneAndUpdate(
            { workspace: userPlan?.workspace },
            {
              activeLeads: getPlanName?.activeLeads ?? DefaultUsage?.activeLeads ?? 0,
              monthlyEmails: getPlanName?.EmailsPerMonth ?? DefaultUsage?.monthlyEmails ?? 0,
              aiWriterCredits: getPlanName?.AIContentPerMonth ?? DefaultUsage?.aiWriterCredits ?? 0,
              leadsCredits: getPlanName?.leadsCreditsPerMonth ?? DefaultUsage?.leadsCredits ?? 0,
              dailyLeadLimit: DefaultUsage?.dailyLeadLimit ?? 0,
              bounceCredit: DefaultUsage?.bounceCredits ?? 0,
              freeTrialExpiresAt: moment().add(7, "days"),
            }
          );
          const getPlanType = await Plan.findOne({
            price: data?.amount ? data.amount / 100 : null,
          });
          if (!getPlanType) {
            console.error('Plan type not found');
            return;
          }

          if (getPlanType?.category === 'sending_warmup') {
            await WorkspacePlan.findOneAndUpdate(
              { workspace: userPlan?.workspace },
              {
                "subscription.sendingWarmup": null,
              }
            );
          } else if (getPlanType?.category === 'leads') {
            await WorkspacePlan.findOneAndUpdate(
              { workspace: userPlan?.workspace },
              {
                "subscription.leads": null,
              }
            );
          }
          await user.save();
          await intercomService.updateIntercomUsers(user?._id, true);
          break;

        default:
          // Unhandled event type
          break;
      }
    } catch (error) {
      console.error('Error processing plan:', error);
      return { success: false, error: error.message };
    }
    results.push({ success: true, planId: item?.plan?.id });
  }

  if (shouldUpdateIntercom) {
    await intercomService.updateIntercomUsers(user?._id, false);
  }

  // Reconcile base-plan slots when a single item is removed from a shared subscription.
  // Stripe's `customer.subscription.updated` only contains current items, so removed
  // base items would otherwise remain stale in DB.
  if (eventType === "customer.subscription.updated" && data?.id) {
    let changed = false;

    const warmupSub = userPlan?.subscription?.sendingWarmup;
    if (
      warmupSub?.id === data.id &&
      warmupSub?.planId &&
      !activeBasePriceIds.has(warmupSub.planId)
    ) {
      userPlan.subscription.sendingWarmup = null;
      changed = true;
    }

    const leadsSub = userPlan?.subscription?.leads;
    if (
      leadsSub?.id === data.id &&
      leadsSub?.planId &&
      !activeBasePriceIds.has(leadsSub.planId)
    ) {
      userPlan.subscription.leads = null;
      changed = true;
    }

    if (changed) {
      shouldUpdateIntercom = true;
      await intercomService.updateIntercomUsers(user?._id, false);
    }
  }

  // Apply API rate limits to userPlan
  userPlan.apiRateLimit = apiRateLimits;
  await userPlan.save();

  if (
    eventType === "customer.subscription.updated" &&
    data?.id &&
    !isLocked &&
    ["active", "trialing"].includes(String(data?.status || "").toLowerCase())
  ) {
    await resolvePendingUpgradeAttemptSuccess(userPlan, data.id);
  }

  // Send fail email when subscription goes past_due (payment truly failed, not just processing)
  if (eventType === "customer.subscription.updated" && data?.status === "past_due") {
    mailerService.sendPaymentFailedMail(user).catch(err =>
      console.error("[webhookUpdatePlan] Failed to send payment failed email:", err.message)
    );
  }

  return results;
}

async function shouldProcessSubscriptionWebhook(subscriptionData) {
  try {
    if (!subscriptionData?.id) return { shouldProcess: false, invoicePaid: false };

    const latestSubscription = await stripe.subscriptions.retrieve(subscriptionData.id, {
      expand: ["latest_invoice.payment_intent"],
    });

    const status = latestSubscription?.status;
    const latestInvoice = latestSubscription?.latest_invoice;
    const paymentIntentStatus = latestInvoice?.payment_intent?.status;

    const invoicePaid =
      latestInvoice?.status === "paid" || paymentIntentStatus === "succeeded";

    // Allow processing if subscription is active/trialing/past_due (past_due = payment failed but sub still exists)
    if (["active", "trialing", "past_due"].includes(status)) {
      return { shouldProcess: true, invoicePaid };
    }

    // Also allow if invoice is paid (covers edge cases)
    if (invoicePaid) {
      return { shouldProcess: true, invoicePaid: true };
    }

    return { shouldProcess: false, invoicePaid: false };
  } catch (error) {
    console.error("Error verifying subscription payment status:", error?.message || error);
    return { shouldProcess: false, invoicePaid: false };
  }
}

export async function updateDfyMailboxLimits(workspaceId, mailboxCount) {
  if (mailboxCount < 0) {
    const workspacePlanInfo = await WorkspacePlan.findOne({ workspace: workspaceId });
    const currentLimit = workspacePlanInfo?.planUsage?.emailAccountsLimit ?? 0;
    if (currentLimit + mailboxCount <= 0) {
      await WorkspacePlan.updateMany(
        { workspace: workspaceId },
        { $set: { "planUsage.emailAccountsLimit": 0 } }
      );
      return;
    }
  }
  await WorkspacePlan.updateMany(
    { workspace: workspaceId },
    { $inc: { "planUsage.emailAccountsLimit": mailboxCount } }
  );
}

export async function deleteAddOn(planId, status, quantity, userPlan, id) {

  try {
    if (status !== 'canceled') return;

    const matchingAddon = userPlan.addons.find(
      (addon) => addon.subscriptionId === id
    );

    if (!matchingAddon) {
      console.log('No matching addon found for the given subscription ID.');
      return;
    }

    const { name: addonName, quantity: addonQuantity } = matchingAddon;
    const isLtdUser = (user?.isEarlyBirdAccessUser && !user?.isEarlyBirdDealRefund) ||
      (user?.appSumoCode && !user?.isAppSumoRefund);

    if (addonName in userPlan.planUsage) {
      userPlan.planUsage[addonName] = Math.max(
        0,
        userPlan.planUsage[addonName] - addonQuantity
      );

      // Always soft-delete: mark active: false instead of removing from array
      await WorkspacePlan.findOneAndUpdate(
        { _id: userPlan._id, "addons.subscriptionId": id },
        {
          $set: {
            [`planUsage.${addonName}`]: userPlan.planUsage[addonName],
            "addons.$.active": false,
          },
        },
        { new: true }
      );
    } else {
      console.log(`No matching planUsage field found for addon name: ${addonName}`);
    }
  } catch (error) {
    console.log(error)
  }
}

export async function handleWebhookEvent(event) {

  const { type: eventType, data: { object: data } = {} } = event || {};
  const { version, flow } = data?.metadata || {};
  if (version === "v1" && ["plan_and_usage", "buy_addons"].includes(flow)) {
    return webhookUpdatePlan(eventType, event, data);
  }
  //Basil api versioning strategy - if metadata.version is v1, route to dfy handler which contains dfy-specific logic
  const directMeta = data?.metadata && Object.keys(data.metadata).length > 0 ? data.metadata : null;
  const subMeta = data?.subscription_details?.metadata && Object.keys(data.subscription_details.metadata).length > 0
    ? data.subscription_details.metadata : null;
  const metadata = directMeta || subMeta || {};

  if (metadata && metadata?.version === "v1" && metadata?.flow === "dfy_domain_order") {
    return handleWebhookEventForDfy(eventType, data);
  }

  // Verify subscription status for created/updated events
  if (eventType === "customer.subscription.created" || eventType === "customer.subscription.updated") {
    const stripe = getStripe();

    // Check if subscription is actually active (paid)
    if (data?.id) {
      try {
        const subscription = await stripe.subscriptions.retrieve(data.id);
        if (subscription.status !== "active") {
          return { success: false, error: `Subscription not active - status: ${subscription.status}` };
        }
      } catch (error) {
        console.error(`❌ Error checking subscription status:`, error);
        return { success: false, error: 'Failed to verify subscription status' };
      }
    }
  }

  const plansData = Array.isArray(data?.items?.data) ? data?.items?.data : [data?.items?.data];

  if (!plansData || plansData.length === 0) {
    return { success: false, error: 'No plans found in event data' };
  }

  let userPlan = await WorkspacePlan.findOne({
    stripeCustomerId: data?.customer,
  });

  if (!userPlan) {
    return { success: false, error: `No WorkspacePlan found for customer ${data?.customer ?? 'unknown'}` };
  }

  if (!userPlan.subscription) {
    userPlan.subscription = { sendingWarmup: null, leads: null, AddOns: null };
  }

  const user = await User.findById(userPlan?.user);
  if (!user) {
    return { success: false, error: `No User found for userId ${userPlan?.user ?? 'unknown'}` };
  }

  let apiRateLimits = userPlan.apiRateLimit || {};
  if (!apiRateLimits.limits) {
    apiRateLimits.limits = {};
  }
  let sendingWarmupPlanId = null;

  const priceIds = plansData.map(item => item?.plan?.id).filter(Boolean);
  const plansFromDb = await Plan.find({ priceId: { $in: priceIds } });

  let hasAddOnInUpdate = false;
  if (eventType === "customer.subscription.updated") {
    hasAddOnInUpdate = plansFromDb.some(p => p?.category === BillingCategory.AddOns);
  }

  const results = await Promise.all(
    plansData.map(async (item) => {
      try {
        const plan = await Plan.findOne({ priceId: item?.plan?.id });
        if (!plan) {
          return { success: false, error: `No Plan found for priceId ${item?.plan?.id ?? 'unknown'}` };
        }

        const leadCount = plan?.features?.leadsCredits ?? 0;
        const interval = item?.plan?.interval;
        const sendingWarmup = userPlan?.subscription?.sendingWarmup;

        if (interval === "week" && sendingWarmup && sendingWarmup?.planType !== "weekly") {
          return { success: true, planId: item?.plan?.id };
        }

        let limits;

        switch (eventType) {
          case "customer.subscription.created":
            const subscriptionCreate = {
              id: data?.id,
              planId: item?.plan?.id,
              active: item?.plan?.active ?? false,
              resetDate: moment().add(30, "days").toDate(),
              planType: plan?.billingPeriod,
              expiresAt: data?.current_period_end ? new Date(data?.current_period_end * 1000) : null,
            };
            let activeLeadsOnCreate = plan?.features?.activeLeads ?? 0;
            let listRecordLimits = plan?.features?.listRecordLimits ?? 0;
            let savedContactsOnCreateplan = plan?.features?.savedContacts ?? 0;
            let dealPipelineOnCreateplan = plan?.features?.dealPipeline ?? false;
            let emailAccountsLimitOnCreateplan = plan?.features?.emailAccountsLimit ?? 0;
            let dataEnrichmentCreditsOnCreateplan = plan?.features?.dataEnrichmentCredits ?? 0;
            let buyerIntendDataOnCreateplan = plan?.features?.buyerIntendDataTopiscs ?? 0;
            let monthlyEmailsOnCreate = plan?.features?.monthlyEmails ?? 0;
            let aiWriterCreditsOnCreate = plan?.features?.aiWriterCredits ?? 0;
            let monthlyLeadsOnCreate = plan?.features?.monthlyLeads ?? 0;

            if (plan?.category === BillingCategory.SendingWarmup) {
              const workspaces = [];

              if (item?.quantity > 1) {
                const quantityArray = Array.from({ length: item?.quantity ?? 1 });
                for (const [index] of quantityArray.entries()) {
                  const uniqueWorkspaceName = `my_workspace_${Date.now()}_${index + 1}`;
                  const workspace = await WorkSpace.create({
                    name: uniqueWorkspaceName,
                    createdBy: user,
                  });
                  workspaces.push(workspace);

                  const stripeCustomer = await stripe.customers.create({
                    name: buildStripeCustomerName(user, uniqueWorkspaceName),
                    email: user?.email?.toLowerCase(),
                    metadata: {
                      workspaceId: workspace?._id,
                      userId: user?._id,
                    },
                  });
                  const workspacePlan = await WorkspacePlan.create({
                    user,
                    stripeCustomerId: stripeCustomer?.id,
                    freeTrialExpiresAt: moment(user?.createdAt).add(5, "years"),
                    resetPlanDate: moment(user?.createdAt).add(30, "days"),
                    subscription: {
                      sendingWarmup: null,
                      leads: null,
                      AddOns: null,
                    },
                    workspace: workspace?._id,
                  });
                  workspacePlan.subscription.sendingWarmup = subscriptionCreate;
                  sendingWarmupPlanId = workspacePlan?.subscription?.sendingWarmup?.planId;

                  const priceIds = [
                    process.env.SENDING_WARMUP_MONTHLY_90_PERCENT_GROWTH_PRICE_ID,
                    process.env.SENDING_WARMUP_MONTHLY_40_PERCENT_GROWTH_PRICE_ID,
                    process.env.SENDING_WARMUP_MONTHLY_40_PERCENT_SKYROCKET_PRICE_ID,
                    process.env.SENDING_WARMUP_MONTHLY_40_PERCENT_SCALE_PRICE_ID,
                    process.env.SENDING_WARMUP_YEARLY_40_PERCENT_GROWTH_PRICE_ID,
                    process.env.SENDING_WARMUP_YEARLY_CUSTOM_GROWTH_PRICE_ID,
                    process.env.SENDING_WARMUP_YEARLY_40_PERCENT_SKYROCKET_PRICE_ID,
                    process.env.SENDING_WARMUP_YEARLY_40_PERCENT_SCALE_PRICE_ID,
                    process.env.YEARLY_STARTER_WARMUP_7_DAY_FREE_TRIAL_PRICE_ID,
                    process.env.YEARLY_GROWTH_WARMUP_7_DAY_FREE_TRIAL_PRICE_ID,
                    process.env.YEARLY_INFINITY_WARMUP_7_DAY_FREE_TRIAL_PRICE_ID,
                  ].filter(Boolean);



                  const priceIdsOutreach = [
                    process.env.OUTREACH_STARTER_MONTHLY_PRICE_ID,
                    process.env.OUTREACH_STARTER_YEARLY_PRICE_ID,
                    process.env.OUTREACH_GROWTH_MONTHLY_PRICE_ID,
                    process.env.OUTREACH_GROWTH_YEARLY_PRICE_ID,
                    process.env.OUTREACH_INFINITY_MONTHLY_PRICE_ID,
                    process.env.OUTREACH_INFINITY_YEARLY_PRICE_ID,
                  ].filter(Boolean);

                  const updateData = priceIds.includes(item?.plan?.id)
                    ? {
                      activeLeads: activeLeadsOnCreate,
                      savedContacts: savedContactsOnCreateplan,
                      dealPipeline: dealPipelineOnCreateplan,
                      emailAccountsLimit: emailAccountsLimitOnCreateplan,
                      dataEnrichmentCredits: dataEnrichmentCreditsOnCreateplan,
                      buyerIntendDataTopiscs: buyerIntendDataOnCreateplan,
                      monthlyEmails: monthlyEmailsOnCreate,
                      aiWriterCredits: aiWriterCreditsOnCreate,
                      leadsCredits: leadCount ?? userPlan?.planUsage?.leadsCredits,
                      linkedinCredits: plan?.features?.linkedinCredits ?? 0,
                      dailyLeadLimit: userPlan?.planUsage?.dailyLeadLimit ?? DefaultUsage?.dailyLeadLimit ?? 0,
                      bounceCredit: DefaultUsage?.bounceCredits ?? 0,
                    } :
                    priceIdsOutreach.includes(item?.plan?.id)
                      ? {
                        dealPipeline: dealPipelineOnCreateplan,
                        emailAccountsLimit: emailAccountsLimitOnCreateplan,
                        monthlyEmails: monthlyEmailsOnCreate,
                        aiWriterCredits: aiWriterCreditsOnCreate,
                        listRecordLimits: listRecordLimits,
                        linkedinCredits: plan?.features?.linkedinCredits ?? 0,
                        activeLeads: activeLeadsOnCreate
                      }
                      : {
                        activeLeads: activeLeadsOnCreate,
                        savedContacts: savedContactsOnCreateplan,
                        dealPipeline: dealPipelineOnCreateplan,
                        emailAccountsLimit: emailAccountsLimitOnCreateplan,
                        dataEnrichmentCredits: dataEnrichmentCreditsOnCreateplan,
                        buyerIntendDataTopiscs: buyerIntendDataOnCreateplan,
                        monthlyEmails: monthlyEmailsOnCreate,
                        aiWriterCredits: aiWriterCreditsOnCreate,
                        dailyLeadLimit: userPlan?.planUsage?.dailyLeadLimit ?? DefaultUsage?.dailyLeadLimit ?? 0,
                        bounceCredit: DefaultUsage?.bounceCredits ?? 0,
                      };

                  const updateUsage = await updateUserUsage(workspacePlan?.workspace, updateData);

                  if (!updateUsage) {
                    await createUsageForPlan(workspacePlan?.user, {
                      activeLeads: activeLeadsOnCreate,
                      savedContacts: savedContactsOnCreateplan,
                      dealPipeline: dealPipelineOnCreateplan,
                      emailAccountsLimit: emailAccountsLimitOnCreateplan,
                      dataEnrichmentCredits: dataEnrichmentCreditsOnCreateplan,
                      buyerIntendDataTopiscs: buyerIntendDataOnCreateplan,
                      monthlyEmails: monthlyEmailsOnCreate,
                      aiWriterCredits: aiWriterCreditsOnCreate,
                      linkedinCredits: plan?.features?.linkedinCredits ?? 0,
                      leadsCredits: DefaultUsage?.leadsCredits ?? 0,
                      bounceCredit: DefaultUsage?.bounceCredits ?? 0,
                    }, workspacePlan?.workspace);
                  }
                  limits = await getRateLimits(sendingWarmupPlanId);
                  if (!workspacePlan.apiRateLimit) {
                    workspacePlan.apiRateLimit = {};
                  }
                  if (!workspacePlan.apiRateLimit.limits) {
                    workspacePlan.apiRateLimit.limits = {};
                  }
                  workspacePlan.apiRateLimit.limits.perMin = limits?.perMin ?? 0;
                  workspacePlan.apiRateLimit.limits.perHour = limits?.perHour ?? 0;
                  workspacePlan.apiRateLimit.limits.perDay = limits?.perDay ?? 0;
                  await workspacePlan.save();
                  await intercomService.updateIntercomUsers(user?._id, false);
                }
              }
              userPlan.subscription.sendingWarmup = subscriptionCreate;
            }

            if (plan?.category === BillingCategory.Leads) {
              userPlan.subscription.leads = subscriptionCreate;
              const updateUsage = await updateUserUsage(userPlan?.workspace, {
                leadsCredits: (userPlan?.planUsage?.leadsCredits ?? 0) + (plan?.features?.leadsCredits ?? 0),
                activeLeads: plan?.features?.activeLeads ?? 0,
                buyerIntendDataTopiscs: plan?.features?.buyerIntendDataTopiscs ?? 0,
                monthlyEmails: plan?.features?.monthlyEmails ?? userPlan?.planUsage?.monthlyEmails,
              });

              if (!updateUsage) {
                await createUsageForPlan(userPlan?.user, {
                  leadsCredits: monthlyLeadsOnCreate || 0,
                  activeLeads: DefaultUsage?.activeLeads ?? 0,
                  savedContacts: DefaultUsage?.savedContacts ?? 0,
                  dealPipeline: DefaultUsage?.dealPipeline ?? false,
                  emailAccountsLimit: DefaultUsage?.emailAccountsLimit ?? 0,
                  dataEnrichmentCredits: DefaultUsage?.dataEnrichmentCredits ?? 0,
                  buyerIntendDataTopiscs: DefaultUsage?.buyerIntendDataTopiscs ?? 0,
                  monthlyEmails: DefaultUsage?.monthlyEmails ?? 0,
                  aiWriterCredits: DefaultUsage?.aiWriterCredits ?? 0,
                  bounceCredit: DefaultUsage?.bounceCredits ?? 0,
                }, userPlan?.workspace);
              }
            }

            if (plan?.category === BillingCategory.AddOns) {
              userPlan.subscription.AddOns = subscriptionCreate;
              const subscriptionItemId = item?.id;
              // which fires a new customer.subscription.updated webhook, causing an infinite loop.
              // Metadata is already set by buyAddons() at purchase time.
              const metadataQty = getAddonQuantityFromMetadata(item?.metadata);
              const addonTxnId = getAddonTxnIdFromMetadata(item?.metadata);
              const txnAlreadyProcessed = addonTxnId
                ? (Array.isArray(userPlan?.addons) && userPlan.addons.some((addon) => addon?.addonTxnId === addonTxnId))
                : false;
              if (metadataQty > 0 && addonTxnId && !txnAlreadyProcessed) {
                await createAddons(userPlan?.workspace, plan?.priceId, metadataQty, subscriptionItemId, addonTxnId, { fromMetadata: true });
              }
            }

            // Strip EarlyBird/AppSumo flags — user is now a normal subscription user
            if (plan?.category === BillingCategory.SendingWarmup || plan?.category === BillingCategory.Leads) {
              if (user?.isEarlyBirdAccessUser && !user?.isEarlyBirdDealRefund) {
                user.isEarlyBirdAccessUser = false;
                await user.save();
                await WorkSpace.findByIdAndUpdate(userPlan?.workspace, {
                  isEarlyBirdAccessUser: false,
                });
              }
              if (user?.appSumoCode && !user?.isAppSumoRefund) {
                user.isAppSumoRefund = true;
                await user.save();
                await WorkSpace.findByIdAndUpdate(userPlan?.workspace, {
                  isAppSumoRefund: true,
                });
              }
            }

            sendingWarmupPlanId = userPlan?.subscription?.sendingWarmup?.planId;
            limits = await getRateLimits(sendingWarmupPlanId);
            apiRateLimits.limits.perMin = limits?.perMin ?? 0;
            apiRateLimits.limits.perHour = limits?.perHour ?? 0;
            apiRateLimits.limits.perDay = limits?.perDay ?? 0;
            await intercomService.updateIntercomUsers(user?._id, false);
            break;

          case "customer.subscription.updated":
            // Skip add-on processing in webhook - buyAddons already handles credit updates
            // if (plan?.category === BillingCategory.AddOns) {
            //   return { success: true, skipped: 'addon' };
            // }

            const subscription = {
              id: data?.id,
              planId: item?.plan?.id,
              active: item?.plan?.active ?? false,
              resetDate: moment().add(30, "days").toDate(),
              planType: plan?.billingPeriod,
              expiresAt: data?.current_period_end ? new Date(data.current_period_end * 1000) : null,
            };
            const currentUserUsage = await findUserPlanUsage(userPlan?.workspace);
            let activeLeads = 0;
            let savedContacts = 0;
            let dealPipeline = 0;
            let emailAccountsLimit = 0;
            let dataEnrichmentCredits = 0;
            let buyerIntendDataTopiscs = 0;
            let monthlyEmails = 0;
            let aiWriterCredits = 0;
            let monthlyLeads = 0;

            if (data?.status !== "canceled") {

              const priceIds = [
                process.env.SENDING_WARMUP_MONTHLY_90_PERCENT_GROWTH_PRICE_ID,
                process.env.SENDING_WARMUP_MONTHLY_40_PERCENT_GROWTH_PRICE_ID,
                process.env.SENDING_WARMUP_MONTHLY_40_PERCENT_SKYROCKET_PRICE_ID,
                process.env.SENDING_WARMUP_MONTHLY_40_PERCENT_SCALE_PRICE_ID,
                process.env.SENDING_WARMUP_YEARLY_40_PERCENT_GROWTH_PRICE_ID,
                process.env.SENDING_WARMUP_YEARLY_CUSTOM_GROWTH_PRICE_ID,
                process.env.SENDING_WARMUP_YEARLY_40_PERCENT_SKYROCKET_PRICE_ID,
                process.env.SENDING_WARMUP_YEARLY_40_PERCENT_SCALE_PRICE_ID,
                process.env.YEARLY_STARTER_WARMUP_7_DAY_FREE_TRIAL_PRICE_ID,
                process.env.YEARLY_GROWTH_WARMUP_7_DAY_FREE_TRIAL_PRICE_ID,
                process.env.YEARLY_INFINITY_WARMUP_7_DAY_FREE_TRIAL_PRICE_ID,
              ].filter(Boolean);



              const priceIdsOutreach = [
                process.env.OUTREACH_STARTER_MONTHLY_PRICE_ID,
                process.env.OUTREACH_STARTER_YEARLY_PRICE_ID,
                process.env.OUTREACH_GROWTH_MONTHLY_PRICE_ID,
                process.env.OUTREACH_GROWTH_YEARLY_PRICE_ID,
                process.env.OUTREACH_INFINITY_MONTHLY_PRICE_ID,
                process.env.OUTREACH_INFINITY_YEARLY_PRICE_ID,
              ].filter(Boolean);

              if (event?.metadata?.type === "Manually") {
                if (priceIds.includes(item?.plan?.id)) {
                  activeLeads = currentUserUsage?.activeLeads ?? plan?.features?.activeLeads ?? 0;
                  savedContacts = currentUserUsage?.savedContacts ?? plan?.features?.savedContacts ?? 0;
                  dealPipeline = currentUserUsage?.dealPipeline ?? plan?.features?.dealPipeline ?? false;
                  emailAccountsLimit = currentUserUsage?.emailAccountsLimit ?? plan?.features?.emailAccountsLimit ?? 0;
                  dataEnrichmentCredits = currentUserUsage?.dataEnrichmentCredits ?? plan?.features?.dataEnrichmentCredits ?? 0;
                  buyerIntendDataTopiscs = currentUserUsage?.buyerIntendDataTopiscs ?? plan?.features?.buyerIntendDataTopiscs ?? 0;
                  monthlyEmails = currentUserUsage?.monthlyEmails ?? plan?.features?.monthlyEmails ?? 0;
                  aiWriterCredits = currentUserUsage?.aiWriterCredits ?? plan?.features?.aiWriterCredits ?? 0;
                  monthlyLeads = currentUserUsage?.leadsCredits ?? plan?.features?.monthlyLeads ?? 0;
                } else if (priceIdsOutreach.includes(item?.plan?.id)) {
                  dealPipeline = currentUserUsage?.dealPipeline ?? plan?.features?.dealPipeline ?? false;
                  emailAccountsLimit = currentUserUsage?.emailAccountsLimit ?? plan?.features?.emailAccountsLimit ?? 0;
                  monthlyEmails = currentUserUsage?.monthlyEmails ?? plan?.features?.monthlyEmails ?? 0;
                  aiWriterCredits = currentUserUsage?.aiWriterCredits ?? plan?.features?.aiWriterCredits ?? 0;
                  listRecordLimits = currentUserUsage?.listRecordLimits ?? plan?.features?.listRecordLimits ?? 0;
                  linkedinCredits = currentUserUsage?.linkedinCredits ?? plan?.features?.linkedinCredits ?? 0;
                  activeLeads = currentUserUsage?.activeLeads ?? plan?.features?.activeLeads ?? 0;
                }
              } else {
                activeLeads = plan?.features?.activeLeads ?? 0;
                savedContacts = plan?.features?.savedContacts ?? 0;
                dealPipeline = plan?.features?.dealPipeline ?? false;
                emailAccountsLimit = plan?.features?.emailAccountsLimit ?? 0;
                dataEnrichmentCredits = plan?.features?.dataEnrichmentCredits ?? 0;
                buyerIntendDataTopiscs = plan?.features?.buyerIntendDataTopiscs ?? 0;
                monthlyEmails = plan?.features?.monthlyEmails ?? 0;
                aiWriterCredits = plan?.features?.aiWriterCredits ?? 0;
                monthlyLeads = plan?.features?.leadsCredits ?? 0;
              }
              if ((user?.appSumoCode && !user?.isAppSumoRefund && !currentUserUsage) || (user?.isEarlyBirdAccessUser && !user?.isEarlyBirdDealRefund && !currentUserUsage)) {
                const appsumoUsage = getPlanInfo(user?.assignedPlan);
                const earlyBirdUsage = getEarlyBirdPlanInfo(user?.EarlyBirdPlan);
                const usage = earlyBirdUsage || appsumoUsage;
                if (!currentUserUsage) {
                  activeLeads += usage?.activeLeads ?? 0;
                  savedContacts += usage?.savedContacts ?? 0;
                  dealPipeline += usage?.dealPipeline ?? 0;
                  emailAccountsLimit += usage?.emailAccountsLimit ?? 0;
                  dataEnrichmentCredits += usage?.dataEnrichmentCredits ?? 0;
                  buyerIntendDataTopiscs += usage?.buyerIntendDataTopiscs ?? 0;
                  monthlyEmails += usage?.EmailsPerMonth ?? 0;
                  aiWriterCredits += usage?.AIContentPerMonth ?? 0;
                  monthlyLeads += usage?.leadsCreditsPerMonth ?? 0;
                } else {
                  const totalActiveLeads = (usage?.activeLeads ?? 0) + (plan?.features?.activeLeads ?? 0);
                  const totalSavedContacts = (usage?.savedContacts ?? 0) + (plan?.features?.savedContacts ?? 0);
                  const totalDealPipeline = (usage?.dealPipeline ?? 0) + (plan?.features?.dealPipeline ?? 0);
                  const totalEmailAccountsLimit = (usage?.emailAccountsLimit ?? 0) + (plan?.features?.emailAccountsLimit ?? 0);
                  const totalDataEnrichmentCredits = (usage?.dataEnrichmentCredits ?? 0) + (plan?.features?.dataEnrichmentCredits ?? 0);
                  const totalBuyerIntendData = (usage?.buyerIntendDataTopiscs ?? 0) + (plan?.features?.buyerIntendDataTopiscs ?? 0);
                  const totalMonthlyEmails = (usage?.EmailsPerMonth ?? 0) + (plan?.features?.monthlyEmails ?? 0);
                  const totalAiWriterCredits = (usage?.AIContentPerMonth ?? 0) + (plan?.features?.aiWriterCredits ?? 0);
                  const totalLeadsCredits = (usage?.leadsCreditsPerMonth ?? 0) + (plan?.features?.monthlyLeads ?? 0);

                  activeLeads = Math.min(currentUserUsage?.activeLeads + (plan?.features?.activeLeads ?? 0), totalActiveLeads);
                  savedContacts = Math.min(currentUserUsage?.savedContacts + (plan?.features?.savedContacts ?? 0), totalSavedContacts);
                  dealPipeline = Math.min(currentUserUsage?.dealPipeline + (plan?.features?.dealPipeline ?? 0), totalDealPipeline);
                  emailAccountsLimit = Math.min(currentUserUsage?.emailAccountsLimit + (plan?.features?.emailAccountsLimit ?? 0), totalEmailAccountsLimit);
                  dataEnrichmentCredits = Math.min(currentUserUsage?.dataEnrichmentCredits + (plan?.features?.dataEnrichmentCredits ?? 0), totalDataEnrichmentCredits);
                  buyerIntendDataTopiscs = Math.min(currentUserUsage?.buyerIntendDataTopiscs + (plan?.features?.buyerIntendDataTopiscs ?? 0), totalBuyerIntendData);
                  monthlyEmails = Math.min(currentUserUsage?.monthlyEmails + (plan?.features?.monthlyEmails ?? 0), totalMonthlyEmails);
                  aiWriterCredits = Math.min(currentUserUsage?.aiWriterCredits + (plan?.features?.aiWriterCredits ?? 0), totalAiWriterCredits);
                  monthlyLeads = Math.min(currentUserUsage?.leadsCredits + (plan?.features?.monthlyLeads ?? 0), totalLeadsCredits);
                }
              }
            } else if ((user?.appSumoCode && !user?.isAppSumoRefund) || (user?.isEarlyBirdAccessUser && !user?.isEarlyBirdDealRefund)) {
              const appsumoUsage = getPlanInfo(user?.assignedPlan);
              const earlyBirdUsage = getEarlyBirdPlanInfo(user?.EarlyBirdPlan);
              const usage = earlyBirdUsage || appsumoUsage;
              activeLeads = usage?.activeLeads ?? 0;
              savedContacts = usage?.savedContacts ?? 0;
              dealPipeline = usage?.dealPipeline ?? 0;
              emailAccountsLimit = usage?.emailAccountsLimit ?? 0;
              dataEnrichmentCredits = usage?.dataEnrichmentCredits ?? 0;
              buyerIntendDataTopiscs = usage?.buyerIntendDataTopiscs ?? 0;
              monthlyEmails = usage?.EmailsPerMonth ?? 0;
              aiWriterCredits = usage?.AIContentPerMonth ?? 0;
              monthlyLeads = usage?.leadsCreditsPerMonth ?? 0;
            }

            if (plan?.category === BillingCategory.SendingWarmup) {
              userPlan.subscription.sendingWarmup = data?.status !== "canceled" ? subscription : null;

              // When add-on is present, preserve existing add-on credits
              const updateData = {
                activeLeads: hasAddOnInUpdate ? (currentUserUsage?.activeLeads ?? activeLeads) : activeLeads,
                savedContacts,
                dealPipeline,
                emailAccountsLimit,
                dataEnrichmentCredits,
                buyerIntendDataTopiscs,
                monthlyEmails,
                aiWriterCredits,
                monthlyLeads,
                linkedinCredits: hasAddOnInUpdate ? (currentUserUsage?.linkedinCredits ?? plan?.features?.linkedinCredits ?? 0) : (plan?.features?.linkedinCredits ?? 0),
                bounceCredit: hasAddOnInUpdate ? (currentUserUsage?.bounceCredit ?? 0) : undefined,
              };

              // Remove undefined values
              Object.keys(updateData).forEach(key => updateData[key] === undefined && delete updateData[key]);

              const updateUsage = await updateUserUsage(userPlan?.workspace, updateData);

              if (!updateUsage) {
                await createUsageForPlan(userPlan?.user, {
                  activeLeads,
                  savedContacts,
                  dealPipeline,
                  emailAccountsLimit,
                  dataEnrichmentCredits,
                  buyerIntendDataTopiscs,
                  monthlyEmails,
                  aiWriterCredits,
                  leadsCredits: DefaultUsage?.leadsCredits ?? 0,
                  dailyLeadLimit: DefaultUsage?.dailyLeadLimit ?? 0,
                  bounceCredit: DefaultUsage?.bounceCredits ?? 0,
                  linkedinCredits: plan?.features?.linkedinCredits ?? 0,
                }, userPlan?.workspace);
              }
            }

            if (plan?.category === BillingCategory.Leads) {
              const shouldResetLeadsCredits = Boolean(basePlanChanged || isRenewal);
              const updateData = {
                // Reset only on actual Leads upgrade/renewal; otherwise keep current credits
                // so add-on/top-up updates don't overwrite recently added credits.
                leadsCredits: shouldResetLeadsCredits
                  ? (monthlyLeads || plan?.features?.leadsCredits || plan?.features?.monthlyLeads || 0)
                  : (currentUserUsage?.leadsCredits ?? plan?.features?.leadsCredits ?? plan?.features?.monthlyLeads ?? 0),
                activeLeads: hasAddOnInUpdate
                  ? (currentUserUsage?.activeLeads ?? plan?.features?.activeLeads ?? 0)
                  : (plan?.features?.activeLeads ?? 0),
                buyerIntendDataTopiscs: plan?.features?.buyerIntendDataTopiscs ?? 0,
                monthlyEmails: plan?.features?.monthlyEmails ?? userPlan?.planUsage?.monthlyEmails,
              };

              const updateUsage = await updateUserUsage(userPlan?.workspace, updateData);

              if (!updateUsage) {
                await createUsageForPlan(userPlan?.user, {
                  leadsCredits: monthlyLeads || 0,
                  activeLeads: DefaultUsage?.activeLeads ?? 0,
                  savedContacts: DefaultUsage?.savedContacts ?? 0,
                  dealPipeline: DefaultUsage?.dealPipeline ?? false,
                  emailAccountsLimit: DefaultUsage?.emailAccountsLimit ?? 0,
                  dataEnrichmentCredits: DefaultUsage?.dataEnrichmentCredits ?? 0,
                  buyerIntendDataTopiscs: DefaultUsage?.buyerIntendDataTopiscs ?? 0,
                  monthlyEmails: DefaultUsage?.monthlyEmails ?? 0,
                  aiWriterCredits: DefaultUsage?.aiWriterCredits ?? 0,
                  dailyLeadLimit: DefaultUsage?.dailyLeadLimit ?? 0,
                  bounceCredit: DefaultUsage?.bounceCredits ?? 0,
                }, userPlan?.workspace);
              }
            }
            sendingWarmupPlanId = userPlan?.subscription?.sendingWarmup?.planId;
            limits = await getRateLimits(sendingWarmupPlanId);
            apiRateLimits.limits.perMin = limits?.perMin ?? 0;
            apiRateLimits.limits.perHour = limits?.perHour ?? 0;
            apiRateLimits.limits.perDay = limits?.perDay ?? 0;
            await intercomService.updateIntercomUsers(user?._id, false);
            break;

          case "customer.subscription.deleted":
            const planId = item?.plan?.id;
            const status = data?.status;
            const quantity = item?.quantity ?? 1;
            const priceIds = [
              process.env.EMAIL_VERIFICATION_CREDIT_PRICE_ID,
              process.env.EMAIL_ACCOUNT_PRICE_ID,
              process.env.ACTIVE_CONTACTS_PRICE_ID,
              process.env.AI_WRITER_PRICE_ID,
              process.env.LINKEDIN_ACCOUNT_PRICE_ID,
              process.env.YEARLY_EMAIL_VERIFICATION_CREDIT_PRICE_ID,
              process.env.YEARLY_EMAIL_ACCOUNT_PRICE_ID,
              process.env.YEARLY_ACTIVE_CONTACTS_PRICE_ID,
              process.env.YEARLY_AI_WRITER_PRICE_ID,
              process.env.YEARLY_LINKEDIN_ACCOUNT_PRICE_ID,
            ].filter(Boolean);
            let activeLeadsOnDelete = 0;
            let monthlyEmailsOnDelete = 0;
            let aiWriterCreditsOnDelete = 0;
            let monthlyLeadsOnDelete = 0;

            if ((user?.appSumoCode && !user?.isAppSumoRefund) || (user?.isEarlyBirdAccessUser && !user?.isEarlyBirdDealRefund)) {
              const appsumoUsage = getPlanInfo(user?.assignedPlan);
              const earlyBirdUsage = getEarlyBirdPlanInfo(user?.EarlyBirdPlan);
              const usage = earlyBirdUsage || appsumoUsage;
              activeLeadsOnDelete = usage?.activeLeads ?? 0;
              monthlyEmailsOnDelete = usage?.EmailsPerMonth ?? 0;
              aiWriterCreditsOnDelete = usage?.AIContentPerMonth ?? 0;
              monthlyLeadsOnDelete = usage?.leadsCreditsPerMonth ?? 0;
            }

            if (plan?.category === BillingCategory.SendingWarmup) {
              userPlan.subscription.sendingWarmup = null;
              const updateUsage = await updateUserUsage(userPlan?.workspace, {
                activeLeads: activeLeadsOnDelete,
                monthlyEmails: monthlyEmailsOnDelete,
                aiWriterCredits: aiWriterCreditsOnDelete,
                leadsCredits: monthlyLeadsOnDelete,
                linkedinCredits: 0,
              });

              if (!updateUsage) {
                await createUsageForPlan(userPlan?.user, {
                  activeLeads: activeLeadsOnDelete,
                  monthlyEmails: monthlyEmailsOnDelete,
                  aiWriterCredits: aiWriterCreditsOnDelete,
                  leadsCredits: monthlyLeadsOnDelete,
                  linkedinCredits: 0,
                }, userPlan?.workspace);
              }
            }

            if (plan?.category === BillingCategory.Leads) {
              userPlan.subscription.leads = null;
              const updateUsage = await updateUserUsage(userPlan?.workspace, {
                leadsCredits: monthlyLeadsOnDelete,
              });

              if (!updateUsage) {
                await createUsageForPlan(userPlan?.user, {
                  activeLeads: activeLeadsOnDelete,
                  monthlyEmails: monthlyEmailsOnDelete,
                  aiWriterCredits: aiWriterCreditsOnDelete,
                  leadsCredits: monthlyLeadsOnDelete,
                }, userPlan?.workspace);
              }
            }

            const deletedSubItemIds = (data?.items?.data || []).map(i => i?.id).filter(Boolean);
            await removeMatchingAddons(userPlan, [planId], deletedSubItemIds, user);

            if (priceIds.includes(planId)) {
              await deleteAddOn(planId, status, quantity, userPlan, item?.id, user);
            }
            await intercomService.updateIntercomUsers(user?._id, false);
            break;

          case "invoice.payment_failed":
            if (userPlan) {
              try {
                const user = await User.findById(userPlan?.user);

                if (user) {
                  (async () => {
                    try {
                      const email = user?.email;
                      const value = 'payment_failed';

                      if (email) {
                        await updateOnboardingAttributes(email, value, true);
                      }
                    } catch (error) {
                      console.error('Error updating onboarding attributes:', error);
                    }
                  })();
                }

                const failedSubId = data?.subscription || data?.id;
                const subscription =
                  (failedSubId && userPlan?.subscription?.sendingWarmup?.id === failedSubId
                    ? userPlan?.subscription?.sendingWarmup
                    : null) ||
                  (failedSubId && userPlan?.subscription?.leads?.id === failedSubId
                    ? userPlan?.subscription?.leads
                    : null) ||
                  userPlan?.subscription?.sendingWarmup ||
                  userPlan?.subscription?.leads;

                if (subscription) {
                  subscription.expiresAt = moment().add(5, 'days').toDate();
                }

                if (failedSubId) {
                  await restoreDefaultPaymentMethodFromPendingAttempt(
                    userPlan,
                    failedSubId,
                    "invoice_payment_failed"
                  );
                }
              } catch (error) {
                console.error('Error handling invoice.payment_failed event:', error);
              }
            }
            break;

          case "charge.refunded":
            const email = data?.billing_details?.email?.toLowerCase();
            user = await User.findOne({ email });

            if (user?.isEarlyBirdAccessUser) {
              user.isEarlyBirdDealRefund = true;

              let leadsPlan;
              let sendingWarmupPlan;
              if (userPlan?.subscription?.leads?.active) {
                leadsPlan = await Plan.findOne({
                  priceId: userPlan?.subscription?.leads?.planId,
                });
              }
              if (userPlan?.subscription?.sendingWarmup?.active) {
                sendingWarmupPlan = await Plan.findOne({
                  priceId: userPlan?.subscription?.sendingWarmup?.planId,
                });
              }

              await logService.saveCreditUsageLog({
                oldCredits: {},
                newCredits: {
                  "activeLeads": sendingWarmupPlan?.features?.activeLeads ?? DefaultUsage?.activeLeads ?? 0,
                  "monthlyEmails": sendingWarmupPlan?.features?.monthlyEmails ?? DefaultUsage?.monthlyEmails ?? 0,
                  "aiWriterCredits": sendingWarmupPlan?.features?.aiWriterCredits ?? DefaultUsage?.aiWriterCredits ?? 0,
                  "leadsCredits": leadsPlan?.features?.monthlyLeads ?? DefaultUsage?.leadsCredits ?? 0,
                  "dailyLeadLimit": DefaultUsage?.dailyLeadLimit ?? 0,
                  "bounceCredit": DefaultUsage?.bounceCredits ?? 0
                },
                userId: user?._id,
                workspaceId: userPlan?.workspace,
                updatedBy: null,
                action: "creditRefilled",
                note: "Create free credit usage",
                planName: {}
              });

              await WorkspacePlan.findOneAndUpdate(
                { user: user?._id, workspace: userPlan?.workspace },
                {
                  activeLeads: sendingWarmupPlan?.features?.activeLeads ?? DefaultUsage?.activeLeads ?? 0,
                  monthlyEmails: sendingWarmupPlan?.features?.monthlyEmails ?? DefaultUsage?.monthlyEmails ?? 0,
                  aiWriterCredits: sendingWarmupPlan?.features?.aiWriterCredits ?? DefaultUsage?.aiWriterCredits ?? 0,
                  leadsCredits: leadsPlan?.features?.monthlyLeads ?? DefaultUsage?.leadsCredits ?? 0,
                  dailyLeadLimit: DefaultUsage?.dailyLeadLimit ?? 0,
                  bounceCredit: DefaultUsage?.bounceCredits ?? 0,
                  freeTrialExpiresAt: moment().add(7, "days"),
                }
              );
              await user.save();
              await intercomService.updateIntercomUsers(user?._id, true);
              await WorkSpace.findOneAndUpdate(
                { _id: userPlan?.workspace, isEarlyBirdAccessUser: true },
                { isEarlyBirdDealRefund: true }
              );
            } else if (user?.appSumoCode && !user?.isAppSumoRefund) {
              user.isAppSumoRefund = true;

              let leadsPlan;
              let sendingWarmupPlan;
              if (userPlan?.subscription?.leads?.active) {
                leadsPlan = await Plan.findOne({
                  priceId: userPlan?.subscription?.leads?.planId,
                });
              }
              if (userPlan?.subscription?.sendingWarmup?.active) {
                sendingWarmupPlan = await Plan.findOne({
                  priceId: userPlan?.subscription?.sendingWarmup?.planId,
                });
              }

              await logService.saveCreditUsageLog({
                oldCredits: {},
                newCredits: {
                  "activeLeads": sendingWarmupPlan?.features?.activeLeads ?? DefaultUsage?.activeLeads ?? 0,
                  "monthlyEmails": sendingWarmupPlan?.features?.monthlyEmails ?? DefaultUsage?.monthlyEmails ?? 0,
                  "aiWriterCredits": sendingWarmupPlan?.features?.aiWriterCredits ?? DefaultUsage?.aiWriterCredits ?? 0,
                  "leadsCredits": leadsPlan?.features?.monthlyLeads ?? DefaultUsage?.leadsCredits ?? 0,
                  "dailyLeadLimit": DefaultUsage?.dailyLeadLimit ?? 0,
                  "bounceCredit": DefaultUsage?.bounceCredits ?? 0
                },
                userId: user?._id,
                workspaceId: userPlan?.workspace,
                updatedBy: null,
                action: "creditRefilled",
                note: "Create free credit usage",
                planName: {}
              });

              await WorkspacePlan.findOneAndUpdate(
                { user: user?._id, workspace: userPlan?.workspace },
                {
                  activeLeads: sendingWarmupPlan?.features?.activeLeads ?? DefaultUsage?.activeLeads ?? 0,
                  monthlyEmails: sendingWarmupPlan?.features?.monthlyEmails ?? DefaultUsage?.monthlyEmails ?? 0,
                  aiWriterCredits: sendingWarmupPlan?.features?.aiWriterCredits ?? DefaultUsage?.aiWriterCredits ?? 0,
                  leadsCredits: leadsPlan?.features?.monthlyLeads ?? DefaultUsage?.leadsCredits ?? 0,
                  dailyLeadLimit: DefaultUsage?.dailyLeadLimit ?? 0,
                  bounceCredit: DefaultUsage?.bounceCredits ?? 0,
                  freeTrialExpiresAt: moment().add(7, "days"),
                }
              );
              await user.save();
              await intercomService.updateIntercomUsers(user?._id, true);
              await WorkSpace.findOneAndUpdate(
                { _id: userPlan?.workspace, appSumoCode: { $ne: null } },
                { isAppSumoRefund: true }
              );
            }
            break;

          case "payment_intent.canceled":
            if (data?.status !== 'canceled') {
              return;
            }
            const userEmail = data?.receipt_email?.toLowerCase();
            user = await User.findOne({ email: userEmail });
            if (!user) {
              return { success: false, error: `No User found for email ${userEmail ?? 'unknown'}` };
            }

            userPlan = await WorkspacePlan.findOne({ user: user?._id });
            if (!userPlan) {
              return {
                success: false,
                error: `No WorkspacePlan found for user ${user?._id ?? 'unknown'}`,
              };
            }
            let getPlanName;
            if (user?.isEarlyBirdDealRefund) {
              getPlanName = getEarlyBirdPlanInfo(user?.EarlyBirdPlan);
            } else if (user?.isAppSumoRefund) {
              getPlanName = getPlanInfo(user?.assignedPlan);
            }

            await logService.saveCreditUsageLog({
              oldCredits: {},
              newCredits: {
                "activeLeads": getPlanName?.activeLeads ?? DefaultUsage?.activeLeads ?? 0,
                "monthlyEmails": getPlanName?.EmailsPerMonth ?? DefaultUsage?.monthlyEmails ?? 0,
                "aiWriterCredits": getPlanName?.AIContentPerMonth ?? DefaultUsage?.aiWriterCredits ?? 0,
                "leadsCredits": getPlanName?.leadsCreditsPerMonth ?? DefaultUsage?.leadsCredits ?? 0,
                "dailyLeadLimit": DefaultUsage?.dailyLeadLimit ?? 0,
                "bounceCredit": DefaultUsage?.bounceCredits ?? 0,
              },
              userId: userPlan?.user,
              workspaceId: userPlan?.workspace,
              updatedBy: null,
              action: "creditRefilled",
              note: "Create free credit usage",
              planName: {}
            });
            await WorkspacePlan.findOneAndUpdate(
              { workspace: userPlan?.workspace },
              {
                activeLeads: getPlanName?.activeLeads ?? DefaultUsage?.activeLeads ?? 0,
                monthlyEmails: getPlanName?.EmailsPerMonth ?? DefaultUsage?.monthlyEmails ?? 0,
                aiWriterCredits: getPlanName?.AIContentPerMonth ?? DefaultUsage?.aiWriterCredits ?? 0,
                leadsCredits: getPlanName?.leadsCreditsPerMonth ?? DefaultUsage?.leadsCredits ?? 0,
                dailyLeadLimit: DefaultUsage?.dailyLeadLimit ?? 0,
                bounceCredit: DefaultUsage?.bounceCredits ?? 0,
                freeTrialExpiresAt: moment().add(7, "days"),
              }
            );
            const getPlanType = await Plan.findOne({
              price: data?.amount ? data.amount / 100 : null,
            });
            if (!getPlanType) {
              console.error('Plan type not found');
              return;
            }

            if (getPlanType?.category === 'sending_warmup') {
              await WorkspacePlan.findOneAndUpdate(
                { workspace: userPlan?.workspace },
                {
                  "subscription.sendingWarmup": null,
                }
              );
            } else if (getPlanType?.category === 'leads') {
              await WorkspacePlan.findOneAndUpdate(
                { workspace: userPlan?.workspace },
                {
                  "subscription.leads": null,
                }
              );
            }
            await user.save();
            await intercomService.updateIntercomUsers(user?._id, true);
            break;

          default:
            // Unhandled event type
            break;
        }
      } catch (error) {
        console.error('Error processing plan:', error);
        return { success: false, error: error.message };
      }
    })
  );


  // Apply API rate limits to userPlan
  userPlan.apiRateLimit = apiRateLimits;
  await userPlan.save();

  return results;
}

async function removeMatchingAddons(userPlan, planIds, subscriptionItemIds = [], user = null) {
  if (!Array.isArray(userPlan.addons)) return;

  const subItemIdSet = new Set(subscriptionItemIds);
  const isLtdUser = (user?.isEarlyBirdAccessUser && !user?.isEarlyBirdDealRefund) ||
    (user?.appSumoCode && !user?.isAppSumoRefund);

  const matches = addon => {
    if (subItemIdSet.size > 0) return subItemIdSet.has(addon?.subscriptionId);
    return planIds.includes(addon.planId);
  };

  // Always soft-delete: mark active: false instead of removing from array
  let changed = false;
  for (const addon of userPlan.addons) {
    if (matches(addon) && addon.active !== false) {
      addon.active = false;
      changed = true;
    }
  }
  if (changed) {
    await WorkspacePlan.findByIdAndUpdate(userPlan._id, { addons: userPlan.addons });
  }
}
async function handleWebhookEventForDfy(eventType, data) {
  
  if (!data) {
    return { success: false, error: "No event data for webhook" };
  }

  try {
    // Basil API: metadata may be on the object directly or under subscription_details
    const directMeta = data?.metadata && Object.keys(data.metadata).length > 0 ? data.metadata : null;
    const subMeta = data?.subscription_details?.metadata && Object.keys(data.subscription_details.metadata).length > 0
      ? data.subscription_details.metadata : null;
    const metadata = directMeta || subMeta || {};
    const orderId = metadata?.orderId;

    const subscriptionId = data.id;

    switch (eventType) {
      case "customer.subscription.updated":
      case "invoice.paid": {
        const isSubscriptionEvent = eventType === "customer.subscription.updated";
        const status = data.status;

        // subscription.updated requires "active", invoice.paid requires "paid"
        if ((isSubscriptionEvent && status !== "active") || (!isSubscriptionEvent && status !== "paid")) {
          return { success: true, version: "v1" };
        }

        if (!orderId) {
          return { success: false, error: "orderId missing in metadata" };
        }

        // Basil API: subscription items at data.items.data, invoice line items at data.lines.data
        let expiresAt;
        if (isSubscriptionEvent) {
          const subscriptionItems = data.items?.data || [];
          const annualItem = subscriptionItems.find(item => item.price?.recurring?.interval === "year");
          expiresAt = annualItem ? new Date(annualItem.current_period_end * 1000) : undefined;
        } else {
          const invoiceLines = data.lines?.data || [];
          const annualLine = invoiceLines.find(item => item.price?.recurring?.interval === "year");
          expiresAt = annualLine ? new Date(annualLine.period?.end * 1000) : undefined;
        }

        const order = await DFYInfraSetUp.findById(orderId);
        if (!order) {
          return { success: false, error: `No DFY order found for orderId ${orderId}` };
        }

        const alreadyPlaced = (order.domains || []).some((d) => d.status && d.status !== "pending");

        let orderPlacedOnInboxKit = false;
        if (!isSubscriptionEvent && !alreadyPlaced) {
          try {
            const plainDomains = (order.domains || []).map((d) => d.toObject ? d.toObject() : d);
            const resolvedDomains = await validateAndResolveDomains(plainDomains);
            await InboxkitServices.placeOrder(resolvedDomains);
            order.domains = resolvedDomains;
            orderPlacedOnInboxKit = true;
          } catch (err) {
            console.error("InboxKit order placement failed for DFY v1:", err?.message || err);
          }
        }

        order.paymentStatus = "paid";
        if (expiresAt) order.expiresAt = expiresAt;
        // Only advance to new_order if InboxKit placeOrder succeeded
        if (orderPlacedOnInboxKit && !isSubscriptionEvent && ['pending'].includes(order.status)) {
          order.status = 'new_order';
          for (const domain of order.domains || []) {
            if (domain.status === 'pending') domain.status = 'new_order';
            for (const contact of domain.contactDetails || []) {
              if (contact.status === 'pending') contact.status = 'new_order';
            }
          }
          order.markModified('domains');
        }
        await order.save();
        // Intercom update for invoice.paid only
        if (!isSubscriptionEvent) {
          const userEmail = order?.user;
          const domainsBought = (order?.domains || []).length;
          const mailboxesBought = (order?.domains || []).reduce((total, domain) => {
            return total + (domain?.contactDetails?.length || 0);
          }, 0);

          if (userEmail) {
            try {
              const user = await User.findOne({ email: userEmail });
              const intercomUser = await intercomService.findUserFromIntercom(userEmail);
              if (intercomUser?.id) {
                await intercomService.createIntercomAttribute(
                  {
                    id: intercomUser.id,
                    customAttributes: {
                      dfy_subscription: true,
                      dfy_domains_count: domainsBought,
                      dfy_emails_count: mailboxesBought,
                    },
                  },
                  user
                );
              }
            } catch (err) {
              console.error("Intercom update failed for DFY v1:", err?.message || err);
            }
          }
        }

        return { success: true, version: "v1" };
      }

      case "customer.subscription.created": {
        if (!orderId) {
          return { success: false, error: "orderId missing in metadata" };
        }

        const updatedOrder = await DFYInfraSetUp.findByIdAndUpdate(
          orderId,
          { subscriptionId, status:"new_order", },
          { new: true }
        );
        if (updatedOrder?.domains?.length > 0) {
          const userEmail = updatedOrder?.user;          
            const domainEmailsText = (updatedOrder?.domains || []).map(domain => {
              const emails = (domain?.contactDetails || [])
                .filter(c => c.email)
                .map(c => `  ${c.email}`)
                .join('\n');
              return `${domain.domain}\n${emails}`;
            }).join('\n\n');

            try {
              await postMessage(Subject.DFY_DOMAIN_ORDER_CREATED, {
                userEmail,
                domainEmailsText,
              });
            } catch (err) {
              console.error("Slack notification failed for DFY v1:", err?.message || err);
            }
        }

        return {
          success: true,
          version: "v1",
        };
      }
      
      case "customer.subscription.deleted": {
        try {
          const subscriptionId = data?.id;
          if (!orderId) {
            return { success: false, error: "orderId missing in metadata" };
          }
          const updatedOrder = await DFYInfraSetUp.findByIdAndUpdate(
            orderId,
            {
              $set: {
                "paymentStatus": "failed",
                "status": "need_to_cancel",
                "domains.$[].contactDetails.$[].status": "need_to_cancel",
              },
            },
            { new: true }
          );

          const userEmail = updatedOrder?.user;

          if (updatedOrder?.domains?.length > 0) {
            const domainEmailsText = (updatedOrder.domains).map(domain => {
              const emails = (domain?.contactDetails || [])
                .filter(c => c.email)
                .map(c => `  ${c.email}`)
                .join('\n');
              return `${domain.domain}\n${emails}`;
            }).join('\n\n');

            try {
              await postMessage(Subject.DFY_DOMAIN_ORDER_CANCELLED, {
                userEmail,
                domainEmailsText,
              });
            } catch (err) {
              console.error("Slack notification failed for DFY cancel:", err?.message || err);
            }
          }

          return {
            success: true,
            version: "v1",
            eventType,
            orderId,
            subscriptionId,
          };

        } catch (error) {
          console.error("Webhook subscription delete error:", error);
          return { success: false, error: error.message };
        }
      }

      default:
        return {
          success: true,
          version: "v1",
          skipped: true
        };
    }

  } catch (error) {
    console.error(`Webhook v1 handler error for event ${eventType}:`, error);
    return { success: false, error: error.message };
  }
}
// old function
export async function updateUserUsage(workspace, update) {

  const updateSet = Object.entries(update || {}).reduce((acc, [key, value]) => {
    if (key.startsWith('$')) {
      acc[key] = Object.entries(value).reduce((nestedAcc, [field, val]) => {
        nestedAcc[`planUsage.${field}`] = val;
        return nestedAcc;
      }, {});
    } else {
      acc[`planUsage.${key}`] = value;
    }
    return acc;
  }, {});

  return await WorkspacePlan.findOneAndUpdate(
    { workspace },
    updateSet,
    { new: true }
  );
}
// new
export async function updateUserUsageConditional(workspace, updateOperation, condition = {}) {
  try {
    const transformedCondition = Object.entries(condition).reduce((acc, [key, value]) => {
      acc[`planUsage.${key}`] = value;
      return acc;
    }, {});

    const transformedUpdate = Object.entries(updateOperation || {}).reduce((acc, [key, value]) => {
      if (key.startsWith('$')) {
        acc[key] = Object.entries(value).reduce((nestedAcc, [field, val]) => {
          nestedAcc[`planUsage.${field}`] = val;
          return nestedAcc;
        }, {});
      } else {
        acc[`planUsage.${key}`] = value;
      }
      return acc;
    }, {});

    const query = { workspace: workspace._id, ...transformedCondition };
    
    const result = await WorkspacePlan.updateOne(
      query,
      transformedUpdate,
      { runValidators: true }
    );

    return result;
  } catch (error) {
    console.error("Error in conditional user usage update:", error);
    throw error;
  }
}
// by Farooq recreate of updateUserUsage function
export async function updateUsage(workspaceId, update) {
  return await WorkspacePlan.findOneAndUpdate(
    { workspace: workspaceId },
    update,
    { new: true }
  );
}

/**
 * Atomically deducts email credits for a workspace.
 * Uses MongoDB's findOneAndUpdate with conditions to prevent race conditions.
 * Only deducts if there are sufficient credits available.
 */
export async function atomicDeductEmailCredit(workspaceId, count = 1) {
  try {
    const result = await WorkspacePlan.findOneAndUpdate(
      {
        workspace: workspaceId,
        "planUsage.monthlyEmails": { $gte: count }
      },
      {
        $inc: { "planUsage.monthlyEmails": -count }
      },
      { new: true }
    );

    return result;
  } catch (error) {
    console.error("Error in atomicDeductEmailCredit:", error);
    throw error;
  }
}

/**
 * Checks if a workspace has sufficient email credits remaining.
 */
export async function checkEmailCreditsRemaining(workspaceId) {
  try {
    const plan = await WorkspacePlan.findOne(
      { workspace: workspaceId },
      { "planUsage.monthlyEmails": 1 }
    );

    const remaining = plan?.planUsage?.monthlyEmails ?? 0;
    return {
      hasCredits: remaining > 0,
      remaining
    };
  } catch (error) {
    console.error("Error in checkEmailCreditsRemaining:", error);
    throw error;
  }
}

export async function getUsage(workspaceId) {
  return await WorkspacePlan.findOne({ workspace: workspaceId });
}

export async function createAddons(workspace, priceId, quantity = 1, id, addonTxnId = null, { fromMetadata = false } = {}) {
  try {
    const addonPlan = await Plan.findOne({ priceId });

    if (!addonPlan) {
      throw new Error(`No plan found with priceId: ${priceId}`);
    }

    const featureKey = Object.keys(addonPlan.features)[0];
    const creditValue = addonPlan.features[featureKey];

    // Determine expiration based on billing period
    const expirationPeriod = addonPlan.billingPeriod === BillingPeriod.Yearly ? 'year' : 'month';
    // When quantity comes from addon_quantity metadata, it's already the user's original quantity — no normalization needed.
    // Otherwise, Stripe yearly add-ons may be represented as monthly quantity * 12; normalize by dividing.
    const numericQty = Number(quantity ?? 0);
    const finalQuantity = fromMetadata
      ? numericQty
      : (addonPlan.billingPeriod === BillingPeriod.Yearly &&
          Number.isFinite(numericQty) &&
          numericQty > 0 &&
          numericQty % 12 === 0
            ? numericQty / 12
            : numericQty);

    // Fetch the specific subscription item to get its actual period end
    let addonExpiresAt = moment().add(1, expirationPeriod).toDate();
    if (id) {
      try {
        const subItem = await stripe.subscriptionItems.retrieve(id);
        if (subItem?.current_period_end) {
          addonExpiresAt = moment.unix(subItem.current_period_end).toDate();
        }
      } catch (e) {
        // item fetch failed, using fallback expiration
      }
    }

    const addon = {
      planId: priceId,
      name: featureKey,
      quantity: finalQuantity,
      planType: normalizeAddonPlanType(addonPlan.billingPeriod),
      subscriptionId: id,
      expiresAt: addonExpiresAt,
      resetDate: moment().add(1, 'month').toDate(),
      addonTxnId,
    };
    // Calculate credits to add: creditValue (from plan, typically 1) * quantity purchased
    const creditsToAdd = creditValue * finalQuantity;

    // Idempotency: do not insert/increment the same add-on transaction twice.
    const pushFilter = addonTxnId
      ? { workspace, "addons.addonTxnId": { $ne: addonTxnId } }
      : {
          workspace,
          addons: {
            $not: {
              $elemMatch: {
                planId: priceId,
                subscriptionId: id,
                active: true,
              }
            }
          }
        };

    const result = await WorkspacePlan.findOneAndUpdate(
      pushFilter,
      {
        $push: { addons: addon },
        $inc: { [`planUsage.${featureKey}`]: creditValue * finalQuantity },
        $set: { __v: undefined }
      },
      {
        new: true,
        strict: true,
        timestamps: false,
      }
    );

    if (result) return result;

    // Duplicate transaction already applied; return current state without incrementing again.
    return await WorkspacePlan.findOne({ workspace });
  } catch (error) {
    console.error('Error in createAddons:', error);
    throw error;
  }
}

export async function createUserUsage(user, sumo, workspace) {
  if (sumo) {
    const userUsage = getPlanInfo(sumo);
    await WorkspacePlan.findOneAndUpdate(
      { workspace: workspace },
      {
        $set: {
          "planUsage.activeLeads": userUsage.activeLeads,
          "planUsage.savedContacts": userUsage.savedContacts,
          "planUsage.dealPipeline": userUsage.dealPipeline,
          "planUsage.dataEnrichmentCredits": userUsage.dataEnrichmentCredits,
          "planUsage.buyerIntendDataTopiscs": userUsage.buyerIntendDataTopiscs,
          "planUsage.monthlyEmails": userUsage.EmailsPerMonth,
          "planUsage.aiWriterCredits": userUsage.AIContentPerMonth,
          "planUsage.leadsCredits": userUsage.leadsCreditsPerMonth,
          "planUsage.emailAccountsLimit": userUsage?.emailAccountsLimit,
          "planUsage.buyerIntendData": userUsage?.buyerIntendData,
          "planUsage.advancedApis": userUsage?.advancedApis,
          "planUsage.multiChannelLinkedinOutreach": userUsage?.multiChannelLinkedinOutreach,
          "planUsage.dailyLeadLimit": userUsage?.dailyLeadLimit,
          "planUsage.bounceCredit": userUsage?.bounceCredit,
          "planUsage.linkedinCredits": userUsage?.linkedinCredits,
        },
      },
      { upsert: true, new: true, runValidators: true }
    );
  }
  return WorkspacePlan.findOneAndUpdate(
    {
      workspace,
      user,
    },
    {
      $set: {
        "planUsage.activeLeads": DefaultUsage.activeLeads,
        "planUsage.savedContacts": DefaultUsage.savedContacts,
        "planUsage.dealPipeline": DefaultUsage.dealPipeline,
        "planUsage.emailAccountsLimit": DefaultUsage.emailAccountsLimit,
        "planUsage.dataEnrichmentCredits": DefaultUsage.dataEnrichmentCredits,
        "planUsage.buyerIntendDataTopiscs": DefaultUsage.buyerIntendDataTopiscs,
        "planUsage.monthlyEmails": DefaultUsage.monthlyEmails,
        "planUsage.aiWriterCredits": DefaultUsage.aiWriterCredits,
        "planUsage.leadsCredits": DefaultUsage.leadsCredits,
        "planUsage.dailyLeadLimit": DefaultUsage.dailyLeadLimit,
        "planUsage.bounceCredit": DefaultUsage.bounceCredits,
      },
    },
    { upsert: true, new: true, runValidators: true }
  );
}

export async function createAppSumoUserUsage(user, PlanData, workspaceId) {
  const userUsage = getPlanInfo(PlanData?.data?.plan_id);
  return await WorkspacePlan.findOneAndUpdate(
    { workspace: workspaceId },
    {
      $set: {
        "planUsage.activeLeads": userUsage.activeLeads,
        "planUsage.savedContacts": userUsage.savedContacts,
        "planUsage.dealPipeline": userUsage.dealPipeline,
        "planUsage.dataEnrichmentCredits": userUsage.dataEnrichmentCredits,
        "planUsage.buyerIntendDataTopiscs": userUsage?.buyerIntendDataTopiscs,
        "planUsage.monthlyEmails": userUsage.EmailsPerMonth,
        "planUsage.aiWriterCredits": userUsage.AIContentPerMonth,
        "planUsage.leadsCredits": userUsage.leadsCreditsPerMonth,
        "planUsage.emailAccountsLimit": userUsage?.emailAccountsLimit,
        "planUsage.buyerIntendData": userUsage?.buyerIntendData,
        "planUsage.advancedApis": userUsage?.advancedApis,
        "planUsage.multiChannelLinkedinOutreach": userUsage?.multiChannelLinkedinOutreach,
        "planUsage.dailyLeadLimit": userUsage?.dailyLeadLimit,
        "planUsage.linkedinCredits": userUsage?.linkedinCredits,
        "planUsage.bounceCredit": userUsage?.bounceCredit,
      },
    },
    { upsert: true, new: true, runValidators: true }
  );
}

export async function createUsageForPlan(user, plan, workspace) {
  const existingWorkspacePlan = await WorkspacePlan.findOne({ workspace, user }).lean();
  const existingPlanUsage = existingWorkspacePlan?.planUsage || {};
  const incomingPlanUsage = plan || {};

  const existingDailyLeadLimit = Number(existingPlanUsage?.dailyLeadLimit ?? 0);
  const incomingDailyLeadLimit = Number(incomingPlanUsage?.dailyLeadLimit ?? 0);

  const mergedPlanUsage = {
    ...existingPlanUsage,
    ...incomingPlanUsage,
    // Never decrease daily lead limit during plan/addon purchase flows.
    dailyLeadLimit: Math.max(existingDailyLeadLimit, incomingDailyLeadLimit),
  };

  const workspacePlan = await WorkspacePlan.findOneAndUpdate(
    { workspace, user },
    { $set: { planUsage: mergedPlanUsage } },
    { new: true }
  );

  await logService.saveCreditUsageLog({
    oldCredits:{}, 
    newCredits:mergedPlanUsage,
    userId:user,
    workspaceId:workspace,
    updatedBy:null,
    action:"planAssigned",
    note:"Create user usage for plan",
    planName:{}
  });
  return workspacePlan;
}
// no credit left from lead
export async function findUserPlanUsage(workspace) {
  const result = await WorkspacePlan.findOne({ workspace: workspace }).lean();
  let planIds = [];
  if (result && result.subscription) {
    planIds = Object.values(result.subscription)
    .filter(sub => sub && sub.planId) // filter out null or missing planId
    .map(sub => sub.planId);
  }

  const planUsage = {
    ...(result?.planUsage || {}),
    plans: planIds,
    customPlanId: result?.customPlanId || null,
    partnerPlanId: result?.partnerPlanId || null,
    addons: result?.addons || [],
  };

  return planUsage;
}

export async function checkSubscriptionExpiryToday() {
  try {
    const todayStart = moment().startOf('day').toDate();
    const todayEnd = moment().endOf('day').toDate();

    // Find workspace plans where sendingWarmup or leads expiresAt is today
    const expiringPlans = await WorkspacePlan.find({
      $or: [
        {
          "subscription.sendingWarmup.expiresAt": { $gte: todayStart, $lte: todayEnd },
          "subscription.sendingWarmup.active": true,
        },
        {
          "subscription.leads.expiresAt": { $gte: todayStart, $lte: todayEnd },
          "subscription.leads.active": true,
        },
      ],
    }).lean();

    for (const plan of expiringPlans) {
      try {
        const user = await User.findById(plan.user);
        if (user) {
          await mailerService.sendCreditsExpiringMail(user);
        }
      } catch (err) {
        console.error(`[checkSubscriptionExpiryToday] Failed for workspace ${plan.workspace}:`, err.message);
      }
    }
  } catch (error) {
    console.error("[checkSubscriptionExpiryToday] Error:", error.message);
  }
}

export async function resetYearlyPlanData() {
  await pingSite24x7('resetYearlyPlanData', Constants.CRON_START);

  const resetSendingWarmup = await WorkspacePlan.find({
    "subscription.sendingWarmup.resetDate": { $lte: moment().endOf("day") },
    "subscription.sendingWarmup.planType": BillingPeriod.Yearly,
  }).populate('user');

  const nextResetDate = moment().add(30, "days").toDate();

  for (const element of resetSendingWarmup) {
    if (element?.user?.isAppSumoRefund || !element?.user?.assignedPlan) {
      const plan = await Plan.findOne({
        priceId: element?.subscription?.sendingWarmup?.planId,
      });

      // Top-up with ceiling: min(current + plan.features, ceiling)
      await topUpPlanUsage(element?.workspace, plan?.features || {});

      await WorkspacePlan.findOneAndUpdate(
        { workspace: element?.workspace },
        { $set: { "subscription.sendingWarmup.resetDate": nextResetDate } },
        { new: true }
      );
    }
  }

  const resetLeads = await WorkspacePlan.find({
    "subscription.leads.resetDate": { $lte: moment().endOf("day") },
    "subscription.leads.planType": BillingPeriod.Yearly,
  }).populate('user');

  for await (const element of resetLeads) {
    if (element?.user?.isAppSumoRefund || !element?.user?.assignedPlan) {
      const plan = await Plan.findOne({
        priceId: element?.subscription?.leads?.planId,
      });
      // Top-up with ceiling: min(current + plan.features, ceiling)
      await topUpPlanUsage(element?.workspace, plan?.features || {});

      await WorkspacePlan.findOneAndUpdate(
        { workspace: element?.workspace },
        { $set: { "subscription.leads.resetDate": nextResetDate } },
        { new: true }
      );
    }
  }
  await pingSite24x7('resetYearlyPlanData', Constants.CRON_END);
  return true;
}

export async function resetAppsumoPlandata() {
  await pingSite24x7('resetAppsumoPlandata', Constants.CRON_START);
  try {
    const licencesToUpdate = await Productlicence.find({ plan_reset_date: { $exists: false } });
    // Update each document
    for (let licence of licencesToUpdate) {
      licence.plan_reset_date = moment(licence.createdAt).add(30, 'days').toDate();
      await licence.save();
    }

    const responses = await User.aggregate([
      {
        $match: {
          isAppSumoRefund: false,
          assignedPlan: { $ne: null },
          appSumoCode: { $ne: null },
        },
      },
      {
        $lookup: {
          from: 'workspace_plans', // Correct collection name for workspace plans
          localField: '_id', // Match User._id with WorkspacePlan.user
          foreignField: 'user',
          as: 'workspacePlan',
        },
      },
      {
        $project: {
          _id: 1,
          name: 1,
          email: 1,
          appSumoCode: 1,
          assignedPlan: 1,
          createdAt: 1,
          isAppSumoRefund: 1,
          workspacePlan: {
            $arrayElemAt: [
              {
                $filter: {
                  input: '$workspacePlan',
                  as: 'plan',
                  cond: {
                    $and: [
                      { $eq: ['$$plan.user', '$_id'] }, // Match workspacePlan.user with User._id
                    ],
                  },
                },
              },
              0, // Take the first matching workspace plan
            ],
          },
        },
      },
    ]);

    const nextResetDate = moment().add(30, 'days').toDate();
    for await (const element of responses) {
      const workspace = await WorkSpace.findOne({ appSumoCode: element?.appSumoCode });
      if (workspace) {
        const workspacePlan = await WorkspacePlan.findOne({ workspace: workspace?._id });
        const currentUsage = workspacePlan?.planUsage;
        const sendingWarmup = element?.workspacePlan?.subscription?.sendingWarmup;
        const leadsPlan = element?.workspacePlan?.subscription?.leads;
        let sendingWarmupData = {};
        let leadsData = {};
        const appsumoData = getPlanInfo(element?.assignedPlan);

        if (sendingWarmup) {
          sendingWarmupData = await Plan.findOne({
            priceId: sendingWarmup.planId,
          });
        }

        if (leadsPlan) {
          leadsData = await Plan.findOne({
            priceId: leadsPlan.planId,
          });
        }

        const endOfDay = moment().endOf('day');

        // Total credits
        const totalActiveLeads = appsumoData.activeLeads + (sendingWarmupData?.features?.activeLeads || 0);
        const totalMonthlyEmailss = appsumoData.EmailsPerMonth + (sendingWarmupData?.features?.monthlyEmails || 0);
        const totalAiWriterCredits = appsumoData.AIContentPerMonth + (sendingWarmupData?.features?.aiWriterCredits || 0);
        const totalLeadsCredits = appsumoData.leadsCreditsPerMonth + (leadsData?.features?.monthlyLeads || 0);

        // Update for AppsumoPlans
        const appsumoLicence = await Productlicence.findOne({ uuid: element?.appSumoCode });
        let considerDate = appsumoLicence?.plan_reset_date;
        if (!considerDate) {
          if (endOfDay.diff(moment(appsumoLicence?.createdAt), 'days') >= 30) {
            considerDate = appsumoLicence?.createdAt;
          } else {
            considerDate = null;
          }
        }

        if (considerDate && moment(considerDate).isSameOrBefore(endOfDay) && appsumoLicence?.action !== 'refund') {
          const { intercomEvent } = await generateIntercomEvent(element.email, 'Appsumo Plan Renewed', {}, element._id);
          await WorkspacePlan.findOneAndUpdate(
            { workspace: workspace?._id },
            {
              $set: {
                'planUsage.activeLeads': Math.min(
                  (currentUsage?.activeLeads || 0) + appsumoData.activeLeads,
                  totalActiveLeads
                ),
                'planUsage.monthlyEmails': Math.min(
                  (currentUsage?.monthlyEmails || 0) + appsumoData.EmailsPerMonth,
                  totalMonthlyEmailss
                ),
                'planUsage.aiWriterCredits': Math.min(
                  (currentUsage?.aiWriterCredits || 0) + appsumoData.AIContentPerMonth,
                  totalAiWriterCredits
                ),
                'planUsage.leadsCredits': Math.min(
                  (currentUsage?.leadsCredits || 0) + appsumoData.leadsCreditsPerMonth,
                  totalLeadsCredits
                ),
              },
            },
            { new: true, runValidators: true }
          );

          await Productlicence.findOneAndUpdate(appsumoLicence?._id, {
            plan_reset_date: nextResetDate,
          });
          if (intercomEvent) {
            await intercomService.createIntercomEvent(intercomEvent, element);
          }
        }

        // Update for SendingWarmup
        if (sendingWarmup && moment(sendingWarmup?.resetDate).isSameOrBefore(endOfDay) && sendingWarmup?.planType === BillingPeriod.Yearly) {
          await WorkspacePlan.findOneAndUpdate(
            { workspace: workspace?._id },
            {
              $set: {
                'planUsage.activeLeads': Math.min(
                  (currentUsage?.activeLeads || 0) + (sendingWarmupData?.features?.activeLeads || 0),
                  totalActiveLeads
                ),
                'planUsage.monthlyEmails': Math.min(
                  (currentUsage?.monthlyEmails || 0) + (sendingWarmupData?.features?.monthlyEmails || 0),
                  totalMonthlyEmailss
                ),
                'planUsage.aiWriterCredits': Math.min(
                  (currentUsage?.aiWriterCredits || 0) + (sendingWarmupData?.features?.aiWriterCredits || 0),
                  totalAiWriterCredits
                ),
                'subscription.sendingWarmup.resetDate': nextResetDate, // Update the reset date
              },
            },
            { new: true, runValidators: true }
          );
        }

        // Update for leadsPlan
        if (leadsPlan && moment(leadsPlan?.resetDate).isSameOrBefore(endOfDay) && leadsPlan?.planType === BillingPeriod.Yearly) {
          await WorkspacePlan.findOneAndUpdate(
            { workspace: workspace?._id },
            {
              $set: {
                'planUsage.leadsCredits': Math.min(
                  (currentUsage?.leadsCredits || 0) + (leadsData?.features?.monthlyLeads || 0),
                  totalLeadsCredits
                ),
              },
            },
            { new: true, runValidators: true }
          );
        }
      }
    }
    await pingSite24x7('resetAppsumoPlandata', Constants.CRON_END);
    return true;
  } catch (error) {
    rollbar.error('resetAppsumoPlandata', error);
    throw error;
  }
}

export async function getUserPaymentMethod(user) {
  try {
    const userPlan = await getUserPlan(user);
    const customer = await stripe.customers.retrieve(userPlan.stripeCustomerId);
    // const paymentMethod = await stripe.customers.retrievePaymentMethod(
    //   userPlan.stripeCustomerId,
    //   customer.default_source
    // );
    const getPaymentMethods = await stripe.customers.listPaymentMethods(
      userPlan.stripeCustomerId,
      { limit: 100 }
    );
    const paymentMethods = getPaymentMethods.data.map((paymentMethod) => {
      const isCard = paymentMethod?.type === "card";
      const isUsBank = paymentMethod?.type === "us_bank_account";
      const newPaymentMethod = {
        name: paymentMethod?.billing_details.name || "",
        id: paymentMethod.id,
        type: paymentMethod?.type || "",
        last4: isCard
          ? paymentMethod?.card?.last4 || ""
          : isUsBank
            ? paymentMethod?.us_bank_account?.last4 || ""
            : "",
        exp_month: paymentMethod?.card?.exp_month || "",
        exp_year: paymentMethod?.card?.exp_year || "",
        brand: paymentMethod?.card?.brand || "",
        link: paymentMethod?.link || "",
        bank_name: paymentMethod?.us_bank_account?.bank_name || "",
        account_holder_type: paymentMethod?.us_bank_account?.account_holder_type || "",
        account_type: paymentMethod?.us_bank_account?.account_type || "",
      };
      if (paymentMethod.id === customer?.invoice_settings?.default_payment_method) {
        newPaymentMethod.isDefault = true;
      } else {
        newPaymentMethod.isDefault = false;
      }
      return newPaymentMethod;
    });
    paymentMethods.sort(
      (a, b) => (b.isDefault ? 1 : -1) - (a.isDefault ? 1 : -1)
    );
    return paymentMethods;
  } catch (error) {
    return false;
  }
}

export async function createSetupIntent({ workspace }) {
  let userPlan = await getUserPlan({ workspace });

  if (!userPlan) {
    const user = await User.findOne({ currentWorkspace: workspace });
    if (!user) throw new Error("User not found for this workspace");
    userPlan = await getUserPlan({ workspace });

    if (!userPlan) throw new Error("Failed to create workspace plan");
  }

  if (!userPlan.stripeCustomerId) {
    throw new Error("Stripe customer not found for this workspace");
  }

  const setupIntent = await stripe.setupIntents.create({
    customer: userPlan.stripeCustomerId,
    payment_method_types: ["card", "us_bank_account", "link"],
  });

  return {
    clientSecret: setupIntent.client_secret,
  };
}

export async function createStripeSession(user) {
  try {
    const userPlan = await WorkspacePlan.find({ workspace: user?.user?.currentWorkspace })
    if (!userPlan[0].stripeCustomerId) {
      return
    }
    const session = await stripe.billingPortal.sessions.create({
      customer: userPlan[0].stripeCustomerId,
      return_url: `${process.env.STRIPE_REDIRECT_URL}`,
    });
    return session.url;
  } catch (error) {
    return false;
  }
}

export async function cancelUserSubscriptions(user) {
  try {
    const subscriptions = await getStripeSubscriptions(user);
    const cancelledSubscription = await Promise.all(
      subscriptions.map(async (subscription) => {
        return await cancelStripeSubscriptions(subscription.id);
      })
    );
    return cancelledSubscription;
  } catch (error) {
    throw new HttpErrors.BadRequest(`Error while canceling user subscription: ${error.message}`);
  }
}

export async function cancelStripeSubscriptions(subscriptionId) {
  try {
    const canceledSubscription = await stripe.subscriptions.cancel(
      subscriptionId
    );

    if (canceledSubscription.status !== "canceled") {
      throw new Error("Failed to cancel subscription");
    }
    return canceledSubscription;
  } catch (error) {
    throw new HttpErrors.BadRequest(
      `Error while canceling user subscription: ${error.message}`
    );
  }
}

async function resolveSubscriptionActionContext({
  workspaceId,
  subscriptionId,
  subscriptionType,
}) {
  const workspacePlan = await WorkspacePlan.findOne({ workspace: workspaceId });
  if (!workspacePlan) {
    throw new HttpErrors.NotFound("Workspace plan not found");
  }

  const sendingWarmupSub = workspacePlan?.subscription?.sendingWarmup || null;
  const leadsSub = workspacePlan?.subscription?.leads || null;

  const validTypes = ["sendingWarmup", "leads"];
  if (!validTypes.includes(subscriptionType)) {
    throw new HttpErrors.BadRequest("Invalid subscriptionType");
  }

  const targetSub =
    subscriptionType === "sendingWarmup" ? sendingWarmupSub : leadsSub;
  const otherSub =
    subscriptionType === "sendingWarmup" ? leadsSub : sendingWarmupSub;

  if (!targetSub?.id) {
    throw new HttpErrors.NotFound(`${subscriptionType} subscription not found`);
  }

  if (subscriptionId !== targetSub.id) {
    throw new HttpErrors.BadRequest(
      `subscriptionId does not match ${subscriptionType} subscription`
    );
  }

  return {
    workspacePlan,
    targetSub,
    otherSub,
  };
}

export async function cancelUserSubscription({
  workspaceId,
  subscriptionId,
  subscriptionType,
}) {
  try {
    // If subscriptionId is not provided, do DB-only operations — no Stripe calls
    if (!subscriptionId && subscriptionType) {
      const validTypes = ["sendingWarmup", "leads"];
      if (!validTypes.includes(subscriptionType)) {
        throw new HttpErrors.BadRequest("Invalid subscriptionType");
      }
      const workspacePlan = await WorkspacePlan.findOne({ workspace: workspaceId });
      if (!workspacePlan) {
        throw new HttpErrors.NotFound("Workspace plan not found");
      }

      const targetSub = workspacePlan?.subscription?.[subscriptionType];
      const isExpired = targetSub?.expiresAt && new Date(targetSub.expiresAt) < new Date();
      const isAlreadyCanceled = targetSub?.active === false;
      const allowedAddonNames = PLAN_ADDONS[subscriptionType] || [];

      if (isAlreadyCanceled && isExpired) {
        // Already canceled + expired — remove completely from DB
        workspacePlan.subscription[subscriptionType] = null;
        workspacePlan.addons = (workspacePlan.addons || []).filter(
          (addon) => !allowedAddonNames.includes(addon.name)
        );
      } else {
        // Cancel — set active false in DB
        if (targetSub) {
          workspacePlan.subscription[subscriptionType].active = false;
        }
        workspacePlan.addons = (workspacePlan.addons || []).map((addon) => {
          if (allowedAddonNames.includes(addon.name)) {
            return { ...addon, active: false };
          }
          return addon;
        });
      }

      workspacePlan.markModified("subscription");
      workspacePlan.markModified("addons");
      await workspacePlan.save();
      return { success: true, dbOnly: true };
    }

    const { workspacePlan, targetSub, otherSub } =
      await resolveSubscriptionActionContext({
        workspaceId,
        subscriptionId,
        subscriptionType,
      });

    // Already canceled + expired — just clean up DB, Stripe already handled it
    const isExpired = targetSub?.expiresAt && new Date(targetSub.expiresAt) < new Date();
    const isAlreadyCanceled = targetSub?.active === false;
    if (isAlreadyCanceled && isExpired) {
      workspacePlan.subscription[subscriptionType] = null;
      const allowedAddonNames = PLAN_ADDONS[subscriptionType] || [];
      workspacePlan.addons = (workspacePlan.addons || []).filter(
        (addon) => !allowedAddonNames.includes(addon.name)
      );
      workspacePlan.markModified("subscription");
      workspacePlan.markModified("addons");
      await workspacePlan.save();
      return { success: true, removed: true };
    }

    let stripeResult = null;

    let stripeSubscription;
    try {
      stripeSubscription = await stripe.subscriptions.retrieve(targetSub.id, { expand: ["items.data.price"] });
    } catch (err) {
      if (err?.statusCode === 404 || err?.code === "resource_missing") {
        // Subscription not found in Stripe — reuse DB-only cancel path
        return cancelUserSubscription({ workspaceId, subscriptionType });
      }
      throw err;
    }

    const isSharedStripeSubscription = Boolean(
      otherSub?.id && otherSub.id === targetSub.id
    );
    const subscriptionItems = stripeSubscription?.items?.data || [];
    const getItemPriceId = (item) => item?.price?.id || item?.plan?.id || null;

    if (isSharedStripeSubscription) {
      const allowedAddonNames = PLAN_ADDONS[subscriptionType] || [];

      const allowedPriceIds = (workspacePlan?.addons || [])
        .filter((addon) => allowedAddonNames.includes(addon.name))
        .map((addon) => addon.planId)
        .filter(Boolean);
      const addonPriceIdSet = new Set([...allowedPriceIds]);

      const baseItem = subscriptionItems.find(
        (item) => getItemPriceId(item) === targetSub.planId
      );

      const addonItems = subscriptionItems.filter((item) =>
        addonPriceIdSet.has(getItemPriceId(item))
      );

      const itemsToDelete = [...new Set([baseItem, ...addonItems].filter(Boolean))];
      if (!itemsToDelete.length) {
        throw new HttpErrors.NotFound(
          "No matching subscription items found to delete"
        );
      }

      const itemIdsToDelete = [...new Set(itemsToDelete.map((item) => item.id).filter(Boolean))];

      stripeResult = await stripe.subscriptions.update(subscriptionId, {
        metadata: {
          module: subscriptionType,
          version: "v1",
          flow: "plan_and_usage",
        },
        items: itemIdsToDelete.map((id) => ({
          id,
          quantity: 0,
        })),
        proration_behavior: "none",
      });
    } else {
      // Standalone subscription: zero out all items instead of cancelling
      const itemIdsToZero = subscriptionItems.map((item) => item.id).filter(Boolean);
      if (!itemIdsToZero.length) {
        throw new HttpErrors.NotFound("No subscription items found to cancel");
      }

      stripeResult = await stripe.subscriptions.update(subscriptionId, {
        metadata: {
          module: subscriptionType,
          version: "v1",
          flow: "plan_and_usage",
        },
        items: itemIdsToZero.map((id) => ({
          id,
          quantity: 0,
        })),
        proration_behavior: "none",
      });
    }

    if (workspacePlan?.subscription?.[subscriptionType]) {
      workspacePlan.subscription[subscriptionType].active = false;
    }

    // Remove related addons from Stripe and local DB
    const allowedAddonNames = PLAN_ADDONS[subscriptionType] || [];
    const relatedAddons = (workspacePlan.addons || []).filter(
      (addon) => allowedAddonNames.includes(addon.name) && addon.active !== false
    );

    // Group addons by their actual Stripe subscription (resolved from subscription item)
    const standaloneSubIds = new Set();
    for (const addon of relatedAddons) {
      if (!addon.subscriptionId) continue;
      // Skip if this addon's subscription item was already on the cancelled base subscription
      if (addon.subscriptionId === subscriptionId) continue;
      try {
        const subItem = await stripe.subscriptionItems.retrieve(addon.subscriptionId);
        if (subItem?.subscription && subItem.subscription !== subscriptionId) {
          standaloneSubIds.add(subItem.subscription);
        }
      } catch (err) {
        console.warn(`Could not retrieve subscription item ${addon.subscriptionId}:`, err.message);
      }
    }

    // Cancel each standalone addon subscription on Stripe
    for (const subId of standaloneSubIds) {
      try {
        await cancelStripeSubscriptions(subId);
      } catch (err) {
        console.warn(`Could not cancel addon subscription ${subId}:`, err.message);
      }
    }

    // Soft-deactivate related addons in local DB
    workspacePlan.addons = (workspacePlan.addons || []).map((addon) => {
      if (allowedAddonNames.includes(addon.name)) {
        return { ...addon, active: false };
      }
      return addon;
    });

    workspacePlan.markModified("subscription");
    workspacePlan.markModified("addons");

    await workspacePlan.save();

    return stripeResult;
  } catch (error) {
    throw new HttpErrors.BadRequest(
      `Error while canceling user subscription: ${error.message}`
    );
  }
}

export async function reactivateUserSubscription({
  workspaceId,
  subscriptionId,
  subscriptionType,
}) {
  try {
    const { workspacePlan, targetSub, otherSub } =
      await resolveSubscriptionActionContext({
        workspaceId,
        subscriptionId,
        subscriptionType,
      });

    let stripeSubscription;
    try {
      stripeSubscription = await stripe.subscriptions.retrieve(targetSub.id, { expand: ["items.data.price"] });
    } catch (err) {
      if (err?.statusCode === 404 || err?.code === "resource_missing") {
        // Subscription not found in Stripe — reactivate in DB only
        if (workspacePlan?.subscription?.[subscriptionType]) {
          workspacePlan.subscription[subscriptionType].active = true;
        }
        workspacePlan.addons = (workspacePlan.addons || []).map((addon) => {
          if ((PLAN_ADDONS[subscriptionType] || []).includes(addon.name)) return { ...addon, active: true };
          return addon;
        });
        workspacePlan.markModified("subscription");
        workspacePlan.markModified("addons");
        await workspacePlan.save();
        return { success: true, dbOnly: true };
      }
      throw err;
    }

    const subscriptionItems = stripeSubscription?.items?.data || [];
    const getItemPriceId = (item) => item?.price?.id || item?.plan?.id || null;

    const baseItem = subscriptionItems.find(
      (item) => getItemPriceId(item) === targetSub.planId
    );
    if (!baseItem?.id) {
      throw new HttpErrors.NotFound("Base subscription item not found for reactivation");
    }

    const allowedAddonNames = PLAN_ADDONS[subscriptionType] || [];
    const relatedAddons = (workspacePlan?.addons || []).filter(
      (addon) => allowedAddonNames.includes(addon.name)
    );
    const allowedPriceIds = relatedAddons
      .map((addon) => addon.planId)
      .filter(Boolean);

    const addonPriceIdSet = new Set(allowedPriceIds);
    const addonItems = subscriptionItems.filter((item) =>
      addonPriceIdSet.has(getItemPriceId(item))
    );

    const addonQuantityByPriceId = relatedAddons.reduce((acc, addon) => {
      const key = addon?.planId;
      if (!key) return acc;
      acc[key] = (acc[key] || 0) + (addon.quantity || 0);
      return acc;
    }, {});

    const itemsToRestore = [baseItem, ...addonItems];
    const itemUpdates = itemsToRestore
      .filter((item) => item?.id)
      .map((item) => {
        const priceId = getItemPriceId(item);
        if (item.id === baseItem.id) {
          return {
            id: item.id,
            quantity: item?.quantity && item.quantity > 0 ? item.quantity : 1,
          };
        }
        const qty = addonQuantityByPriceId[priceId];
        return {
          id: item.id,
          quantity: qty && qty > 0 ? qty : 1,
        };
      });

    const stripeResult = await stripe.subscriptions.update(subscriptionId, {
      metadata: {
        module: subscriptionType,
        version: "v1",
        flow: "plan_and_usage",
      },
      items: itemUpdates,
      proration_behavior: "none",
    });

    if (workspacePlan?.subscription?.[subscriptionType]) {
      workspacePlan.subscription[subscriptionType].active = true;
    }

    // Reactivate standalone addon subscriptions on Stripe and reset local flags
    for (const addon of relatedAddons) {
      if (!addon.subscriptionId) continue;
      // Skip addons that live on the master subscription (already reactivated above)
      const isOnMasterSub = subscriptionItems.some(item => item.id === addon.subscriptionId);
      if (isOnMasterSub) continue;

      // Standalone addon — reactivate on Stripe
      try {
        const subItem = await stripe.subscriptionItems.retrieve(addon.subscriptionId);
        if (subItem?.subscription) {
          const sub = await stripe.subscriptions.retrieve(subItem.subscription);
          if (sub.status !== "canceled") {
            await stripe.subscriptions.update(subItem.subscription, {
              cancel_at_period_end: false,
            });
          }
        }
      } catch (err) {
        console.warn(`Could not reactivate standalone addon subscription for item ${addon.subscriptionId}:`, err.message);
      }
    }

    workspacePlan.addons = (workspacePlan.addons || []).map((addon) => {
      if (allowedAddonNames.includes(addon.name)) {
        return { ...addon, active: true };
      }
      return addon;
    });

    workspacePlan.markModified("subscription");
    workspacePlan.markModified("addons");
    await workspacePlan.save();

    return stripeResult;
  } catch (error) {
    throw new HttpErrors.BadRequest(
      `Error while reactivating user subscription: ${error.message}`
    );
  }
}


export async function removeAddon(addonId, workspaceId) {
  try {

    const workspacePlan = await WorkspacePlan.findOne({
      workspace: workspaceId
    }).lean();

    if (!workspacePlan) {
      throw new Error("Workspace plan not found");
    }

    const addon = workspacePlan.addons.find(
      a => a._id.toString() === addonId
    );
    if (!addon) {
      throw new Error("Addon not found");
    }

    if (addon.active === false) {
      throw new Error("Addon is already scheduled for cancellation at end of billing period");
    }

    const subscriptionItemId = addon.subscriptionId;

    const sendingWarmupSubscriptionId = workspacePlan?.subscription?.sendingWarmup?.id;
    const leadsSubscriptionId = workspacePlan?.subscription?.leads?.id;
    const masterSubscriptionId = sendingWarmupSubscriptionId || leadsSubscriptionId;

    // Determine whether this addon lives on the master subscription or a standalone one
    let addonOnMasterSub = false;
    if (masterSubscriptionId && subscriptionItemId) {
      const masterSub = await stripe.subscriptions.retrieve(masterSubscriptionId);
      addonOnMasterSub = masterSub.items.data.some(item => item.id === subscriptionItemId);
    }

    if (addonOnMasterSub) {
      // Addon is on the master subscription — subtract its quantity from the Stripe item
      try {
        const masterSub = await stripe.subscriptions.retrieve(masterSubscriptionId);
        const existingItem = masterSub.items.data.find(item => item.id === subscriptionItemId);
        if (existingItem) {
          const removeQty = addon.planType === "yearly" ? (addon.quantity || 0) * 12 : (addon.quantity || 0);
          const newQuantity = Math.max(0, (existingItem.quantity || 0) - removeQty);
          if (newQuantity > 0) {
            await stripe.subscriptions.update(masterSubscriptionId, {
              items: [{ id: subscriptionItemId, quantity: newQuantity }],
              proration_behavior: "none",
            });
          } else {
            await stripe.subscriptionItems.del(subscriptionItemId, { proration_behavior: "none" });
          }
        }
      } catch (err) {
        console.warn(`Could not update master subscription addon quantity for item ${subscriptionItemId}:`, err.message);
      }
    } else if (subscriptionItemId) {
      // Standalone addon subscription — schedule cancellation at period end
      try {
        const subscriptionItem = await stripe.subscriptionItems.retrieve(subscriptionItemId);
        const standaloneSubscriptionId = subscriptionItem?.subscription;

        if (standaloneSubscriptionId) {
          const sub = await stripe.subscriptions.retrieve(standaloneSubscriptionId);
          if (sub.status !== "canceled") {
            await stripe.subscriptions.update(standaloneSubscriptionId, {
              cancel_at_period_end: true,
            });
          }
        }
      } catch (err) {
        console.warn(`Could not schedule addon subscription cancellation for item ${subscriptionItemId}:`, err.message);
      }
    }

    // Mark addon as cancelled immediately — Stripe subscription ends at period end
    await WorkspacePlan.updateOne(
      {
        workspace: workspaceId,
        "addons._id": addonId
      },
      {
        $set: {
          "addons.$.active": false
        }
      }
    );

  } catch (error) {
    console.error("Remove Addon Error:", error);
    throw error;
  }
}

async function resolveCouponCode(couponCode, promoCode) {
  const normalizedCouponCode =
    typeof couponCode === "string" ? couponCode.trim() : "";
  const normalizedPromoCode =
    typeof promoCode === "string" ? promoCode.trim() : "";

  if (normalizedCouponCode) {
    try {
      const coupon = await stripe.coupons.retrieve(normalizedCouponCode);
      if (!coupon?.id || coupon.valid === false) {
        throw new HttpErrors.BadRequest("Invalid or expired coupon code");
      }
      return coupon.id;
    } catch (error) {
      if (error?.statusCode === 404 || error?.code === "resource_missing") {
        throw new HttpErrors.BadRequest("Invalid coupon code");
      }
      throw error;
    }
  }

  if (normalizedPromoCode) {
    const promotionCodes = await stripe.promotionCodes.list({
      code: normalizedPromoCode,
      active: true,
      limit: 1,
    });
    const promotionCode = promotionCodes?.data?.[0];
    if (!promotionCode?.coupon?.id || promotionCode.coupon.valid === false) {
      throw new HttpErrors.BadRequest("Invalid or inactive promo code");
    }
    return { promotion_code: promotionCode.id, coupon: promotionCode.coupon.id };
  }

  return null;
}

export async function previewInvoice({ basePlans, customerId, subscriptionId, subscriptionIdsByCategory, couponCode, promoCode }) {
  // Resolve plan metadata (category + billingPeriod) from DB
  const requestedPriceIds = [...new Set(basePlans.map((p) => p?.priceId).filter(Boolean))];
  const dbPlans = requestedPriceIds.length > 0
    ? await Plan.find({ priceId: { $in: requestedPriceIds } }).lean()
    : [];
  const planByPriceId = new Map(dbPlans.map((p) => [p.priceId, p]));
  const resolvedPlans = basePlans.map((p) => ({
    ...p,
    category: p.category || planByPriceId.get(p.priceId)?.category || null,
  }));

  const basePlanItems = resolvedPlans.filter((p) => p.category !== "add-ons");
  const addonItems = resolvedPlans.filter((p) => p.category === "add-ons");

  let allLineItems = [];
  let total = 0;
  let subtotal = 0;
  let amountDue = 0;
  let creditBalance = 0;
  let tax = 0;
  let currency = "usd";
  let discount = null;
  let stripeCouponDiscount = 0;

  const normCat = (c) => c === "sendingWarmup" ? "sending_warmup" : c;
  const resolvedCoupon = await resolveCouponCode(couponCode, promoCode);

  // Each addon purchase creates a standalone subscription, so always preview as new
  const addonItemsForStripe = [];
  const addonItemsManual = [...addonItems];

  // Group base plans by their subscription
  if (basePlanItems.length > 0 || addonItemsForStripe.length > 0) {
    const groups = new Map();
    for (const item of basePlanItems) {
      const cat = normCat(item.category);
      const subId = (subscriptionIdsByCategory || {})[cat]
        || (cat === "sending_warmup" ? (subscriptionIdsByCategory || {}).sendingWarmup : null)
        || subscriptionId
        || null;
      const key = subId || `__new__:${cat}`;
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(item);
    }
    for (const addon of addonItemsForStripe) {
      const key = addon._subId;
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(addon);
    }

    let firstInvoice = true;
    for (const [key, groupPlans] of groups.entries()) {
      const groupSubId = key.startsWith("__new__:") ? null : key;

      let existingItems = [];
      if (groupSubId) {
        const sub = await stripe.subscriptions.retrieve(groupSubId);
        existingItems = sub.items?.data || [];
      }

      // Match each plan to its corresponding existing item by category
      const existingPriceIds = new Set(existingItems.map((si) => si.price?.id || si.plan?.id));
      const existingByPrice = new Map(existingItems.map((si) => [si.price?.id || si.plan?.id, si]));

      // Build a category map for existing items
      const existingItemPlans = await Plan.find({
        priceId: { $in: [...existingPriceIds] },
      }).lean();
      const existingItemCatMap = new Map(existingItemPlans.map((p) => [p.priceId, normCat(p.category)]));
      const existingItemPlanMap = new Map(existingItemPlans.map((p) => [p.priceId, p]));

      const usedItemIds = new Set();
      const items = groupPlans.map((p) => {
        const planCat = normCat(p.category);
        const isAddon = planCat === "add-ons";
        const rawQty = p.quantity || 1;

        // Exact price match
        const exactItem = existingByPrice.get(p.priceId);
        const exactItemPriceId = exactItem ? (exactItem.price?.id || exactItem.plan?.id) : null;

        // Match by category (e.g., replacing old leads plan with new leads plan)
        const sameCatItem = existingItems.find((si) => {
          const siPriceId = si.price?.id || si.plan?.id;
          return !usedItemIds.has(si.id) && existingItemCatMap.get(siPriceId) === planCat;
        });
        const sameCatItemPriceId = sameCatItem ? (sameCatItem.price?.id || sameCatItem.plan?.id) : null;

        const requestedPlan = planByPriceId.get(p.priceId);
        const matchedExistingPlan = exactItemPriceId
          ? existingItemPlanMap.get(exactItemPriceId)
          : sameCatItemPriceId
            ? existingItemPlanMap.get(sameCatItemPriceId)
            : null;
        const isYearlyAddon = isAddon && (
          requestedPlan?.billingPeriod === BillingPeriod.Yearly ||
          matchedExistingPlan?.billingPeriod === BillingPeriod.Yearly
        );
        const qty = isYearlyAddon && existingItems.length > 0
          ? rawQty * 12
          : rawQty;

        if (exactItem && !usedItemIds.has(exactItem.id)) {
          usedItemIds.add(exactItem.id);
          return { id: exactItem.id, price: p.priceId, quantity: isAddon ? (exactItem.quantity || 0) + qty : qty };
        }

        if (sameCatItem) {
          usedItemIds.add(sameCatItem.id);
          return { id: sameCatItem.id, price: p.priceId, quantity: qty };
        }

        return { price: p.priceId, quantity: qty };
      });

      const params = {
        customer: customerId,
        subscription_details: {
          items,
          proration_behavior: "create_prorations",
          ...(groupSubId && {
            billing_cycle_anchor: "now",
          }),
        },
        ...(groupSubId && { subscription: groupSubId }),
        ...(resolvedCoupon ? { discounts: [resolvedCoupon?.promotion_code ? { promotion_code: resolvedCoupon.promotion_code } : { coupon: resolvedCoupon }] } : {}),
      };

      const invoice = await stripe.invoices.createPreview(params, {
        apiVersion: "2025-06-30.basil",
      });

      // Build set of relevant priceIds: requested + the existing items they replace
      const relevantPriceIds = new Set(items.map((it) => it.price));
      for (const item of items) {
        if (item.id) {
          // This item replaces an existing sub item — include the old price too
          const oldItem = existingItems.find((si) => si.id === item.id);
          if (oldItem) relevantPriceIds.add(oldItem.price?.id || oldItem.plan?.id);
        }
      }

      // Helper to extract priceId from basil createPreview line item
      const getLinePriceId = (line) =>
        line.price?.id || line.pricing?.price_details?.price || line.price || null;
      const getLineProration = (line) =>
        line.proration || line.parent?.subscription_item_details?.proration || false;

      // Filter line items to only those related to requested changes
      const relevantLines = (invoice.lines?.data || []).filter((line) => {
        const linePriceId = getLinePriceId(line);
        return relevantPriceIds.has(linePriceId);
      });

      // Calculate amounts from relevant lines only
      const newPlanAmount = relevantLines
        .filter((l) => !getLineProration(l) && l.amount > 0)
        .reduce((sum, l) => sum + (l.amount || 0), 0);
      const relevantTotal = relevantLines.reduce((sum, l) => sum + (l.amount || 0), 0);
      subtotal += newPlanAmount;
      total += relevantTotal;
      amountDue += relevantTotal;
      tax += invoice.tax || 0;
      currency = invoice.currency || currency;
      if (firstInvoice) creditBalance = invoice.starting_balance ?? 0;

      // Extract discount info from Stripe's response (basil uses discounts array)
      if (!discount) {
        const invoiceDiscount = invoice.discount || invoice.discounts?.[0];
        if (invoiceDiscount) {
          const couponObj = invoiceDiscount.coupon || invoiceDiscount;
          discount = {
            coupon: couponObj?.id,
            name: couponObj?.name,
            percentOff: couponObj?.percent_off ?? null,
            amountOff: couponObj?.amount_off ?? null,
          };
        }
      }

      // Accumulate coupon discount from Stripe's total_discount_amounts (single source of truth)
      const invoiceCouponDiscount = (invoice.total_discount_amounts || [])
        .reduce((sum, d) => sum + (d.amount || 0), 0);
      stripeCouponDiscount += invoiceCouponDiscount;

      allLineItems.push(
        ...relevantLines.map((line) => ({
          description: line.description,
          amount: line.amount,
          quantity: line.quantity,
          priceId: getLinePriceId(line),
          currency: line.currency,
          proration: getLineProration(line),
        }))
      );
      firstInvoice = false;
    }
  }

  // Addon costs — use Stripe preview for add-ons too so discounts are applied by Stripe
  if (addonItemsManual.length > 0) {
    if (!discount && resolvedCoupon) {
      const couponId = resolvedCoupon?.coupon || resolvedCoupon;
      const coupon = await stripe.coupons.retrieve(couponId);
      discount = {
        coupon: coupon.id,
        name: coupon.name,
        percentOff: coupon.percent_off ?? null,
        amountOff: coupon.amount_off ?? null,
      };
    }

    // Each addon is a standalone subscription — preview as new (no existing subscription)
    const addonStripeItems = [];
    for (const addon of addonItemsManual) {
      const price = await stripe.prices.retrieve(addon.priceId);
      const isYearlyAddon = price.recurring?.interval === "year";
      const qty = isYearlyAddon ? (addon.quantity || 1) * 12 : (addon.quantity || 1);
      addonStripeItems.push({ price: addon.priceId, quantity: qty });
    }

    // Preview as a brand new standalone addon subscription
    try {
      const addonInvoice = await stripe.invoices.createPreview({
        customer: customerId,
        subscription_details: {
          items: addonStripeItems,
          proration_behavior: "always_invoice",
        },
        ...(resolvedCoupon ? { discounts: [resolvedCoupon?.promotion_code ? { promotion_code: resolvedCoupon.promotion_code } : { coupon: resolvedCoupon }] } : {}),
      }, {
        apiVersion: "2025-06-30.basil",
      });

      // All addon values from Stripe (single source of truth)
      // Use subtotal (pre-discount) for both subtotal and total, consistent with base plan path.
      // The discount is tracked separately in stripeCouponDiscount and subtracted at the end.
      const addonSubtotal = addonInvoice.subtotal || 0;
      const addonDiscount = (addonInvoice.total_discount_amounts || [])
        .reduce((sum, d) => sum + (d.amount || 0), 0);

      subtotal += addonSubtotal;
      total += addonSubtotal;
      amountDue += addonSubtotal;
      tax += addonInvoice.tax || 0;
      stripeCouponDiscount += addonDiscount;

      if (!discount && addonInvoice.discount) {
        discount = {
          coupon: addonInvoice.discount.coupon?.id,
          name: addonInvoice.discount.coupon?.name,
          percentOff: addonInvoice.discount.coupon?.percent_off ?? null,
          amountOff: addonInvoice.discount.coupon?.amount_off ?? null,
        };
      }

      // Line items from Stripe's invoice lines (accurate for tiered/volume pricing)
      for (const line of (addonInvoice.lines?.data || [])) {
        const matchedAddon = addonItemsManual.find(a => a.priceId === (line.price?.id || line.pricing?.price_details?.price));
        allLineItems.push({
          description: matchedAddon ? `${matchedAddon.quantity} × ${line.description || matchedAddon.priceId}` : line.description,
          amount: line.amount || 0,
          quantity: matchedAddon?.quantity || line.quantity,
          priceId: line.price?.id || line.pricing?.price_details?.price || null,
          currency: line.currency || addonInvoice.currency || "usd",
          proration: false,
        });
      }
    } catch (err) {
      // Fallback: manually compute add-on costs if Stripe preview fails
      for (const addon of addonItemsManual) {
        const price = await stripe.prices.retrieve(addon.priceId, { expand: ["tiers"] });
        const isYearlyAddon = price.recurring?.interval === "year";
        const qty = isYearlyAddon ? (addon.quantity || 1) * 12 : (addon.quantity || 1);
        let amount = 0;
        if (price.billing_scheme === "tiered" && price.tiers) {
          if (price.tiers_mode === "volume") {
            const matchedTier = price.tiers.find(t => t.up_to === null || qty <= t.up_to);
            const unitPriceDec = matchedTier
              ? (matchedTier.unit_amount != null ? matchedTier.unit_amount : parseFloat(matchedTier.unit_amount_decimal || "0"))
              : 0;
            const flatFee = matchedTier
              ? (matchedTier.flat_amount ?? Math.round(parseFloat(matchedTier.flat_amount_decimal || "0")))
              : 0;
            amount = Math.round(unitPriceDec * qty) + flatFee;
          } else {
            let remaining = qty;
            let prevUp = 0;
            for (const tier of price.tiers) {
              const tierUnits = tier.up_to === null ? remaining : Math.min(tier.up_to - prevUp, remaining);
              const unitPriceDec = tier.unit_amount != null ? tier.unit_amount : parseFloat(tier.unit_amount_decimal || "0");
              const flatFee = tier.flat_amount ?? Math.round(parseFloat(tier.flat_amount_decimal || "0"));
              amount += Math.round(tierUnits * unitPriceDec) + (tierUnits > 0 ? flatFee : 0);
              remaining -= tierUnits;
              prevUp = tier.up_to || prevUp;
              if (remaining <= 0) break;
            }
          }
        } else {
          amount = (price.unit_amount || 0) * qty;
        }
        subtotal += amount;
        total += amount;
        amountDue += amount;
        allLineItems.push({
          description: price.nickname || `${qty} × ${addon.priceId}`,
          amount,
          quantity: qty,
          priceId: addon.priceId,
          currency: price.currency,
          proration: false,
        });
      }
    }
  }

  // If a coupon/promo was provided but Stripe applied no discount, it's not applicable
  if (resolvedCoupon && stripeCouponDiscount === 0) {
    throw new HttpErrors.BadRequest("The coupon is not valid for the selected plan.");
  }

  // Derive all discount values from Stripe (single source of truth)
  const prorationCredit = allLineItems
    .filter((item) => item.proration === true && item.amount < 0)
    .reduce((sum, item) => sum + Math.abs(item.amount), 0);

  const couponDiscount = Math.min(stripeCouponDiscount, subtotal);
  // Subtract coupon discount from totals (both paths now use pre-discount amounts)
  total = Math.max(0, total - couponDiscount);
  amountDue = Math.max(0, amountDue - couponDiscount);

  return {
    subtotal,
    total,
    amountDue,
    couponDiscount,
    prorationCredit,
    creditBalance,
    tax,
    currency,
    discount,
    lineItems: allLineItems,
  };
}

export async function getStripeSubscriptions(user, status = "active") {
  try {
    const userPlan = await getUserPlan(user);
    if (!userPlan || !userPlan.stripeCustomerId) {
      throw new HttpErrors.NotFound(`Missing Stripe customer ID OR User plan for user: ${error.message}`);
    }
    const subscriptions = await stripe.subscriptions.list({
      customer: userPlan.stripeCustomerId,
      status,
    });
    return subscriptions.data;
  } catch (error) {
    throw new HttpErrors.BadRequest(`Stripe cancellation error: ${error.message}`);
  }
}

export async function findUserPlan(user, aiCredit, emailCredit, bounceCredit, workspace) {
  const userPlan = await WorkspacePlan.findOne({ workspace });
  let additionalAiCredits = userPlan?.planUsage?.additionalaiWriterCredits ?? 0;
  let additionalMonthlyEmails = userPlan?.planUsage?.additionalMonthlyEmails ?? 0;
  let addonAiCredits = 0;
  const isWhiteLabelUser = user?.isPartner || user?.partnerAccountId
  if (userPlan?.addons) {
    userPlan.addons.forEach(addon => {
      if (addon.name === 'aiWriterCredits') {
        addonAiCredits += Number(addon.quantity || 0);
      }
    });
  }

  if (userPlan?.subscription?.sendingWarmup) {
    const { planId } = userPlan?.subscription?.sendingWarmup;
    const plan = await Plan.findOne({ priceId: planId });
    if (!plan) throw new HttpErrors.NotFound("Plans not found");

    const { monthlyEmails, aiWriterCredits } = plan.features;
    const totalAiCredit = aiWriterCredits + addonAiCredits + additionalAiCredits;
    const totalEmailCredit = monthlyEmails + additionalMonthlyEmails;

    if (workspace?.assignedPlan && !workspace?.isAppSumoRefund) {
      const planData = getPlanInfo(workspace?.assignedPlan);
      const totalAiCreditWithPlan = totalAiCredit + planData.AIContentPerMonth;
      const totalEmailCreditWithPlan = totalEmailCredit + planData.EmailsPerMonth;
      const usedEmailCredit = totalEmailCreditWithPlan - emailCredit;
      const usedAiCredit = totalAiCreditWithPlan - aiCredit;
      return {
        usedEmailCredit,
        usedAiCredit,
        montlyEmailCredit: monthlyEmails + planData.EmailsPerMonth + additionalMonthlyEmails,
        aiWriterLimit: isWhiteLabelUser ? aiWriterCredits : aiWriterCredits + planData.AIContentPerMonth + additionalAiCredits,
      };
    }

    if (workspace?.isEarlyBirdAccessUser && !workspace?.isEarlyBirdDealRefund) {
      const planData = getEarlyBirdPlanInfo(workspace?.EarlyBirdPlan);
      const consumedEmailCredits = totalEmailCredit + planData.EmailsPerMonth - emailCredit;
      const usedEmailCredit = totalEmailCredit - consumedEmailCredits;
      const consumedAiCredit = totalAiCredit + planData.AIContentPerMonth - aiCredit;
      const usedAiCredit = totalAiCredit - consumedAiCredit;
      return {
        usedEmailCredit,
        usedAiCredit,
        montlyEmailCredit: monthlyEmails + planData.EmailsPerMonth + additionalMonthlyEmails,
        aiWriterLimit: aiWriterCredits + planData.AIContentPerMonth + additionalAiCredits,
      };
    }

    const consumedEmailCredits = totalEmailCredit - emailCredit;
    const usedEmailCredit = totalEmailCredit - consumedEmailCredits;
    const consumedAiCredit = totalAiCredit - aiCredit;
    const usedAiCredit = totalAiCredit - consumedAiCredit;
    return {
      usedEmailCredit,
      usedAiCredit,
      montlyEmailCredit: monthlyEmails + additionalMonthlyEmails,
      aiWriterLimit: aiWriterCredits + addonAiCredits + additionalAiCredits,
    };
  } else {
    if (workspace?.assignedPlan && !workspace?.isAppSumoRefund) {
      const planData = getPlanInfo(workspace?.assignedPlan);
      const monthlyEmails = planData.EmailsPerMonth;
      const aiWriterCredits = planData.AIContentPerMonth;
      const usedEmailCredit = monthlyEmails - emailCredit;
      const usedAiCredit = aiCredit;
      return {
        usedEmailCredit,
        usedAiCredit,
        montlyEmailCredit: monthlyEmails,
        aiWriterLimit: aiWriterCredits + additionalAiCredits,
      };
    }

    if (workspace?.isEarlyBirdAccessUser && !workspace?.isEarlyBirdDealRefund) {
      const planData = getEarlyBirdPlanInfo(workspace?.EarlyBirdPlan);
      const monthlyEmails = planData.EmailsPerMonth;
      const aiWriterCredits = planData.AIContentPerMonth;
      const usedEmailCredit = monthlyEmails - emailCredit;
      const usedAiCredit = aiCredit;
      return {
        usedEmailCredit,
        usedAiCredit,
        montlyEmailCredit: monthlyEmails,
        aiWriterLimit: aiWriterCredits + additionalAiCredits,
      };
    }

    const { monthlyEmails, aiWriterCredits } = DefaultUsage;
    const usedEmailCredit = monthlyEmails - emailCredit;
    const usedAiCredit = aiCredit;
    return {
      usedEmailCredit,
      usedAiCredit,
      montlyEmailCredit: monthlyEmails,
      aiWriterLimit: isWhiteLabelUser ? aiWriterCredits : aiWriterCredits + additionalAiCredits,
    };
  }
}


export async function getAllUserInvoices(user, { limit = 10, startingAfter = null } = {}) {
  try {
    const userPlan = await WorkspacePlan.find({ workspace: user?.currentWorkspace })
    if (!userPlan[0].stripeCustomerId) {
      return
    }
    const params = {
      limit,
      customer: userPlan[0].stripeCustomerId,
      status: "paid",
    };
    if (startingAfter) {
      params.starting_after = startingAfter;
    }
    const invoices = await stripe.invoices.list(params);
    const invoiceLinks = invoices.data
      .map((invoice) => ({
        id: invoice.id,
        invoiceNumber: invoice.number,
        amount: invoice.total,
        pdfUrl: invoice.invoice_pdf,
        createdAt: moment.unix(invoice.created).format("ddd MMM D YYYY"),
        status: invoice?.status
      }));

    return {
      data: invoiceLinks,
      hasMore: invoices.has_more,
    };
  } catch (error) {
    throw new HttpErrors.BadRequest("Error fetching user invoices:");
  }
}

const httpsAgent = new https.Agent({
  keepAlive: true,
  maxSockets: 20,
  maxFreeSockets: 10,
  timeout: 30000,
});

export async function streamAllUserInvoicesZip(req, res) {
  try {
    const { invoices = [] } = req.body ?? {};
    const invoiceEntries = Array.isArray(invoices)
      ? invoices
          .map((item) => ({
            id: String(item?.id ?? "").trim(),
            url: String(item?.url ?? "").trim(),
          }))
          .filter((item) => item.id && item.url)
      : [];

    if (!invoiceEntries.length) {
      throw new HttpErrors.BadRequest(
        "Provide invoices [{id,url}] in request body"
      );
    }

    const dateStamp = moment().format("YYYYMMDD_HHmmss");
    const zipFileName = `invoices_${dateStamp}.zip`;

    res.status(200);
    res.setHeader("Content-Type", "application/zip");
    res.setHeader("Content-Disposition", `attachment; filename="${zipFileName}"`);
    res.setHeader("Cache-Control", "no-store");
    res.setHeader("Access-Control-Expose-Headers", "Content-Disposition");

    const archive = archiver("zip", { zlib: { level: 0 } });

    archive.on("warning", (warning) => {
      rollbar.error("streamAllUserInvoicesZip warning", warning);
    });

    archive.on("error", (error) => {
      rollbar.error("streamAllUserInvoicesZip error", error);
      throw error;
    });

    archive.pipe(res);

    let appendedCount = 0;
    const maxConcurrency = Math.max(
      1,
      Math.min(Number(process.env.INVOICE_ZIP_CONCURRENCY) || 8, 20, invoiceEntries.length)
    );
    let index = 0;

    async function worker() {
      while (index < invoiceEntries.length) {
        const currentIndex = index++;
        const invoice = invoiceEntries[currentIndex];

        try {
          const pdfResponse = await fetch(invoice.url, {
            agent: httpsAgent,
            signal: AbortSignal.timeout(15000),
          });

          if (!pdfResponse.ok) {
            continue;
          }

          const safeFileName = invoice.id.replace(/[^a-zA-Z0-9._-]/g, "_");
          const pdfStream = Readable.fromWeb(pdfResponse.body);

          archive.append(pdfStream, { name: `${safeFileName}.pdf` });
          appendedCount++;
        } catch (err) {
          rollbar.error("PDF append failed", {
            invoiceId: invoice.id,
            error: err.message,
          });
        }
      }
    }

    const workers = Array.from({ length: maxConcurrency }, () => worker());
    await Promise.all(workers);

    if (appendedCount === 0) {
      throw new HttpErrors.BadRequest("No invoice files could be downloaded");
    }

    await archive.finalize();
  } catch (error) {
    if (error?.statusCode) {
      throw error;
    }

    throw new HttpErrors.BadRequest(error?.message || "Error while creating invoice zip");
  }
}

export async function cancelSubscription(user, planId) {
  try {
    let userPlan = await getUserPlan(user);
    if (!userPlan) {
      throw new Error("User plan not found");
    }
    const subscriptions = await stripe.subscriptions.list({
      customer: userPlan.stripeCustomerId,
      status: "active",
    });

    const selectedSubscription = subscriptions?.data?.find(
      (cur) => cur?.plan?.id === planId
    );
    if (!selectedSubscription) {
      throw new Error("Subscription not found");
    }

    const canceledSubscription = await stripe.subscriptions.cancel(
      selectedSubscription.id
    );
    if (!canceledSubscription.status === "canceled") {
      throw new Error("Failed to cancel subscription");
    }

    if (userPlan.subscription) {
      if (userPlan.subscription.sendingWarmup?.planId === planId) {
        userPlan.subscription.sendingWarmup = null;
      } else if (userPlan.subscription.leads?.planId === planId) {
        userPlan.subscription.leads = null;
      }
    }
    const updatedUserPlan = await userPlan.save();
    return updatedUserPlan;
  } catch (error) {
    // console.error(error);
    rollbar.error('cancelSubscription', error);
    throw new HttpErrors.BadRequest("Error while canceling user subcription:");
  }
}

export async function getUserSubscriptions(
  customerId,
  limit = 100,
  created,
  startingAfter,
  endingBefore
) {
  try {
    const stripeSubscription = await stripe.invoices.list({
      customer: customerId,
      expand: ["total_count"],
      ...(startingAfter && { starting_after: startingAfter }),
      ...(endingBefore && { ending_before: endingBefore }),
      ...(created && { created }),
      limit,
    });

    return stripeSubscription;
  } catch (e) {
    throw new HttpErrors.BadRequest("Error while retrieving user invoices");
  }
}

export async function getRevenueData(start, end) {
  let query;
  let allInvoices = [];
  let nextPageToken = null;

  if (start && end) {
    query = `created>${Math.round(
      Number(start) / 1000
    )} AND created<${Math.round(
      Number(end) / 1000
    )} AND status:"paid" AND total>0`;
  } else {
    query = 'status:"paid" AND total>0';
  }
  do {
    try {
      const response = await stripe.invoices.search({
        query: query,
        limit: 100,
        ...(nextPageToken && { page: nextPageToken }),
      });

      allInvoices.push(...response.data);
      nextPageToken = response.has_more ? response.next_page : null;
    } catch (error) {
      throw new HttpErrors.BadRequest(
        "Error while retrieving invoices for revenue"
      );
    }
  } while (nextPageToken);

  return allInvoices;
}



export async function handleAddEarlyBirdAccessStripe(event) {
  try {
    //user details 
    const { customer, id: eventId, metadata } = event.data.object;
    const email = event.data.object.customer_details.email.toLowerCase();
    const name = event.data.object.customer_details.name;
    const { product_id: planId } = metadata;
    if (!planId) return;
    //plan details
    const earlybirdPlan = getEarlyBirdPlanInfo(planId)
    const earlyBirdPlanName = earlybirdPlan.name.replace("EarlyBird", '')
    const existingEarlyBidUser = await WorkspacePlan.findOne({
      "EarlyBidDetails.primaryEmail": email
    });

    if (existingEarlyBidUser) {
      existingEarlyBidUser.EarlyBidDetails.stripeId = customer || '';
      existingEarlyBidUser.EarlyBidDetails.paymentIntentId = eventId;
      existingEarlyBidUser.EarlyBidDetails.planId = planId;
      await existingEarlyBidUser.save();
      await sendEarlyBirdUserAlreadyEmailExitsEmail(email, name);
      return;
    }

    const newEarlyBidUser = new WorkspacePlan.EarlyBidDetails({
      stripeId: customer ? customer : "",
      paymentIntentId: eventId,
      primaryEmail: email,
      planId: planId,
      createdAt: new Date()
    });
    await newEarlyBidUser.save();
    const user = await User.findOne({ email: email });
    if (user) {
      if (user?.assignedPlan && !user?.isAppSumoRefund) {
        await appsumoUserSendEmail(email, name)
        return;
      }
      //check if this user is paid or not 
      const workspace = await WorkSpace.findOne({ _id: user?.currentWorkspace });
      const userPlan = await WorkspacePlan.findOne({ workspace });
      const intercomUser = await intercomService.findUserFromIntercom(
        email
      );
      const planUsage = userPlan?.planUsage;
      //sum up all the credits 
      planUsage.activeLeads = userPlan?.subscription?.sendingWarmup ? planUsage.activeLeads + earlybirdPlan.activeLeads : earlybirdPlan.activeLeads;
      planUsage.monthlyEmails = userPlan?.subscription?.sendingWarmup ? planUsage.monthlyEmails + earlybirdPlan.EmailsPerMonth : earlybirdPlan.EmailsPerMonth;
      planUsage.aiWriterCredits = userPlan?.subscription?.sendingWarmup ? planUsage.aiWriterCredits + earlybirdPlan.AIContentPerMonth : earlybirdPlan.AIContentPerMonth;
      planUsage.leadsCredits = userPlan?.subscription?.sendingWarmup ? planUsage.leadsCredits + earlybirdPlan.leadsCreditsPerMonth : earlybirdPlan.leadsCreditsPerMonth;
      planUsage.dailyLeadLimit = DefaultUsage.dailyLeadLimit;
      planUsage.bounceCredit = DefaultUsage.bounceCredits;
      await planUsage.save();


      if (!userPlan?.subscription?.sendingWarmup) {
        if (customer) {
          userPlan.stripeCustomerId = customer
        }
        userPlan.freeTrialExpiresAt = moment(user.createdAt).add(5, "years")
        await userPlan.save()

      }

      user.isEarlyBirdAccessUser = true;
      user.isEarlyBirdDealRefund = false;
      user.EarlyBirdPlan = earlybirdPlan.name;
      workspace.isEarlyBirdAccessUser = true;
      workspace.isEarlyBirdDealRefund = false;
      workspace.EarlyBirdPlan = earlybirdPlan.name;
      const ealyBirdPlanInfo = earlybirdPlan.name.replace("EarlyBird", '')
      await user.save()
      await workspace.save();
      await sendExistingUserPlanAssingedEmail(user.email, name, ealyBirdPlanInfo)
      const attribute = {
        id: intercomUser.id,
        customAttributes: {
          LifeTimePlan: earlybirdPlan.name,
        },
      };
      await intercomService.createIntercomAttribute(attribute, user);
      return;
    }
    const password = generateRandomPassword(8)

    const userData = {
      email: email,
      isEarlyBirdAccessUser: true,
      isEarlyBirdDealRefund: false,
      EarlyBirdPlan: null,
      password: password,
      twofaSecret: false,
      firstLogin: true,
      twofaEnabled: false,
      emailVerified: false,
      warmupTag: crypto.randomBytes(4).toString("hex").toUpperCase(),
      name: { first: name, last: name }
    };
    const newUser = await createUser(userData, earlyBirdPlanName);
    await intercomService.updateIntercomUsers(user._id, false);
    const { workSpace } = await addWorkSpace({ name: 'My Organization' }, newUser);
    workSpace.isActive = true;
    workSpace.warmupTag = newUser?.warmupTag;
    workSpace.isEarlyBirdAccessUser = true;
    workSpace.EarlyBirdPlan = earlybirdPlan?.name;
    await workSpace.save();
    const userPlan = await createUserPlanDataForStripe(newUser, customer, planId, name, email, workSpace?._id);
    await planUsages(email, planId, workSpace?._id);

  } catch (error) {
    console.error("Error handling early bird access:", error);
    rollbar.error("Error handling early bird access:", error);
  }
}

export async function createUser(data, planName) {
  try {
    const { email, password, name = {}, ...rest } = data;
    const firstName = name.first || "Early";
    const lastName = name.last || "Bird";
    const hashedPassword = await bcrypt.hash(password, 10);
    const newUser = new User({
      email,
      password: hashedPassword,
      name: { first: firstName, last: lastName },
      createdAt: new Date(),
      updatedAt: new Date(),
      ...rest
    });
    const savedUser = await newUser.save();
    await sendWelcomeEmail(email, password, data?.name?.first);
    intercomService.createUser(newUser, planName)

    return savedUser;
  } catch (error) {
    console.error("Error creating user:", error);
    rollbar.error("Error creating user:", error);
    throw error;
  }
}

export async function createUserPlanDataForStripe(user, customerId, planId, name, email, workspace) {

  let stripeCustomerId = customerId;
  if (!stripeCustomerId) {
    const ws = workspace ? await WorkSpace.findById(workspace).lean() : null;
    const customer = await stripe.customers.create({
      name: ws?.name ? (name ? `${name} (w - ${ws.name})` : `w - ${ws.name}`) : (name || "Unknown"),
      email: email,
      metadata: { customer_key: email },
    });
    stripeCustomerId = customer.id
  }
  try {
    const updateData = {
      user: user,
      stripeCustomerId: stripeCustomerId,
      freeTrialExpiresAt: moment(user.createdAt).add(5, "years"),
      subscription: { sendingWarmup: null, leads: null },
      workspace: workspace
    };

    const workspacePlan = await WorkspacePlan.findOneAndUpdate(
      { workspace: workspace },
      updateData,
      {
        upsert: true,
        new: true,
      }
    );

    return workspacePlan;
  } catch (error) {
    console.error("Error creating user plan:", error);
    rollbar.error("Error creating user plan:", error);
    throw error;
  }
}

export async function planUsages(email, planId, workspace) {
  try {
    if (!email || !planId || !workspace) {
      throw new Error('Missing required parameters');
    }

    const user = await User.findOne({ email });
    const planInfo = getEarlyBirdPlanInfo(planId);

    if (!user) {
      throw new Error('User not found');
    }

    if (!planInfo) {
      throw new Error('Invalid plan ID');
    }

    const planUsageData = {
      activeLeads: planInfo.activeLeads,
      monthlyEmails: planInfo.EmailsPerMonth,
      aiWriterCredits: planInfo.AIContentPerMonth,
      leadsCredits: planInfo.leadsCreditsPerMonth,
      dailyLeadLimit: DefaultUsage.dailyLeadLimit,
      savedContacts: DefaultUsage.savedContacts,
      dealPipeline: DefaultUsage.dealPipeline,
      emailAccountsLimit: DefaultUsage.emailAccountsLimit,
      dataEnrichmentCredits: DefaultUsage.dataEnrichmentCredits,
      buyerIntendDataTopiscs: DefaultUsage.buyerIntendDataTopiscs,
    };

    const updatedWorkspacePlan = await WorkspacePlan.findOneAndUpdate(
      { workspace },
      {
        $set: {
          'planUsage': planUsageData,
          updatedAt: new Date()
        }
      },
      { upsert: true, new: true }
    );

    // update user's plan type
    await User.findByIdAndUpdate(
      user._id,
      { EarlyBirdPlan: planInfo.name },
      { new: true }
    );

    return updatedWorkspacePlan;

  } catch (error) {
    console.error('Error updating plan usage:', error);
    rollbar.error('Error updating plan usage:', error);
    throw error;
  }
}

export const montlyResetLifeTimeDealCredits = async () => {
  try {
    const renewData = await WorkspacePlan.find({ 'EarlyBidDetails.planRenewAt': { $exists: false } });

    // Update each document
    for (let userLicence of renewData) {
      userLicence.EarlyBidDetails.planRenewAt = moment(userLicence.EarlyBidDetails.createdAt).add(1, 'months').toDate(); // Add one month
      await userLicence.save();
    }

    const today = moment().endOf('day').toDate(); // Start of today

    const users = await User.aggregate([
      {
        $match: {
          isEarlyBirdAccessUser: true,
        },
      },
      {
        $lookup: {
          from: 'workspace_plans',
          localField: '_id',
          foreignField: 'user',
          as: 'workspacePlans',
        },
      },
      {
        $unwind: {
          path: '$workspacePlans',
          preserveNullAndEmptyArrays: true,
        },
      },
      {
        $match: {
          'workspacePlans.EarlyBidDetails.planRenewAt': { $lte: today },
        },
      },
      {
        $project: {
          _id: 1,
          name: 1,
          email: 1,
          emailVerified: 1,
          warmupTag: 1,
          lastLogout: 1,
          lastLogin: 1,
          appSumoCode: 1,
          assignedPlan: 1,
          isAppSumoRefund: 1,
          twofaEnabled: 1,
          firstLogin: 1,
          twofaSecret: 1,
          isEarlyBirdAccessUser: 1,
          isEarlyBirdDealRefund: 1,
          EarlyBirdPlan: 1,
          isTrackedByGoogleAds: 1,
          workspacePlans: 1,
          planUsage: '$workspacePlans.planUsage', // Directly access the nested planUsage field
        },
      },
    ]);

    const endOfDay = moment().endOf('day');

    for (const element of users) {
      const workspace = await WorkSpace.findById(element?.workspacePlans?.workspace);
      if (workspace?.isEarlyBirdAccessUser) {
        const currentUsage = element.planUsage || {};
        const sendingWarmup = element?.workspacePlans?.subscription?.sendingWarmup;
        const leadsPlan = element?.workspacePlans?.subscription?.leads;
        let sendingWarmupData = {};
        let leadsData = {};
        const earlyBirdData = getEarlyBirdPlanInfo(element?.EarlyBirdPlan);

        // if (sendingWarmup) {
        //   sendingWarmupData = await Plan.findOne({
        //     priceId: sendingWarmup.planId,
        //   });
        // }

        // if (leadsPlan) {
        //   leadsData = await Plan.findOne({
        //     priceId: leadsPlan.planId,
        //   });
        // }

        // Ensure we have valid numbers for the calculations
        const earlyBirdActiveLeads = (earlyBirdData?.activeLeads || 0);
        const earlyBirdEmailsPerMonth = (earlyBirdData?.EmailsPerMonth || 0);
        const earlyBirdAIContentPerMonth = (earlyBirdData?.AIContentPerMonth || 0);
        const earlyBirdLeadsCreditsPerMonth = (earlyBirdData?.leadsCreditsPerMonth || 0);

        const sendingWarmupActiveLeads = (sendingWarmupData?.features?.activeLeads || 0);
        const sendingWarmupMonthlyEmails = (sendingWarmupData?.features?.monthlyEmails || 0);
        const sendingWarmupAIWriterCredits = (sendingWarmupData?.features?.aiWriterCredits || 0);
        const leadsDataMonthlyLeads = (leadsData?.features?.monthlyLeads || 0);

        // Total credits
        const totalActiveLeads = earlyBirdActiveLeads + sendingWarmupActiveLeads;
        const totalMonthlyEmails = earlyBirdEmailsPerMonth + sendingWarmupMonthlyEmails;
        const totalAiWriterCredits = earlyBirdAIContentPerMonth + sendingWarmupAIWriterCredits;
        const totalLeadsCredits = earlyBirdLeadsCreditsPerMonth + leadsDataMonthlyLeads;

        if (element?.EarlyBirdPlan && !element.isEarlyBirdDealRefund) {
          await WorkspacePlan.findOneAndUpdate(
            { workspace: element?.workspacePlans?.workspace },
            {
              $set: {
                "planUsage.activeLeads": Math.min((currentUsage.activeLeads || 0) + earlyBirdActiveLeads, totalActiveLeads),
                "planUsage.monthlyEmails": Math.min((currentUsage.monthlyEmails || 0) + earlyBirdEmailsPerMonth, totalMonthlyEmails),
                "planUsage.aiWriterCredits": Math.min((currentUsage.aiWriterCredits || 0) + earlyBirdAIContentPerMonth, totalAiWriterCredits),
                "planUsage.leadsCredits": Math.min((currentUsage.leadsCredits || 0) + earlyBirdLeadsCreditsPerMonth, totalLeadsCredits),
              }
            }
          );

          await WorkspacePlan.findByIdAndUpdate(element.workspacePlans._id, {
            $set: {
              "EarlyBidDetails.planRenewAt": moment().add(1, 'month').toDate(), // Assuming the next reset date is a month later
            }
          });
        }

        // Update for SendingWarmup
        if (sendingWarmup && moment(sendingWarmup?.resetDate).isSameOrBefore(endOfDay) && sendingWarmup?.planType === 'Yearly') {
          await WorkspacePlan.findOneAndUpdate(
            { workspace: element?.workspacePlans?.workspace },
            {
              "planUsage.activeLeads": Math.min((currentUsage.activeLeads || 0) + sendingWarmupActiveLeads, totalActiveLeads),
              "planUsage.monthlyEmails": Math.min((currentUsage.monthlyEmails || 0) + sendingWarmupMonthlyEmails, totalMonthlyEmails),
              "planUsage.aiWriterCredits": Math.min((currentUsage.aiWriterCredits || 0) + sendingWarmupAIWriterCredits, totalAiWriterCredits)
            }
          );

          await WorkspacePlan.findByIdAndUpdate(element?.workspacePlans?.workspace, {
            "subscription.sendingWarmup.resetDate": moment().add(1, 'year').toDate(), // Assuming the next reset date is a year later
          });
        }

        // Update for leadsPlan
        if (leadsPlan && moment(leadsPlan?.resetDate).isSameOrBefore(endOfDay) && leadsPlan?.planType === 'Yearly') {
          await WorkspacePlan.findOneAndUpdate(
            { user: element._id },
            {
              "planUsage.leadsCredits": Math.min((currentUsage.leadsCredits || 0) + leadsDataMonthlyLeads, totalLeadsCredits),
            }
          );

          await WorkspacePlan.findByIdAndUpdate(element?.workspacePlans?.workspace, {
            "subscription.leads.resetDate": moment().add(1, 'year').toDate(), // Assuming the next reset date is a year later
          });
        }
      }
    }
  } catch (err) {
    console.error(err);
    throw err;
  }
};

export async function getSuccessaiUserIds() {
  const subUsers = await User.find(
    {
      $and: [
        {
          $or: [
            { isPartner: { $exists: false } },
            { isPartner: false }
          ]
        },
        {
          $or: [
            { partnerAccountId: { $exists: false } },
            { partnerAccountId: null }
          ]
        }
      ]
    },
    {
      _id: 1
    }
  ).lean()

  const subUserIds = subUsers.map(user => user._id)

  return subUserIds
}

export async function dailyLeadsCreditsStatusUpdate() {
  try {
    const subUserIds = await getSuccessaiUserIds()

    const result = await WorkspacePlan.updateMany(
      {
        user: { $in: subUserIds }
      },
      {
        $set: { "planUsage.dailyLeadLimit": DefaultUsage.dailyLeadLimit }
      }
    );

    console.log(`${result.modifiedCount} documents were updated.`);
  } catch (error) {
    console.error('Error updating documents:', error);
  } finally {
    await client.close();
  }
}

export async function partnerUsersDailyLeadsCreditsStatusUpdate(partner) {
  try {
    const planCache = new Map();

    for (const user of partner.subUsers) {
      if (!!user.isDeleted) continue;

      const userWorkspacePlan = await WorkspacePlan.findOne({ workspace: user.currentWorkspace });
      const customPlanId = userWorkspacePlan?.customPlanId;

      let dailyLeadLimit;

      if (customPlanId) {
        let planDailyLeadLimit;

        if (planCache.has(customPlanId.toString())) {
          planDailyLeadLimit = planCache.get(customPlanId.toString());
        } else {
          const planDetails = await getPlanDetailsById(customPlanId);
          planDailyLeadLimit = planDetails?.dailyLeadLimit ?? 0;
          planCache.set(customPlanId.toString(), planDailyLeadLimit);
        }

        const usageLimit = userWorkspacePlan?.planUsage?.dailyLeadLimit ?? 0;
        dailyLeadLimit = usageLimit < 0
          ? planCache.get(customPlanId.toString()) + usageLimit
          : planCache.get(customPlanId.toString());
      }

      await WorkspacePlan.updateOne(
        { user: user?._id },
        {
          $set: {
            "planUsage.dailyLeadLimit": dailyLeadLimit ?? DefaultUsage.dailyLeadLimit
          }
        }
      );
    }
  } catch (error) {
    throw error;
  }
}

export async function dailyLeadLimitResetForAllUsers() {
  await dailyLeadsCreditsStatusUpdate();
  const partners = await User.find({ isPartner: true, isDeleted: false }).lean();
  const { getSubUsers } = await import('../whitelabel/partners/sub-users/service.js');

  for (const partner of partners) {
    const subUsers = await getSubUsers(partner._id);
    const partnerWithSubUsers = { ...partner, subUsers };
    await partnerUsersDailyLeadsCreditsStatusUpdate(partnerWithSubUsers);
  }
}

export async function defaultBounceCredit() {
  try {
    const subUserIds = await getSuccessaiUserIds();

    const result = await WorkspacePlan.updateMany(
      {
        user: { $in: subUserIds }
      },
      {
        $set: { "planUsage.bounceCredit": DefaultUsage.bounceCredits }
      }
    );

    console.log(`${result.modifiedCount} documents were updated.`);
  } catch (error) {
    console.error('Error updating documents:', error);
  } finally {
    await client.close();
  }
}

async function getRateLimits(priceId) {
  const rateLimit = await RateLimits.findOne({ priceId: priceId });

  if (!rateLimit) {
    return { perMin: 0, perHour: 0, perDay: 0 };
  }

  const { perMin, perHour, perDay } = rateLimit;
  return { perMin, perHour, perDay };
}

export async function defaultFreeUser() {
  try {
    const currentDate = moment().startOf('day').toDate();
    const oneDayBefore = moment().subtract(1, 'day').startOf('day').toDate();

    const whiteLabelUsers = await User.find(
      {
        $or: [
          { isPartner: true },
          { partnerAccountId: { $ne: null } }
        ]
      },
      { _id: 1 }
    ).lean();

    const whiteLabelUserIds = whiteLabelUsers.map(user => user._id);

    const filteredPlans = await WorkspacePlan.find({
      $and: [
        { "subscription.sendingWarmup": null },
        { "subscription.leads": null },
        {
          $or: [
            { "EarlyBidDetails.paymentIntentId": null },
            { "EarlyBidDetails.primaryEmail": null },
            { "EarlyBidDetails.planId": null },
          ],
        },
        {
          resetPlanDate: {
            $gte: oneDayBefore,
            $lte: currentDate,
          },
        },
        { user: { $nin: whiteLabelUserIds } }
      ],
    });

    if (filteredPlans.length > 0) {
      const updatePromises = filteredPlans.map(plan => {
        return WorkspacePlan.updateOne(
          { _id: plan._id },
          {
            $set: {
              "planUsage.activeLeads": DefaultUsage.activeLeads,
              "planUsage.savedContacts": DefaultUsage.savedContacts,
              "planUsage.dealPipeline": DefaultUsage.dealPipeline,
              "planUsage.emailAccountsLimit": DefaultUsage.emailAccountsLimit,
              "planUsage.dataEnrichmentCredits": DefaultUsage.dataEnrichmentCredits,
              "planUsage.buyerIntendDataTopiscs": DefaultUsage.buyerIntendDataTopiscs,
              "planUsage.monthlyEmails": DefaultUsage.monthlyEmails,
              "planUsage.aiWriterCredits": DefaultUsage.aiWriterCredits,
              "planUsage.leadsCredits": DefaultUsage.leadsCredits,
              "planUsage.dailyLeadLimit": DefaultUsage.dailyLeadLimit,
              "planUsage.bounceCredit": DefaultUsage.bounceCredits,
              resetPlanDate: moment().add(30, 'days').startOf('day').toDate(),
            },
          }
        );
      });
      const updateResults = await Promise.all(updatePromises);
    } else {
      console.log('No plans found to update.');
    }
    return filteredPlans;
  } catch (error) {
    console.error("Error fetching workspace plans:", error);
    throw error;
  }
}


export async function createFreeSevenDaysPlanService(workspaceId, planType, value,  redirectPath = "") {
  try {

     const baseUrl = process.env.STRIPE_REDIRECT_URL;

    const finalRedirect =
      redirectPath && redirectPath.trim() !== ""
        ? redirectPath
        : `${baseUrl}`

    const userPlans = await WorkspacePlan.find({
      workspace: workspaceId,
    });

    if (userPlans.length === 0) {
      console.log('No user plans found for this workspace');
      return;
    }

    const stripeCustomerId = userPlans[0]?.stripeCustomerId;
    if (!stripeCustomerId) {
      console.log('No Stripe customer ID found for this workspace');
      return;
    }
    const subscription = await createStripeCheckoutSession({
      customer: stripeCustomerId,
      items: [
        {
          price: planType,
        },
      ],
      trial_period_days: trialPeriodDays,
      metadata: {
        workspace_Id: workspaceId.toString(),
      },
      success_url: `${finalRedirect}?success=true`,
      cancel_url: `${finalRedirect}?success=false`,
    });
    const twoDaysFromNow = new Date();
    twoDaysFromNow.setDate(twoDaysFromNow.getDate() + 2);
    const result = await WorkspacePlan.updateOne(
      { workspace: subscription?.metadata?.workspace_Id },
      { $set: { freeTrialExpiresAt: twoDaysFromNow, resetPlanDate: null, availTrialPlan: true } }
    );
    if (result.nModified > 0) {
      console.log('Workspace plan updated successfully.');
    } else {
      console.error('Workspace plan not found or no changes were made.');
    }

    const user = await User.find({
      _id: userPlans[0]?.user,
    });
    const email = user[0]?.email;
    (async () => {
      try {
        const isPartnerUser = user[0]?.isPartner || user[0]?.partnerAccountId
        await updateOnboardingAttributes(email, value, true, isPartnerUser);
      } catch (error) {
        console.error('Error updating onboarding attributes:', error);
      }
    })();
    return subscription.id;
  } catch (error) {
    if (error.type === 'StripeConnectionError' || error.type === 'StripeTimeoutError') {
      console.error('Network or timeout error with Stripe:', error);
    } else {
      console.error('Error creating subscription:', error);
    }
  }
}



export async function resetYearlyAddons() {
  try {
    const BATCH_SIZE = 500;
    const startOfToday = moment().startOf('day');
    const endOfToday = moment().endOf('day');
    const nowDate = moment().toDate();
    const nextResetDate = moment().add(1, 'month').startOf('day').toDate();

    const resetBatch = async (lastId) => {
      const today = startOfToday.toDate();

      const findQuery = {
        addons: {
          $exists: true,
          $not: { $size: 0 },
          $elemMatch: {
            planType: 'yearly',
            expiresAt: { $gt: nowDate },
            resetDate: { $lte: endOfToday.toDate() },
          },
        },
        ...(lastId ? { _id: { $gt: lastId } } : {}),
      };

      const workspacePlans = await WorkspacePlan.find(findQuery)
        .limit(BATCH_SIZE)
        .lean();

      if (workspacePlans.length === 0) {
        return { done: true };
      }

      const bulkOps = [];

      for (const workspacePlan of workspacePlans) {
        const addonMap = {}; // e.g {leadsCredits: {quantity: 60, ids: [ObjectId,...]}}

        workspacePlan.addons.forEach((addon) => {
          const isEligible =
            addon.planType === 'yearly' &&
            moment(addon.resetDate).startOf('day').isSameOrBefore(today) &&
            moment(addon.expiresAt).isAfter(endOfToday);
          if (isEligible) {
            if (!addonMap[addon.name]) {
              addonMap[addon.name] = { quantity: 0, ids: [] };
            }
            addonMap[addon.name].quantity += addon.quantity || 0;
            addonMap[addon.name].ids.push(addon._id);
          }
        });

        if (Object.keys(addonMap).length === 0) {
          continue;
        }

        // Compute ceiling for this workspace to cap the top-up
        const wpNow = new Date();
        const wpCeiling = {};
        const wpWarmupSub = workspacePlan?.subscription?.sendingWarmup;
        const wpLeadsSub = workspacePlan?.subscription?.leads;
        if (wpWarmupSub?.planId && wpWarmupSub?.expiresAt && new Date(wpWarmupSub.expiresAt) > wpNow) {
          const wp = await Plan.findOne({ priceId: wpWarmupSub.planId }).lean();
          for (const [k, v] of Object.entries(wp?.features || {})) {
            if (v == null || v === 0 || v === false) continue;
            const m = k === "monthlyLeads" ? "leadsCredits" : k;
            wpCeiling[m] = (wpCeiling[m] || 0) + v;
          }
        }
        if (wpLeadsSub?.planId && wpLeadsSub?.expiresAt && new Date(wpLeadsSub.expiresAt) > wpNow) {
          const lp = await Plan.findOne({ priceId: wpLeadsSub.planId }).lean();
          for (const [k, v] of Object.entries(lp?.features || {})) {
            if (v == null || v === 0 || v === false) continue;
            const m = k === "monthlyLeads" ? "leadsCredits" : k;
            wpCeiling[m] = (wpCeiling[m] || 0) + v;
          }
        }
        for (const addon of (workspacePlan.addons || [])) {
          if (!addon.name || !addon.expiresAt || new Date(addon.expiresAt) <= wpNow) continue;
          wpCeiling[addon.name] = (wpCeiling[addon.name] || 0) + (addon.quantity || 0);
        }

        const cappedSetFields = {};
        const setFields = {};
        const arrayFilters = [];
        let filterIndex = 0;

        Object.entries(addonMap).forEach(([name, { quantity, ids }]) => {
          if (!quantity || !ids?.length) return;
          const filterKey = `addon${filterIndex++}`;
          const current = workspacePlan?.planUsage?.[name] || 0;
          const cap = wpCeiling[name] || 0;
          const newVal = Math.min(current + quantity, cap);
          if (newVal !== current) {
            cappedSetFields[`planUsage.${name}`] = newVal;
          }
          setFields[`addons.$[${filterKey}].resetDate`] = nextResetDate;
          arrayFilters.push({
            [`${filterKey}._id`]: { $in: ids },
          });
        });

        if (Object.keys(cappedSetFields).length === 0 && Object.keys(setFields).length === 0) {
          continue;
        }

        bulkOps.push({
          updateOne: {
            filter: { _id: workspacePlan._id },
            update: {
              $set: { ...cappedSetFields, ...setFields },
            },
            arrayFilters,
          },
        });

        await logService.saveCreditUsageLog({
          oldCredits:workspacePlan?.planUsage,
          newCredits:cappedSetFields,
          userId:workspacePlan?.user,
          workspaceId:workspacePlan?.workspace,
          updatedBy:{_id:null, role:"scheduler"},
          action:"creditRefilled",
          note:"Yearly addons credit refilled by the system",
          planName:{}
        });
      }

      if (bulkOps.length > 0) {
        await WorkspacePlan.bulkWrite(bulkOps, { ordered: false });
      }

      console.log(bulkOps.length, 'workspaces addons limits updated in plan usage')
      return { lastId: workspacePlans[workspacePlans.length - 1]?._id };
    };

    let lastId = null;
    do {
      const result = await resetBatch(lastId);
      if (result?.done || !result.lastId) {
        break;
      }
      lastId = result.lastId;
    } while (true);


    console.log('SUCCESS: Addon reset cron job completed successfully.');
  } catch (error) {
    console.error('ERROR: An issue occurred in the updateAddons cron job:\n', error);
  } finally {
    console.log('INFO: Addon reset cron job execution completed.');
  }
}

/**
 * Updates the yearly plan usage by recalculating plan limits.
 * 
 * This function resets the values based on a formula that considers:
 * 1. The base limit from the `plan` collection.
 * 2. Any additional add-ons limit from `workspacePlan.addons`.
 * 3. The remaining credits from `workspacePlan.planUsage`, ensuring they are always numbers.
 * 
 * If a feature is subtracted upon use and exists in `workspacePlan.planUsage`, --> IMPORTANT
 * it must also be present in the `featureKeys` array. 
 * 
 * @param {Object} options - The function parameters.
 * @param {Object} options.plan - The base plan containing plan limits.
 * @param {Object} options.workspacePlan - The user's current workspace plan with add-ons and usage data.
 * @param {boolean} [options.isLeadCreditIncluded=false] - Whether to include `leadsCredits` in the calculation.
 * 
 * @returns {Object} The updated feature usage values after applying limits and resets.
 */

function yearlyPlanUpdatedPlanUsage({ plan, workspacePlan, isLeadCreditIncluded = false }) {
  // List of feature keys that should be tracked and updated.
  const featureKeys = [
    "activeLeads",
    "savedContacts",
    "dealPipeline",
    "emailAccountsLimit",
    "dataEnrichmentCredits",
    "buyerIntendDataTopiscs",
    "monthlyEmails",
    "aiWriterCredits",
  ];

  if (isLeadCreditIncluded) {
    featureKeys.push('leadsCredits')
  }

  const updatedValues = Object.fromEntries(
    featureKeys.map((key) => {
      // Check if the recurring flag is true
      const recurringKey = `${key}Recurring`;
      if (workspacePlan?.planUsage?.[recurringKey]) {
        // Skip updating this field
        return [key, workspacePlan?.planUsage?.[key] || 0];
      }

      // Otherwise, calculate new value
      const newValue = calculateCreditResetValue({
        resetValue: plan?.features?.[key] || 0, // value which is going to reset
        planLimit: plan?.features?.[key] || 0, // Max ceil value for plan
        addonLimit: findAddonLimit(workspacePlan?.addons, key) || 0, // max ceil limit for addon
        remainingCredit: workspacePlan?.planUsage?.[key] || 0, // Get current usage
      });

      return [key, newValue];
    })
  );

  return updatedValues;
}
