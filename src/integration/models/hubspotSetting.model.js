import mongoose from 'mongoose';

const { Schema, model } = mongoose;

const mappingFieldSchema = new Schema({
  sourceField: {
    type: String,
    required: false
  },
  targetField: {
    type: String,
    required: false
  },
  defaultField: {
    type: Boolean,
    default: false
  },
}, { _id: false });

const HubspotSettingsSchema = new Schema({
  userId: {
    type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
  },
  dealTriggerPoint: {
    type: String,
    required: true,
  },
  dealStageWithPipeline: {
    type: String,
    required: true,
  },
  activityStatus: {
    type: Boolean,
    default: false
  },
  mappings: [mappingFieldSchema],
  createdAt: {
    type: Date,
    default: Date.now,
  },
  updatedAt: {
    type: Date,
    default: Date.now,
  }
});

// Unique index on userId - each user has only one settings document
// Used in: getHubspotSettings, saveHubspotSettings
// Making it unique ensures fast lookups and prevents duplicate settings
HubspotSettingsSchema.index({ userId: 1 }, { unique: true });

// Index for createdAt if you need to sort/filter by date
HubspotSettingsSchema.index({ createdAt: -1 });

const HubspotSettings = model('HubspotSettings', HubspotSettingsSchema);

export default HubspotSettings;