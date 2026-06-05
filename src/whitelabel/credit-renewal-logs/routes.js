import express from 'express';
import { validateCreditRenewalLogRequest } from './validator.js';
import { getCreditRenewalLogsController } from './controller.js';
const router = express.Router();

router.get('/logs', validateCreditRenewalLogRequest, getCreditRenewalLogsController);

export default router;
