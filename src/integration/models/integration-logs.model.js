import mongoose from 'mongoose';
import mongoosePaginate from "mongoose-paginate-v2";

const { Schema, model } = mongoose;

const integrationslogsSchema = new Schema({
  from: {
    type: String,
    required: true
  },
  to: {
    type: String,
    required: true
  },
  timestamp: {
    type: Date,
    default: Date.now,
    required: true
  },
  eventType: {
    type: String,
  },
  campaignId: {
    type: String,
    required: true,
  },
  createdBy: {
    type: mongoose.Schema.Types.ObjectId,
    ref: "User",
    required: false,
    default: null
  },
  workspaceId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: "WorkSpace",
    required: false,
    default: null
  },
});

integrationslogsSchema.index({ createdBy: 1 });
integrationslogsSchema.index({ workspaceId: 1 });
integrationslogsSchema.plugin(mongoosePaginate);

const IntegrationsLogs = model('IntegrationsLog', integrationslogsSchema);

export default IntegrationsLogs;
