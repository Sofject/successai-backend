import mongoose from 'mongoose';

const alertDetectionStateSchema = new mongoose.Schema(
  {
    campaignId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Campaign',
      required: true
    },
    alertType: {
      type: String,
      required: true,
      enum: [
        'campaign_stuck',
        'all_accounts_disconnected',
        'campaign_accounts_degraded',
        'daily_limit_exhausted',
        'no_leads_remaining',
        'high_error_rate',
        'schedule_misconfiguration',
        'shard_imbalance',
        'account_connection_failed',
        'warmup_health_critical'
      ]
    },
    lastTriggeredAt: {
      type: Date,
      required: true,
      default: Date.now
    },
    triggerCount: {
      type: Number,
      default: 1
    },
    // Track last state to detect when issue is resolved
    lastCheckState: {
      type: mongoose.Schema.Types.Mixed,
      default: {}
    }
  },
  {
    timestamps: true
  }
);

// Unique constraint to prevent duplicate tracking
alertDetectionStateSchema.index({ campaignId: 1, alertType: 1 }, { unique: true });
alertDetectionStateSchema.index({ lastTriggeredAt: -1 });

const AlertDetectionState = mongoose.model(
  'AlertDetectionState',
  alertDetectionStateSchema,
  'alert_detection_states'
);

export default AlertDetectionState;
