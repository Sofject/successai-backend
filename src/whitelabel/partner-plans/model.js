import mongoose from 'mongoose';

const partnerPlan = new mongoose.Schema({
  createdBy: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Admin',
    required: true
  },
  planName: {
    type: String,
    required: true
  },
  activeLeads: {
    type: Number,
    default: 0
  },
  monthlyEmails: {
    type: Number,
    default: 0
  },
  aiWriterCredits: {
    type: Number,
    default: 0
  },
  leadsCredits: {
    type: Number,
    default: 0
  },
  linkedinCredits: {
    type: Number,
    default: 0
  },
  dailyLeadLimit: {
    type: Number,
    default: 0
  },
  emailAccountsLimit: {
    type: Number,
    default: 0
  },
  bounceCredit: {
    type: Number,
    default: 0
  },
  dealPipeline: {
    type: Number,
    default: 0
  },
  dataEnrichmentCredits: {
    type: Number,
    default: 0
  },
  buyerIntendDataTopiscs: {
    type: Number,
    default: 0
  },
  savedContacts:{
    type: Number,
    default: 0,
  },
  yearlyPrice: {
    type: mongoose.Schema.Types.Decimal128,
    required: true
  }
}, {
  timestamps: true // Automatically adds createdAt and updatedAt fields
});

const PartnerPlans = mongoose.model('partner_plans', partnerPlan);

export default PartnerPlans;