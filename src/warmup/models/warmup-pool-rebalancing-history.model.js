import mongoose from 'mongoose';

const warmupPoolRebalancingHistorySchema = new mongoose.Schema({
  providerType: {
    type: String,
    enum: ['oauth', 'smtp'],
    required: true,
  },
  triggerType: {
    type: String,
    enum: ['manual', 'automatic', 'scheduled'],
    required: true,
    default: 'manual',
  },
  triggeredBy: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
  },
  status: {
    type: String,
    enum: ['initiated', 'in_progress', 'completed', 'failed', 'dry_run'],
    required: true,
    default: 'initiated',
  },
  dryRun: {
    type: Boolean,
    default: false,
  },
  preRebalanceState: {
    poolCount: Number,
    totalAccounts: Number,
    maxRatio: Number,
    balanced: Boolean,
    distribution: [{
      filterTag: String,
      count: Number,
    }],
  },
  postRebalanceState: {
    poolCount: Number,
    totalAccounts: Number,
    maxRatio: Number,
    balanced: Boolean,
    distribution: [{
      filterTag: String,
      count: Number,
    }],
  },
  changes: [{
    from: String,
    to: String,
    accountIds: [mongoose.Schema.Types.ObjectId],
    count: Number,
  }],
  accountsMoved: {
    type: Number,
    default: 0,
  },
  executionTimeMs: {
    type: Number,
  },
  error: {
    message: String,
    stack: String,
  },
  notes: {
    type: String,
  },
}, {
  timestamps: true,
});

// Indexes for efficient querying
warmupPoolRebalancingHistorySchema.index({ providerType: 1, createdAt: -1 });
warmupPoolRebalancingHistorySchema.index({ status: 1, createdAt: -1 });
warmupPoolRebalancingHistorySchema.index({ triggerType: 1, createdAt: -1 });
warmupPoolRebalancingHistorySchema.index({ triggeredBy: 1, createdAt: -1 });

const WarmupPoolRebalancingHistory = mongoose.model(
  'WarmupPoolRebalancingHistory',
  warmupPoolRebalancingHistorySchema,
  'warmup_pool_rebalancing_history'
);

export default WarmupPoolRebalancingHistory;
