import mongoose from 'mongoose';

const { Schema, model } = mongoose;

const emailHubspotDataSchema = new Schema({
  userEmail: {
    type: String,
    required: [true, "User email is required"], 
    match: [/^\S+@\S+\.\S+$/, "Invalid email format"],
  },
  emailModelId: {
    type: Object,
    default: {},
    validate: {
      validator: (value) => typeof value === 'object' && !Array.isArray(value),
      message: "emailModelId must be an object",
    },
  },
  hubSpotEmailId: {
    type: String,
    required: [true, "HubSpot email ID is required"],
    minlength: [5, "HubSpot email ID must be at least 5 characters"], 
  },
});

// Compound index for: EmailHubspotData.find({ userEmail: x, emailModelId: y })
// Used in: getHubspotIdByEmailModelId
emailHubspotDataSchema.index({ userEmail: 1, emailModelId: 1 });

// Single field index for userEmail lookups
emailHubspotDataSchema.index({ userEmail: 1 });

// Index for hubSpotEmailId if you query by it
emailHubspotDataSchema.index({ hubSpotEmailId: 1 });

const EmailHubspotData = model('EmailHubspotData', emailHubspotDataSchema);

export default EmailHubspotData;