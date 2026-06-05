import mongoose from 'mongoose';
import mongoosePaginate from 'mongoose-paginate-v2';

const adminAlertSchema = new mongoose.Schema(
  {
    campaignId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Campaign',
      index: true
    },
    workspaceId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'WorkSpace',
      required: true,
      index: true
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
      ],
      index: true
    },
    severity: {
      type: String,
      required: true,
      enum: ['low', 'medium', 'high', 'critical'],
      default: 'medium',
      index: true
    },
    message: {
      type: String,
      required: true
    },
    details: {
      type: mongoose.Schema.Types.Mixed,
      default: {}
    },
    status: {
      type: String,
      required: true,
      enum: ['active', 'acknowledged', 'resolved', 'auto_resolved'],
      default: 'active',
      index: true
    },
    acknowledgedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Admin'
    },
    acknowledgedAt: {
      type: Date
    },
    resolvedAt: {
      type: Date
    },
    // Deduplication fields
    firstOccurredAt: {
      type: Date,
      default: Date.now
    },
    lastOccurredAt: {
      type: Date,
      default: Date.now
    },
    occurrenceCount: {
      type: Number,
      default: 1
    }
  },
  {
    timestamps: true
  }
);

// Compound indexes for efficient queries
adminAlertSchema.index({ campaignId: 1, status: 1 });
adminAlertSchema.index({ workspaceId: 1, status: 1 });
adminAlertSchema.index({ status: 1, severity: 1 });
adminAlertSchema.index({ alertType: 1, createdAt: -1 });
adminAlertSchema.index({ status: 1, createdAt: -1 });
adminAlertSchema.index({ campaignId: 1, alertType: 1, status: 1 }); // Deduplication

// Lean query optimization
adminAlertSchema.index({ createdAt: -1 });

adminAlertSchema.plugin(mongoosePaginate);

const AdminAlert = mongoose.model('AdminAlert', adminAlertSchema, 'admin_alerts');

export default AdminAlert;
