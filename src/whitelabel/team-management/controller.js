import * as whiteLabelTeamManagementService from './service.js'
import rollbar from '../../common/utils/rollbar.js';

export async function sendInvitation(req, res) {
  const { email, permissions } = req.body;
  const response = await whiteLabelTeamManagementService.sendInvitation(email, permissions, req.user);
  res.status(response.status).send({ message: response.message, invitation: response.data });
}


export async function getInvitation(req, res) {
  const invitationToken = req.query.invitationToken;
  const response = await whiteLabelTeamManagementService.getSingleInvitation(invitationToken);
  res.status(response.status).send({ message: response.message, data: response.data, success: response.success });
}

export async function getTeamMemberDetails(req, res) {
  const response = await whiteLabelTeamManagementService.getTeamMemberDetails(req.params.teamMemberId);
  res.status(response.status).send({ message: response.message, success: response.success, data: response.data });
}

export async function listOfTeamMembersAvailableToAssign(req, res) {
  const response = await whiteLabelTeamManagementService.listOfTeamMembersAvailableToAssign(req.user);
  res.status(response.status).send({ message: response.message, success: response.success, data: response.data });
}

export async function cancelTeamMemberInvitation(req, res) {
  const response = await whiteLabelTeamManagementService.cancelTeamMemberInvitation(req.params.teamMemberId);
  res.status(response.status).send({ message: response.message, success: response.success });
}

export async function updateInvitationStatus(req, res) {
  const { token, status, partnerAccountId } = req?.body;
  const result = await whiteLabelTeamManagementService.updateInvitationStatus(token, status, partnerAccountId);
  res.send(result);
}

export async function getMembers(req, res) {
  const response = await whiteLabelTeamManagementService.getMembers(req.query, req.user);
  res.status(response.status).send({ message: response.message, success: response.success, data: response.data });
}

export async function assignTeamMemberToSubUser(req, res) {
  const { subUserId, teamMemberId } = req.params;
  const response = await whiteLabelTeamManagementService.assignTeamMemberToSubUser(subUserId, teamMemberId, req.user);
  res.status(response.status).send({ message: response.message, success: response.success });
}

export async function deleteMember(req, res) {
  const response = await whiteLabelTeamManagementService.deleteMember(req?.params?.teamMemberId,req.user._id,req?.params?.userId,req?.user?.isPartner);
  res.status(response.status).send({ message: response.message, success: response.success });
}

export async function updateMemberPermissions(req, res) {
  const response = await whiteLabelTeamManagementService.updateMemberPermissions(
    req.params.teamMemberId,
    req.body.permissions,
    req.user._id,
    req.params.userId
  );
  const {status,...restData} = response;
  res.status(status).send({...restData});
}

export async function fetchWhiteLabelDetails(req, res) {
  try {
    const details = await whiteLabelTeamManagementService.fetchWhiteLabelDetails(req?.params?.partnerUserId,req?.params?.requestedUserEmailAddress);
    if (!details) {
      return res
        .status(404)
        .send({ message: 'Partner Details not found for this user.' });
    }
    res.status(200).send(details);
  } catch (error) {
    rollbar.error('Failed to retrieve Partner Details.', error);
    throw error;
  }
}

export const getMemberPermissions = async(req, res) => {
  const member = await whiteLabelTeamManagementService.getMemberPermissions(req.user.email);
  res.send({ message: "Member permissions Fetch Successfully", member: member });
}

export const  updateAssignedUsers = async (req, res) => {
  const { teamMemberId,userId,isAdding } = req?.body?.data;
  await whiteLabelTeamManagementService.updateAssignedUsers(teamMemberId,userId,isAdding);
  res.send({ message: "Member permissions updated" });
}

export async function updateMemberEmail(req, res) {
  try{
    const response = await whiteLabelTeamManagementService.updateMemberEmail(req.params.id,req.body);
    res.status(response.status).send({ message: response.message, success: response.success });
  }
  catch(error){
    res.status(error.status || 500).send({
      message: error.message || 'An unexpected error occurred',
    });
  }
}