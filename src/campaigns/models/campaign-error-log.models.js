import mongoose from 'mongoose';

const CampaignErrorLogSchema = new mongoose.Schema({
  campaignId: { 
    type: mongoose.Schema.Types.ObjectId, 
    ref: "Campaign", required: true 
  },
  leadId: { 
    type: mongoose.Schema.Types.ObjectId, 
    ref: "Lead", required: false 
  },
  leadData: {
    type: mongoose.Schema.Types.Mixed,
  },
  sequenceType: { 
    type: String, 
    required: false 
  },
  to: { 
    type: String 
  },
  fromEmail: { 
    type: String 
  },
  errorType: { 
    type: String, 
    required: true 
  },
  errorMessage: { 
    type: String 
  },
  errorStack: { 
    type: mongoose.Schema.Types.Mixed 
  },
  statusCode: { 
    type: Number 
  },
},
  {
    timestamps: true,
  })

CampaignErrorLogSchema.index({ fromEmail: 1, createdAt: -1 });
CampaignErrorLogSchema.index({ createdAt: -1 });

const CampaignErrorLog = mongoose.model('Campaign_ErrorLog', CampaignErrorLogSchema);

export default CampaignErrorLog;
