import express from 'express'
import auth from '../common/middleware/auth.middleware.js'
import * as integrationController from './integration.controller.js'
import * as zapierController from './zapier/controller.js'
import * as hubspotController from './hubspot/controller.js'
import {validateHubspotWebHook} from './hubspot.validator.js'
import {validateDataEnrichmentAction} from './zapier.validator.js'
const router = express.Router()

router.post('/add-webhook', auth, integrationController.custom_webhook)
router.get('/all-webhook', auth, integrationController.getAllWebhooks)
router.delete('/:id', auth, integrationController.deleteWebhook)
router.get('/all-integration-logs', auth, integrationController.getAllIntegrationLogs)
router.post('/update-api-key', auth, integrationController.updateApiKey)
router.get('/get-api-key', auth, integrationController.getApiKey)
router.post('/send-dummy-data', auth, integrationController.dummyData)

// Zapier Integrations...
router.get('/get-user-integrations/:email', zapierController.getUserIntegrations)
router.post('/store-zapier-key', zapierController.storeZapierKey)
router.post('/verify-zapier-login', zapierController.verifyLoginWithZaiper)
router.get('/zapier-leads', zapierController.zapierLeads)
router.get('/zapier-new-event', zapierController.newEvent)
router.get('/zapier-user-campaign-list', zapierController.campaignList)
router.get('/zapier-user-email-label-list', zapierController.emailLabelList)
router.get('/zapier-email-reply-event', zapierController.emailReplyReceiveEvent)
router.get('/zapier-user-workspace-list', zapierController.workSpaceList)

// HubSpot Integrations...
router.post('/hubspot-authorize-user', hubspotController.authorizeUser);
router.post('/hubspot-contact-save', auth,hubspotController.contactSave);
router.patch('/hubspot-contact-update', auth,hubspotController.contactUpdate);
router.post('/hubspot-contact-delete', auth,hubspotController.contactDelete);
router.get('/get-hubspot-integrations', auth,hubspotController.getHubspotIntegrations);
router.post('/hubspot-create-deal', auth,hubspotController.createDealAtHubspot);
router.get('/hubspot-get-pipelines', auth,hubspotController.getPipelinesForDeal);
router.get('/hubspot-campaign-email-labels', auth,hubspotController.getCampaignEmailLabelListByWorkspace);
router.post('/hubspot-settings-save', auth,hubspotController.saveHubspotSettings);
router.get('/hubspot-get-settings', auth,hubspotController.getHubspotSettings);
router.post('/hubspot-web-hook', validateHubspotWebHook,hubspotController.hubSpotWebHook);
export default router
