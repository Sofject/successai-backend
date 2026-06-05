import mongoose from 'mongoose';
import { SequencesType } from '../enum/campaign-sequences-type.enum.js';
const campaignEmailSchema = new mongoose.Schema(
  {
    unique_id: {
      type: String,
      unique: true,
    },
    idempotency_key: {
      type: String,
    },
    subject: {
      type: String,
    },
    sequence_type: {
      type: String,
      enum: Object.values(SequencesType),
    },
    body: {
      type: String,
      required: true,
    },
    // from: {
    //   type: mongoose.Schema.Types.ObjectId,
    //   ref: 'Account',
    //   required: true,
    // },
    from: {
      type: mongoose.Schema.Types.ObjectId,
      required: true,
    },
    fromType: {
      type: String,
    },
    campaign_id: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Campaign',
      required: true,
    },
    lead_id: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'LeadsCampaign',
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
    isDeleted: {
      type: Boolean,
      default: false
    },
    label: {
      type: mongoose.Schema.Types.ObjectId,
      default: () => new mongoose.Types.ObjectId("652669bc41eec309ccaf75f5"),
      ref: 'CampaignEmailLabel',
    },
    sequence_step: {
      type: Number,
    },
    email_clicked: {
      type: Boolean,
      default: false
    },
    email_opened: {
      type: Boolean,
      default: false
    },
    email_replied: {
      type: Boolean,
      default: false
    },
    automatic_reply: {
      type: Boolean,
      default: false
    },
    multichannel_replied: {
      type: Boolean,
      default: false
    },
    email_clicked_on: {
      type: Date,
    },
    email_opened_on: {
      type: Date,
    },
    email_replied_on: {
      type: Date,
    },
    email_bounced: {
      type: Boolean,
      default: false
    },
    email_unsub: {
      type: Boolean,
      default: false
    },
    email_unsub_on: {
      type: Date,
    },
    email_bounce_checked: {
      type: Boolean,
      default: false
    },
    is_reply: {
      type: Boolean,
      default: false
    },
    email_bounced_on: {
      type: Date,
    },
    sent_on: {
      type: Date,
    },
    message_id: {
      type: String
    },
    threadId: {
      type: String,
    },
    graphMessageId: {
      type: String,
    },
    replies: [{
      type: mongoose.Schema.Types.ObjectId,
      ref: 'CampaignReply',
      required: true,
    }],
    portal_email_opened: {
      type: Boolean,
      default: false,
    },
    hubspotObjectId: {
      type: String,
      default: null,
    },
    valuePerDeal: {
      type: Number,
    },
    is_skipped: { 
      type: Boolean, 
      default: false 
    }
  },
  { timestamps: true }
);
campaignEmailSchema.index({ unique_id: 1 })
campaignEmailSchema.index({ idempotency_key: 1 }, { unique: true, sparse: true })
campaignEmailSchema.index({ message_id: 1 })
campaignEmailSchema.index({ from: 1 })
campaignEmailSchema.index({ hubspotObjectId: 1 })
campaignEmailSchema.index({ campaign_id: 1 })
campaignEmailSchema.index({ lead_id: 1 })
campaignEmailSchema.index({ createdAt: -1 })
campaignEmailSchema.index({ from: 1, campaign_id: 1, sent_on: -1 });
campaignEmailSchema.index({ isDeleted: 1, createdAt: -1 });
campaignEmailSchema.index({ email_opened: 1, email_clicked: 1, email_replied: 1, email_bounced: 1, email_unsub: 1 });
campaignEmailSchema.index({ label: 1, sent_on: -1 });
campaignEmailSchema.index({ campaign_id: 1, lead_id: 1 });
campaignEmailSchema.index({ campaign_id: 1, lead_id: 1, sequence_id: 1, sequence_step: 1, sent_on: -1 });
campaignEmailSchema.index({ campaign_id: 1, createdAt: -1 });
campaignEmailSchema.index({ from: 1, createdAt: -1 });
campaignEmailSchema.index({ campaign_id: 1, lead_id: 1, fromType: 1, createdAt: -1 });
campaignEmailSchema.index({ sent_on: -1, createdAt: -1 });

const CampaignEmail = mongoose.model(
  'CampaignEmail',
  campaignEmailSchema,
  'campaign_emails'
);

export default CampaignEmail;
