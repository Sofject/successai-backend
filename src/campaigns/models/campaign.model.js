import mongoose from "mongoose";
import CampaignStatus from "../enum/campaign-status.enum.js";
import mongoosePaginate from "mongoose-paginate-v2";

const Options = new mongoose.Schema({
  _id: false,
  emailAccounts: {
    type: Array,
  },
  linkedinAccounts: {
    type: Array,
  },
  skipLinkedinStep: {
    type: Boolean,
    default: true,
  },
  stopOnReply: {
    type: Boolean,
    default: true,
  },
  stopOnAutoReply: {
    type: Boolean,
    default: true,
  },
  stopOnMultichannelReply: {
    type: Boolean,
    default: false
  },
  trackOpen: {
    type: Boolean,
    default: true,
  },
  trackClickedLink: {
    type: Boolean,
    default: false,
  },
  dailyMaxLimit: {
    type: String,
    default: "20",
  },
  dailyConnectionLimit: {
    type: String,
    default: "10",
  },
  dailyMessageLimit: {
    type: String,
    default: "10",
  },
  dailyInMailLimit: {
    type: String,
    default: "10",
  },
  sendMessageImmediately:{
    type: Boolean,
    default: false,
  },
  messageScheduleTime: {
    type: Number,
    default: 3, // In minutes
  },
  emailDelay: {
    type:  Number,
    default: 3,
  },
  randomDelay: {
    type:  Number,
    default: 2,
  },
  textOnly: {
    type: Boolean,
    default: false,
  },
  prioritizeLeads: {
    type: Boolean,
    default: true,
  },
  winningMetric: {
    type: String,
  },
  skipStep: {
    type: Boolean,
    default: false,
  },
});

const TestOptions = new mongoose.Schema({
  _id: false,
  testEmailAccounts: {
    type: Array,
  },

});

const campaignSchema = new mongoose.Schema(
  {
    name: {
      type: String,
      required: true,
    },
    status: {
      type: String,
      enum: Object.values(CampaignStatus),
      default: CampaignStatus.Draft,
      required: true,
    },
    lastReactivationDate: {
      type: Date,
      default: null,
      index: true,
    },
    startDate: {
      type: Date,
    },
    startImmediately: {
      type: Boolean,
      default: true,
    },
    endDate: {
      type: Date,
    },
    isLaunched: {
      type: Boolean,
      default: false,
    },
    isCampaignTimezone: {
      type: Boolean,
      default: false,
    },
    unOpenedEmailsCount: {
      type: Number,
      default: 0,
    },
    campainErrorEmailSent: {
      type: Boolean,
      default: false,
    },
    options: Options,
    test: TestOptions,
    createdBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true,
    },
    runUntilComplete: {
      type: Boolean,
      default: false,
    },
    workspaceId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'WorkSpace',
      required: true,
    },
    errorMsg: {
      type: String,
    },
    unreadCount: {
      type: Number,
      default: 0,
    },
    isProcessing: {
      type: Boolean,
      default: false,
    },
    processingStartedAt: {
      type: Date,
    },
    lastEmailSent: {
      type: Date,
    },
    activeSchedule: [{
      From: {
        type: Date,
      },
      To: {
        type: Date,
      }
    }]
  },
  {
    timestamps: true,
  }
);

campaignSchema.plugin(mongoosePaginate);

campaignSchema.virtual("schedules", {
  ref: "CampaignSchedule",
  localField: "_id",
  foreignField: "campaign",
  justOne: false,
});

campaignSchema.virtual("sequences", {
  ref: "CampaignSequence",
  localField: "_id",
  foreignField: "campaign",
  justOne: false,
  options: {
    sort: "step",
  },
});

campaignSchema.virtual("analytics");

campaignSchema.set("toJSON", {
  virtuals: true,
});

campaignSchema.index({createdBy: 1})
campaignSchema.index({ isProcessing: 1 });
campaignSchema.index({ processingStartedAt: 1 });
campaignSchema.index({ status: 1, startDate: -1 });
campaignSchema.index({ startDate: -1, endDate: -1 });
campaignSchema.index({ isLaunched: 1, startDate: -1 });
campaignSchema.index({ lastEmailSent: -1 });
campaignSchema.index({ isLaunched: 1, status: 1, runUntilComplete: 1, startDate: 1, endDate: 1 });
campaignSchema.index({ isLaunched: 1, status: 1, "activeSchedule.From": 1, "activeSchedule.To": 1 });

const Campaign = mongoose.model("Campaign", campaignSchema);

export default Campaign;
