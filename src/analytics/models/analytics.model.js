import mongoose from "mongoose";

const AnalyticsSchema = new mongoose.Schema(
  {
    // Analytics category
    type: {
      type: String,
      enum: ["campaigns", "leads"], // extend later: "users", "revenue"
      required: true,
      index: true,
    },

    // Snapshot time
    generatedAt: {
      type: Date,
      default: Date.now,
      index: true,
    },

    // Main analytics payload (flexible)
    data: {
      type: mongoose.Schema.Types.Mixed,
      required: true,
    },
  },
  { timestamps: true },
);

export const Analytics = mongoose.model("Analytics", AnalyticsSchema);
