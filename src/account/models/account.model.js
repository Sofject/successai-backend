import mongoose from 'mongoose';
import mongoosePaginate from 'mongoose-paginate';
import Provider from '../enum/provider.enum.js';
import CryptoJS from 'crypto-js';
import WarmupStatus from '../enum/warmup-status.enum.js';
import AccountStatus from '../enum/account-status.enum.js';
import WarmupEmail from '../../warmup/models/warmup-email.model.js';
import MongooseDelete from 'mongoose-delete';
import User from '../../user/models/user.model.js';

const Imap = new mongoose.Schema({
  _id: false,
  username: {
    type: String,
    required: true,
  },
  password: {
    type: String,
    required: true,
    set: (v) => CryptoJS.AES.encrypt(v, process.env.AES_SECRET),
    get: (v) =>
      CryptoJS.AES.decrypt(v, process.env.AES_SECRET).toString(
        CryptoJS.enc.Utf8
      ),
  },
  host: {
    type: String,
    required: true,
  },
  port: {
    type: Number,
    required: true,
  },
});

const Smtp = new mongoose.Schema({
  _id: false,
  username: {
    type: String,
    required: true,
  },
  password: {
    type: String,
    required: true,
    set: (v) => CryptoJS.AES.encrypt(v, process.env.AES_SECRET),
    get: (v) =>
      CryptoJS.AES.decrypt(v, process.env.AES_SECRET).toString(
        CryptoJS.enc.Utf8
      ),
  },
  host: {
    type: String,
    required: true,
  },
  port: {
    type: Number,
    required: true,
  },
});

const CampaignHealth = new mongoose.Schema({
  _id: false,
  quarantined: {
    type: Boolean,
    default: false,
  },
  quarantineReason: {
    type: String,
    default: null,
  },
  quarantineFailureClass: {
    type: String,
    default: null,
  },
  quarantineSource: {
    type: String,
    enum: [null, "automatic", "manual", "system"],
    default: null,
  },
  quarantinedAt: {
    type: Date,
    default: null,
  },
  quarantinedUntil: {
    type: Date,
    default: null,
  },
  lastReleasedAt: {
    type: Date,
    default: null,
  },
  failureWindowStartedAt: {
    type: Date,
    default: null,
  },
  failureWindowCount: {
    type: Number,
    default: 0,
  },
  lastFailureAt: {
    type: Date,
    default: null,
  },
  lastFailureReason: {
    type: String,
    default: null,
  },
  lastFailureMessage: {
    type: String,
    default: null,
  },
});

