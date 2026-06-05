import express from "express";
import * as DFYSetupController from "../controller.js";
import {
  validateUpdateOrderStatus,
  validateGenerateInvoice,
  validateGetOrdersQuery
} from '../validator.js';
import { adminAuth }  from "../../common/middleware/auth.middleware.js";

const router = express.Router();

router.get("/getOrders", adminAuth, validateGetOrdersQuery, DFYSetupController.getOrders);
router.get("/getDomainData/:orderId", adminAuth, DFYSetupController.getDomainsByOrderId);
router.post("/generateInvoice", adminAuth, validateGenerateInvoice, DFYSetupController.generateInvoice);
router.get("/getInvoices", adminAuth, DFYSetupController.getInvoiceData);
router.get("/getPartnerAndSubuserDropdown", adminAuth, DFYSetupController.getPartnerAndSubUsersDropdownData);
router.put(
  "/updateOrderStatus/:id",
  adminAuth,
  validateUpdateOrderStatus,
  DFYSetupController.updateOrderStatus
);
router.put(
  "/cancelled-from-dfy/:orderId",
  adminAuth,
  DFYSetupController.cancelOrder
);

export default router;
