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


const LinkedinLimits = mongoose.model("linkedinLimits", LinkedinLimitsSchema);
export default LinkedinLimits;