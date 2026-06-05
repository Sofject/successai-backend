import mongoose from 'mongoose';

const customPlanSchema = new mongoose.Schema(
  {
    createdBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
    },
    planName: {
      type: String,
      required: true,
    },
    activeLeads: {
      type: Number,
      required: true,
    },
    monthlyEmails: {
      type: Number,
      required: true,
    },
    aiWriterCredits: {
      type: Number,
      required: true,
    },
    leadsCredits: {
      type: Number,
      required: true,
    },
    linkedinCredits: {
      type: Number,
      required: true,
    },
    dailyLeadLimit: {
      type: Number,
      required: true,
    },
    emailAccountsLimit: {
      type: Number,
      required: true,
    },
    bounceCredit: {
      type: Number,
      required: true,
    },
    savedContacts: {
      type: Number,
      default: 0,
    },
    dealPipeline: {
      type: Number,
      required: true,
    },
    dataEnrichmentCredits: {
      type: Number,
      default: 0,
    },
    buyerIntendDataTopiscs: {
      type: Number,
      required: true,
    },
    dfyDomains: {
      type: Number,
      default: 0,
    },
    dfyBrandedEmails: {
      type: Number,
      default: 0,
    },
    buyerIntendData: {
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
    multiChannelLinkedinOutreach: {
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
    advancedApis: {
      type: Boolean,
      default: false,
    },
  },
  { timestamps: true }
);

customPlanSchema.index({ createdBy: 1 })
customPlanSchema.index(
  { createdBy: 1, planName: 1 },
  { collation: { locale: 'en', strength: 2 } }
);

const CustomPlan = mongoose.model('CustomPlan', customPlanSchema, 'custom_plan');

export default CustomPlan;
