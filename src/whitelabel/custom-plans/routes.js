import express from 'express';
import * as CustomPlanController from './controller.js';
import auth from '../../common/middleware/auth.middleware.js';
import {validateCreateCustomPlan} from './validator.js';

const router = express.Router();

router.get('/get-plan', auth, CustomPlanController.getCustomPlanDetailsByPartnerId);
router.get('/by-sub-user/:subUser', auth, CustomPlanController.getCustomPlanDetailsBySubUser);
router.get('/:id', auth, CustomPlanController.getCustomPlanDetailsById);
router.post('/add-plan',auth, validateCreateCustomPlan, CustomPlanController.createCustomPlan);
router.put('/update-plan/:id',auth, validateCreateCustomPlan, CustomPlanController.updateCustomPlan);
router.delete('/delete-plan/:id',auth, CustomPlanController.deleteCustomPlan);
router.put('/fix-missing-fields', CustomPlanController.fixMissingFields);

export default router;
