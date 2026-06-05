import express from 'express';
import * as planController from './controller.js';
import { adminAuth } from '../../common/middleware/auth.middleware.js';
import { validateCreatePlan, validateAssignPlan, validateRemovePlan,validatePlanId, validateUpdatePlan  } from './validator.js';

const router = express.Router();

router.get('/get-plan/:id',
  adminAuth, 
  planController.getPlanById
);

router.get('/get-assigned-plan/:partnerId',
  adminAuth, 
  planController.getAssignedPlanByPartnerId
);

router.get('/get-plans',
  adminAuth, 
  planController.getPlans
);

router.post('/add-plan',
  adminAuth, 
  validateCreatePlan, 
  planController.createPlan
);

router.put('/update-plan/:id',
  adminAuth, 
  validateUpdatePlan, 
  planController.updatePlan
);

router.post("/partner/:partnerId/assign-plan/:planId",
  adminAuth,
  validateAssignPlan,
  planController.assignPlantoPartner
);

router.put("/partner/remove-plan/:partnerId",
  adminAuth,
  validateRemovePlan,
  planController.removePlantoPartner
);

router.delete('/delete-plan/:id',
  adminAuth, 
  validatePlanId,
  planController.deletePlan
);

router.put('/buyAddOns', 
  adminAuth, 
  planController.buyAddons
);

router.get('/partner-addons-data/:id', 
  adminAuth, 
  planController.getPartnerAddOnsData
);

export default router;