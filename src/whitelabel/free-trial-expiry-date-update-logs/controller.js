import UserExpiryUpdateLogs from "./model.js";
import WorkspacePlan from '../../billing/models/workspace-plan.model.js';
import mongoose from 'mongoose';

/**
 * GET /api/logs/expiry-updates
 * Query Params:
 *  - date (optional): YYYY-MM-DD
 *  - from, to (optional): date range
 */
export const getUserExpiryUpdateLogs = async (req, res) => {
  try {
    const { date, from, to } = req.query;

    let startDate, endDate;

    if (date) {
      // single-day filter
      startDate = new Date(date);
      endDate = new Date(date);
      endDate.setDate(endDate.getDate() + 1);
    } else if (from && to) {
      startDate = new Date(from);
      endDate = new Date(to);
      endDate.setDate(endDate.getDate() + 1);
    } else {
      // default: last 7 days
      endDate = new Date();
      startDate = new Date();
      startDate.setDate(endDate.getDate() - 7);
    }

    // fetch logs in range
    const logs = await UserExpiryUpdateLogs.find({
      createdAt: { $gte: startDate, $lt: endDate },
    })
      .sort({ createdAt: -1 })
      .lean();

    if (!logs.length) {
      return res.status(200).json({
        success: true,
        message: "No logs found for the given date range.",
        data: [],
      });
    }

    // Group logs by cronRunId
    const grouped = {};
    for (const log of logs) {
      const key = log.cronRunId || "manual_or_unknown";
      if (!grouped[key]) grouped[key] = [];
      grouped[key].push(log);
    }

    // Prepare response
    const result = Object.entries(grouped).map(([cronRunId, entries]) => {
      const runStart = entries[entries.length - 1].createdAt;
      const runEnd = entries[0].createdAt;
      const totalUpdates = entries.filter(e =>
        e.message?.includes("Updated WorkspacePlan expiry")
      ).length;

      return {
        cronRunId,
        runStart,
        runEnd,
        totalLogs: entries.length,
        totalUpdates,
        entries,
      };
    });

    res.status(200).json({
      success: true,
      message: "Logs fetched successfully.",
      data: result,
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      message: "Internal server error.",
      error: error.message,
    });
  }
};

export const updateExpiryUpdatedforOtherUsers = async (req, res) => {
  try {
    // get unique partnerIds directly from DB
    const partnerIds = await UserExpiryUpdateLogs.distinct('partnerId', { partnerId: { $ne: null } });

    // normalize and convert to ObjectId (defensive string conversion)
    const objectIds = partnerIds
      .map(id => {
        if (!id) return null;
        return new mongoose.Types.ObjectId(String(id));
      })
      .filter(Boolean);

    const updateWorkSpacePlan = await WorkspacePlan.updateMany(
      { _id: { $in: objectIds } },
      { $set: { freeTrialExpiresAt: null } }
    );

    // log result
    await UserExpiryUpdateLogs.create({
      cronRunId: null,
      partnerId: null,
      partnerEmail: null,
      userId: null,
      userEmail: null,
      logType: "info",
      message: "Updated WorkspacePlan expiry for other users to null",
      expiryBefore: null,
      expiryAfter: null,
      meta: { partnerIds, updateWorkSpacePlan },
    });

    res.status(200).json({
      success: true,
      message: "The Expiry Is Updated Successfully for other users",
      data: { partnerIds, updateWorkSpacePlan },
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      message: "Internal server error.",
      error: error.message,
    });
  }
};
