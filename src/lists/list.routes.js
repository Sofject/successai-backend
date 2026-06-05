import express from 'express';
import auth from '../common/middleware/auth.middleware.js';
import * as listController from './list.controller.js';
import { validateCreateList, validateGetLists, validateUpdateLead, validateAddListLeadsToCampaign, validateCompanyUpdateLead } from './list.validator.js';

const router = express.Router();

router.post('/', [auth, validateCreateList], listController.createList);
router.get('/', [auth, validateGetLists], listController.getLists);
router.delete('/:id', auth, listController.deleteList);
router.delete('/:id/leads', auth, listController.postRows);
router.post(
  "/add-leads-to-campaign",
  [auth, validateAddListLeadsToCampaign],
  listController.addListLeadsToCampaign
);
router.post(
  "/add-leads-to-list",
  [auth],
  listController.addListLeadsToList
);

router.post('/:id/leads', [auth], listController.createLeadsList);
// router.post('/:id/leads', auth, listController.addLeadsToList);
router.get('/:id/leads', auth, listController.getLeadsFromList);
router.patch('/:id/leads/:leadId/variables', [auth, validateUpdateLead], listController.updateLeadVariables);
router.patch('/:id/companies/:leadId/variables', [auth, validateCompanyUpdateLead], listController.updateCompanyVariables);
router.post('/:id/google-sheet/bind', auth, listController.bindGoogleSheet);
router.get('/:id/google-sheet/binding', auth, listController.getGoogleSheetBinding);
router.get('/google-sheet/auto-sync-limit', auth, listController.getAutoSyncLimitInfo);
router.post('/:id/google-sheet/refresh', auth, listController.manualRefreshGoogleSheet);

// not in use 
router.post(
  "/enrich-leads-to-list",
  [auth],
  listController.enrichListLeadsToList
);

router.get(
  "/download/list/:id",
  [auth],
  listController.getListDownload
);

router.patch('/:id/google-sheet/auto-sync', auth, listController.setGoogleSheetAutoSync);
router.get('/:id', auth, listController.getList);
router.put('/:id', [auth, validateCreateList], listController.updateList);

// Download master list by alignment
router.get('/download/master/:alignment', [auth], listController.downloadMasterListByAlignment);

export default router;