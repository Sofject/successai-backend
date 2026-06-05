import express from "express";
import * as adminController from "./admin.controller.js";
import { adminAuth, requireAdminRole } from "../common/middleware/auth.middleware.js";
import * as accountController from '../account/account.controller.js';
import * as warmupController from "../warmup/warmup.controller.js";
import { recoverStuckDownloadsEndpoint } from "../leads/admin.controller.js";
import * as campaignDiagnosticsController from "./campaign-diagnostics.controller.js";
import * as campaignOpsController from "./campaign-ops.controller.js";
import * as shardDistributionController from "./shard-distribution.controller.js";
import * as mailboxPoolController from "./mailbox-pool.controller.js";
import * as alertController from "./alert.controller.js";
import * as alertQuickActionsController from "./alert-quick-actions.controller.js";
import {
  validateToken,
  validateRegister,
  validateVerify,
  validateLogin,
  validateGetUsers,
  validateUpdatePassword,
  validateUpdate,
  validateAppSumoRegister,
  validateAddCoupons,
  validateUserIdParam,
  validateTogglePartnerAiSuperSearch,
  validateDeleteBlocklist,
} from "./admin.validator.js";

const router = express.Router();

router.get('/me', adminAuth, adminController.adminDetails);
router.post(
  "/token",
  [validateToken, adminAuth, requireAdminRole],
  adminController.getAccessToken
);
router.post("/register", [validateRegister, adminAuth, requireAdminRole], adminController.register);
router.post("/verify", validateVerify, adminController.verify);
router.post("/login", validateLogin, adminController.login);
router.post("/logout", adminAuth, adminController.logout);

router.get(
  "/getAllUsers",
  [adminAuth, validateGetUsers],
  adminController.getAllUsers
);
router.put('/update-usage/:id', adminAuth, adminController.updateUsage);
router.put("/updateUserPasswordByAdmin/:id", adminAuth, adminController.resetUserPassword);
router.put("/updateUserEmailByAdmin/:id", adminAuth, adminController.resetUserEmail);
router.get('/user-usage/:id', adminAuth, adminController.getPlanUsage);

router.post(
  "/cancel-subscription",
  [adminAuth],
  adminController.cancelSubscription
);

router.put(
  '/me/password',
  [adminAuth, validateUpdatePassword],
  adminController.updatePassword
);

router.post('/app-sumo-register', [adminAuth, validateAppSumoRegister], adminController.appSumoRegister);
router.put('/me', [adminAuth, validateUpdate], adminController.update);
router.get('/intercom-log', adminAuth, adminController.getInterComLogs);
router.post("/disable-user", adminAuth, adminController.disableUser);
router.post("/enable-user", adminAuth, adminController.enableUser);
router.post("/disable-enterprise", adminAuth, adminController.disableEnterprise);
router.post("/enable-enterprise", adminAuth, adminController.enableEnterprise);
router.post("/deleted-users", adminAuth, adminController.deletedUsers);
router.post("/add-coupons", [adminAuth, validateAddCoupons], adminController.addCoupons);
router.get(
  "/getExportUsers",
  [adminAuth],
  adminController.getExportUsers
);
router.get(
  "/getUserPlans",
  [adminAuth],
  adminController.getUserPlan
);
router.get(
  "/getExportUserPlans",
  [adminAuth],
  adminController.getExportUserPlans
);

router.get(
  "/getUserSubscriptions",
  [adminAuth],
  adminController.getUserSubscriptions
);
router.get(
  "/getFilterUserPlans",
  [adminAuth],
  adminController.getFilterUserPlans
);

router.get(
  "/getRevenueAnalytics",
  [adminAuth],
  adminController.getRevenueAnalytics
);

router.put('/:id/warmup/enable', [adminAuth], accountController.enableWarmupAdmin);
router.get('/get-blocklist', adminAuth, adminController.getBlocklist);
router.post('/add-blocklist', [adminAuth], warmupController.addBlocklist);
router.delete('/delete-blocklist', [adminAuth, validateDeleteBlocklist], adminController.deleteBlockList);
router.delete('/delete-leads', adminAuth, adminController.deleteLeads);
router.get('/workspaces', [adminAuth],adminController.getWorkspaces);
router.post('/duplicate',  warmupController.duplicateCheck)
router.put('/:id/warmup/pause', [adminAuth], accountController.pauseWarmupAdmin);

