import mongoose from 'mongoose';

/**
 * Track ALL open attempts (real and filtered) for analysis
 * This allows us to:
 * 1. Detect patterns in automated opens
 * 2. Improve filtering algorithms
 * 3. Provide transparency to users
 * 4. Enable "second open" confirmation logic
 */
const campaignOpenTrackingSchema = new mongoose.Schema(
  {
    unique_id: {
      type: String,
      required: true,
      index: true,
    },
    campaign_email_id: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'CampaignEmail',
      required: true,
      index: true,
    },
    campaign_id: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Campaign',
      required: true,
      index: true,
    },
    lead_id: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'LeadsCampaign',
      required: true,
      index: true,
    },
    sequence_id: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'CampaignSequence',
    },
    sequence_step: {
      type: Number,
    },

    // Request metadata
    ip_address: {
      type: String,
    },
    user_agent: {
      type: String,
    },
    referer: {
      type: String,
    },

    // Timing
    sent_at: {
      type: Date,
      required: true,
    },
    opened_at: {
      type: Date,
      required: true,
      default: Date.now,
    },
    time_to_open_ms: {
      type: Number, // ms since sent
    },

    // Filtering result
    is_real_open: {
      type: Boolean,
      required: true,
      default: false,
    },
    filter_reason: {
      type: String,
      enum: [
        'legitimate_open',
        'opened_too_quickly_after_send',
        'bot_user_agent_detected',
        'proxy_ip_detected',
        'waiting_for_confirmation_open',
        'rapid_reopen_same_session',
      ],
    },
    filter_confidence: {
      type: String,
      enum: ['high', 'medium', 'low'],
    },

    // Metadata from filter
    metadata: {
      type: mongoose.Schema.Types.Mixed,
      default: {},
    },

    // Whether this open was counted towards analytics
    counted_as_open: {
      type: Boolean,
      default: false,
    },

    // Open sequence number for this email
    open_sequence_number: {
      type: Number,
      default: 1,
    },
  },
  {
    timestamps: true,
  }
);

// Indexes for efficient queries
campaignOpenTrackingSchema.index({ unique_id: 1, opened_at: -1 });
campaignOpenTrackingSchema.index({ campaign_email_id: 1, is_real_open: 1 });
campaignOpenTrackingSchema.index({ campaign_id: 1, is_real_open: 1, opened_at: -1 });
campaignOpenTrackingSchema.index({ lead_id: 1, is_real_open: 1 });
campaignOpenTrackingSchema.index({ createdAt: -1 });

const CampaignOpenTracking = mongoose.model(
  'CampaignOpenTracking',
  campaignOpenTrackingSchema,
  'campaign_open_tracking'
);

export default CampaignOpenTracking;
