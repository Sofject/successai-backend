import mongoose from "mongoose";

const userExpiryUpdateLogSchema = new mongoose.Schema(
  {
    cronRunId: { type: String, default: null },

    partnerId: { type: mongoose.Schema.Types.ObjectId, ref: "Partner", default: null },
    partnerEmail: { type: String, default: null },

    userId: { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null },
    userEmail: { type: String, default: null },

    logType: {
      type: String,
      enum: ["info", "warn", "error"],
      default: "info",
    },

    message: { type: String, default: null },

    expiryBefore: { type: Date, default: null },
    expiryAfter: { type: Date, default: null },

    meta: { type: Object, default: {} },
  },
  { timestamps: true }
);

const UserExpiryUpdateLogs = mongoose.model("UserExpiryUpdateLogs", userExpiryUpdateLogSchema);
export default UserExpiryUpdateLogs;