router.get('/getSignupUser',[adminAuth], adminController.getSignupUser)
router.post("/delete-user", adminAuth, adminController.deleteUser);
router.post("/update-appsumo-plan", adminAuth, adminController.updateAppSumoPlan);
router.put('/:id/getUserCurrentPlan',adminAuth,adminController.getUserCurrentStandardPlan)
router.post("/createStandardPlan", [adminAuth, requireAdminRole], adminController.createStandardPlan);
router.post("/createNewPlan", [adminAuth, requireAdminRole], adminController.createNewPlan);
router.get("/getAllPlans", adminAuth, adminController.getAllPlans);


router.get(
  "/getAllRequests",
  [adminAuth],
  adminController.getAllRequests
);

router.get(
  "/getAllEmailAnalytics",
  [adminAuth],
  adminController.getAllEmailAnalytics
);

router.get(
  "/getEmailAnalyticsChart",
  [adminAuth],
  adminController.getEmailAnalyticsChart
);

router.get(
  "/getAllRequestsChart",
  [adminAuth],
  adminController.getAllRequestsChart
);

router.get('/email-accounts', adminAuth, adminController.getEmailAccounts);
router.get('/email-accounts/:id', [adminAuth, validateUserIdParam], adminController.getEmailAccountAutofill);
router.get('/multichannel-accounts', adminAuth, adminController.getMultichannelAccounts);
router.get('/email-account-analytics', adminAuth, adminController.getEmailAccountsAnalytics);
router.get('/export-email-accounts', adminAuth, adminController.getExportAccounts);
router.post('/update-email-accounts', adminAuth, adminController.updateEmailAccounts);
router.get('/reply-mapping-failures', adminAuth, adminController.getReplyMappingFailures);
router.post('/accounts/:id/send-route', adminAuth, adminController.migrateAccountSendRoute);
router.post('/email-dkim-data', adminAuth, adminController.getDkimData);
router.post("/delete-user", adminAuth, adminController.deleteUser);
router.post("/update-appsumo-plan", adminAuth, adminController.updateAppSumoPlan);
router.put("/workspaces/:id", adminAuth, adminController.updateWorkspaceAccountLimit);
router.get("/getOrders", adminAuth, adminController.getOrders);
router.get("/getOrderUser", adminAuth, adminController.getOrderUsers);
router.put("/cancelled-from-dfy/:orderId", adminAuth, adminController.cancelledFromDfyOrders);
router.post('/warmup/bulk', adminAuth, adminController.updateAccountsWarmup);
router.post('/accounts/bulk-resume', adminAuth, adminController.bulkResumeAccounts);

// Warmup Pool Management (admin-only)
router.get('/warmup/pool/stats', adminAuth, adminController.getWarmupPoolStats);
router.get('/warmup/pool/health', adminAuth, adminController.getWarmupPoolHealth);
router.get('/warmup/pool/rebalance/suggest', adminAuth, adminController.suggestWarmupRebalancing);
router.post('/warmup/pool/rebalance', adminAuth, adminController.executeWarmupRebalancing);

// Warmup Monitoring & Analytics (admin-only)
router.get('/warmup/traffic-matrix', adminAuth, adminController.getWarmupTrafficMatrix);
router.get('/warmup/health-score', adminAuth, adminController.getWarmupHealthScore);
router.get('/warmup/account-metrics/:accountId', adminAuth, adminController.getWarmupAccountMetrics);

// Warmup Pool Rebalancing & History (admin-only)
router.post('/warmup/pool/rebalance-with-history', adminAuth, adminController.executeWarmupRebalancingWithHistory);
router.get('/warmup/pool/rebalancing-history', adminAuth, adminController.getWarmupRebalancingHistory);
router.get('/warmup/pool/rebalancing-stats', adminAuth, adminController.getWarmupRebalancingStats);
router.post('/warmup/pool/health-check', adminAuth, adminController.triggerWarmupPoolHealthCheck);

