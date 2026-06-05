
import * as workSpaceService from "./workSpace.service.js"
import Campaign from "../campaigns/models/campaign.model.js";
import mongoose from 'mongoose';
const { connection } = mongoose;
import WorkSpace from "./models/workSpace.model.js";
import WorkspacePlan from "../billing/models/workspace-plan.model.js";
import { withSentry } from "../common/utils/sentry.js";

export async function UsercheckLeads(req, res) {
  const { userId } = req.params;

  // Validate userId
  if (!mongoose.Types.ObjectId.isValid(userId)) {
    return res.status(400).json({
      success: false,
      message: 'Invalid User ID. It must be 24 characters long.',
      leadsCredits: null,
    });
  }
  try {
    const workspaces = await WorkSpace.find({ createdBy: userId });
    if (!workspaces || workspaces.length === 0) {
      return res.status(404).json({
        success: false,
        message: 'No workspaces found for the given user.',
        leadsCredits: 0,
      });
    }
    const workspaceIds = workspaces.map(workspace => workspace._id);
    const workspacePlanUsageRecords = await WorkspacePlan.find({ workspace: { $in: workspaceIds } });
    const planUsageRecords = workspacePlanUsageRecords.planUsage;
    const totalLeadsCredits = planUsageRecords.reduce((acc, plan) => acc + (plan.leadsCredits || 0), 0);

    return res.status(200).json({
      success: true,
      leadsCredits: totalLeadsCredits,
    });
  } catch (error) {
    const statusCode = error.statusCode || 500;
    return res.status(statusCode).json({
      success: false,
      message: 'Server error while retrieving leads credits: ' + error.message,
      leadsCredits: null,
    });
  }
};

export async function checkLeads(req, res) {
  const { WorkSpaceId } = req.params;

  if (!mongoose.Types.ObjectId.isValid(WorkSpaceId)) {
    return res.status(400).json({
      success: false,
      message: 'Invalid Workspace ID. It must be 24 characters long.',
      leadsCredits: null,
    });
  }
  try {

    const workspacePlan = await WorkspacePlan.findOne({ workspace: WorkSpaceId });
    const planUse = workspacePlan.planUsage;

    if (!planUse) {
      return res.status(404).json({
        success: false,
        message: 'No plan found for the given workspace.',
        leadsCredits: null,
      });
    }
    return res.status(200).json({
      success: true,
      leadsCredits: planUse.leadsCredits,
    });
  } catch (error) {
    const statusCode = error.statusCode || 500;
  }

  try {

    const workspacePlan = await WorkspacePlan.findOne({ workspace: WorkSpaceId });
    const planUse = workspacePlan.planUsage;

    if (!planUse) {
      return res.status(404).json({
        success: false,
        message: 'No plan found for the given workspace.',
        leadsCredits: null,
      });
    }
    return res.status(200).json({
      success: true,
      leadsCredits: planUse.leadsCredits,
    });
  } catch (error) {
    const statusCode = error.statusCode || 500;

    return res.status(statusCode).json({
      success: false,
      message: 'Server error while checking leads credits.',
      leadsCredits: null,
    });
  }
}

export async function getWorkSpaces(req, res) {
  try {
    const { userId } = req.params;
    const workSpaces = await WorkSpace.find({ createdBy: userId }, { name: 1, _id: 1 });

    if (!workSpaces || workSpaces.length === 0) {
      return res.status(404).json({
        success: false,
        message: 'No workspace found for this user.',
        data: null
      });
    }
    const campaigns = await Campaign.find({ createdBy: userId }, { name: 1, _id: 1 });

    return res.status(200).json({
      success: true,
      message: 'Workspace retrieved successfully.',
      data: workSpaces,
      campaigns: campaigns
    });
  } catch (error) {
    const statusCode = error.statusCode || 500;
    return res.status(statusCode).json({
      success: false,
      message: 'Server error while fetching workspace.',
      data: null
    });
  }


}

// chome Extetion


export const createWorkSpace = withSentry(
  "workSpace.controller.createWorkSpace", "Create WorkSpace",
  "workspace-controller", "create-workspace",
  async (req, res) => {
    const { alreadyExit, workSpace } = await workSpaceService.addWorkSpace(req?.body, req?.user);
    if (alreadyExit) {
      res.send({ message: "Workspace with same name already exist", workSpace });
    } else {
      res.send({ message: "Workspace created", workSpace });
    }
  },
);

export const getAllWorkSpaces = withSentry(
  "workSpace.controller.getAllWorkSpaces", "Get All WorkSpaces",
  "workspace-controller", "get-all-workspaces",
  async (req, res) => {
    const workSpaces = await workSpaceService.getAll(req?.user);
    res.send(workSpaces);
  },
);

export const getCurrentWorkSpace = withSentry(
  "workSpace.controller.getCurrentWorkSpace", "Get Current WorkSpace",
  "workspace-controller", "get-current-workspace",
  async (req, res) => {
    const id = req?.params?.id;
    const workSpace = await workSpaceService.getCurrentWorkSpace(id);
    res.send(workSpace);
  },
  { getAttributes: (req) => ({ workspaceId: req?.params?.id }) },
);

