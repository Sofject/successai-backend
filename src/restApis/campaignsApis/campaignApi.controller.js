import * as campaignsApiService from "./campaignApi.service.js";
import rollbar from "../../common/utils/rollbar.js";
import CampaignStatus from "../../campaigns/enum/campaign-status.enum.js";
import { CreateErrorResponse, CreateSuccessResponse } from "../responseHelper.js";

export async function getCampaignsList(req, res) {
  const {
    skip = 0,
    limit = 0,
  } = req?.query;
  try {

    const query = {
      workspaceId: req.workspace._id,
    };

    const options = {
      offset: parseInt(skip),
      limit: parseInt(limit),
      select: 'name',
      sort: { createdAt: -1 }
    };

    const campaigns = await campaignsApiService.getCampaignsPaginatedList(query, options);
    if (!campaigns) {
      return res
        .status(404)
        .json(CreateErrorResponse('Campaigns not found'));
    }

    const { docs } = campaigns;

    const campaignNames = docs?.map(campaign => ({
      id: campaign._id,
      name: campaign.name
    }));
    return res.status(200).json(
      CreateSuccessResponse('Campaigns list fetched successfully', campaignNames),
    );
  } catch (error) {
    rollbar.error("Error fetching campaigns", error);
    return res
      .status(error?.status || 500)
      .json(CreateErrorResponse("Error fetching campaigns"));
  }
}

export async function getCampaignName(req, res) {
  try {
    const { campaignId } = req?.query;
    const workspaceId = req.workspace._id;

    const campaign = await campaignsApiService.getCampaignName(campaignId, workspaceId);
    if (!campaign?.campaignId) {
      return res
        .status(404)
        .json(CreateErrorResponse('Campaign not found'));
    }
    return res.status(200).json(
      CreateSuccessResponse('Campaign name fetched successfully', campaign),
    );
  } catch (error) {
    rollbar.error("Error fetching campaign name", error);
    return res
      .status(error?.status || 404)
      .json(CreateErrorResponse("Campaign not found"));
  }
}

export async function getCampaignStatus(req, res) {
  try {
    const { campaignId } = req?.query;
    const workspaceId = req.workspace._id;

    const campaign = await campaignsApiService.getCampaignStatus(campaignId, workspaceId);
    if (!campaign?.campaignId) {
      return res
        .status(404)
        .json(CreateErrorResponse('Campaign not found'));
    }
    return res.status(200).json(
      CreateSuccessResponse('Campaign status fetched successfully', campaign),
    );
  } catch (error) {
    rollbar.error("Error fetching campaign name", error);
    return res
      .status(error?.status || 404)
      .json(CreateErrorResponse("Campaign not found"));
  }
}

export async function setCampaignName(req, res) {
  try {
    const { campaignId, name } = req.body;
    const workspaceId = req.workspace._id;

    const result = await campaignsApiService.setCampaignName(campaignId, name, workspaceId);

    if (result?.status === 'success') {
      return res.status(200).json(
        CreateSuccessResponse('Campaign name set successfully', result?.campaign),
      );
    } else {
      return res
        .status(404)
        .json(CreateErrorResponse(result?.message));
    }
  } catch (error) {
    rollbar.error("Error setting campaign name", error);
    return res
      .status(error?.status || 404)
      .json(CreateErrorResponse("Campaign not found"));
  }
}

export async function getCampaignAccounts(req, res) {
  try {
    const { campaignId } = req?.query;
    const workspaceId = req.workspace._id;

    const campaign = await campaignsApiService.getCampaignAccounts(campaignId, workspaceId);
    if (!campaign) {
      return res
        .status(404)
        .json(CreateErrorResponse('Campaign not found'));
    }
    return res.status(200).json(
      CreateSuccessResponse('Campaign accounts fetched successfully', campaign),
    );
  } catch (error) {
    rollbar.error("Error fetching accounts", error);
    return res
      .status(error?.status || 404)
      .json(CreateErrorResponse("Campaign not found"));
  }
}

