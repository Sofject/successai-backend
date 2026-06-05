import mongoose from 'mongoose';

const eventSchema = new mongoose.Schema({
  webhookUrl: {
    type: String,
    required: true,
  },
  eventType: {
    type: String,
    required: true,
  },
  campaignId: {
    type: String,
    required: true,
  },
  campaignName: {
    type: String,
    required: true,
  },
  createdBy: {
    type: mongoose.Schema.Types.ObjectId,
    ref: "User",
    required: true,
  },
  workspaceId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: "WorkSpace",
    required: true,
  },
}, 
{ timestamps: true });

eventSchema.index({ campaignId: 1 });

const Event = mongoose.model('Event', eventSchema);

export default Event;