import mongoose from 'mongoose';

const warmupEmailTamplatesSchema = new mongoose.Schema({
  subject: {
    type: String,
    required: true,
  },
  body: {
    type: String,
    required: true,
  },
  createdAt: {
    type: Date,
    required: true,
    default: Date.now,
    expires: '1d',
  }
});

warmupEmailTamplatesSchema.index({ subject: 1 });
warmupEmailTamplatesSchema.index({ body: 1 });

const warmupEmailTamplates = mongoose.model(
  'WarmupEmailTamplatesSchema',
  warmupEmailTamplatesSchema,
  'warmup_emails_TamplatesSchema'
);

export default warmupEmailTamplates;
