import { Schema, model } from "mongoose";
import mongoosePaginate from "mongoose-paginate-v2";

const logSchema = new Schema({
  campaignId: {
    type: Schema.Types.ObjectId, 
    ref: 'Campaign', 
    required: true
  },
  logMessage: {
    type: String,
    required: true
  }
}, {
  timestamps: true 
});

logSchema.plugin(mongoosePaginate);

const CampaignLog = model('CampaignLog', logSchema, 'campaign_logs');
export default CampaignLog;