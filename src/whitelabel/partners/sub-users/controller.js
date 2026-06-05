import * as partnerService from "./service.js";
import {update} from "../../../user/user.service.js";

export async function getAllUsers(req, res) {
  try {
    const _id = req.user.isPartner ? req.user._id : req.user.partnerAccountId; 
    const users = await partnerService.getAllUsers(req.query, _id, req.user);
    res.status(200).json({message: "Users Fetch Successfully",users:users});
  } catch (error) {
    throw error;
  }
}

export async function updateUser(req, res) {
  try {
    const user = await update(req.params.id, req.body, true);
    res.status(200).json({message: "User Updated Successfully",user:user});
  } catch (error) {
    res.status(error.status || 500).send({
      message: error.message || 'An unexpected error occurred',
    });
  }
}

export async function assignPlan(req, res) {
  try {
    const partnerId = req.user.isTeamMember ? req.user.partnerAccountId : req.user._id;
    const user = await partnerService.assignPlan(partnerId.toString(), req.params.subUserId,req.params.planId);
    res.status(user.status).json({message: user.message});
  } catch (error) {
    throw error;
  }
}

export async function getUserPlanUsage(req, res) {
  const partnerId = req.user.isPartner ? req.user._id : req.user.partnerAccountId;
  
  const data = await partnerService.getUserPlanUsage(partnerId);
  res.status(data.status).json({message: data.message, data: data.planUsage});
}

export async function updateUsage(req, res, next) {
  try {
    const data = req.body
    const { _id, isPartner, isTeamMember } = req.user;
    const invoices = await partnerService.usageUpdate(data, { signInUserId: _id, role: isTeamMember ? 'team-member' : (isPartner ? 'partner' : 'user') })
    res.send(invoices)
  } catch (err) {
    next(err)
  }
}

export async function getPlanUsageByUserId(req, res) {
  const {id} = req.params;
  
  const data = await partnerService.getUserPlanUsage(id);
  res.status(data.status).json({message: data.message, data: data.planUsage});
}

export async function removePlan(req, res) {
  try {
    const result = await partnerService.removeAssignedPlan(req.params.subUserId);
    res.status(result.status).json({ message: result.message });
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
}