export const deleteWorkSpace = withSentry(
  "workSpace.controller.deleteWorkSpace", "Delete WorkSpace",
  "workspace-controller", "delete-workspace",
  async (req, res) => {
    const workSpace = await workSpaceService.deleteWorkSpace(req?.params?.id, req?.user);
    res.send({ message: "workSpace deleted", workSpace });
  },
  { getAttributes: (req) => ({ workspaceId: req?.params?.id }) },
);

export const updateWorkSpace = withSentry(
  "workSpace.controller.updateWorkSpace", "Update WorkSpace",
  "workspace-controller", "update-workspace",
  async (req, res) => {
    const { alreadyExit, workSpace } = await workSpaceService.updateWorkSpace(
      req.params.id,
      req.body,
      req.user
    );
    if (alreadyExit) {
      res.send({ message: "Workspace with same name already exist", workSpace });
    } else {
      res.send({ message: "Workspace updated", workSpace });
    }
  },
  { getAttributes: (req) => ({ workspaceId: req.params.id }) },
);

export const updateWorkSpaceStatus = withSentry(
  "workSpace.controller.updateWorkSpaceStatus", "Update WorkSpace Status",
  "workspace-controller", "update-workspace-status",
  async (req, res) => {
    const { updatedWorkspace, currentPlan } = await workSpaceService.setActiveWorkspace(
      req?.body?.workspaceId,
      req?.user
    );
    res.send({ updatedWorkspace, currentPlan });
  },
  { getAttributes: (req) => ({ workspaceId: req?.body?.workspaceId }) },
);

export async function sendInvitation(req, res) {
  const { email, role } = req?.body;
  const id = req?.params?.id;
  const response = await workSpaceService.sendInvitation(id, email, role, req?.user);
  res.send({ ...response });
}

export const getSingleWorkspace = withSentry(
  "workSpace.controller.getSingleWorkspace", "Get Single Workspace",
  "workspace-controller", "get-single-workspace",
  async (req, res) => {
    const email = req?.query?.email;
    const workspaceId = req?.params?.id;
    const workSpace = await workSpaceService.getSingleWorkSpace(workspaceId, email);
    res.send(workSpace);
  },
  { setUser: false, getAttributes: (req) => ({ workspaceId: req?.params?.id }) },
);

export const statusInvitation = withSentry(
  "workSpace.controller.statusInvitation", "Status Invitation",
  "workspace-controller", "status-invitation",
  async (req, res) => {
    const { token, status } = req?.body;
    const result = await workSpaceService.statusInvitation(token, status);
    res.send(result);
  },
  { setUser: false, getAttributes: (req) => ({ status: req?.body?.status }) },
);

export const getInvitation = withSentry(
  "workSpace.controller.getInvitation", "Get Invitation",
  "workspace-controller", "get-invitation",
  async (req, res) => {
    const invitationId = req?.params?.id;
    const invitation = await workSpaceService.getSingleInvitation(invitationId);
    res.send(invitation);
  },
  { setUser: false, getAttributes: (req) => ({ invitationId: req?.params?.id }) },
);

export const getMembers = withSentry(
  "workSpace.controller.getMembers", "Get Members",
  "workspace-controller", "get-members",
  async (req, res) => {
    const { status, id, page, limit, search, sortBy, order } = req?.query;
    const members = await workSpaceService.getMembers(status, id, { page, limit, search, sortBy, order });
    res.send(members);
  },
  { setUser: false, getAttributes: (req) => ({ workspaceId: req?.query?.id, status: req?.query?.status }) },
);

export const deleteMember = withSentry(
  "workSpace.controller.deleteMember", "Delete Member",
  "workspace-controller", "delete-member",
  async (req, res) => {
    const member = await workSpaceService.deleteMember(req?.params?.id);
    res.send({ message: "Member deleted", member });
  },
  { getAttributes: (req) => ({ memberId: req?.params?.id }) },
);

export const updateMemberRole = withSentry(
  "workSpace.controller.updateMemberRole", "Update Member Role",
  "workspace-controller", "update-member-role",
  async (req, res) => {
    const updatedMember = await workSpaceService.updateMemberRole(
      req?.params?.id,
      req?.body
    );
    res.send({ message: "Member role updated", member: updatedMember });
  },
  { getAttributes: (req) => ({ memberId: req?.params?.id }) },
);

export const leaveWorkspace = withSentry(
  "workSpace.controller.leaveWorkspace", "Leave Workspace",
  "workspace-controller", "leave-workspace",
  async (req, res) => {
    const { email, workspaceId } = req?.body;
    await workSpaceService.leaveWorkspace(email, workspaceId);
    res.send({ message: "Leave workspace successfully" });
  },
  { getAttributes: (req) => ({ workspaceId: req?.body?.workspaceId }) },
);
