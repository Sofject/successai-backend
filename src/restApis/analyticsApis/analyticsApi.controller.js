import * as analyticsApiService from "./analyticsApi.service.js";
import { CreateErrorResponse, CreateSuccessResponse } from "../responseHelper.js";

export async function getCampaignAnalyticsGraphData(req, res) {
  const { campaignId } = req?.query;
  const workspaceId = req.workspace._id;

  const data = await analyticsApiService.getCampaignAnalyticsGraphData(campaignId, workspaceId);
  if (data?.status === 'success') {
    return res.status(200).json(
      CreateSuccessResponse('Campaign analytics graph data fetched successfully', data?.result),
    );
  } else {
    return res
      .status(data?.returnStatus)
      .json(CreateErrorResponse(data?.message));
  }
}

export async function getCampaignCountData(req, res) {
  const { campaignId, startDate, endDate } = req?.query;
  const workspaceId = req.workspace._id;

  const data = await analyticsApiService.getCampaignCountData(campaignId, startDate, endDate, workspaceId);
  if (data?.status === 'success') {
    return res.status(200).json(
      CreateSuccessResponse('Campaign count data fetched successfully', data?.result),
    );
  } else {
    return res
      .status(data?.returnStatus)
      .json(CreateErrorResponse(data?.message));
  }
}

export async function getAccountData(req, res) {
  const { email, startDate, endDate } = req?.query;
  const workspaceId = req.workspace._id;

  const data = await analyticsApiService.getAccountSummaryData(email, startDate, endDate, workspaceId);
  if (data?.status === 'success') {
    return res.status(200).json(
      CreateSuccessResponse('Account summary data fetched successfully', data?.result),
    );
  } else {
    return res
      .status(data?.returnStatus)
      .json(CreateErrorResponse(data?.message));
  }
}

export async function getCampaignEmailSentToday(req, res) {
  const { email } = req?.query;
  const workspaceId = req.workspace._id;

  const data = await analyticsApiService.getCampaignEmailSentTodayCount(email, workspaceId);
  if (data?.status === 'success') {
    return res.status(200).json(
      CreateSuccessResponse('Campaign emails sent today fetched successfully', data?.result),
    );
  } else {
    return res
      .status(data?.returnStatus)
      .json(CreateErrorResponse(data?.message));
  }
}