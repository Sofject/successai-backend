import mongoose from "mongoose";

const LinkedinLimitsSchema = new mongoose.Schema(
    {
        workspace_id: String,
        user_id: String,
        account_id: String,
        connectionRequests: Object,
        messages: Object,
        inMail: Object,
    },
    { timestamps: true }
);


const LinkedinLimitsv2 = mongoose.model("linkedinLimitsv2", LinkedinLimitsSchema);
export default LinkedinLimitsv2;