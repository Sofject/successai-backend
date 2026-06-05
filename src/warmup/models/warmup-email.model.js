import mongoose from 'mongoose';

const warmupEmailSchema = new mongoose.Schema({
  from: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Account',
    required: true,
  },
  to: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Account',
    required: true,
  },
  subject: {
    type: String,
    required: true,
  },
  body: {
    type: String,
    required: true,
  },
  messageId: {
    type: String,
    required: true,
  },
  providerMessageId: {
    type: String,
    default: null,
  },
  providerThreadId: {
    type: String,
    default: null,
  },
  threadId: {
    type: String,
    default: null,
  },
  provider: {
    type: String,
    default: null,
  },
  route: {
    type: String,
    default: null,
  },
  inReplyTo: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'WarmupEmail',
  },
  isReplied: {
    type: Boolean,
    required: true,
    default: false,
  },
  isOpen: {
    type: Boolean,
    required: true,
    default: false,
  },
  isSpamProtect: {
    type: Boolean,
    required: true,
    default: false,
  },
  isSpamRescued: {
    type: Boolean,
    required: true,
    default: false,
  },
  spamRescuedAt: {
    type: Date,
    default: null,
  },
  isMarkImportant: {
    type: Boolean,
    required: true,
    default: false,
  },
  isMoved: {
    type: Boolean,
    required: true,
    default: false,
  },
  warmupActions: {
    spamProtect: {
      attemptedAt: { type: Date, default: null },
      result: {
        type: String,
        enum: ['pending', 'moved', 'not_found', 'failed', 'skipped'],
        default: 'pending',
      },
      retryCount: { type: Number, default: 0, min: 0 },
      lastError: { type: String, default: null },
      messageId: { type: String, default: null },
    },
    open: {
      attemptedAt: { type: Date, default: null },
      result: {
        type: String,
        enum: ['pending', 'found', 'not_found', 'failed', 'skipped'],
        default: 'pending',
      },
      retryCount: { type: Number, default: 0, min: 0 },
      lastError: { type: String, default: null },
      messageId: { type: String, default: null },
    },
    markImportant: {
      attemptedAt: { type: Date, default: null },
      result: {
        type: String,
        enum: ['pending', 'found', 'not_found', 'failed', 'skipped'],
        default: 'pending',
      },
      retryCount: { type: Number, default: 0, min: 0 },
      lastError: { type: String, default: null },
      messageId: { type: String, default: null },
    },
  },
  sentAt: {
    type: Date,
    required: true,
    default: Date.now,
    expires: '9d',
  },
  stats_loaded: {
    type: Boolean,
    default: false,
  },
  bounceCheck: {
    type: Boolean,
    default: false,
  },
  isRemove: {
    type: Boolean,
    default: false,
  },
});

warmupEmailSchema.index({from: 1})
warmupEmailSchema.index({to: 1})
warmupEmailSchema.index({messageId: 1})
warmupEmailSchema.index({ providerMessageId: 1 });
warmupEmailSchema.index({ providerThreadId: 1 });
warmupEmailSchema.index({ threadId: 1 });
warmupEmailSchema.index({ sentAt: -1 })
// Indexes for warmup monitoring - efficient aggregations
warmupEmailSchema.index({ from: 1, sentAt: -1 });
warmupEmailSchema.index({ to: 1, sentAt: -1 });
warmupEmailSchema.index({ from: 1, to: 1, sentAt: -1 });
warmupEmailSchema.index({ inReplyTo: 1 });
warmupEmailSchema.index({ isReplied: 1, sentAt: -1 });
warmupEmailSchema.index({ isSpamRescued: 1, sentAt: -1 });
warmupEmailSchema.index({ to: 1, "warmupActions.spamProtect.result": 1, "warmupActions.spamProtect.retryCount": 1, sentAt: 1 });
warmupEmailSchema.index({ to: 1, "warmupActions.open.result": 1, "warmupActions.open.retryCount": 1, sentAt: 1 });
warmupEmailSchema.index({ to: 1, "warmupActions.markImportant.result": 1, "warmupActions.markImportant.retryCount": 1, sentAt: 1 });

const WarmupEmail = mongoose.model(
  'WarmupEmail',
  warmupEmailSchema,
  'warmup_emails'
);

export default WarmupEmail;
