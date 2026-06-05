import Stripe from "stripe";
import Plan from "./models/plan.model.js";
import BillingCategory from "./enum/billing-category.js";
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
import { appsumoUserSendEmail, generateRandomPassword, sendSummerUserAlreadyEmailExitsEmail, sendExistingUserPlanAssingedEmail, sendWelcomeEmail } from "./enum/utils.js";
import rollbar from "../common/utils/rollbar.js";
import { addWorkSpace } from "../workSpaces/workSpace.service.js";
import WorkSpace from "../workSpaces/models/workSpace.model.js";
import WorkspacePlan from "./models/workspace-plan.model.js";
import * as billingService from "./billing.service.js";

const stripe = new Stripe(process.env.STRIPE_SECRET_KEY);





export async function handleAddSummerOfferAccessStripe(event) {
  try {
    const eventObject = event?.data?.object || {};
    const { customer, id: eventId, metadata = {}, subscription, created } = eventObject;
    const typePlan = metadata?.typePlan?.toLowerCase?.();
    const hasSummerSignals = typePlan === "7 days trial" || Boolean(metadata?.product_id);

    // Ignore unrelated Stripe events (DFY, generic subscriptions, invoices without summer metadata)
    if (!hasSummerSignals) {
      return;
    }

    if (typePlan === "7 days trial") {
      const data = eventObject;
      const { workspace_Id, priceId } = metadata || {};
      const plan = await Plan.findOne({ priceId: priceId });
      const leadCount = plan?.features?.leadsCredits;

      const userPlan = await WorkspacePlan.findOne({
        workspace: workspace_Id
      });

      if (!userPlan) {
        throw new Error("User plan not found for the given workspace ID.");
      }

      const user = await User.findById(userPlan.user);
      if (!user) {
        throw new Error("User not found for the given user plan.");
      }

      let isAppSumoUser = false;
      let isEarlyBirdAccessUser = false;
      let activeLeadsOnCreate = plan?.features?.activeLeads || 0;
      let savedContactsOnCreateplan = plan?.features?.savedContacts || 0;
      let dealPipelineOnCreateplan = plan?.features?.dealPipeline || 0;
      let emailAccountsLimitOnCreateplan = plan?.features?.emailAccountsLimit || 0;
      let dataEnrichmentCreditsOnCreateplan = plan?.features?.dataEnrichmentCredits || 0;
      let buyerIntendDataOnCreateplan = plan?.features?.buyerIntendDataTopiscs || 0;
      let monthlyEmailsOnCreate = plan?.features?.monthlyEmails || 0;
      let aiWriterCreditsOnCreate = plan?.features?.aiWriterCredits || 0;
      let monthlyLeadsOnCreate = plan?.features?.monthlyLeads || 0;

      const subscriptionCreate = {
        id: data?.id,
        planId: priceId,
        active: true,
        resetDate: moment().add(7, "days").toDate(),
        planType: plan?.billingPeriod,
        expiresAt: data?.current_period_end
          ? new Date(data.current_period_end * 1000)
          : moment().add(7, "days").toDate(),
      };


      if (plan?.category === BillingCategory.SendingWarmup) {
        userPlan.subscription.sendingWarmup = subscriptionCreate;

        const priceIds = [
          process.env.YEARLY_STARTER_WARMUP_7_DAY_FREE_TRIAL_PRICE_ID,
          process.env.YEARLY_GROWTH_WARMUP_7_DAY_FREE_TRIAL_PRICE_ID,
          process.env.YEARLY_INFINITY_WARMUP_7_DAY_FREE_TRIAL_PRICE_ID
        ];

        const updateData = priceIds.includes(plan?.priceId)
          ? {
            activeLeads: activeLeadsOnCreate,
            savedContacts: savedContactsOnCreateplan,
            dealPipeline: dealPipelineOnCreateplan,
            emailAccountsLimit: emailAccountsLimitOnCreateplan,
            dataEnrichmentCredits: dataEnrichmentCreditsOnCreateplan,
            buyerIntendDataTopiscs: buyerIntendDataOnCreateplan,
            monthlyEmails: monthlyEmailsOnCreate,
            aiWriterCredits: aiWriterCreditsOnCreate,
            leadsCredits: leadCount,
            linkedinCredits: plan?.features?.linkedinCredits || 0,
            dailyLeadLimit: DefaultUsage.dailyLeadLimit,
            bounceCredit: DefaultUsage.bounceCredits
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
            dailyLeadLimit: DefaultUsage.dailyLeadLimit,
            bounceCredit: DefaultUsage.bounceCredits
          };

        const updateUsage = await billingService.updateUserUsage(userPlan.workspace, {
          ...updateData,
        });

        if (!updateUsage) {
          await billingService.createUsageForPlan(userPlan.user, {
            activeLeads: activeLeadsOnCreate,
            savedContacts: savedContactsOnCreateplan,
            dealPipeline: dealPipelineOnCreateplan,
            emailAccountsLimit: emailAccountsLimitOnCreateplan,
            dataEnrichmentCredits: dataEnrichmentCreditsOnCreateplan,
            buyerIntendDataTopiscs: buyerIntendDataOnCreateplan,
            monthlyEmails: monthlyEmailsOnCreate,
            aiWriterCredits: aiWriterCreditsOnCreate,
            linkedinCredits: plan?.features?.linkedinCredits || 0,
            leadsCredits: isAppSumoUser || isEarlyBirdAccessUser ? monthlyLeadsOnCreate - plan?.features?.monthlyLeads : DefaultUsage.leadsCredits,
            bounceCredit: DefaultUsage.bounceCredits,
          }, userPlan?.workspace);
        }
      }
      await userPlan.save();
      await intercomService.updateIntercomUsers(user?._id, false);
    } else {
      const email = eventObject?.customer_details?.email?.toLowerCase?.() || eventObject?.customer_email?.toLowerCase?.();
      const name = eventObject?.customer_details?.name || eventObject?.customer_name || "";
      if (!email) {
        return;
      }

      const { product_id: planId } = metadata;
      const findPlan = await Plan.findOne({ priceId: planId });
      if (!planId || !findPlan) {
        return;
      }
      const password = generateRandomPassword(8)
      const user = await User.findOne({ email: email });
      const userData = {
        email: email,
        isSummerDealUser: true,
        isEarlyBirdAccessUser: false,
        isEarlyBirdDealRefund: false,
        EarlyBirdPlan: null,
        password: password,
        twofaSecret: false,
        firstLogin: true,
        twofaEnabled: false,
        emailVerified: false,
        warmupTag: crypto.randomBytes(4).toString("hex").toUpperCase(),
        name: { first: name || "Summer", last: name || "Offer" }
      };
      const earlyBirdPlanName = 'SummerUser';
      if (!user) {
        const newUser = await createSummerUser(userData, earlyBirdPlanName);
        const { workSpace } = await addWorkSpace({ name: 'My Organization' }, newUser);
        workSpace.isActive = true;
        workSpace.warmupTag = newUser?.warmupTag;
        await workSpace.save();
        const userPlan = await createUserPlanDataForStripeSummer(newUser, customer, name, email, planId, workSpace?._id);
        await planUsagesSummer(email, planId, customer, subscription, created, workSpace?._id);
      }
      else {
        const plan = await Plan.findOne({ priceId: planId });
        const { activeLeads, monthlyEmails, aiWriterCredits, leadsCredits } = plan?.features;
        try {
          await sendSummerUserAlreadyEmailExitsEmail(email, name, activeLeads, monthlyEmails, aiWriterCredits, leadsCredits)
        } catch (emailError) {
          rollbar.error("CRITICAL: Payment processed but existing user email failed", {
            email: email,
            userId: user?._id,
            error: emailError.message,
            stack: emailError.stack
          });
          throw emailError;
        }
        
        const workspace = await WorkSpace.findOne({ _id: user?.currentWorkspace });
        await planUsagesSummer(email, planId, customer, subscription, created, workspace?._id);
      }
    }
  } catch (error) {
    console.error("Error handling early bird access:", error);
    rollbar.error("Error handling early bird access:", error);
    throw error;
  }
}


