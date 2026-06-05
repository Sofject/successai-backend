import express from 'express';
import { validateManuallyRunCronJobRequest } from './validator.js';
import { runManullayCronJob } from './controller.js';
const router = express.Router();

router.get('/cron-job', validateManuallyRunCronJobRequest, runManullayCronJob);

export default router;
