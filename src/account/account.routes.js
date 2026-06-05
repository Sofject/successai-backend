import express from 'express';
import auth, { adminAuth } from '../common/middleware/auth.middleware.js';
import * as accountController from './account.controller.js';
import {
  validateConnectGoogleImapSmtp,
  validateConnectCustomImapSmtpAccount,
  validateConnectGoogleAccount,
  validateConnectMicrosoftAccount,
  validateGetAll,
  validateTestImapOrSmtp,
  validateUpdate,
  validateUpdates,
  validateBulkDelete,
} from './account.validator.js';
import timeout from 'connect-timeout';
import { checkEmailAccountLimit } from './middleware/check-email-account-limit.middleware.js';
import { validateEmailEngineWebhook } from './middleware/validate-email-engine-webhook.middleware.js';

const router = express.Router();

router.post(
  '/google',
  [auth, validateConnectGoogleAccount],
  accountController.connectGoogleAccount
);

router.post(
  '/google-imap-smtp',
  [auth, validateConnectGoogleImapSmtp],
  accountController.connectGoogleImapSmtp
);

router.post(
  '/microsoft',
  [auth, validateConnectMicrosoftAccount],
  accountController.connectMicrosoftAccount
);

router.post(
  '/custom-imap-smtp',
  [auth, validateConnectCustomImapSmtpAccount],
  accountController.connectCustomImapSmtpAccount
);

router.post(
  '/save/csv',
  [auth],
  accountController.downloadCsv
);

router.get('/me', [auth, validateGetAll], accountController.getAll);
router.get('/accountsLength', auth, accountController.getAllAccountsLength);
router.get('/issue-summary', [auth, validateGetAll], accountController.getIssueSummary);
router.get('/account', auth, accountController.getAccount);
router.put('/errorLogs', auth, accountController.getErrorLogs);
router.get('/activityLogs', auth, accountController.getActivityLogs);
router.put('/bulk-update', [auth, validateUpdates], accountController.bulkUpdate);
router.put('/:id', [auth, validateUpdate], accountController.update);
router.put('/:id/pause', auth, accountController.pauseAccount);
router.put('/:id/resume', [auth, checkEmailAccountLimit], accountController.resumeAccount);
router.put('/:id/warmup/pause', auth, accountController.pauseWarmup);
router.get('/:id/warmup/validate', auth, accountController.validateWarmup);
router.put('/:id/warmup/enable', auth, accountController.enableWarmup);
router.delete('/bulk', [auth, validateBulkDelete], accountController.bulkDelete);
router.delete('/emails', adminAuth, accountController.removeBulkDelete);
router.delete('/email/:email', auth, accountController.deletedAccount);
router.delete('/:id', auth, accountController.remove);
router.post('/assign-tags', auth, accountController.tagAccounts);
router.get('/:email/check-existence', auth, accountController.checkAccount);

router.post(
  '/test-imap',
  [auth, validateTestImapOrSmtp, timeout('120s')],
  accountController.testImap
);

router.post(
  '/test-smtp',
  [auth, validateTestImapOrSmtp, timeout('120s')],
  accountController.testSmtp
);

router.post(
  '/test-smtp-and-imap',
  [auth, timeout('60s'), checkEmailAccountLimit],
  accountController.testSmtpImap
);

router.post('/authentication-webhook', validateEmailEngineWebhook, accountController.accountAuthenticationWebhook);
router.post('/message-delivery-error', validateEmailEngineWebhook, accountController.messageDeliveryError);

export default router;
