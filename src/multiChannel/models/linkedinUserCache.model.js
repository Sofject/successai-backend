import mongoose from "mongoose";

const LinkedinUserCacheSchema = new mongoose.Schema(
    {
        providerId: String,
        publicIdentifier: { type: String, unique: true },
        firstName: String,
        lastName: String,
    },
    { timestamps: true }
);

const LinkedinUserCache = mongoose.model("linkedinUserCache", LinkedinUserCacheSchema);
export default LinkedinUserCache;