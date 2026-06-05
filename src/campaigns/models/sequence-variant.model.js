import mongoose from 'mongoose';
import { SequencesType } from '../enum/campaign-sequences-type.enum.js';

const sequenceVariantSchema = new mongoose.Schema(
  {
    name: {
      type: String,
    },
    type: {
      type: String,
      enum: Object.values(SequencesType),
    },
    subject: {
      type: String,
    },
    body: {
      type: String,
      required: true,
    },
    isActive: {
      type: Boolean,
      default: true,
    },
    sequenceId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'CampaignSequence',
      required: true,
    },
    accountId: {
      type: String,
    },
    lastTimeUsed: {
      type: Date,
    },
    sendMessageImmediately: {
      type: Boolean,
      default: false,
    },
    contentVersion: {
      type: Number,
      default: 1,
      min: 1,
    },
  },
  { timestamps: true }
);
sequenceVariantSchema.index({ sequenceId: 1 })
sequenceVariantSchema.index({ _id: 1, contentVersion: 1 })

const SequenceVariant = mongoose.model(
  'SequenceVariant',
  sequenceVariantSchema,
  'sequence_variants'
);

export default SequenceVariant;
