import mongoose from 'mongoose';

const { Schema, model } = mongoose;

const logSchema = new Schema({
  from: {
    type: String,
  },
  to: {
    type: String,
  },
  timestamp: {
    type: Date,
    default: Date.now,
    required: true
  },
  errorMessage: {
    type: String,
    required: true
  },
  emailAccount: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Account',
    required: true,
  },
  messageId: {
    type: String,
  },
  type: {
    type: String,
  },
  emailType: {
    type: String,
    enum: ['warmup', 'campaign'],
  },
  errorMeta: {
    error: { type: String },
    description: { type: String },
    bounceType: {
      type: String,
      enum: ['Soft Bounce', 'Hard Bounce', 'Success', 'Unknown']
    },
    origin: {
      type: String,
      enum: ['recipient', 'sender', 'unknown']
    }
  }
});

logSchema.index({ emailAccount: 1 });
logSchema.index({ errorMessage: 1 });
logSchema.index({ messageId: 1 });
logSchema.index({ timestamp: -1 });
logSchema.index({ emailAccount: 1, timestamp: -1 });
logSchema.index({ type: 1, timestamp: -1 });
logSchema.index({ emailType: 1 });

const ErrorLog = model('ErrorLog', logSchema);

export default ErrorLog;
