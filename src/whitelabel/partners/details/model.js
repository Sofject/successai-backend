import mongoose, { Schema } from 'mongoose';

const PartnerDetailsSchema = new Schema({
  createdBy: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    required: true,
    unique: true,
  },
  theme: {
    companyName: { type: String },
    companyAddress: { type: String },
    companyWebsite: { type: String },
    supportEmail: { type: String },
    colors: {
      light: { type: String},
      main: { type: String},
      dark: { type: String},
      contrastText: { type: String },
      primaryText: { type: String },
    },
    logo: { type: String },
    logoDark: { type: String, default: null },
    scriptContent: { type: String },
    favicon: { type: String, default: null },
  },
  customDomain: {
    name: { type: String, default: null },
    expiredDomains: {
      type: [String],
      default: [],
    },
  },
  seo: {
    title: { type: String, default: null },
    description: { type: String }
  },
  emailTemplate: { 
    subject: { type: String },
    body: { type: String }
  },
  configs: {
    calendlyURL: { type: String, default: null },
    documentationURL: { type: String, default: null },
    aiSuperSearchEnabled: { type: Boolean, default: false },
  },
  dfy: {
    secretKey: { type : String },
    apiKey: { type: String }
  }

});

PartnerDetailsSchema.index({ createdBy: 1 })
PartnerDetailsSchema.index({ 'customDomain.name': 1 });
PartnerDetailsSchema.index({ 'customDomain.expiredDomains': 1 });

const PartnerDetails = mongoose.model(
  'PartnerDetails',
  PartnerDetailsSchema,
  'partnerDetails'
);

export default PartnerDetails;