const accountSchema = new mongoose.Schema(
  {
    emailEngineAccountId: {
      type: String,
      required: false,
  },
    freeUserOtherAccounts: {
      type: Boolean,
      default: false,
    },
    migrated: {
      type: Boolean,
      default: false,
  },
  correctedTls: {
    type: Boolean,
    default: false,
  },
    name: {
      first: {
        type: String,
      },
      last: {
        type: String,
      },
    },
    email: {
      type: String,
      required: true,
      unique: true,
      lowercase: true,
    },

    sendRoute: {
      type: String,
      enum: ["legacy", "router", "v2"],
      default: process.env.V2_DEFAULT_SEND_ROUTE || "legacy",
    },

    provider: {
      type: String,
      enum: Object.values(Provider),
      required: true,
    },

    googleRefreshToken: String,
    microsoftRefreshToken: String,
    msGraphSubscriptionId: String,
    msGraphSubscriptionExpiresAt: Date,
    gmailHistoryId: String,
    gmailWatchExpiration: Date,
    gmailWatchCreatedAt: Date,
    gmailWatchStatus: String,
    pubsubTopicName: String,
    pubsubSubscriptionName: String,
    inboundReplyHealth: {
      mode: {
        type: String,
        enum: ["native", "fallback", "broken", "unknown"],
        default: "unknown",
      },
      status: {
        type: String,
        enum: ["healthy", "receiving", "degraded", "broken", "unknown"],
        default: "unknown",
      },
      statusReason: String,
      lastEventReceivedAt: Date,
      lastEventSource: String,
      lastEventType: String,
      lastReplyProcessedAt: Date,
      lastDuplicateAt: Date,
      lastDuplicateStage: String,
      lastFailureAt: Date,
      lastFailureReason: String,
      lastFailureMessage: String,
      lastPrimaryMessageId: String,
      lastProviderMessageId: String,
      lastProviderThreadId: String,
      gmailWatch: {
        lastSuccessAt: Date,
        lastFailureAt: Date,
        lastFailureReason: String,
        lastFailureMessage: String,
      },
      outlookGraph: {
        lastSuccessAt: Date,
        lastFailureAt: Date,
        lastFailureReason: String,
        lastFailureMessage: String,
      },
      customImap: {
        lastSeenUid: Number,
        lastPollAt: Date,
        lastPollSuccessAt: Date,
        lastPollFailureAt: Date,
        lastFailureReason: String,
        lastFailureMessage: String,
        lastProcessedMessageId: String,
      },
    },
    imap: Imap,
    smtp: Smtp,

    replyTo: String,

    signature: {
      type: String,
    },
    accountError: {
      type: String,
    },
    nativeSendingLimitReachedAt: {
      type: Date,
      default: null,
    },
    domain: {
      type: String,
    },
    campaign: {
      dailyLimit: {
        type: Number,
        default: 50,
      },
      waitTime: {
        type: Number,
        default: 1,
      },
    },
    campaignHealth: {
      type: CampaignHealth,
      default: () => ({}),
    },
    isVerified: { 
      type: Boolean, 
      default: false 
    },
    iFrame: { 
      type: Boolean, 
      default: false 
    },
    customDomain: {
      isEnable: {
        type: Boolean,
        default: false,
      },
      name: {
        type: String,
      },
    },

    warmup: {
      error: {
      type: String,
      },
      status: {
        type: String,
        enum: Object.values(WarmupStatus),
        required: true,
        default: WarmupStatus.Paused,
      },
      warmupDisable: {
        type: Boolean,
        default: false,
      },
      warmupBounceCount: {
        type: Number,
        default: 0,
      },
      softBounceCount: {
        type: Number,
        default: 0,
      },
      warmupRejectTotal: {
        type: Number,
        default: 0,
      },
      warmupInvalid: {
        type: Boolean,
        default: false,
      },
      warmupInvalidReason: {
        type: String,
        default: null,
      },
      warmupInvalidAt: {
        type: Date,
        default: null,
      },
      recipientFailureCount: {
        type: Number,
        default: 0,
      },
      recipientLastFailureAt: {
        type: Date,
        default: null,
      },
      recipientLastFailureReason: {
        type: String,
        default: null,
      },
      recipientFailureQuarantinedUntil: {
        type: Date,
        default: null,
      },
      filterTag: {
        type: String,
      },
      basicSetting: {
        increasePerDay: {
          type: Number,
          default: 1,
          min: 1,
          max: 4,
        },
        slowWarmupDisabled: {
          type: Boolean,
          default: false,
        },
        limitPerDay: {
          type: Number,
          default: 20,
          min: 1,
          max: 50,
        },
        replyRate: {
          type: Number,
          default: 30,
        },
        alertBlock: {
          type: Boolean,
          default: true,
        },
      },
      advanceSetting: {
        weekdayOnly: {
          type: Boolean,
          default: false,
        },
        readEmulation: {
          type: Boolean,
          default: false,
        },
        customTrackingDomain: {
          type: Boolean,
          default: false,
        },
        customTrackingValue: {
          type: String,
        },
        openRate: {
          type: Number,
          default: 100,
          min: 0,
          max: 100,
        },
        spamProtectionRate: {
          type: Number,
          default: 100,
          min: 0,
          max: 100,
        },
        markImportantRate: {
          type: Number,
          default: 100,
          min: 0,
          max: 100,
        },
      },
    },

    status: {
      type: String,
      enum: Object.values(AccountStatus),
      default: AccountStatus.Connected,
      required: true,
    },
    eEngineStatus: {
      type: String,
    },
    eEngineDeletion: {
      type: Boolean,
      default: false,
    },
    partnerAccountId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'partnerDetails',
      default: null
    },
    deliveryTest: {
      deliveryTestId : {
      type: String,
      },
    timeStamp: {
        type: Date,
      },
    retry: {
        type: Number,
        default: 1
      }
    },
    createdBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
    },
    connectionWith: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'EmailEngine',
      // Require only for legacy Email Engine-backed mailboxes.
      required: function connectionWithRequired() {
        return Boolean(this.emailEngineAccountId);
      },
    },
    workspaceId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'WorkSpace',
      required: true,
    },
    isDfyOrderMailbox: {
      type: Boolean,
      default: false,
    },
    dfyOrderId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'DFYInfraSetup',
      default: null,
    },
    dfyDomain: {
      type: String,
      default: null,
    },
    unreadCount: {
      type: Number,
      default: 0,
    },
    lastCampaignEmailSentAt: {
      type: Date,
    },
    tags: [
      {
        label: {
          type: String,
          default: null,
        }
      }
    ],
  },
  {
    timestamps: true,
  }
);


