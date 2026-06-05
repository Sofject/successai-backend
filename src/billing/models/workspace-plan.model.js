import mongoose from 'mongoose';

const Subscription = new mongoose.Schema({
  _id: false,
  id: {
    type: String,
    required: true,
  },
  planId: {
    type: String,
    required: true,
  },
  active: {
    type: Boolean,
    required: true,
  },
  expiresAt: {
    type: Date,
    required: true,
  },
  resetDate: {
    type: Date,
  },
  planType: {
    type: String,
  },
  isLocked: {
    type: Boolean,
    default: false,
  },
  lockReason: {
    type: String,
    default: null,
  },
});

const apiRateLimit = new mongoose.Schema({
  perMin: {
    type: Number,
    default: 0,
  },
  perHour: {
    type: Number,
    default: 0,
  },
  perDay: {
    type: Number,
    default: 0,
  },
});

const planUsageSchema = new mongoose.Schema({
  activeLeads: {
    type: Number,
    default: 0,
  },
  activeLeadsRecurring: {
    type: Boolean,
    default: false,
  },
  monthlyEmails: {
    type: Number,
    default: 0,
  },
  monthlyEmailsRecurring: {
    type: Boolean,
    default: false,
  },
  aiWriterCredits: {
    type: Number,
    default: 0,
  },
  aiWriterCreditsRecurring: {
    type: Boolean,
    default: false,
  },
  additionalaiWriterCredits: {
    type: Number,
    default: 0,
  },
  additionalMonthlyEmails: {
    type: Number,
    default: 0,
  },
  linkedinCredits: {
    type: Number,
    default: 0,
  },
  linkedinCreditsRecurring: {
    type: Boolean,
    default: false,
  },
  leadsCredits: {
    type: Number,
    default: 0,
  },
  leadsCreditsRecurring: {
    type: Boolean,
    default: false,
  },
  dailyLeadLimit: {
    type: Number,
    default: 0,
  },
  dailyLeadLimitRecurring: {
    type: Boolean,
    default: false,
  },
  emailAccountsLimit: {
    type: Number,
    default: 0,
  },
  emailAccountsLimitRecurring: {
    type: Boolean,
    default: false,
  },
  bounceCredit: {
    type: Number,
    default: 0,
  },
  bounceCreditRecurring: {
    type: Boolean,
    default: false,
  },
  buyerIntendData: {
    type: Boolean,
    default: false,
  },
  advancedApis: {
    type: Boolean,
    default: false,
  },
  multiChannelLinkedinOutreach: {
    type: Boolean,
    default: false,
  },
  savedContacts: {
    type: Number,
    default: 0,
  },
  savedContactsRecurring:{
    type: Boolean,
    default: false,
  },
  dealPipeline:{
    type: Number,
    default: 0,
  },
  dealPipelineRecurring:{
    type: Boolean,
    default: false,
  },
  dataEnrichmentCredits: {
    type: Number,
    default: 0,
  },
  dataEnrichmentCreditsRecurring: {
    type: Boolean,
    default: false,
  },
  buyerIntendDataTopiscs: {
    type: Number,
    default: 0,
  },
  buyerIntendDataTopiscsRecurring: {
    type: Boolean,
    default: false,
  },
  advancedFilters: {
    type: Boolean,
    default: false,
  },
  abTesting: {
    type: Boolean,
    default: false,
  },
  aiFilters: {
    type: Boolean,
    default: false,
  },
  mailboxConnection: {
    type: Boolean,
    default: false,
  },
  customDomainTracking: {
    type: Boolean,
    default: false,
  },
  globalBlocklist: {
    type: Boolean,
    default: false,
  },
  emailWarmup: {
    type: Boolean,
    default: false,
  },
  unibox: {
    type: Boolean,
    default: false,
  },
  aiAutoReplies: {
    type: Boolean,
    default: false,
  },
  zapierIntegration: {
    type: Boolean,
    default: false,
  },
  hubspotIntegration: {
    type: Boolean,
    default: false,
  },
  salesforceIntegration: {
    type: Boolean,
    default: false,
  },
  pipedriveIntegration: {
    type: Boolean,
    default: false,
  },
  webhookIntegration: {
    type: Boolean,
    default: false,
  },
  advancedFilters: {
    type: Boolean,
    default: false,
  },
  abTesting: {
    type: Boolean,
    default: false,
  },
  aiFilters: {
    type: Boolean,
    default: false,
  },
  mailboxConnection: {
    type: Boolean,
    default: false,
  },
  customDomainTracking: {
    type: Boolean,
    default: false,
  },
  globalBlocklist: {
    type: Boolean,
    default: false,
  },
  emailWarmup: {
    type: Boolean,
    default: false,
  },
  unibox: {
    type: Boolean,
    default: false,
  },
  aiAutoReplies: {
    type: Boolean,
    default: false,
  },
  zapierIntegration: {
    type: Boolean,
    default: false,
  },
  hubspotIntegration: {
    type: Boolean,
    default: false,
  },
  salesforceIntegration: {
    type: Boolean,
    default: false,
  },
  pipedriveIntegration: {
    type: Boolean,
    default: false,
  },
  webhookIntegration: {
    type: Boolean,
    default: false,
  },
  enableAllIntegration: {
    type: Boolean,
    default: false,
  },
  listRecordLimits: {
    type: Number,
    default: 0,
  },
}, { _id: false });

