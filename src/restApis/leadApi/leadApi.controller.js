import rollbar from '../../common/utils/rollbar.js';
import * as leadApiService from './leadApi.service.js'
import { CreateErrorResponse, CreateSuccessResponse } from "../responseHelper.js";

export async function getFilterLead(req, res) {
  try {
    const { searchParams } = req?.body;
    const workspaceId = req.workspace._id;

    const filteredParams = Object.fromEntries(
      Object.entries(searchParams).filter(([_, value]) => {
        if (value == null) return false;

        if (Array.isArray(value)) {
          const nonNullArray = value.filter((v) => v != null);
          return nonNullArray.length > 0;
        }

        return true;
      })
    );
    const result = await leadApiService.getSearchedLead(filteredParams, workspaceId);

    if (result?.status === 'success') {
      return res.status(200).json(
        CreateSuccessResponse('People data fetched successfully', { data: result?.records, totalRecords: result?.totalRecords, currentPage: result?.currentPage, credits: result?.credits, searchAfter: result?.search_after, perPage: result?.perPage }),
      );
    } else {
      return res
        .status(404)
        .json(CreateErrorResponse(result.message || "Failed to retrieve people"));
    }

  } catch (error) {
    rollbar.error("Error getting people", error);
    return res
      .status(error?.status || 500)
      .json(CreateErrorResponse(error?.message || "People cannot be shown"));
  }
}


export async function getFilterCompany(req, res) {
  try {
    const { searchParams } = req?.body;
    const workspaceId = req.workspace._id;

    const filteredParams = Object.fromEntries(
      Object.entries(searchParams).filter(([_, value]) => {
        if (value == null) return false;

        if (Array.isArray(value)) {
          const nonNullArray = value.filter((v) => v != null);
          return nonNullArray.length > 0;
        }

        return true;
      })
    );

    const result = await leadApiService.getFilterCompany({ filteredParams, workspaceId });
    if (result?.status === 'success') {
      return res.status(200).json(
        CreateSuccessResponse('Company data fetched successfully', { data: result.records, totalRecords: result?.totalRecords, currentPage: result?.currentPage, credits: result?.credits, perPage: result?.perPage }),
      );
    } else {
      return res
        .status(404)
        .json(CreateErrorResponse(result.message || "Failed to retrieve leads"));
    }

  } catch (error) {
    rollbar.error("Error getting lead", error);
    return res
      .status(error?.status || 500)
      .json(CreateErrorResponse(error?.message || "Leads cannot be shown"));
  }
}

export async function getVerifyLeads(req, res) {
  try {
    const searchParams = req?.body;
    const workspaceId = req.workspace._id;

    const filteredParams = Object.fromEntries(
      Object.entries(searchParams).filter(([_, value]) => {
        if (value == null) return false;

        if (Array.isArray(value)) {
          const nonNullArray = value.filter((v) => v != null);
          return nonNullArray.length > 0;
        }

        return true;
      })
    );

    const result = await leadApiService.getVerifiedLead({ filteredParams, workspaceId });
    if (result?.status === 'success') {
      return res.status(200).json(
        CreateSuccessResponse('Verified leads data fetched successfully', result.records),
      );
    } else {
      return res
        .status(404)
        .json(CreateErrorResponse(result.message || "Failed to retrieve people"));
    }

  } catch (error) {
    rollbar.error("Error getting people", error);
    return res
      .status(error?.status || 500)
      .json(CreateErrorResponse(error?.message || "People cannot be shown"));
  }
}

export async function getLeadsEnrichment(req, res) {
  try {
    const { email } = req?.body;
    const workspaceId = req.workspace._id;

    const result = await leadApiService.getLeadsEnrichment({ leadId: email, workspaceId });

    if (result?.status === "success") {
      return res.status(200).json(
        CreateSuccessResponse('Lead enrichment data fetched successfully', result.records),
      );
    } else {
      return res
        .status(404)
        .json(CreateErrorResponse(result.message || "Failed to retrieve people"));
    }
  } catch (error) {
    rollbar.error("Error getting people", error);
    return res
      .status(error?.status || 500)
      .json(CreateErrorResponse(error?.message || "People cannot be shown"));
  }
}

export async function getEnrichment(req, res) {
  try {
    const { leadIds, type, page, perPage } = req?.body;
    const workspaceId = req.workspace._id;

    if (!Array.isArray(leadIds) || leadIds.length === 0) {
      return res
        .status(400)
        .json(CreateErrorResponse('leadIds must be a non-empty array'));
    }

    const result = await leadApiService.getEnrichment({ leadIds: leadIds, workspaceId, type, page, perPage });

    if (result?.status === "success") {
      return res.status(200).json(
        CreateSuccessResponse('Enrichment data fetched successfully', result.records),
      );
    } else {
      return res
        .status(404)
        .json(CreateErrorResponse(result.message || "Failed to retrieve people"));
    }
  } catch (error) {
    rollbar.error("Error getting people", error);
    return res
      .status(error?.status || 500)
      .json(CreateErrorResponse(error?.message || "People cannot be shown"));
  }
}
