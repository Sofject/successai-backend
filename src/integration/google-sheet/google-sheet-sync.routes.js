import express from 'express';
import { driveWebhook } from './google-sheet-sync.controller.js';

const router = express.Router();

router.post('/drive/webhook', driveWebhook);

export default router;
