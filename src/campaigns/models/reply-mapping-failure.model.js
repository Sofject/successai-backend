import mongoose from 'mongoose';

const replyMappingFailureSchema = new mongoose.Schema(
  {
    messageId: {
      type: String,
      required: true,
      index: true,
    },
    inReplyTo: {
      type: String,
      index: true,
    },
    references: [String],
    from: String,
    to: String,
    subject: String,
    receivedDate: Date,
    accountId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Account',
    },
    reason: String,
    rawHeaders: mongoose.Schema.Types.Mixed,
  },
  {
    timestamps: true,
    collection: 'reply_mapping_failures',
  }
);

const ReplyMappingFailure = mongoose.model('ReplyMappingFailure', replyMappingFailureSchema);

export default ReplyMappingFailure;
