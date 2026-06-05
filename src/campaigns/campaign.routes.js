import express from 'express';
import auth from '../common/middleware/auth.middleware.js';
import * as campaignController from './campaign.controller.js';
import {
  validateCreateLeads,
  validateCreateSequence,
  validateGetCampaigns,
  validateGetLeads,
  validateUpdateSchedule,
  validateUpdateSequence,
  validateUpdateSequenceOrder,
} from './campaign.validator.js';
import checkEmailVerified from '../common/middleware/verified.middleware.js';

const router = express.Router();

router.post('/', auth, campaignController.createCampaign);
router.post('/duplicate', auth, campaignController.duplicateCampaign);
router.get('/', [auth, validateGetCampaigns], campaignController.getCampaigns);
router.get('/analytics', [auth], campaignController.getAccountAnalytics);
router.get('/names', [auth], campaignController.getCampaignNames);
router.get('/logs', auth, campaignController.getLogs)
router.get('/:id', [auth], campaignController.getCampaign);
router.get('/:id/analytics', [auth], campaignController.getCampaignAnalyticsGraphData);
router.put('/:id', [auth], campaignController.updateCampaign);
router.put('/:id/pause', [auth], campaignController.pauseCampaign);
router.put('/:id/resume', [auth], campaignController.resumeCampaign);
router.delete('/:id', [auth], campaignController.deleteCampaign);

router.post('/:id/leads', [auth], campaignController.createLeads);

router.post('/:id/duplicate/leads', [auth], campaignController.duplicateCheck);

router.get('/:id/leads', [auth, validateGetLeads], campaignController.getLeads);

router.post('/:id/sequences', [auth, validateCreateSequence],campaignController.createSequence);
router.post('/:id/variants', [auth, validateCreateSequence],campaignController.createVariant);
router.put('/:id/sequences/order', [auth, validateUpdateSequenceOrder], campaignController.updateSequenceOrder);
router.post('/sequences/:id/copy', [auth], campaignController.copySequence);
router.post('/variants/:id/copy', [auth], campaignController.copyVariant);
router.put('/sequences/:id',  [auth, validateUpdateSequence], campaignController.updateSequence);
router.put('/variants/:id',  [auth, validateUpdateSequence], campaignController.updateVariant);
router.delete('/sequences/:id',  [auth], campaignController.deleteSequence);
router.delete('/variants/:id',  [auth], campaignController.deleteVariant);

router.post('/:id/schedules', [auth], campaignController.createSchedule);
router.put('/schedules/:id', [auth, validateUpdateSchedule], campaignController.updateSchedule);

router.delete('/schedules/:id', [auth], campaignController.deleteSchedule);



router.post('/campaigns/save', auth, campaignController.saveLeadsToCampaign);
router.post('/campaigns/check-duplicates', auth, campaignController.checkForDuplicates);

//END extention route

router.get('/get_templates/:id', auth, campaignController.getTemplates);
router.post('/templates', auth, campaignController.createTemplates);
router.post('/set/options', auth, campaignController.setOptions);
router.post('/set/testOptions', auth, campaignController.setTestOptions);
router.get('/campaign/:id', auth, campaignController.getSingleCampaign);

router.post('/write_email', auth, campaignController.getEmailBody);
router.post('/optimize_email', auth, campaignController.optimizeEmailBody);
router.post('/check_email', auth, campaignController.checkEmailBody);
router.post('/launch/:id', [auth, checkEmailVerified], campaignController.launchCampaign);
router.get('/get-variables/:id', [auth], campaignController.getVariables);
router.get('/track/:id', campaignController.getOpenTrack);
router.get('/track/clicked/:id/:mongoDBId', campaignController.getClickTrack);
router.get('/track/unsubscribe/:id', campaignController.getUnsubTrack);
// router.post('/generate', campaignController.generateDynamicContent);
router.get('/get_campaign_analytics/:id', [auth], campaignController.getCampaignAnalytics);
router.get('/analytics/stats', auth, campaignController.getAnalytics);

router.post('/create/label', auth, campaignController.createLabel)
router.delete('/delete/label/:id', auth, campaignController.deleteLabel);
router.get('/get/label', auth, campaignController.getLabels)
router.delete('/delete/label/:id',auth,campaignController.deleteLabel);
router.get('/label/:id/emails', auth, campaignController.getEmailsByLabel)
router.delete('/delete/label/:id/reassign/:newLabelId', auth, campaignController.deleteLabelWithReassign)
router.put('/updatelabel/:campaignEmailId/:labelId', auth, campaignController.updateCampaignEmail)
router.put('/new-updatelabel/:labelId', auth, campaignController.updateLabelData)
router.put('/add-deal/value/:campaignEmailId', auth, campaignController.addDealValue)

router.post('/bounce-mails', campaignController.findBounceMail_webhook)
router.post('/email-sending-webhook', campaignController.emailSending_webhook)
router.post('/email-rejection-error', campaignController.emailRejection_webhook)
router.get('/estimatedEmail/:id', auth, campaignController.getEstimatedEmailSending)
router.post('/spinTaxEmail', auth, campaignController.spinTaxEmail);

// unipile webhooks
router.post('/unipile/webhook/linkedin-message', campaignController.unipileLinkedinMessageWebhook);
router.post('/campaign/emailcampaign', auth, campaignController.createEmailCampaign);
router.get('/:campaignId/lead-variables', auth, campaignController.getLeadVariables);

export default router;
