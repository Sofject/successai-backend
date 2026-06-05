import mongoose from "mongoose";
import LeadStatus from "../enum/lead-status.enum.js";
import mongoosePaginate from "mongoose-paginate";

const leadsCampaignSchema = new mongoose.Schema(
  {
    leadId: {
      type: String,
    },
    firstName: {
      type: String,
      default: "",
    },
    email: {
      type: String,
      required: true,
    },
    linkedInUrl:{
      type: String,
    },
    interest_status: {
      type: Boolean,
      default: false,
    },
    status: {
      type: String,
      default: LeadStatus.NotContacted,
      enum: Object.values(LeadStatus),
    },
    linkedinStatus: {
      type: Array,
      default: [],
      required: false
    },
    phone: String,
    lastName: {
      type: String,
      default: "",
    },
    location: String,
    city: {
      type: String,
      default: "",
    },
    state: {
      type: String,
      default: "",
    },
    country: {
      type: String,
      default: "",
    },
    industry: {
      type: String,
      default: "",
    },
    iceBreaker: {
      type: String
    },
    companyName: String,
    title: String,
    website: String,
    isRead : {
      type:Boolean,
      default: false
    },
    test : {
      type:Boolean,
      default: false
    },
    open : {
      type:Boolean,
      default: false
    },
    clicked: {
      type: Boolean,
      default: false,
    },
    replied: {
      type: Boolean,
      default: false,
    },
    bounced: {
      type: Boolean,
      default: false,
    },
    opened: {
      type: Boolean,
      default: false,
    },
    currentSequence: {
      type: Number,
      default: 0,
    },
    sentCount: {
      type: Number,
      default: 0,
    },
    errorCount: {
      type: Number,
      default: 0,
    },
    isContacted: {
      type: Boolean,
      default: false,
    },
    isFailed: {
      type: Boolean,
      default: false,
    },
    isMailSent: {
      type: Boolean,
      default: false,
    },
    errorMessage: {
      type: String
    },
    assignedMailboxId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Account",
      default: null,
    },
    assignmentSource: {
      type: String,
      default: null,
      enum: [null, "initial_send", "followup_continuation"],
    },
    dispatchBlockReason: {
      type: String,
      default: null,
      enum: [null, "blocked_mailbox_removed", "blocked_mailbox_quarantined", "blocked_pool_isolated", "blocked_followup_mailbox_temporarily_unavailable"],
    },
    recoveryState: {
      type: String,
      default: null,
      enum: [null, "deferred_retry", "awaiting_mailbox_recovery", "awaiting_pool_recovery", "manual_attention"],
    },
    recoveryReasonCode: {
      type: String,
      default: null,
      enum: [null, "mailbox_cooldown_active", "mailbox_quarantine_active", "mailbox_pool_isolated", "mailbox_followup_continuity_blocked", "blocked_mailbox_removed"],
    },
    recoveryTemporary: {
      type: Boolean,
      default: null,
    },
    recoveryEligibleAt: {
      type: Date,
      default: null,
    },
    lastMailboxAssignmentAt: {
      type: Date,
      default: null,
    },
    variables: [
      {
        variableTitle: {
          type: String,
          default: null,
        },
        variableValue: {
          type: String,
          default: null,
        },
        type: {
          type: String,
          default: null,
        },
        textType: {
          type: String,
          default: null,
        },
        textValue: {
          type: String,
          default: null
        },
      }
    ],

    campaign: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Campaign",
      required: true,
    },
    label: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'CampaignEmailLabel',
    },
    createdBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true,
    },
    workspaceId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "WorkSpace",
      required: true,
    },
    nextEmailDate: {
      type: Date,
    },
    addedFromDealPipeline: {
      type: Boolean,
      default: false,
    },
    valuePerDeal: {
      type: Number,
    },
    pipelineId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'DealPipeline',
      default: null // not required, keeps backwards compatibility
    },
    pipelineStageId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'DealpipelineStage',
      default: null // this will refer to the `labelId` inside DealPipeline.stages
    },
    lastLinkedInRequestCheck: {
      type: Date,
      default: null,
    },
  },
  {
    timestamps: true,
  }
);

// Indexes to optimize queries
leadsCampaignSchema.index({ campaign: 1, status: 1, nextEmailDate: 1, isRead: 1 }); // For queries filtering by campaign, status, nextEmailDate, isRead
leadsCampaignSchema.index({ email: 1, isRead: 1 }); // For filtering by email and isRead
leadsCampaignSchema.index({ createdBy: 1, workspaceId: 1 }); // For queries filtering by createdBy and workspaceId
leadsCampaignSchema.index({ leadId: 1 }); // For filtering by leadId
leadsCampaignSchema.index({ campaign: 1 }); // For filtering by campaign
leadsCampaignSchema.index({ createdBy: 1 }); // For filtering by createdBy
leadsCampaignSchema.index({ workspaceId: 1 }); // For filtering by workspaceId
leadsCampaignSchema.index({ email: 1 }); // For filtering by email if used in many queries
leadsCampaignSchema.index({ pipelineId: 1 }); // For filtering by pipelineId
leadsCampaignSchema.index({ pipelineStageId: 1 }); // For filtering by pipel
leadsCampaignSchema.index({ linkedinStatus: 1, _id: 1 }); 
leadsCampaignSchema.index({ campaign: 1, dispatchBlockReason: 1, status: 1, nextEmailDate: 1 });
leadsCampaignSchema.index({ campaign: 1, assignedMailboxId: 1, status: 1, nextEmailDate: 1 });
leadsCampaignSchema.index({ campaign: 1, recoveryState: 1, recoveryEligibleAt: 1, status: 1 });
leadsCampaignSchema.index({ recoveryTemporary: 1, recoveryState: 1, recoveryEligibleAt: 1, nextEmailDate: 1 });

leadsCampaignSchema.plugin(mongoosePaginate);

const LeadsCampaign = mongoose.model(
  "LeadsCampaign",
  leadsCampaignSchema,
  "leads_campaign"
);

export default LeadsCampaign;
