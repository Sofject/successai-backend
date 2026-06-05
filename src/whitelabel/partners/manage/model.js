import mongoose, { Schema } from 'mongoose';

const PartnerOldCreditsSchema = new Schema({
  partnerId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    required: true,
  },
  activeLeads: {
    type: Number,
    default: 0,
  },
  monthlyEmails: {
    type: Number,
    default: 0,
  },
  aiWriterCredits: {
    type: Number,
    default: 0,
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
  leadsCredits: {
    type: Number,
    default: 0,
  },
  dailyLeadLimit: {
    type: Number,
    default: 0,
  },
  emailAccountsLimit: {
    type: Number,
    default: 0,
  },
  bounceCredit: {
    type: Number,
    default: 0,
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
  savedContacts:{
    type: Number,
    default: 0,
  },
  dealPipeline:{
    type: Number,
    default: 0,
  },
  dataEnrichmentCredits: {
    type: Number,
    default: 0,
  },
  buyerIntendDataTopiscs: {
    type: Number,
    default: 0,
  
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
});

const PartnerOldCredits = mongoose.model(
  'PartnerOldCredits',
  PartnerOldCreditsSchema,
  'partnerOldCredits'
);

export default PartnerOldCredits;