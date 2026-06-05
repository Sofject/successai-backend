import mongoose from 'mongoose';

const campaignSequenceSchema = new mongoose.Schema(
  {
    step: {
      type: Number,
      required: true,
    },
    subject: {
      type: String,
    },
    body: {
      type: String,
    },
    waitDays: {
      type: Number,
      required: true,
      default: 1,
    },
    accountId: {
      type: String,
    },
    campaign: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Campaign',
      required: true,
    },
    createdBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
    },
  },
  { timestamps: true }
);

campaignSequenceSchema.virtual("variants", {
  ref: "SequenceVariant",
  localField: "_id",
  foreignField: "sequenceId", 
});

campaignSequenceSchema.set("toObject", { virtuals: true });
campaignSequenceSchema.set("toJSON", { virtuals: true });

campaignSequenceSchema.index({createdBy: 1})
campaignSequenceSchema.index({campaign: 1})
campaignSequenceSchema.index({ campaign: 1, step: 1 });
campaignSequenceSchema.index({ createdBy: 1, campaign: 1 });

const CampaignSequence = mongoose.model(
  'CampaignSequence',
  campaignSequenceSchema,
  'campaign_sequences'
);

export default CampaignSequence;
