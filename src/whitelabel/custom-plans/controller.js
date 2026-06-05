import * as customPlanService from './service.js';
import rollbar from '../../common/utils/rollbar.js';
import { findById } from '../../user/user.service.js';
import Sentry, { setTag, logger } from '../../common/utils/sentry.js';
import mongoose from "mongoose";
import HttpErrors from 'http-errors';

export async function getCustomPlanDetailsByPartnerId(req, res) {
  
  let PartnerId = req?.user?.partnerAccountId ? req?.user?.partnerAccountId : req?.user?._id;
  let isAdmin = false
  if(req.user.role === "admin"){
    PartnerId = req?.query?.PartnerId
    isAdmin = true;
  }
  
  try {
    const customPlan = await customPlanService.getPlanDetailsByPartnerId(PartnerId, isAdmin);
    if(!customPlan){
      res.status(404).send({message: 'No Custom Plan Found.',customPlan:null});
    }
    res.status(200).send({message: 'Custom Plan Fetch Successfully.',customPlan:customPlan});
  } catch (error) {
    rollbar.error('Failed to retrieve Custom Plan Details.', error);
    throw error;
  }
}

export async function getCustomPlanDetailsById(req, res) {
  const id = req?.params?.id;
  
  try {
    const customPlan = await customPlanService.getPlanDetailsById(id);    
    res.send(customPlan);
  } catch (error) {
    rollbar.error('Failed to retrieve Custom Plan Details.', error);
    throw error;
  }
}

async function findWorkspaceByUserId(user, isCreate) {
  if(user.partnerAccountId) {
    const partner = await findById(user.partnerAccountId).lean();
    if(partner) {
      return partner.currentWorkspace;
    }
    else {
      rollbar.error(`Partner user not found, failed to ${isCreate ? Operations.CREATE : Operations.UPDATE} custom plan.`);
      res.status(404).send({
        message: `Partner user not found, failed to ${isCreate ? Operations.CREATE : Operations.UPDATE} custom plan.`,
      });
    }
  }
  else {
    return user.currentWorkspace;
  }
}


export async function createCustomPlan(req, res) {
  try {
    const _id = req?.user?.partnerAccountId ? req?.user?.partnerAccountId : req?.user?._id;
    let workspace = await findWorkspaceByUserId(req.user, true);
    const customPlan = await customPlanService.createCustomPlan({ ...req.body, createdBy: _id }, workspace);
    res.status(customPlan.status).send({ message: customPlan.message, customPlan: customPlan.data });
  } catch (error) {
    rollbar.error('Failed to create custom plan.', error);
    res.status(error.status || 500).send({
      message: error.message || 'An unexpected error occurred',
    });
  }
}

export async function updateCustomPlan(req, res) {
  try {
    const _id = req?.user?.partnerAccountId ? req?.user?.partnerAccountId : req?.user?._id;
    let workspace = await findWorkspaceByUserId(req.user, false);
    const updatedCustomPlan = await customPlanService.updateCustomPlan(req.params.id, { ...req.body }, workspace, _id);
    res.status(updatedCustomPlan.status).send({ message: updatedCustomPlan.message, updatedCustomPlan: updatedCustomPlan.data });
  } catch (error) {
    rollbar.error('Failed to retrieve Partner Details.', error);
    res.status(error.status || 500).send({
      message: error.message || 'An unexpected error occurred',
    });
  }
}

export async function deleteCustomPlan(req, res) {
  try {
    const _id = req?.user?.partnerAccountId ? req?.user?.partnerAccountId : req?.user?._id;
    const customPlan = await customPlanService.deleteCustomPlan(req.params.id, _id);
    res.status(customPlan.status).send({ message: customPlan.message, customPlan: customPlan.data });
  } catch (error) {
    rollbar.error('Failed to retrieve Partner Details.', error);
    res.status(error.status || 500).send({
      message: error.message || 'An unexpected error occurred',
    });
  }
}

export async function fixMissingFields(req, res) {
  try {
    const { secretKey } = req.body;
    const response = await customPlanService.fixMissingFields(secretKey);

    res.status(response.status).send({
      message: response.message,
      updatedCount: response.updatedCount || 0,
    });
  } catch (error) {
    rollbar.error('Failed to update missing fields in custom plans.', error);
    res.status(error.status || 500).send({
      message: error.message || 'An unexpected error occurred',
    });
  }
}

export async function getCustomPlanDetailsBySubUser(req, res) {
  return Sentry.startSpan(
    { op: 'whitelabel.controller.getCustomPlanDetailsBySubUser', name: 'Get Custom Plan Details By Sub User' },
    async (span) => {
      setTag('module', 'whitelabel-custom-plans');
      setTag('action', 'get-by-sub-user');
      span.setAttribute('subUserId', req?.params?.subUser);

      const subUserId = req?.params?.subUser;
      if (!mongoose.isValidObjectId(subUserId)) {
        throw new HttpErrors.BadRequest("Invalid subUser ID format");
      }

      const customPlan = await customPlanService.getCustomPlanDetailsBySubUser(subUserId, req.user._id);

      logger.info('Custom plan details fetched by sub user successfully', { data: customPlan, subUserId: subUserId });
      res.send(customPlan);
    },
  );
}
