import express from "express";
import * as DFYSetupController from "./controller.js";
import auth from "../common/middleware/auth.middleware.js";
import {
  validateSearchDomain,
  validatePlaceOrder,
  validateUpdateOrderStatus,
  validateGenerateInvoice,
  validateGetOrdersQuery
} from './validator.js';

const router = express.Router();

router.get("/searchDomain/:domain", auth, validateSearchDomain, DFYSetupController.searchDomain);
router.get("/searchDomainRDAP/:domain", auth, validateSearchDomain, DFYSetupController.searchDomainRDAP);
router.post("/placeOrder", validatePlaceOrder, DFYSetupController.placeOrderOfDFYSetup);
router.get("/getOrders", auth, validateGetOrdersQuery, DFYSetupController.getOrders);
router.get("/getDomainData/:orderId", auth, DFYSetupController.getDomainsByOrderId);
router.get("/getSubUsersOrder/:partnerId", auth, DFYSetupController.getSubUsersDomainsData);
router.post("/generateInvoice", auth, validateGenerateInvoice, DFYSetupController.generateInvoice);
router.get("/getInvoices", auth, DFYSetupController.getInvoiceData);
router.get("/getPartnerAndSubuserDropdown", auth, DFYSetupController.getPartnerAndSubUsersDropdownData);
router.put(
  "/updateOrderStatus/:id",
  auth,
  validateUpdateOrderStatus,
  DFYSetupController.updateOrderStatus
);
export default router;