export async function createSummerUser(data, planName) {
  try {
    const { email, password, name = {}, ...rest } = data;
    const firstName = name.first || "Summer";
    const lastName = name.last || "Offer";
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
    try {
      await sendWelcomeEmail(email, password, data?.name?.first);
    } catch (emailError) {
      rollbar.error("CRITICAL: User created but welcome email failed", {
        userId: savedUser._id,
        email: email,
        error: emailError.message,
        stack: emailError.stack
      });
      throw emailError;
    }
    
    intercomService.createUser(newUser, planName);
    await intercomService.updateIntercomUsers(savedUser._id, false);

    return savedUser;
  } catch (error) {
    console.error("Error creating user:", error);
    rollbar.error("Error creating user:", error);
    throw error;
  }
}

export async function createUserPlanDataForStripeSummer(user, customerId, name, email, planId, workspace) {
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
    const userPlan = new WorkspacePlan({
      user: user,
      stripeCustomerId: stripeCustomerId,
      freeTrialExpiresAt: moment(user.createdAt).add(7, "days"),
      subscription: { sendingWarmup: null, leads: null },
      workspace: workspace
    });
    return await userPlan.save();
  } catch (error) {
    console.error("Error creating user plan:", error);
    rollbar.error("Error creating user plan:", error);
    throw error;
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
    await addWorkSpace({ name: 'My Organization' }, savedUser);
    try {
      await sendWelcomeEmail(email, password, data?.name?.first);
    } catch (emailError) {
      rollbar.error("CRITICAL: User created but welcome email failed", {
        userId: savedUser._id,
        email: email,
        error: emailError.message,
        stack: emailError.stack
      });
      throw emailError;
    }
    
    intercomService.createUser(newUser, planName)

    return savedUser;
  } catch (error) {
    console.error("Error creating user:", error);
    rollbar.error("Error creating user:", error);
    throw error;
  }
}


