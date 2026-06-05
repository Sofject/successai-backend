import mongoose from 'mongoose';

const { Schema, model } = mongoose;

const dealPipelineSchema = new Schema(
  {
    title: {
      type: String,
      required: true,
      trim: true,
    },
    workspaceId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Workspace',
      required: true,
    },
    description: {
      type: String,
      default: '',
    },
    totalValue: {
      type: Number,
      default: 0,
    },
    labels: [
      {
        type: mongoose.Schema.Types.ObjectId,
        ref: 'CampaignEmailLabel',
      },
    ],
    isActive: {
      type: Boolean,
      default: true,
    },
    stages: [
      {
        labelId: { type: mongoose.Schema.Types.ObjectId, },
        valuePerDeal: { type: Number },
        title: { type: String }, 
        order: { type: Number },
        type: {
          type: String,
          enum: ['default', 'custom'],
          default: 'custom',
        },
      }
    ],
    type: {
      type: String,
      enum: ['default', 'custom'],
      default: 'custom',
    },
    createdBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
    },
    updatedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
    },
  },
  {
    timestamps: true, // Adds createdAt and updatedAt fields automatically
  }
);

// Indexes for efficient querying
dealPipelineSchema.index({ workspaceId: 1, isActive: 1 });

// Define the Model
const DealPipeline = model('DealPipeline', dealPipelineSchema);

export default DealPipeline;
