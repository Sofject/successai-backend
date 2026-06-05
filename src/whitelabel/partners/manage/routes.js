import express from 'express';
import * as managePartnersController from './controller.js';
import {getCustomPlanDetailsByPartnerId} from "../../../whitelabel/custom-plans/controller.js";
import { adminAuth } from "../../../common/middleware/auth.middleware.js";
import { validatePartnerConfigurationDetails,validateAssignPlan,validatePartnerId } from './validator.js';

const router = express.Router();

router.get('/partners-list', adminAuth, managePartnersController.getPartnersList);
router.put('/update-user-partner-status/:id', adminAuth, managePartnersController.updateUserPartnerStatus);
router.get('/update-user-details', adminAuth, managePartnersController.updateUserDetails);
router.put('/configure-partner-account', adminAuth, validatePartnerConfigurationDetails, managePartnersController.configurePartnerAccount);
router.get('/get-plans-by-partnerId', adminAuth, getCustomPlanDetailsByPartnerId);
router.put('/update-user-plan', adminAuth, validateAssignPlan, managePartnersController.assignPlanToUser);
router.get('/get-users-by-partnerId', adminAuth, managePartnersController.getUserByPartnerId);
router.get('/getCurrentWorkspace/:id', adminAuth, managePartnersController.getCurrentWorkspaceByUserId);
router.put('/enable-partner-with-sub-users', adminAuth, validatePartnerId, managePartnersController.enablePartnerWithSubUsers);

export default router;