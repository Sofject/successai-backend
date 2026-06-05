import * as authService from "../../auth/auth.service.js"
import * as customPlanService from "../../whitelabel/custom-plans/service.js";
import rollbar from '../../common/utils/rollbar.js';
import User from '../../user/models/user.model.js';
import * as partnerService from '../../whitelabel/partners/sub-users/service.js'
import { CreateErrorResponse, CreateSuccessResponse } from "../responseHelper.js";

export async function register(req, res) {
  try {
    const workspaceId = req.workspace._id;
    const partnerUser = await getPartnerUser(req.body?.partnerAccountId, workspaceId);
    if (!partnerUser) {
      return res
        .status(400)
        .json(CreateErrorResponse("Invalid Api Key."));
    }
    const { authToken, stripeCustomerId } = await authService.register(req.body);
    return res.status(200).json(
      CreateSuccessResponse("Successfully Registered", { authToken, stripeCustomerId }),
    );
  } catch (error) {
    rollbar.error('Failed to create custom plan.', error);
    return res
      .status(error.status || 500)
      .json(CreateErrorResponse(error.message || 'An unexpected error occurred'));
  }
}

export async function createCustomPlan(req, res) {
  try {
    const workspaceId = req.workspace._id;
    const _id = req?.user?.partnerAccountId ? req?.user?.partnerAccountId : req?.user?._doc?._id;
    const customPlan = await customPlanService.createCustomPlan({ ...req.body, createdBy: _id }, workspaceId);
    return res.status(customPlan.status).json(
      CreateSuccessResponse(customPlan.message, customPlan.data),
    );
  } catch (error) {
    rollbar.error('Failed to create custom plan.', error);
    return res
      .status(error.status || 500)
      .json(CreateErrorResponse(error.message || 'An unexpected error occurred'));
  }
}

export async function assignPlan(req, res) {
  try {
    const partnerId = req.user.isTeamMember ? req.user.partnerAccountId : req.user._doc._id;
    const workspaceId = req.workspace._id;
    const partnerUser = await getPartnerUser(partnerId, workspaceId);
    if (!partnerUser) {
      return res
        .status(400)
        .json(CreateErrorResponse("Invalid Api Key."));
    }
    const user = await partnerService.assignPlan(partnerId.toString(), req.params.subUserId, req.params.planId);
    return res.status(user.status).json(
      CreateSuccessResponse(user.message),
    );
  } catch (error) {
    return res
      .status(error.status || 500)
      .json(CreateErrorResponse(error.message || 'An unexpected error occurred'));
  }
}

export async function getCustomPlanDetailsByPartnerId(req, res) {
  const partnerId = req?.user?.partnerAccountId ? req?.user?.partnerAccountId : req?.user?._doc?._id;
  const workspaceId = req.workspace._id;
  try {
    const partnerUser = await getPartnerUser(partnerId, workspaceId);
    if (!partnerUser) {
      return res
        .status(400)
        .json(CreateErrorResponse("Invalid Api Key."));
    }

    const customPlan = await customPlanService.getPlanDetailsByPartnerId(partnerUser._id);
    if (!customPlan) {
      return res
        .status(404)
        .json(CreateErrorResponse("No Custom Plan Found."));
    }
    return res.status(200).json(
      CreateSuccessResponse('Custom Plan Fetch Successfully.', customPlan),
    );
  } catch (error) {
    rollbar.error('Failed to retrieve Custom Plan Details.', error);
    return res
      .status(error.status || 500)
      .json(CreateErrorResponse(error.message || 'An unexpected error occurred'));
  }
}

export async function getUserByEmailId(req, res) {
  try {
    const workspaceId = req.workspace._id;
    const email = req.params.email;
    const partnerUser = await User.findOne({ currentWorkspace: workspaceId });
    const response = await authService.getUser(email, partnerUser._id);
    return res.status(200).json(
      CreateSuccessResponse('User fetched successfully', response),
    );
  } catch (error) {
    rollbar.error('Failed to retrieve Custom Plan Details.', error);
    return res
      .status(error.status || 500)
      .json(CreateErrorResponse(error.message || 'An unexpected error occurred'));
  }
}

async function getPartnerUser(partnerAccountId, workspaceId) {
  return await User.findOne({ _id: partnerAccountId, currentWorkspace: workspaceId });
}