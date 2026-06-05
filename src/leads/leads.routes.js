import express from "express";
import auth, { adminAuth } from "../common/middleware/auth.middleware.js";
import * as leadsController from "./leads.controller.js";
import {
  validateAddLeadsToCampaign,
  validateCreateSearch,
  validateFindLeads,
  validateUpdateSearch,
  validateAddToList,
  validateFindLeadById,
  validateLeadUsageDateRange,
  validateSearchQuery,
  validateClearSearches
} from "./leads.validator.js";
import isUserSearch from "./middleware/is-user-search.middleware.js";
import {
  checkAvailableLeadCredit,
  checkAvailableCompanyCredit,
} from "./middleware/is-available-lead-balance.middlware.js";
import isUserCampaign from "../campaigns/middleware/is-user-campaign.middleware.js";
import isLeadAvailable from "./middleware/is-lead-available.middlware.js";
import checkEmailVerified from "../common/middleware/verified.middleware.js";
import checkEmailValid from "../common/middleware/validEmail.middleware.js";
import {
  requestsPerMinuteLimiter,
  requestsPerSecondLimiter,
  validatePageSize,
  
} from "../common/middleware/findLeadsRateLimiting.js";
import checkAiSuperSearchAccess from "./middleware/check-ai-super-search-access.middleware.js";

const router = express.Router();

router.post(
  "/suggestions",
  [auth, checkEmailVerified],
  leadsController.suggestions
);

router.post(
  "/super-search",
  [auth, checkEmailVerified, checkAiSuperSearchAccess, requestsPerMinuteLimiter , validateSearchQuery],
  leadsController.superSearch
);

router.post(
  "/find",
  [
    auth, checkEmailVerified,
    validateFindLeads,
    requestsPerMinuteLimiter,
    requestsPerSecondLimiter,
    validatePageSize,

  ],
  leadsController.find
);

router.get(
  "/find/:id",
  [auth, checkEmailVerified, validateFindLeadById],
  leadsController.findLeadById
);

router.post(
  "/intent-count",
  [auth, checkEmailVerified],
  leadsController.getCount
);
router.get(
  "/searchCompany/:companyId",
  [auth, checkEmailVerified],
  leadsController.getCompanyById
);
router.post(
  "/searchCompany",
  [
    auth, checkEmailVerified,
    requestsPerMinuteLimiter,
    requestsPerSecondLimiter,
    validatePageSize,
  ],
  leadsController.searchCompany
);

router.post(
  "/lookup",
  [auth, checkEmailVerified, checkAvailableLeadCredit],
  leadsController.leadsLookup
);

router.post(
  "/add-to-campaign",
  [
    auth,
    checkEmailVerified,
    validateAddLeadsToCampaign,
    checkAvailableLeadCredit,
  ],
  leadsController.addToCampaign
);

router.post(
  "/searches/saved",
  [auth, checkEmailVerified, validateCreateSearch],
  leadsController.createSavedSearch
);
router.get(
  "/lead/usage",
  [auth, checkEmailVerified, validateLeadUsageDateRange],
  leadsController.getLeadUsage
);

router.get(
  "/download/file/:id",
  [auth],
  leadsController.getLeadsDownload
);

router.post(
  "/to-open/:id",
  [auth, checkEmailVerified],
  leadsController.isOpenDownloadFile
);

router.get(
  "/company/download/file/:id",
  [auth],
  leadsController.getCompaniesDownload
);

router.delete("/", [auth, checkEmailVerified], leadsController.deleteLead);

router.post(
  "/move-to-campaign/:id",
  [auth, checkEmailVerified, isUserCampaign],
  leadsController.moveToCampaign
);

// not done

router.post(
  "/company/lookup",
  [auth, checkEmailVerified, checkAvailableCompanyCredit],
  leadsController.companyLookup
);

router.delete("/email", [auth, checkEmailVerified], leadsController.deleteEmailLead);
router.delete("/bulk-email", [auth, checkEmailVerified], leadsController.deleteBulkEmailLead);

router.post(
  "/confirmation",
  [auth],
  leadsController.leadsConfirmation
);

router.post(
  "/get/lead-campaigns-users",
  auth,
  leadsController.getLeadCampaignsUsers
);

router.post("/user-campaigns", auth, leadsController.getUserCampaigns);

router.post("/change-label", auth, leadsController.changeLabel);
router.delete("/remove-deal", auth, leadsController.removeDeal);

router.post(
  "/get/lead-campaigns/labels",
  auth,
  leadsController.getLeadCampaignsByLabels
);
router.put(
  "/add-deal/value/:campaignEmailId",
  auth,
  leadsController.addDealValue
);

router.post(
  "/get/lead-campaigns/by-pipeline",
  auth,
  leadsController.getLeadCampaignsByPipeline
);
router.post(
  "/get/leads-campaign/by/workspace/stage",
  auth,
  leadsController.getLeadsCampaignByWorkspaceAndStage
);



router.get(
  "/company/saved/files",
  [auth, checkEmailVerified],
  leadsController.getSaveCompanyDownloadFile
);


// API's not implmented in frontend
router.post("/add-to-linkdin", leadsController.addToCampaign);
router.get(
  "/saved/files",
  [auth, checkEmailVerified],
  leadsController.getSaveDownloadFile
);
router.get(
  "/company/intent",
  leadsController.getCompanyIntent
);

router.post(
  "/verify-leads",
  [auth, checkEmailVerified],
  leadsController.verifyLeads
);

router.post(
  "/storedKeys/:key/:number",
  leadsController.storedKeys
);
router.post(
  "/storedFilterKeys/:key/:number",
  leadsController.storedFilterKeys
);
router.post(
  "/add-to-list",
  [auth, validateAddToList],
  leadsController.addToList
);

router.get(
  "/saved/files/unique",
  [adminAuth],
  leadsController.getAllUniqueSavedFiles
);
router.delete(
  "/delete-by-query-hash/:queryHash",
  [adminAuth],
  leadsController.deleteByQueryHash
);
router.post(
  "/save/csv",
  [auth, checkEmailVerified],
  leadsController.saveDownloadFile
);

/////////

router.get(
  "/searches",
  [auth, checkEmailVerified],
  leadsController.getSavedSearches
);

router.get(
  "/searches/recent",
  [auth, checkEmailVerified],
  leadsController.getRecentSearches
);

router.delete(
  "/searches/clear",
  [auth, checkEmailVerified, validateClearSearches],
  leadsController.clearSearches
);


router.put(
  "/searches/:id",
  [auth, checkEmailVerified, isUserSearch, validateUpdateSearch],
  leadsController.updateSearch
);
router.delete(
  "/searches/:id",
  [auth, checkEmailVerified, isUserSearch],
  leadsController.deleteSearch
);

router.get(
  "/:id",
  [auth, checkEmailVerified, isUserCampaign],
  leadsController.getLeads
);
router.put(
  "/:id",
  [auth, checkEmailVerified, isLeadAvailable, checkEmailValid],
  leadsController.editLead
);

router.post(
  "/bulk_people_lookup_webhook",
  leadsController.bulk_people_lookup_webhook
);
router.post("/bouncer-webhook", leadsController.handleBouncerWebhook);
router.post("/validation-webhook", leadsController.handleValidationWebhook);

export default router;
