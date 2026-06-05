import * as accountsApiService from "./accountApi.service.js";
import WarmupStatus from "../../account/enum/warmup-status.enum.js";
import rollbar from "../../common/utils/rollbar.js";
import { CreateErrorResponse, CreateSuccessResponse } from "../responseHelper.js";

export async function getAccountsList(req, res) {
  const {
    skip = 0,
    limit = 10,
  } = req?.query;

  const workspaceId = req.workspace._id;
  try {

    const query = {
      workspaceId: workspaceId,
    };
    const options = {
      offset: parseInt(skip),
      limit: parseInt(limit),
      sort: { createdAt: -1 }
    };
    const accounts = await accountsApiService.getAccountsPaginatedList(query, options);
    if (!accounts) {
      return res
        .status(404)
        .json(CreateErrorResponse('Accounts not found'));
    }
    const { docs } = accounts;

    return res.status(200).json(
      CreateSuccessResponse('Accounts fetched successfully', docs),
    );

  } catch (error) {
    rollbar.error("Error fetching accounts", error);
    return res
      .status(error?.status || 500)
      .json(CreateErrorResponse('Error fetching accounts'));
  }
}
export async function getAccountStatus(req, res) {
  try {
    const { email } = req?.query;
    const workspaceId = req.workspace._id;
    
    const account = await accountsApiService.getAccountStatus(email, workspaceId);
    if (!account?.account) {
      return res
        .status(404)
        .json(CreateErrorResponse('Accounts not found'));
    }
    return res.status(200).json(
      CreateSuccessResponse('Accounts status fetched successfully', account),
    );
  } catch (error) {
    rollbar.error("Error fetching account email", error);
    return res
      .status(error?.status || 500)
      .json(CreateErrorResponse("Account not found"));
  }
}

export async function getAccountVitals(req, res) {
  try {
    const { accounts } = req.body;
    const workspaceId = req.workspace._id;
    
    const dnsVital = await accountsApiService.getAccountVitals(accounts, workspaceId);
    if (!dnsVital) {
      return res
        .status(404)
        .json(CreateErrorResponse('DNS Vitals not found'));
    }
    return res.status(200).json(
      CreateSuccessResponse('Details fetched successfully', dnsVital),
    );
  } catch (error) {
    rollbar.error("Error testing Account Vitals", error);
    return res
      .status(error?.status || 500)
      .json(CreateErrorResponse("Account not found"));
  }
}

export async function enableWarmup(req, res) {
  try {
    const { email } = req.body;
    const workspaceId = req.workspace._id;

    const result = await accountsApiService.updateAccount(email, WarmupStatus.Enabled, workspaceId);

    if (result?.status === 'success') {
      return res.status(200).json(
        CreateSuccessResponse('Warmup enabled successfully', result?.account),
      );
    } else if (result?.status === 'blocked') {
      return res
        .status(400)
        .json(CreateErrorResponse(result?.message));
    } else {
      return res
        .status(404)
        .json(CreateErrorResponse(result?.message));
    }
  } catch (error) {
    rollbar.error("Error Account enable warmup", error);
    return res
      .status(error?.status || 500)
      .json(CreateErrorResponse("Account not found"));
  }
}

export async function pauseWarmup(req, res) {
  try {
    const { email } = req.body;
    const workspaceId = req.workspace._id;

    const result = await accountsApiService.updateAccount(email, WarmupStatus.Paused, workspaceId);

    if (result?.status === 'success') {
      return res.status(200).json(
        CreateSuccessResponse('Warmup paused successfully', result?.account),
      );
    } else {
      return res
        .status(404)
        .json(CreateErrorResponse(result?.message));
    }
  } catch (error) {
    rollbar.error("Error Account pause warmup", error);
    return res
      .status(error?.status || 500)
      .json(CreateErrorResponse("Account not found"));
  }
}

export async function deleteAccount(req, res) {
  try {
    const { emails } = req?.body;
    const workspaceId = req.workspace._id;

    const result = await accountsApiService.deleteAccount(emails, workspaceId);

    if (result?.status === 'success') {
      return res.status(200).json(
        CreateSuccessResponse('Accounts deleted successfully'),
      );
    } else {
      return res
        .status(404)
        .json(CreateErrorResponse(result?.message));
    }
  } catch (error) {
    rollbar.error("Error Account Delete", error);
    return res
      .status(error?.status || 500)
      .json(CreateErrorResponse("Account not found"));
  }
}
