import mongoose from 'mongoose';

const workSpaceSchema = new mongoose.Schema(
  {
    name: {
      type: String,
    },
    createdBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
    },
    isActive: {
      type: Boolean,
      default: false,
    },
    warmupTag: {
      type: String,
      required: false
    },
    appSumoCode: {
      type: String,
    },
    assignedPlan: {
      type: String,
      default: null,
    },
    isAppSumoRefund: {
      type: Boolean,
      default: false,
    },
    isEarlyBirdAccessUser: {
      type: Boolean,
      default: false,
    },
    isSummerDealUser: {
      type: Boolean,
      default: false,
    },
    isEarlyBirdDealRefund: {
      type: Boolean,
      default: false,
    },
    EarlyBirdPlan: {
      type: String,
      default: null,
    },
    totalAccounts: {
      type: Number,
      default: 1000,
    },
    enterprise: {
      type: Boolean,
      required: true,
      default: false,
    },
    timezone: {
      type: String,
    },
    istimezone: {
      type: Boolean,
      required: true,
      default: false,
    },
    warmup: {
      type: {
        warmupPlan: { type: Boolean, default: false },
        uiForWarmup: { type: Boolean, default: false }
      },
      default: () => ({})
    },
    campaign: {
      type: {
        campaignPlan: { type: Boolean, default: false },
        uiForCampaign: { type: Boolean, default: false }
      },
      default: () => ({})
    },
    analytics: {
      type: {
        uiForAnalytics: { type: Boolean, default: false },
        uiForUnibox: { type: Boolean, default: false }
      },
      default: () => ({})
    },
    members: [
      {
        email: {
          type: String,
        },
        role: {
          type: String,
        },
      },
    ],
    superSearchCount: {
      type: Number,
      default: 0,
      required: false
    },
    findApiCount: {
      type: Number,
      default: 0,
      required: false
    }
  },
  {
    timestamps: true,
  }
);

workSpaceSchema.index({name: 1})
workSpaceSchema.index({createdBy: 1})

const WorkSpace = mongoose.model(
  'WorkSpace',
  workSpaceSchema,
  'work_space'
);

export default WorkSpace;
