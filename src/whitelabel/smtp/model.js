import mongoose from "mongoose";

const smtpSchema = new mongoose.Schema(
  {
    whiteLabelPartner: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true,
    },
    email: { type: String, required: true },
    accountId: { type: String, required: true },
  },
  { timestamps: true }
);

const smtp = mongoose.model("smtp", smtpSchema);

export default smtp;