export async function planUsagesSummer(email, planId, customer, subscription, created, workspace) {
  try {
    const user = await User.findOne({ email: email });
    const plan = await Plan.findOne({ priceId: planId });
    const leadCount = plan.features.leadsCredits;
    const userPlan = await WorkspacePlan.findOne({
      workspace: workspace
    });

  if (userPlan) {
    const user = await User.findOne({ email: email });
   }
      const subscriptionCreate = {
        id: subscription,
        planId: planId,
        active: "true",
        resetDate: moment().add(30, "days").toDate(),
        planType: plan.billingPeriod,
        expiresAt: plan.billingPeriod === "yearly" ? moment().add(365, "days").toDate() : moment().add(30, "days").toDate(),
      };
      let isAppSumoUser = false;
      let isEarlyBirdAccessUser = false;
      let activeLeadsOnCreate = plan.features.activeLeads;
      let monthlyEmailsOnCreate = plan.features.monthlyEmails;
      let aiWriterCreditsOnCreate = plan.features.aiWriterCredits;
      let monthlyLeadsOnCreate = plan.features.monthlyLeads;
      if (user && user?.appSumoCode && !user?.isAppSumoRefund) {
        isAppSumoUser = true;
        const appsumoUsage = getPlanInfo(user?.assignedPlan);
        activeLeadsOnCreate = activeLeadsOnCreate + (appsumoUsage.activeLeads || 0);
        monthlyEmailsOnCreate = monthlyEmailsOnCreate + (appsumoUsage.EmailsPerMonth || 0);
        aiWriterCreditsOnCreate = aiWriterCreditsOnCreate + (appsumoUsage.AIContentPerMonth || 0);
        monthlyLeadsOnCreate = monthlyLeadsOnCreate + (appsumoUsage.leadsCreditsPerMonth || 0);
      }


      //Check for EarlyBird User 
      if (user && user?.isEarlyBirdAccessUser && !user?.isEarlyBirdDealRefund) {
        isEarlyBirdAccessUser = true;
        const earlyBirdUserUsage = getEarlyBirdPlanInfo(user?.EarlyBirdPlan);
        activeLeadsOnCreate = activeLeadsOnCreate + (earlyBirdUserUsage.activeLeads || 0);
        monthlyEmailsOnCreate = monthlyEmailsOnCreate + (earlyBirdUserUsage.EmailsPerMonth || 0);
        aiWriterCreditsOnCreate = aiWriterCreditsOnCreate + (earlyBirdUserUsage.AIContentPerMonth || 0);
        monthlyLeadsOnCreate = monthlyLeadsOnCreate + (earlyBirdUserUsage.leadsCreditsPerMonth || 0);
      }



    if (plan.category === BillingCategory.SendingWarmup) {
      userPlan.subscription.sendingWarmup = subscriptionCreate;
      const priceIds = [
        process.env.SENDING_WARMUP_MONTHLY_90_PERCENT_GROWTH_PRICE_ID,
        process.env.SENDING_WARMUP_MONTHLY_40_PERCENT_GROWTH_PRICE_ID,
        process.env.SENDING_WARMUP_MONTHLY_40_PERCENT_SKYROCKET_PRICE_ID,
        process.env.SENDING_WARMUP_MONTHLY_40_PERCENT_SCALE_PRICE_ID,
        process.env.SENDING_WARMUP_YEARLY_40_PERCENT_GROWTH_PRICE_ID,
        process.env.SENDING_WARMUP_YEARLY_40_PERCENT_SKYROCKET_PRICE_ID,
        process.env.SENDING_WARMUP_YEARLY_40_PERCENT_SCALE_PRICE_ID,
        process.env.SENDING_WARMUP_YEARLY_CUSTOM_GROWTH_PRICE_ID,

      ];
      const updateData = priceIds.includes(planId)
        ? {
          activeLeads: activeLeadsOnCreate,
          monthlyEmails: monthlyEmailsOnCreate,
          aiWriterCredits: aiWriterCreditsOnCreate,
          leadsCredits: leadCount,
        }
        : {
          activeLeads: activeLeadsOnCreate,
          monthlyEmails: monthlyEmailsOnCreate,
          aiWriterCredits: aiWriterCreditsOnCreate,

        };
      const updateUsage = await billingService.updateUserUsage(userPlan.workspace, {
        ...updateData,
      });

      if (!updateUsage) {
        const updateDataDetails = priceIds.includes(planId)
          ? {
            activeLeads: activeLeadsOnCreate,
            monthlyEmails: monthlyEmailsOnCreate,
            aiWriterCredits: aiWriterCreditsOnCreate,
            leadsCredits: leadCount,
            dailyLeadLimit: DefaultUsage.dailyLeadLimit,
            bounceCredit: DefaultUsage.bounceCredits
          }
          : {
            activeLeads: activeLeadsOnCreate,
            monthlyEmails: monthlyEmailsOnCreate,
            aiWriterCredits: aiWriterCreditsOnCreate,
            leadsCredits: isAppSumoUser || isEarlyBirdAccessUser ? monthlyLeadsOnCreate - plan.features.monthlyLeads : DefaultUsage.leadsCredits,
            dailyLeadLimit: DefaultUsage.dailyLeadLimit,
            bounceCredit: DefaultUsage.bounceCredits
          };
        await billingService.createUsageForPlan(userPlan.user, {
          ...updateDataDetails,
        }, userPlan?.workspace);
      }
    }

    if (plan.category === BillingCategory.Leads) {
      userPlan.subscription.leads = subscriptionCreate;
      const updateUsage = await billingService.updateUserUsage(userPlan.workspace, {
        leadsCredits: plan.features.monthlyLeads,
      });

      if (!updateUsage) {
        await billingService.createUsageForPlan(userPlan.user, {
          leadsCredits: monthlyLeadsOnCreate,
          activeLeads: isAppSumoUser || isEarlyBirdAccessUser ? activeLeadsOnCreate - plan.features.activeLeads : DefaultUsage.activeLeads,
          monthlyEmails: isAppSumoUser || isEarlyBirdAccessUser ? monthlyEmailsOnCreate - plan.features.monthlyEmails : DefaultUsage.monthlyEmails,
          aiWriterCredits: isAppSumoUser || isEarlyBirdAccessUser ? aiWriterCreditsOnCreate - plan.features.aiWriterCredits : DefaultUsage.aiWriterCredits,
        }, userPlan?.workspace);
      }
    }
    await userPlan.save();
    // Unhandled event type
  } catch (error) {
    console.error("Error creating user:", error);
    rollbar.error("Error creating user:", error);
  }
}