const Addons = new mongoose.Schema({
  planId: {
    type: String,
    required: true,
  },
  name: {
    type: String,
  },
  quantity: {
    type: Number,
    default: 1,
  },
  expiresAt: {
    type: Date,
  },
  resetDate: {
    type: Date,
  },
  planType: {
    type: String,
  },
  subscriptionId: {
    type: String,
  },
  active: {
    type: Boolean,
    default: true, 
  },
  isLocked: {
    type: Boolean,
    default: false,
  },
  lockReason: {
    type: String,
    default: null,
  },
  lockedCreditDeduction: {
    type: Number,
    default: 0,
  },
  addonTxnId: {
    type: String,
    default: null,
  },
});

const PaymentMethodUpgradeAttempt = new mongoose.Schema(
  {
    subscriptionId: {
      type: String,
      required: true,
    },
    planTypes: {
      type: [String],
      default: [],
    },
    selectedPaymentMethodId: {
      type: String,
      default: null,
    },
    previousDefaultPaymentMethodId: {
      type: String,
      default: null,
    },
    status: {
      type: String,
      enum: ["pending", "resolved", "rolled_back"],
      default: "pending",
    },
    reason: {
      type: String,
      default: null,
    },
    createdAt: {
      type: Date,
      default: Date.now,
    },
    resolvedAt: {
      type: Date,
      default: null,
    },
  },
  { _id: false }
);

const workspacePlanSchema = new mongoose.Schema({
  user: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
  },
  stripeCustomerId: {
    type: String,
    required: true,
  },
  availTrialPlan: {
    type: Boolean,
    default: false,
  },
  freeTrialExpiresAt: {
    type: Date,
    default: null,
  },
  resetPlanDate: {
    type: Date,
    default: null,
  },
  subscription: {
    sendingWarmup: Subscription,
    leads: Subscription,
  },
  workspace: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'WorkSpace',
    required: true,
    unique: true,
  },
  subscriptionExtension: {
    type: Boolean,
    default: false,
  },
  lifetimeSubscriptionExtension: {
    type: Boolean,
    default: false,
  },
  apiRateLimit: {
    limits: apiRateLimit,
  },
  planUsage: planUsageSchema,
  customPlanId: {
    type: String,
    default: null,
  },
  partnerPlanId: {
    type: String,
    default: null,
  },
  remainingSubPartners: {
    type: Number,
    default: 0,
    require: true
  },
  addons: [Addons],
  paymentMethodUpgradeAttempts: {
    type: [PaymentMethodUpgradeAttempt],
    default: [],
  },
  EarlyBidDetails: {
    stripeId: {
      type: String,
    },
    paymentIntentId: {
      type: String,
      default: null, // Make optional
    },
    primaryEmail: {
      type: String,
      default: null, // Make optional
    },
    planId: {
      type: String,
      default: null, // Make optional
    },
    createdAt: {
      type: Date,
      default: Date.now,
    },
    updatedAt: {
      type: Date,
      default: Date.now,
    },
    planRenewAt: {
      type: Date,
      default: Date.now,
    }
  }
}, { timestamps: true });

workspacePlanSchema.index({ stripeCustomerId: 1 });

const WorkspacePlan = mongoose.model('WorkspacePlan', workspacePlanSchema, 'workspace_plans');

export default WorkspacePlan;