export async function addCampaignAccount(req, res) {
  try {
    const { campaignId, email } = req.body;
    const workspaceId = req.workspace._id;

    const result = await campaignsApiService.updateCampaignAccount(campaignId, email, workspaceId);

    if (result?.status === 'success') {
      return res.status(200).json(
        CreateSuccessResponse('Campaign accounts added successfully', result?.campaign),
      );
    } else {
      return res
        .status(404)
        .json(CreateErrorResponse(result?.message));
    }
  } catch (error) {
    rollbar.error("Error setting campaign account", error);
    return res
      .status(error?.status || 404)
      .json(CreateErrorResponse("Campaign not found"));
  }
}

export async function setCampaignAccounts(req, res) {
  try {
    const action = "add"
    const { campaignId, accountList } = req.body;
    const workspaceId = req.workspace._id;

    const result = await campaignsApiService.updateCampaignAccounts(campaignId, accountList, workspaceId, action);

    if (result?.status === 'success') {
      return res.status(200).json(
        CreateSuccessResponse('Campaign accounts added successfully', result?.campaign),
      );
    } else {
      return res
        .status(404)
        .json(CreateErrorResponse(result?.message));
    }
  } catch (error) {
    rollbar.error("Error setting campaign account", error);
    return res
      .status(error?.status || 404)
      .json(CreateErrorResponse("Campaign not found"));
  }
}

export async function removeCampaignAccounts(req, res) {
  try {
    const action = "remove"
    const { campaignId, accountList } = req.body;
    const workspaceId = req.workspace._id;

    const result = await campaignsApiService.updateCampaignAccounts(campaignId, accountList, workspaceId, action);

    if (result?.status === 'success') {
      return res.status(200).json(
        CreateSuccessResponse('Campaign accounts removed successfully', result?.campaign),
      );
    } else {
      return res
        .status(404)
        .json(CreateErrorResponse(result?.message));
    }
  } catch (error) {
    rollbar.error("Error removing campaign accounts", error);
    return res
      .status(error?.status || 404)
      .json(CreateErrorResponse("Campaign not found"));
  }
}

export async function campaignLaunch(req, res) {
  try {
    const { campaignId } = req.body;
    const workspaceId = req.workspace._id;

    const result = await campaignsApiService.campaignUpdate(campaignId, CampaignStatus.Active, workspaceId);

    if (result?.status === 'success') {
      return res.status(200).json(
        CreateSuccessResponse('Campaign launched successfully', result?.campaign),
      );
    } else {
      return res
        .status(404)
        .json(CreateErrorResponse(result?.message));
    }
  } catch (error) {
    rollbar.error("Error updating campaign", error);
    return res
      .status(error?.status || 404)
      .json(CreateErrorResponse("Campaign not found"));
  }
}

export async function campaignPause(req, res) {
  try {
    const { campaignId } = req.body;
    const workspaceId = req.workspace._id;

    const result = await campaignsApiService.campaignUpdate(campaignId, CampaignStatus.Paused, workspaceId);

    if (result?.status === 'success') {
      return res.status(200).json(
        CreateSuccessResponse('Campaign paused successfully', result?.campaign),
      );
    } else {
      return res
        .status(404)
        .json(CreateErrorResponse(result?.message));
    }
  } catch (error) {
    rollbar.error("Error updating campaign", error);
    return res
      .status(error?.status || 404)
      .json(CreateErrorResponse("Campaign not found"));
  }
}

export async function updateSchedule(req, res) {
  try {
    const {
      campaignId,
      startDate,
      endDate,
      schedules,
    } = req.body;

    const workspaceId = req.workspace._id;

    const result = await campaignsApiService.updateSchedule(campaignId, startDate, endDate, schedules, workspaceId);

    if (result?.status === 'success') {
      return res.status(200).json(
        CreateSuccessResponse('Campaign schedule updated successfully', result?.campaign),
      );
    } else {
      return res
        .status(404)
        .json(CreateErrorResponse(result?.message));
    }
  } catch (error) {
    rollbar.error("Error setting campaign schedule", error);
    return res
      .status(error?.status || 404)
      .json(CreateErrorResponse("Campaign not found"));
  }
}

