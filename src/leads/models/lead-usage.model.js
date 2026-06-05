import mongoose from 'mongoose';

const leadUsage = new mongoose.Schema(
  {
    amount: {
      type: String,
      required: true,
    },
    user: {
      type: mongoose.Schema.Types.Mixed,
      required: true,
    },
    workspaceId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'WorkSpace',
      required: true,
    },
    type: {
      type: String,
      enum: ['Credit used', 'Validation Credit used'],
      required: true,
    }
  },
  {
    timestamps: true,
  }
);

leadUsage.index({user: 1});
leadUsage.index({ createdAt: -1 });
leadUsage.index({ user: 1, createdAt: -1 });

const LeadsUsage = mongoose.model(
  'LeadsUsage',
  leadUsage,
  'leads_usage'
);

export default LeadsUsage;
