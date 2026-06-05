import mongoose from "mongoose";

const contactLogSchema = new mongoose.Schema(
  {
    action: { type: String, required: false },
    createdAt: { type: Date, default: Date.now },
    message: { type: String, required: false, default: "" },
  },
  { _id: false }
);

const contactDetailsSchema = new mongoose.Schema(
  {
    firstName: { type: String, required: true },
    lastName: { type: String, required: true },
    email: { type: String, required: true },
    inboxKitMailboxId: { type: String, required: false },
    inboxKitMailboxObjId: { type: String, required: false },
    status: {
      type: String,
      enum: [
        "pending",
        "new_order",
        "purchased",
        "setup_complete",
        "need_to_cancel",
        "ready",
        "cancelled",
        "failed"
      ],
      default: "pending",
    },
    warmupDate: {startDate: Date, endDate: Date},
    startDate: { type: Date, required: false },
    endDate: { type: Date, required: false },
    warmupCompletionDate: { type: Date, required: false },
    logs: {
      type: [contactLogSchema],
      default: [],
    },
    consentRequestId: { type: String, required: false },
    consentRequestStatus: {
      type: String,
      enum: ["queued", "pending", "processing", "completed", "failed", "errored", "cancelled"],
    },
  },
  { _id: true }
);

const DFYInfraSetUpSchema = new mongoose.Schema(
  {
    user: {
      type: String,
      required: false,
    },
    subscriptionId: {
      type: String,
      required: false,
    },
    workspace: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'WorkSpace',
      required: true,
    },
    vendor: {
      type: String,
      enum: ["inboxkit"],
      default: "inboxkit",
    },
    domains: {
      type: [
        {
          domain: { type: String, required: true },
          inboxKitDomainId: { type: String, required: false },
          provider: {
            type: String,
            enum: ["google", "microsoft"],
            default: "google",
          },
          forwardDomain: String,
          purchaseDate: Date,
          clientIdRequestId: { type: String, required: false },
          clientIdRequestStatus: {
            type: String,
            enum: ["queued", "pending", "processing", "completed", "failed", "errored", "cancelled"],
          },
          clientIdResolvedValue: { type: String, required: false },
          clientIdResolvedFromStatus: { type: String, required: false },
          clientIdNextCheckAt: { type: Date, required: false },
          status: {
            type: String,
            enum: [
              "pending",
              "new_order",
              "active",
              "suspended",
              "renewal_required",
              "expired",
              "cancelled"
            ],
            default: "pending",
          },
          extraDomains: [String],
          contactDetails: {
            type: [contactDetailsSchema],
            default: [],
          },
        },
      ],
      default: [],
      required: true,
    },
    expiresAt: {
      type: Date,
      required: false,
    },
    status: {
      type: String,
      enum: [
        "pending",
        "new_order",
        "purchased",
        "setup_complete",
        "ready",
        "need_to_cancel",
        "cancelled",
        "failed"
      ],
      default: "pending",
    },
    paymentStatus: {
    type: String,
    enum: ['paid', 'pending', 'failed'],
    default: 'pending'
    },
  },
  {
    timestamps: true,
  }
);

const DFYInfraSetUp = mongoose.model("DFYInfraSetup", DFYInfraSetUpSchema);

export default DFYInfraSetUp;
