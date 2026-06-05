import * as leadApiService from './leadsApi.service.js';
import rollbar from "../../common/utils/rollbar.js";
import { CreateErrorResponse, CreateSuccessResponse } from "../responseHelper.js";

export async function addLead(req, res) {
  try {
    const { campaignId, contacts } = req.body;
    const workspaceId = req.workspace._id;

    if (!Array.isArray(contacts) || contacts.length === 0) {
      return res
        .status(400)
        .json(CreateErrorResponse("contacts should be a non-empty array"));
    }

    const result = await leadApiService.updateLeads(campaignId, workspaceId, contacts);

    if (result?.status === 'success') {
      return res.status(200).json(
        CreateSuccessResponse('Contacts added to campaign successfully', result?.data),
      );
    } else {
      return res
        .status(404)
        .json(CreateErrorResponse(result?.message || "Failed to update contacts"));
    }
  } catch (error) {
    rollbar.error("Error adding contacts into campaign", error);
    return res
      .status(error?.status || 500)
      .json(CreateErrorResponse(error?.message || "contacts cannot be added"));
  }
}

export async function deleteLead(req, res) {
  try {
    const { campaignId, deleteList } = req.body;
    const result = await leadApiService.deleteLead(campaignId, deleteList);

    if (result?.status === 'success') {
      return res.status(200).json(
        CreateSuccessResponse('Contacts deleted from campaign successfully'),
      );
    } else {
      return res
        .status(404)
        .json(CreateErrorResponse(result.message || "Failed to delete contacts"));
    }
  } catch (error) {
    rollbar.error("Error deleting contact from campaign", error);
    return res
      .status(error?.status || 500)
      .json(CreateErrorResponse(error?.message || "contacts cannot be deleted"));
  }
}

export async function getLead(req, res) {
  try {
    const { email, campaignId } = req.query;
    const result = await leadApiService.getLead(email, campaignId);

    if (result?.status === 'success') {
      return res.status(200).json(
        CreateSuccessResponse('Lead fetched successfully', result.lead),
      );
    } else {
      return res
        .status(404)
        .json(CreateErrorResponse(result.message || "Failed to fetch lead"));
    }

  } catch (error) {
    rollbar.error("Error getting contact", error);
    return res
      .status(error?.status || 500)
      .json(CreateErrorResponse(error?.message || "contacts cannot be fetched"));
  }
}

export async function updateLeadStatus(req, res) {
  try {
    const { campaign_id, email, new_status } = req.body;
    const result = await leadApiService.updateLeadStatus(campaign_id, email, new_status);

    if (result?.status === 'success') {
      return res.status(200).json(
        CreateSuccessResponse('Lead status updated successfully', result?.leadStatus),
      );
    } else {
      return res
        .status(404)
        .json(CreateErrorResponse(result.message || "Failed to update contact status"));
    }

  } catch (error) {
    rollbar.error("Error updating contact status", error);
    return res
      .status(error?.status || 500)
      .json(CreateErrorResponse(error?.message || "contacts status cannot be updated"));
  }
}

export async function updateLeadVariable(req, res) {
  try {
    const { campaignId, email, variables } = req.body;
    const result = await leadApiService.updateLeadVariable(campaignId, email, variables);

    if (result?.status === 'success') {
      return res.status(200).json(
        CreateSuccessResponse('Lead variables updated successfully', result?.data),
      );
    } else {
      return res
        .status(404)
        .json(CreateErrorResponse(result.message || "Failed to update lead variables"));
    }

  } catch (error) {
    rollbar.error("Error updating lead variables", error);
    return res
      .status(error?.status || 500)
      .json(CreateErrorResponse(error?.message || "Lead variables cannot be updated"));
  }
}

export async function setLeadVariable(req, res) {
  try {
    const { campaignId, email, variables } = req.body;
    const result = await leadApiService.setLeadVariable(campaignId, email, variables);

    if (result?.status === 'success') {
      return res.status(200).json(
        CreateSuccessResponse('Lead variables set successfully', result.data),
      );
    } else {
      return res
        .status(404)
        .json(CreateErrorResponse(result.message || "Failed to set lead variables"));
    }

  } catch (error) {
    rollbar.error("Error setting lead variables", error);
    return res
      .status(error?.status || 500)
      .json(CreateErrorResponse(error?.message || "Lead variables cannot be set"));
  }
}

export async function deleteLeadVariable(req, res) {
  try {
    const { campaignId, email, variables } = req.body;
    const result = await leadApiService.deleteLeadVariable(campaignId, email, variables);

    if (result?.status === 'success') {
      return res.status(200).json(
        CreateSuccessResponse('Lead variables deleted successfully', result?.leadStatus),
      );
    } else {
      return res
        .status(404)
        .json(CreateErrorResponse(result.message || "Failed to delete lead variables"));
    }

  } catch (error) {
    rollbar.error("Error deleting lead variables", error);
    return res
      .status(error?.status || 500)
      .json(CreateErrorResponse(error?.message || "Lead variables cannot be deleted"));
  }
}