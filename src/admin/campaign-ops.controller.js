import { diagnoseCampaignOps, getCampaignOpsOverview } from "./campaign-ops.service.js";
import logger from "../common/utils/logger.js";

export async function getCampaignOperationsOverview(req, res) {
  try {
    const overview = await getCampaignOpsOverview(req.query || {});
    res.status(200).json({
      success: true,
      data: overview,
    });
  } catch (error) {
    const statusCode = Number(error?.statusCode || 500);
    logger.error("[CampaignOps] Overview request failed", {
      statusCode,
      query: req.query,
      error: error?.message || error,
    });
    res.status(statusCode).json({
      success: false,
      message: error?.message || "Failed to load campaign operations overview",
    });
  }
}

export async function diagnoseCampaignOperations(req, res) {
  try {
    const diagnosis = await diagnoseCampaignOps(req.query || {});
    res.status(200).json({
      success: true,
      data: diagnosis,
    });
  } catch (error) {
    const statusCode = Number(error?.statusCode || 500);
    logger.error("[CampaignOps] Diagnosis request failed", {
      statusCode,
      query: req.query,
      error: error?.message || error,
    });
    res.status(statusCode).json({
      success: false,
      message: error?.message || "Failed to diagnose campaign operations",
    });
  }
}