export async function createCampaign(req, res) {
  try {
    const { name, timezone } = req.body;
    const workspaceId = req.workspace._id;

    const campaignResult = await campaignsApiService.createCampaign(name, timezone, workspaceId);

    if (campaignResult?.status === 'fail') {
      return res
        .status(400)
        .json(CreateErrorResponse("Campaign not found"));
    } else if (campaignResult.status === 'success') {
      return res.status(201).json(
        CreateSuccessResponse('Campaign created successfully', { campaignId: campaignResult?.campaign?._id }),
      );
    }
  } catch (error) {
    return res
      .status(error?.status || 500)
      .json(CreateErrorResponse("Campaign not creation failed"));
  }
}

export async function createCampaignSequences(req, res) {
  try {
    const { campaign, body, subject, type, waitDays } = req.body;
    const workspaceId = req.workspace._id;

    const campaignResult = await campaignsApiService.createCampaignSequences(campaign, body, subject, type, workspaceId, waitDays);

    if (campaignResult?.status === 'fail') {
      return res
        .status(400)
        .json(CreateErrorResponse(campaignResult?.message));
    } else if (campaignResult.status === 'success') {
      return res.status(201).json(
        CreateSuccessResponse(campaignResult?.message, campaignResult?.response),
      );
    }
  } catch (error) {
    return res
      .status(500)
      .json(CreateErrorResponse("Failed to process campaign sequence request"));
  }
}

export async function createVariant(req, res) {
  try {
    const { sequenceId, body, subject, type } = req.body;
    const workspaceId = req.workspace._id;

    const sequence = await campaignsApiService.createVariant(
      sequenceId, body, subject, type, workspaceId
    );

    if (sequence?.status === 'fail') {
      return res
        .status(400)
        .json(CreateErrorResponse(sequence?.message));
    } else if (sequence.status === 'success') {
      return res.status(201).json(
        CreateSuccessResponse(sequence?.message, sequence?.response),
      );
    }
  } catch (error) {
    return res
      .status(500)
      .json(CreateErrorResponse("Variant creation failed"));
  }
}

export async function updateSequence(req, res) {
  try {
    const { id } = req.params;
    const { waitDays } = req.body;
    const workspaceId = req.workspace._id;

    const result = await campaignsApiService.updateSequence(workspaceId, id, waitDays);

    if (result.status === 'fail') {
      const statusCode = result.message === 'Sequence not found' ? 404 : 400;
      return res
        .status(statusCode)
        .json(CreateErrorResponse(result?.message));
    }
    return res.status(201).json(
      CreateSuccessResponse(result.message, result.data),
    );
  } catch (error) {
    return res
      .status(500)
      .json(CreateErrorResponse("Internal server error"));
  }
}

export async function deleteSequence(req, res) {
  try {
    const { sequenceId } = req.body;
    const workspaceId = req.workspace._id;

    const result = await campaignsApiService.deleteSequence(workspaceId, sequenceId);

    if (result.status === 'fail') {
      const statusCode = result.message === 'Sequence not found' ? 404 : 400;
      return res
        .status(statusCode)
        .json(CreateErrorResponse(result?.message));
    }

    const { sequence, warningMSG } = result.data;

    let message;
    if (warningMSG) {
      message = `Step ${sequence.step} sequence deleted and ${warningMSG}`;
    } else {
      message = `Step ${sequence.step} sequence deleted.`;
    }

    await campaignsApiService.createCampaignLog({
      campaignId: sequence.campaign,
      logMessage: message
    });

    return res.status(201).json(
      CreateSuccessResponse(message),
    );

  } catch (error) {
    return res
      .status(500)
      .json(CreateErrorResponse("Internal server error"));
  }
}

export async function deleteVariant(req, res) {
  try {
    const { variantId } = req.body;
    const workspaceId = req.workspace._id;

    const result = await campaignsApiService.deleteVariant(variantId, workspaceId);

    if (result.status === 'fail') {
      const statusCode = result.message === 'Variant not found' ? 404 : 400;
      return res
        .status(statusCode)
        .json(CreateErrorResponse(result?.message));
    }

    return res.status(201).json(
      CreateSuccessResponse(result.message),
    );

  } catch (error) {
    return res
      .status(500)
      .json(CreateErrorResponse("Internal server error"));
  }
}