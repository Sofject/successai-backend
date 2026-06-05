import mongoose from "mongoose";

const WhitelabelDFYSchema = new mongoose.Schema(
  {

    // SUBSCRIPTION
    subscriptionId: {
      type: mongoose.Schema.Types.ObjectId,
      default: null
    },

    user: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      index: true
    },

    searchId: {
      type: String,
      index: true
    },

    domains: {
      type: [
        {
          domain: { 
            type: String, 
            required: true,
            lowercase: true,
            trim: true
          },
          keyword: {
            type: String,
            lowercase: true,
            trim: true,
            default: "base"
          },
          tld: {
            type: String
          },
          forwardDomain: String,
          price: {
            type: Number,
            default: null
          },
          currency: {
            type: String,
            default: "USD"
          },
          isPremium: {
            type: Boolean,
            default: false
          },
          provider: {
            type: String,
            enum: ["godaddy", "whoisxml"],
            default: "godaddy"
          },
          host: String,
          subdomain: String,
          zone: String,
          path: String,
          registerURL: String,
          isAvailable: {
            type: Boolean,
            default: true
          },
          extraDomains: [String],
          startDate: Date,
          endDate: Date,
          contactDetails: [{
            firstName: { type: String },
            lastName: { type: String },
            email: { type: String, required: true },
            startDate: Date,
            endDate: Date,
            status: {
              type: String,
              enum: ["pending", "accepted", "cancelled", "completed"],
              default: "pending"
            }
          }]
        }
      ],
      default: [],
      required: true
    },

    forwardDomain: String,

    status: {
      type: String,
      enum: ["pending", "active", "completed", "inactive", "failed", "cancelled"],
      default: "pending"
    },

    price: {
      type: mongoose.Schema.Types.Mixed,
      default: null
    },

    currency: {
      type: String,
      default: "USD"
    },

    provider: {
      type: String,
      enum: ["godaddy", "whoisxml"],
      required: true,
      index: true
    },

    rawResponse: {
      type: mongoose.Schema.Types.Mixed
    },

    // CACHE / LIFECYCLE
    checkedAt: {
      type: Date,
      default: Date.now,
      index: true
    },

    expiresAt: {
      type: Date,
      default: null,
      index: { expireAfterSeconds: 0 }
    },

    // BILLING / USAGE
    isBillable: {
      type: Boolean,
      default: true
    },

    apiCost: {
      type: Number,
      default: 0
    },
    cancelledFromDFY: {
      type: String,
      enum: ["N/A", "Yes", "No"],
      default: "N/A"
    }
  },
  { timestamps: true }
);


WhitelabelDFYSchema.index(
  { "domains.domain": 1 }
);

WhitelabelDFYSchema.pre("save", function (next) {
  if (this.domains && Array.isArray(this.domains)) {
    this.domains.forEach(domainObj => {
      if (domainObj.domain) {
        domainObj.domain = domainObj.domain.toLowerCase().trim();
        domainObj.tld = domainObj.domain.split(".").pop();
      }
      if (domainObj.keyword) {
        domainObj.keyword = domainObj.keyword.toLowerCase().trim();
      }
    });
  }
  next();
});

const WhitelabelDFY = mongoose.model("WhitelabelDFY", WhitelabelDFYSchema, 'whitelabel_dfy');
export default WhitelabelDFY;
