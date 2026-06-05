import mongoose from 'mongoose';

const { Schema, model } = mongoose;

const integrationsSchema = new Schema({
  userEmail: {
    type: String,
    required: true,
  },
  integrations: {
    type: Object,
    default: {},
  },
  access_token: {
    type: String,
    required: true,
  },
  expires_at: {
    type: Date,
    required: true,
  },
  refresh_token: {
    type: String,
    required: true,
  },
  account_server: {
    type: String,
    required: false,
  },
  location: {
    type: String,
    required: false,
  },
  isAuto: {
    type: Boolean,
    default: false,
  },
  type: {
    type: String,
    required: true,
  },
  createdAt: {
    type: Date,
    default: Date.now,
  },
  lastAutoExecution: {
    type: Date,
    default: null,
  },
  customFieldsCreated: {
    type: Boolean,
    default: false,
  },
  defaultHubspotContactsOwner: {
    type: String,
    default: null
  },
  hubspotOwnerAssignment: {
    type: String,
    enum: ['SEPARATE', 'DEFAULT'],
    default: "DEFAULT"
  },
  hubspotUserId: {
    type: Number,
    default: null
  },
  zapierApiKey: {
    type: String,
    default: null
  },
  zapierVerifiedFlag: {
    type: String,
    enum: ["Y", "N"],
    default: "N",
  }
});

integrationsSchema.index({ userEmail: 1 });
integrationsSchema.index({ userEmail: 1, zapierApiKey: 1 });
integrationsSchema.index({ zapierVerifiedFlag: 1 });

// Compound index for: Integrations.findOne({ userEmail: x, type: 'hubspot' })
// Used in: authorizeUser, getUserDetailsByHubspotUserId
integrationsSchema.index({ userEmail: 1, type: 1 });

// Compound index for: Integrations.findOne({ hubspotUserId: x, type: 'hubspot' })
// Used in: getUserDetailsByHubspotUserId
integrationsSchema.index({ hubspotUserId: 1, type: 1 });

// Single field index for type-based queries
integrationsSchema.index({ type: 1 });

// Index for createdAt if you need to sort/filter by date
integrationsSchema.index({ createdAt: -1 });

const Integrations = model('Integrations', integrationsSchema);

export default Integrations;