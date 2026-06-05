import mongoose from 'mongoose';

const { Schema, model } = mongoose;

const integrationApiKey = new Schema({
  apiKey: {
    type: String,
    required: true
  },
  createdAt: {
    type: Date,
    default: Date.now,
    required: true
  },
  workspace: {
    type: mongoose.Schema.Types.ObjectId,
    ref: "WorkSpace",
    required: true,
  },
});

integrationApiKey.index({ workspace: 1 });

const IntegrationApiKey = model('IntegrationApiKey', integrationApiKey);

export default IntegrationApiKey;
