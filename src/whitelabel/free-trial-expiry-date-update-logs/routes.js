import express from "express";
import { getUserExpiryUpdateLogs,updateExpiryUpdatedforOtherUsers } from "./controller.js";
import { validateCreditRenewalLogRequest } from './validator.js';

const router = express.Router();

router.get("/expiry-updates", validateCreditRenewalLogRequest,  getUserExpiryUpdateLogs);
router.get("/update-free-trial-expiry-others-user", validateCreditRenewalLogRequest,  updateExpiryUpdatedforOtherUsers);

export default router;
