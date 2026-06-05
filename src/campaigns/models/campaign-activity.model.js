import mongoose from 'mongoose';
import CampaignActivityType from '../enum/campaign-activity-type.enum.js';

const campaignActivitySchema = new mongoose.Schema(
    {
        campaign_id: {
            type: mongoose.Schema.Types.ObjectId,
            ref: 'Campaign',
            required: true,
        },
        sequence_id: {
            type: mongoose.Schema.Types.ObjectId,
            ref: 'CampaignSequence',
            required: true,
        },
        variant_id: {
            type: mongoose.Schema.Types.ObjectId,
            ref: 'SequenceVariant',
            required: true,
        },
        lead_id: {
            type: mongoose.Schema.Types.ObjectId,
            ref: 'LeadsCampaign',
            required: true,
        },
        type: {
            type: String,
            enum: Object.values(CampaignActivityType),
            required: true,
        },
        account_id: {
            type: mongoose.Schema.Types.ObjectId,
            // ref: 'Account',
            // required: true,
        },
        bounceReason: {
            type: String,
            required: false
        },
        account_type: {
            type: String,
        },
        sequence_step: {
            type: Number,
        },
        campaign_email_id: {
            type: mongoose.Schema.Types.ObjectId,
            ref: 'CampaignEmail',
            required: true,
        },
        is_skipped: {
            type: Boolean,
            default: false
        }
    },
    { timestamps: true }
);

campaignActivitySchema.index({campaign_id: 1});
campaignActivitySchema.index({sequence_id: 1});
campaignActivitySchema.index({lead_id: 1});
campaignActivitySchema.index({type: 1});
campaignActivitySchema.index({account_id: 1});
campaignActivitySchema.index({sequence_step: 1});
campaignActivitySchema.index({campaign_email_id: 1});
campaignActivitySchema.index({ campaign_email_id: 1, type: 1 }, { unique: true });
campaignActivitySchema.index({ createdAt: -1 })
campaignActivitySchema.index({ campaign_id: 1, sequence_id: 1 });
campaignActivitySchema.index({ lead_id: 1, type: 1 });
campaignActivitySchema.index({ account_id: 1, createdAt: -1 });
campaignActivitySchema.index({ campaign_email_id: 1, createdAt: -1 });


const CampaignActivity = mongoose.model(
    'CampaignActivity',
    campaignActivitySchema,
    'campaign_activity'
);

export default CampaignActivity;
