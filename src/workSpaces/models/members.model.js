import mongoose from 'mongoose';

const memberSchema = new mongoose.Schema(
  {
    email: {
      type: String,
      required: true,
    },
    workspaceId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'WorkSpace',
      required: true,
    },
    role: {
      type: String,
      required: true
    },
    status: {
      type: String,
      required: true,
      default: 'pending'
    },
    token: {
      type: String,
      required: true
    },
  },
  {
    timestamps: true,
  }
);

memberSchema.index({ workspaceId: 1 })

const Member = mongoose.model(
  'Member',
  memberSchema,
  'member'
);

export default Member;
