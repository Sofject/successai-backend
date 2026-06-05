import express from 'express';
import auth from '../common/middleware/auth.middleware.js';
import * as billingController from './billing.controller.js';
import { validateUpdatePlan, validateCreateDomainSubscription, validatePaymentMethodId } from './billing.validator.js';

const router = express.Router();

router.get('/current-plan', auth, billingController.getCurrentPlan);
router.get('/outstanding-invoice-status', auth, billingController.getOutstandingInvoiceStatus);
router.put(
  '/update-plan',
  [auth, validateUpdatePlan],
  billingController.updatePlan
);
router.get('/lead-credits', auth, billingController.getLeadsCredits);
router.get('/payment-method', auth, billingController.getUserDefaultPaymentMethod);
router.post('/add-payment-method', auth, billingController.addPaymentMethod);
router.post('/remove-payment-method', [auth, validatePaymentMethodId], billingController.removePaymentMethod);
router.post('/set-default-payment-method', [auth, validatePaymentMethodId], billingController.setDefaultPaymentMethod);
router.post('/create-portal-session', auth, billingController.createStripPortalSession);
router.delete('/cancel-subscription/:id', auth, billingController.cancelSubscriptions);
router.post('/cancel-user-subscription', auth, billingController.cancelUserSubscription);
router.post('/reactivate-user-subscription', auth, billingController.reactivateUserSubscription);
router.delete('/remove-add-ons/:id', auth, billingController.removeAddons);
router.delete('/cancel-subscription', auth, billingController.cancelAllSubscriptions);
router.get('/get-invoices', auth, billingController.getUserInvoices);
router.post('/download-selected-invoices', auth, billingController.downloadUserInvoicesZip);
router.post('/createDomainSubscription', [auth, validateCreateDomainSubscription], billingController.createDomainSubscription);
router.put('/buyAddOns', auth, billingController.buyAddons);
// router.post('/get-plan-info', auth, billingController.getPlanInfo); //FIXME: remove this endpoint
router.get('/get-plan-info', auth, billingController.getPlanInfoV2);
router.put('/free-for-ever', auth, billingController.createFreeForEverPlan);
router.post('/seven-day-free-trial', auth, billingController.createSevenDaysFreePlan);
router.post('/preview-invoice', auth, billingController.previewInvoice);
router.put('/bulkWorkspaces', auth, billingController.bulkWorkspace);
export default router;
