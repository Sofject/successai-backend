import mongoose from 'mongoose';

const { Schema, model } = mongoose;

const dealpipelineDealStageSchema = new Schema(
  {
    workspaceId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Workspace',
      required: true
    },
    title: {
      type: String,
      required: true,
      trim: true
    },
    valuePerDeal: {
      type: Number,
      default: 0
    },
    order: {
      type: Number,
      default: 0
    },
    isArchived: {
      type: Boolean,
      default: false
    },
    type: {
        type: String,
        enum: ['default', 'custom'],
        default: 'custom'
    },
    createdBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User'
    },
    updatedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User'
    }
  },
  {
    timestamps: true
  }
);

dealpipelineDealStageSchema.index({ workspaceId: 1 });

const DealpipelineStage = model('DealpipelineStage', dealpipelineDealStageSchema);

export default DealpipelineStage;
