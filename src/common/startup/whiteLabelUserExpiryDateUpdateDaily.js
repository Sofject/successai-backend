import mongoose from "mongoose";
import User from "../../user/models/user.model.js";
import WorkspacePlan from "../../billing/models/workspace-plan.model.js";
import rollbar from "../../common/utils/rollbar.js";
import UserExpiryUpdateLogs from "../../whitelabel/free-trial-expiry-date-update-logs/model.js";

//
// 🧾 Log helper function
//
async function logUserExpiryUpdate({
  cronRunId = null,
  partnerId = null,
  partnerEmail = null,
  userId = null,
  userEmail = null,
  logType = "info",
  message = null,
  expiryBefore = null,
  expiryAfter = null,
  meta = {},
}) {
  try {
    await UserExpiryUpdateLogs.create({
      cronRunId,
      partnerId,
      partnerEmail,
      userId,
      userEmail,
      logType,
      message,
      expiryBefore,
      expiryAfter,
      meta,
    });
  } catch (err) {
    rollbar.error("Failed to write log to UserExpiryUpdateLogs:", err);
  }
}

//
// 🚀 Main Function
//
export const updateUserExpiry = async (cronRunId = null) => {
  try {
    const expiredFreeTrialPartners = await WorkspacePlan.aggregate([
      { $match: { freeTrialExpiresAt: null } },

      {
        $lookup: {
          from: "users",
          localField: "user",
          foreignField: "_id",
          as: "userData"
        }
      },

      { $unwind: "$userData" },

      { $match: { "userData.isPartner": true } },

      {
        $project: {
          _id: 1,
          user: 1,
          "userData._id": 1,
          "userData.email": 1,
          "userData.isPartner": 1
        }
      }
    ]);
    
    if (!expiredFreeTrialPartners.length) {
      await logUserExpiryUpdate({
        cronRunId,
        logType: "info",
        message: "No partners found with null freeTrialExpiresAt.",
      });
      return;
    }

    // Collect user ObjectIds
    const partnerUserIds = expiredFreeTrialPartners
      .map((p) => p.user && new mongoose.Types.ObjectId(p.user))
      .filter(Boolean);

    // Fetch users under these partners
    const users = await User.find(
      { partnerAccountId: { $in: partnerUserIds }, isDeleted: false },
      { _id: 1, partnerAccountId: 1, email: 1 }
    ).lean();

    // Fetch WorkspacePlans that already have expiry
    const userPlans = await WorkspacePlan.find(
      {
        user: { $in: users?.map((u) => u?._id) },
        freeTrialExpiresAt: { $ne: null },
      },
      { user: 1, freeTrialExpiresAt: 1 }
    ).lean();

    // Build lookup maps
    const userExpiryMap = new Map(
      userPlans?.map((p) => [p?.user?.toString(), p?.freeTrialExpiresAt])
    );

    const partnerExpiryMap = new Map();
    for (const user of users) {
      const expiry = userExpiryMap?.get(user?._id?.toString());
      if (expiry && !partnerExpiryMap?.has(user?.partnerAccountId?.toString())) {
        partnerExpiryMap?.set(user?.partnerAccountId?.toString(), {
          expiry,
          userEmail: user?.email,
          userId: user?._id,
        });
      }
    }

    // Prepare bulk updates + logs
    const bulkOps = [];

    for (const partner of expiredFreeTrialPartners) {
      const partnerData = partnerExpiryMap?.get(partner?.user?.toString());

      let expiryToSet = null;
      let message = "";

      if (partnerData?.expiry) {
        expiryToSet = partnerData?.expiry;
        message = `Updated WorkspacePlan expiry for partner ${partner?._id} from sub-user ${partnerData?.userEmail}`;
      } else {
        // 🗓️ Set expiry 8 months from today if none found
        expiryToSet = new Date();
        expiryToSet.setMonth(expiryToSet.getMonth() + 8);
        message = `No sub-user expiry found. Assigned default expiry (8 months ahead) for partner ${partner?._id}`;
      }

      bulkOps.push({
        updateOne: {
          filter: { _id: partner?._id },
          update: { $set: { freeTrialExpiresAt: expiryToSet } },
        },
      });

      await logUserExpiryUpdate({
        cronRunId,
        partnerId: partner?._id,
        partnerEmail: partner?.userData?.email || null,
        userId: partnerData?.userId || null,
        userEmail: partnerData?.userEmail || null,
        logType: "info",
        message,
        expiryBefore: null,
        expiryAfter: expiryToSet,
        meta: {
          sourceUser: partnerData?.userEmail || "default-expiry-applied",
          assignedExpiry: expiryToSet,
        },
      });
    }

    // Execute updates and log summary
    if (bulkOps.length > 0) {
      await WorkspacePlan.bulkWrite(bulkOps);

      await logUserExpiryUpdate({
        cronRunId,
        logType: "info",
        message: `Successfully updated ${bulkOps?.length} WorkspacePlans with expiry dates (including defaults).`,
      });
    } else {
      await logUserExpiryUpdate({
        cronRunId,
        logType: "info",
        message: "No WorkspacePlans required updates.",
      });
    }
  } catch (error) {
    rollbar.error(`Error in updateUserExpiry: ${error.message}`);

    await logUserExpiryUpdate({
      cronRunId,
      logType: "error",
      message: `Error in updateUserExpiry: ${error.message}`,
      meta: { stack: error.stack },
    });
  }
};
