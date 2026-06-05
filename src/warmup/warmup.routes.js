import * as warmupController from './warmup.controller.js';
import express from 'express';
import auth from '../common/middleware/auth.middleware.js';
import { validateBlockListEmail, validateGetBlocklist, validateDuplicateCheck, validateDeleteBlockList } from './middlewares/warmup.validator.js';

const router = express.Router();

router.get('/get', warmupController.warmup);
router.post('/add-blocklist', [auth, validateBlockListEmail], warmupController.addBlocklist);
router.get('/get-blocklist', [auth, validateGetBlocklist], warmupController.getBlocklist);
router.post('/duplicate', [auth, validateDuplicateCheck], warmupController.duplicateCheck);
router.delete('/delete-blocklist', [auth, validateDeleteBlockList], warmupController.deleteBlockList);
//router.post('/sendmail', warmupController.sendmail); //TESTBYPS
export default router;
