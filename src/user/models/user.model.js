import mongoose from 'mongoose';
import mongoosePaginate from 'mongoose-paginate-v2';
import { softDeletePlugin } from 'soft-delete-plugin-mongoose';

const userSchema = new mongoose.Schema(
  {
    name: {
      first: {
        type: String,
        required: false,
        default: null,
      },
      last: {
        type: String,
        required: false,
        default: null,
      },
    },
    email: {
      type: String,
      required: true,
      unique: true,
    },
    currentWorkspace: {
      type: String,
    },
    emailVerified: {
      type: Boolean,
      required: true,
      default: false,
    },
    searchVerification: {
      type: Boolean,
      default: false,
    },
    warmupTag: {
      type: String,
      unique: true,
      required: true
    },
    password: {
      type: String,
      required: true,
    },
    lastLogout: {
      type: Date,
      default: new Date(0),
    },
    lastLogin: {
      type: Date,
      default: new Date(0),
    },
    appSumoCode: {
      type: String,
      required: false, // You can set it to true if you want to make it required
    },
    companyName: {
      type: String,
      required: false,
    },
     companyAddress: {
      type: String,
      required: false,
    },
    phoneNumber: {
      type: String,
      required: false,
    },
    assignedPlan: {
      type: String,
      default: null,
      required: false, // You can set it to true if you want to make it required
    },
    isAppSumoRefund: {
      type: Boolean,
      default: false,
      required: false, // You can set it to true if you want to make it required
    },
    twofaEnabled: {
      type: Boolean,
      default: false,
      required: false,
    },
    firstLogin: {
      type: Boolean,
      default: true,
      required: false,
    },
    twofaSecret: {
      type: String,
      default: "",
      required: false,
    },
    twofaCounter: {
      type: Number,
      default: 0,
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
    isTrackedByGoogleAds: {
      type: Boolean,
      default: false,
    },
    v2CampaignAccess: {
      type: Boolean,
      default: true,
      index: true,
    },
    isPartner: {
      type: Boolean,
      default: false,
      require: true
    },
    partnerAccountId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'partnerDetails',
      default: null,
      require: true
    },
    isTeamMember: {
      type: Boolean,
      default: false,
    },
    domainrRapidApiKey: {
      type: String,
      default: null,
    },
    deletedBy : {
      userId: {
        type: mongoose.Schema.Types.ObjectId,
        ref: 'User',
        default : null
      },
      role: {
        type: String,
        enum: [null, 'admin', 'partner', 'team-member', 'cronjob'],
        default : null
      }
    },
    passwordResetToken: {
      type: String,
      default: null
    },
    passwordResetExpires: {
      type: Date,
      default: null
    },
    onboarding: {
      completed: {
        type: Boolean,
        default: false
      },
      role: {
        type: String,
        enum: ['Sales Representative', 'Sales Manager', 'Marketing Manager', 'Business Development', 
               'Founder/CEO', 'Growth Manager', 'Account Executive', 'Other', null],
        default: null
      },
      industry: {
        type: String,
        enum: ['Technology/SaaS', 'E-commerce', 'Marketing Agency', 'Consulting', 'Real Estate',
               'Healthcare', 'Finance', 'Education', 'Manufacturing', 'Retail', 'Other', null],
        default: null
      },
      companySize: {
        type: String,
        enum: ['solo', '2-10', '11-50', '51-200', '201-1000', '1000+', null],
        default: null
      },
      referralSource: {
        type: String,
        enum: ['google', 'linkedin', 'twitter', 'youtube', 'blog', 'referral', 'other', null],
        default: null
      },
      completedAt: {
        type: Date,
        default: null
      }
    },
    tours: {
      main: {
        type: Boolean,
        default: false
      },
      leadFinder: {
        type: Boolean,
        default: false
      },
      lists: {
        type: Boolean,
        default: false
      },
      dealPipeline: {
        type: Boolean,
        default: false
      },
      inboxHub: {
        type: Boolean,
        default: false
      },
      accounts: {
        type: Boolean,
        default: false
      },
      campaigns: {
        type: Boolean,
        default: false
      },
       campaignAnalytics: {
        type: Boolean,
        default: false
      },
      campaignLeads: {
        type: Boolean,
        default: false
      },
      campaignSequences: {
        type: Boolean,
        default: false
      },
      campaignSchedule: {
        type: Boolean,
        default: false
      },
      campaignConfigurations: {
        type: Boolean,
        default: false
      }
    },
    failedLoginAttempts: {
      type: Number,
      default: 0
    },
    accountLockedUntil: {
      type: Date,
      default: null
    },
    lastFailedLoginAttempt: {
      type: Date,
      default: null
    }
      // Update User modal Add (isEarlyBirdAccessUser, isEarlyBirdDealRefund , EarlyBirdPlan
  },
  {
    timestamps: true,
  }
);

userSchema.set('toJSON', {
  transform(_, user) {
    delete user.password;
  },
});

userSchema.plugin(mongoosePaginate);
userSchema.plugin(softDeletePlugin);

userSchema.index({ email: 1 })

const User = mongoose.model('User', userSchema);

export default User;