// Define a post middleware for the 'remove' hook
accountSchema.pre('deleteMany', async function (next) {
  // 'doc' is the deleted document
  // Run your function here, after the document is deleted
  // console.log('Document has been deleted Many:');
  await WarmupEmail.deleteMany({ to: this.getQuery()["_id"], stats_loaded: false });
  // You can perform any additional actions you want here
  // For example, logging or updating related documents
  next();
});

// Define a post middleware for the 'remove' hook
accountSchema.pre('deleteOne', async function (next) {
  // 'doc' is the deleted document
  // Run your function here, after the document is deleted
  await WarmupEmail.deleteMany({ to: this.getQuery()["_id"], stats_loaded: false });
  // You can perform any additional actions you want here
  // For example, logging or updating related documents
  next();
});


accountSchema.virtual('warmupStats');
accountSchema.virtual('campaignStats');
accountSchema.virtual('campaignSend');
accountSchema.virtual('error');

accountSchema.plugin(mongoosePaginate);
accountSchema.plugin(MongooseDelete, {deletedBy: true, overrideMethods: 'all' })

accountSchema.set('toJSON', {
  virtuals: true,
  transform(_, account) {
    if (account.createdBy instanceof mongoose.Types.ObjectId) {
      delete account.createdBy;
    }
    delete account.googleRefreshToken;
    delete account.microsoftRefreshToken;
    delete account.imap?.password;
    delete account.smtp?.password;
  },
});

accountSchema.index({ email: 1 })
accountSchema.index({ createdBy: 1 })
accountSchema.index({
  email: "text",
})
accountSchema.index({ 'warmup.status': 1, 'warmup.filterTag': 1 });
accountSchema.index({ createdAt: -1 });
accountSchema.index({ status: 1, 'warmup.status': 1, createdAt: -1 });
accountSchema.index({ eEngineStatus: 1 });
accountSchema.index({ createdBy: 1, connectionWith: 1 });
accountSchema.index({ 'warmup.warmupBounceCount': 1 });
accountSchema.index({ 'warmup.softBounceCount': 1 });
accountSchema.index({ 'warmup.warmupDisable': 1 });
accountSchema.index({ 'warmup.warmupInvalid': 1 });
accountSchema.index({ 'warmup.recipientFailureQuarantinedUntil': 1 });
accountSchema.index({ 'campaignHealth.quarantined': 1 });
accountSchema.index({ 'campaignHealth.quarantinedUntil': 1 });
accountSchema.index({ workspaceId: 1, 'campaignHealth.quarantined': 1, status: 1 });
accountSchema.index({ status: 1, 'warmup.status': 1, 'warmup.warmupDisable': 1 });
accountSchema.index({ accountError: 1 });
accountSchema.index({ workspaceId: 1, 'warmup.status': 1 });
accountSchema.index({ dfyOrderId: 1, email: 1 });
accountSchema.index({ isDfyOrderMailbox: 1, dfyDomain: 1 });
// Indexes for warmup pool manager - efficient filterTag distribution queries
accountSchema.index({ provider: 1, status: 1, 'warmup.filterTag': 1 });
accountSchema.index({ provider: 1, 'warmup.status': 1, status: 1, 'warmup.warmupDisable': 1 });
accountSchema.index({
  provider: 1,
  status: 1,
  'inboundReplyHealth.customImap.lastPollAt': 1,
  _id: 1,
});

const Account = mongoose.model('Account', accountSchema);

export default Account;
