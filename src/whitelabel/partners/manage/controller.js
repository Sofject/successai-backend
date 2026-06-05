import * as managePartnerService from './service.js';
import {getAllUsers,assignPlan} from "../sub-users/service.js"; 
import rollbar from '../../../common/utils/rollbar.js';
import User from "../../../user/models/user.model.js";

export async function updateUserPartnerStatus(req, res) {
  try {
    await managePartnerService.updateUserPartnerStatus(req.params.id,req.body.isPartnerStatus);
    res.status(200).json({message: "User Partner Status Updated Successfully"});
  } catch (error) {
    rollbar.error('Failed to Update User Partner Status.', error);
    throw error;
  }
}

export async function getPartnersList(req, res) {
  try {
    const partnersList = await managePartnerService.getPartnersList(req);
    res.status(200).json({message: "Partners Fetch Successfully",users:partnersList});
  } catch (error) {
    rollbar.error('Failed to Fetch Partners.', error);
    throw error;
  }
}

export async function configurePartnerAccount(req, res) {
  try {
    const response = await managePartnerService.configurePartnerAccount(req.body,req.user._id);
    res.status(response.status).json({message: response.message});
  } catch (error) {
    rollbar.error('Failed to configure Partner Account', error);
    throw error;
  }
}

export async function getUserByPartnerId(req, res) {
  try {
    let email;
    const users = await getAllUsers(req.query, req.query.partnerId, req.user);
    if(users){
      email = await managePartnerService.getPartnerById(req.query.partnerId);
    }
    res.status(200).json({message: "Users Fetch Successfully", users:users, partnerEmailId:email});
  } catch (error) {
    rollbar.error('Failed to Fetch Users', error);
    throw error;
  }
}

export async function assignPlanToUser(req, res) {
  try {
    const {userId, planId, partnerId} = req.body;
    const workspaceId = await User.findById(partnerId);
    const user = await assignPlan(partnerId, userId, planId,workspaceId.currentWorkspace);
    res.status(user.status).json({message: user.message});
  } catch (error) {
    rollbar.error('Failed to Assign Plan User', error);
    throw error;
  }
}

export async function updateUserDetails(req, res) {
  try {
    const {token} = req.query;
    if(token != process.env.UPDATE_USERS_KEY){
      res.status(401).json({message: "Unauthorized: You do not have permission to update users."});
    } else {
      await managePartnerService.updateUserDetails();
      res.status(200).json({message: "Users Updated Successfully"});
    }
  } catch (error) {
    rollbar.error('Failed to Update Users', error);
    throw error;
  }
}

export async function getCurrentWorkspaceByUserId(req, res){
  try {
    const {id} = req.params;
    const currentWorkspace = await managePartnerService.getCurrentWorkspaceByUserId(id);
    res.status(200).json({currentWorkspace})
  } catch (error) {
    rollbar.error('Failed to get current workspace', error);
    throw error;
  }
}

export async function enablePartnerWithSubUsers(req, res){
  try {
    const {partnerId} = req.body;
    const result = await managePartnerService.enablePartnerWithSubUsers(partnerId);
    res.status(200).json(result)
  } catch (error) {
    rollbar.error('Failed to get current workspace', error);
    throw error;
  }
}