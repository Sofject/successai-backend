import mongoose from 'mongoose';

const useBounceSchema = new mongoose.Schema({
  email: {
    type: String,
    required: true,
    unique: true,
    index: true,
  },
  createdAt: {
    type: Date,
    default: Date.now,
    index: true,
  },
}, { strict: false });

useBounceSchema.index({ email: 1 });
useBounceSchema.index({ createdAt: 1 });

const VerifyLeads = mongoose.model('VerifyLeads', useBounceSchema);

export default VerifyLeads;