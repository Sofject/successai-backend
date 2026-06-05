import mongoose from 'mongoose';
const { Schema, model } = mongoose;

const ZapierDeliveryLogSchema = new Schema({
  email: String,
  campaign_id: {
    type: mongoose.Types.ObjectId,
    ref: 'Campaign',
    default: null,
    require: true
  },
  campaign_activity_id: {
    type: mongoose.Types.ObjectId,
    ref: 'CampaignActivity',
    default: null,
    require: true
  },
  sent_at: { type: Date, default: Date.now },
  data: mongoose.Schema.Types.Mixed 
});


ZapierDeliveryLogSchema.index({ campaign_id: 1 });
ZapierDeliveryLogSchema.index({ campaign_activity_id: 1 });
ZapierDeliveryLogSchema.index({ email: 1 });
ZapierDeliveryLogSchema.index({ campaign_id: 1, campaign_activity_id: 1 });

const ZapierDeliveryLog = model('ZapierDeliveryLog', ZapierDeliveryLogSchema);

export default ZapierDeliveryLog;