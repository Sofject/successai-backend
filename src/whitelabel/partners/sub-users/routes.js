import express from "express";
import * as subUserManagementController from "./controller.js";
import * as adminController from "../../../admin/admin.controller.js";
import auth, {
  whiteLabelPlanManagementAccess,
  whiteLabelSubUserManagementAccess,
} from "../../../common/middleware/auth.middleware.js";
import { validateGetUsers, validateToken } from "../../../admin/admin.validator.js";
import { validateAssignPlan } from "./validator.js";

const router = express.Router();

router.get(
  "/users",
  auth,
  whiteLabelSubUserManagementAccess,
  validateGetUsers,
  subUserManagementController.getAllUsers
);

router.put(
  "/user/:id",
  auth,
  whiteLabelSubUserManagementAccess,
  subUserManagementController.updateUser
);

router.post(
  "/user/:subUserId/assign-plan/:planId",
  auth,
  whiteLabelSubUserManagementAccess,
  validateAssignPlan,
  subUserManagementController.assignPlan
);

router.put(
  "/user/:id/password",
  auth,
  whiteLabelSubUserManagementAccess,
  adminController.resetUserPassword
);

router.delete(
  "/user",
  auth,
  whiteLabelSubUserManagementAccess,
  adminController.deleteUser
);

router.post(
  "/token",
  auth,
  whiteLabelSubUserManagementAccess,
  validateToken,
  adminController.getAccessToken
);

router.put(
  "/disable",
  auth,
  whiteLabelSubUserManagementAccess,
  adminController.disableUser
);  

router.put(
  "/enable",
  auth,
  whiteLabelSubUserManagementAccess,
  adminController.enableUser
);

router.get(
  "/user/plan-usage",
  auth,
  whiteLabelPlanManagementAccess,
  subUserManagementController.getUserPlanUsage
);

router.get(
  "/user/plan-usage/:id",
  auth,
  whiteLabelPlanManagementAccess,
  subUserManagementController.getPlanUsageByUserId
);

router.put(
  "/user/update-usage/:id", 
  auth, 
  subUserManagementController.updateUsage);

router.put(
  "/user/remove-plan/:subUserId",
  auth,
  whiteLabelSubUserManagementAccess,
  subUserManagementController.removePlan
);

export default router;
