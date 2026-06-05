import mongoose from "mongoose";

const usageSchema = new mongoose.Schema({
  dailyLimit: {
    type: Number,
    default: 0,
  },
  weeklyLimit: {
    type: Number,
    default: 0,
  },
  monthlyLimit: {
    type: Number,
    default: 0,
  },
})

const MultiChannelSchema = new mongoose.Schema({
  email: {
    type: String,
    required: false,
  },
  workspace_id: {
    type: String,
    required: false,
  },
  account_id: {
    type: String,
    required: false,
    unique: true,
  },
  account_type: {
    type: String,
    required: false,
  },
  account_status: {
    type: String,
    required: false,
  },
  account_obj: {
    type: Object,
    required: false,
  },
  usage: {
    type: {
      linkedinInvitation: usageSchema,
      linkedinMessage: usageSchema,
      linkedinInMail: usageSchema,
    },
    default: () => ({
      linkedinInvitation: {},
      linkedinMessage: {},
      linkedinInMail: {},
    }),
  },
},{timestamps: true});

const MultiChannel = mongoose.model("multichannel", MultiChannelSchema);

export default MultiChannel;
