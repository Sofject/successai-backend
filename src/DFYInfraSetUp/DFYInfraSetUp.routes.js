import express from "express";
const router = express.Router();
import * as DFYInfraSetupController from "./DFYInfraSetUp.controller.js";
import auth from "../common/middleware/auth.middleware.js";
import {
  validateSearchDomain,
  validateCheckDomainAvailability,
  validatePlaceOrder,
  validateGetOrders,
  validateGetOrderUsers,
  validateUpdateOrderStatusParams,
  validateUpdateOrderStatusBody,
} from "./middleware/DFYInfraSetUp.validators.js";

router.get("/searchDomain", [auth, validateSearchDomain], DFYInfraSetupController.searchDomain);
router.get("/checkDomainAvailability", [auth, validateCheckDomainAvailability], DFYInfraSetupController.checkDomainAvailability);
router.post("/placeOrder", validatePlaceOrder, DFYInfraSetupController.placeOrderOfDFYInfraSetup);
router.get("/getOrders", [auth, validateGetOrders], DFYInfraSetupController.getOrders);
router.get("/getOrderUser", [auth, validateGetOrderUsers], DFYInfraSetupController.getOrderUsers);
router.put(
  "/updateOrderStatus/:orderId",
  [validateUpdateOrderStatusParams, validateUpdateOrderStatusBody],
  DFYInfraSetupController.updateOrderStatus
);
router.get("/oauth/callback", DFYInfraSetupController.handleDfyOauthCallback);

export default router;