// Add recovery endpoint for stuck downloads
router.post('/downloads/recover-stuck', adminAuth, recoverStuckDownloadsEndpoint);

// Verify a user's email manually (admin-only)
router.put('/:id/verify-email', [adminAuth, validateUserIdParam], adminController.verifyUserEmail);
router.put('/partner/ai-super-search', [adminAuth, validateTogglePartnerAiSuperSearch], adminController.togglePartnerAiSuperSearch);
router.get('/partner/ai-super-search', adminAuth, adminController.getPartnerAiSuperSearch);

// Analytics
router.get('/analytics/get-all-campaigns', adminAuth, adminController.getAllCampaigns);
router.get('/analytics/users/campaigns', adminAuth, adminController.getAllUsersCampaigns);
router.get('/analytics/vip-performance', adminAuth, adminController.getVipUsersPerformance);
router.get('/analytics/get-all-leads', adminAuth, adminController.getAllLeads);
router.get('/analytics/users/leads', adminAuth, adminController.getAllUsersLeads);

// Campaign Diagnostics (admin-only)
router.get('/campaign-ops/overview', adminAuth, campaignOpsController.getCampaignOperationsOverview);
router.get('/campaign-ops/diagnose', adminAuth, campaignOpsController.diagnoseCampaignOperations);
router.get('/campaigns/:id/health', adminAuth, campaignDiagnosticsController.getCampaignHealth);
router.get('/campaigns/status', adminAuth, campaignDiagnosticsController.getAllCampaignsStatus);
router.get('/campaigns/:id/metrics', adminAuth, campaignDiagnosticsController.getCampaignMetrics);
router.get('/campaigns/:id/logs', adminAuth, campaignDiagnosticsController.getCampaignLogs);
router.post('/campaigns/:id/recovery/re-evaluate', adminAuth, campaignDiagnosticsController.reevaluateCampaignRecovery);
router.post('/campaigns/leads/:leadId/recovery/reconcile', adminAuth, campaignDiagnosticsController.reconcileCampaignLeadRecovery);

// Shard Distribution Analytics (admin-only)
router.get('/campaigns/shard-distribution', adminAuth, shardDistributionController.getShardDistribution);
router.get('/campaigns/balance-score', adminAuth, shardDistributionController.getBalanceScore);

// Mailbox Pool Management (admin-only)
router.get('/campaigns/pool-analytics', adminAuth, mailboxPoolController.getPoolAnalytics);
router.post('/campaigns/:id/assign-pool', adminAuth, mailboxPoolController.assignCampaignToPool);
router.get('/campaigns/pool-recommendations', adminAuth, mailboxPoolController.getPoolRecommendations);

// Alert Management (admin-only)
router.get('/alerts', adminAuth, alertController.getAlerts);
router.get('/alerts/stats', adminAuth, alertController.getAlertStats);
router.get('/alerts/badge-count', adminAuth, alertQuickActionsController.getAlertBadgeCount); // Must be before :id route
router.get('/alerts/:id', adminAuth, alertController.getAlertById);
router.get('/alerts/:id/context', adminAuth, alertQuickActionsController.getAlertContext);
router.put('/alerts/:id/acknowledge', adminAuth, alertController.acknowledgeAlert);
router.put('/alerts/:id/resolve', adminAuth, alertController.resolveAlert);
router.post('/alerts/bulk-acknowledge', adminAuth, alertController.bulkAcknowledgeAlerts);
router.post('/alerts/bulk-resolve', adminAuth, alertController.bulkResolveAlerts);
router.delete('/alerts/cleanup', adminAuth, alertController.cleanupResolvedAlerts);

// Alert Quick Actions (admin-only)
router.post('/alerts/:id/quick-actions/pause-campaign', adminAuth, alertQuickActionsController.pauseCampaignFromAlert);
router.post('/alerts/:id/quick-actions/resume-campaign', adminAuth, alertQuickActionsController.resumeCampaignFromAlert);
router.post('/alerts/:id/quick-actions/recheck-health', adminAuth, alertQuickActionsController.recheckCampaignHealth);

export default router;
