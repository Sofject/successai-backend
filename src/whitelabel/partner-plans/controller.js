import * as planService from './service.js'
import rollbar from '../../common/utils/rollbar.js';

export async function getPlans(req, res) {
  try {
    const whitelabelPartnerPlan = await planService.getPlans(req.query);
    if(!whitelabelPartnerPlan){
      res.status(404).send({message: 'No Plan Found.',whitelabelPartnerPlan:null});
    }
    res.status(200).send({message: 'Plan Fetch Successfully.',whitelabelPartnerPlan:whitelabelPartnerPlan});
  } catch (error) {
    rollbar.error('Failed to retrieve Plan Details.', error);
    throw error;
  }
}

export async function getPlanById(req, res) {
  try {
    const whitelabelPartnerPlan = await planService.getPlanById(req?.params?.id);
    if(!whitelabelPartnerPlan){
      res.status(404).send({message: 'No Plan Found.',whitelabelPartnerPlan:null});
    }
    res.status(200).send({message: 'Plan Fetch Successfully.',whitelabelPartnerPlan:whitelabelPartnerPlan});
  } catch (error) {
    rollbar.error('Failed to retrieve Plan Details.', error);
    throw error;
  }
}

export async function getAssignedPlanByPartnerId(req, res) {
  try {
    const partnerPlan = await planService.getAssignedPlanByPartnerId(req?.params?.partnerId);
    if(!partnerPlan){
      res.status(200).send({message: 'No Plan Assigened To this User.',partnerPlan:null});
    } else {
      res.status(200).send({message: 'Plan Fetch Successfully.',partnerPlan:partnerPlan});
    }
  } catch (error) {
    rollbar.error('Failed to retrieve Plan Details.', error);
    throw error;
  }
}

export async function createPlan(req, res) {
  try {
    const whitelabelPartnerPlan = await planService.createPlan({ ...req.body, createdBy: req?.user?._id });
    res.status(whitelabelPartnerPlan.status).send({ message: whitelabelPartnerPlan.message, whitelabelPartnerPlan: whitelabelPartnerPlan.data });
  } catch (error) {
    rollbar.error('Failed to create whitelabel partner plan.', error);
    res.status(error.status || 500).send({
      message: error.message || 'An unexpected error occurred',
    });
  }
}

export async function updatePlan(req, res) {
  try {
    const updatedPlan = await planService.updatePlan(req.params.id, { ...req.body }, req?.user?._id);
    res.status(updatedPlan.status).send({ message: updatedPlan.message, updatedPlan: updatedPlan.data });
  } catch (error) {
    rollbar.error('Failed to retrieve Partner Details.', error);
    res.status(error.status || 500).send({
      message: error.message || 'An unexpected error occurred',
    });
  }
}

export async function deletePlan(req, res) {
  try {
    const whitelabelPartnerPlan = await planService.deletePlan(req?.params?.id);
    res.status(whitelabelPartnerPlan.status).send({ message: whitelabelPartnerPlan.message, whitelabelPartnerPlan: whitelabelPartnerPlan.data });
  } catch (error) {
    rollbar.error('Failed to retrieve Partner Details.', error);
    res.status(error.status || 500).send({
      message: error.message || 'An unexpected error occurred',
    });
  }
}

export async function assignPlantoPartner(req, res) {
  try {
    const user = await planService.assignPlantoPartner(req.params.partnerId,req.params.planId);
    res.status(user.status).json({message: user.message});
  } catch (error) {
    throw error;
  }
}

export async function buyAddons(req, res) {
  const addOns = await planService.buyAddons(req.body);
  res.send(addOns);
}

export async function getPartnerAddOnsData(req, res) {
  const { id } = req.params
  const planUsage = await planService.getPartnerAddOnsData(id);
  res.send(planUsage)
}

export async function removePlantoPartner(req,res) {
  try {
    const user = await planService.removePlantoPartner(req.params.partnerId);
    res.status(user.status).json({message: user.message});
  } catch (error) {
    throw error;
  }
}
