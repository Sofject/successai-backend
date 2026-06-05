import express from "express";
import authRoutes from "../../auth/auth.routes.js";
import userRoutes from "../../user/user.routes.js";
import tfaRoutes from "../../tfa/tfa.routes.js";
import accountRoutes from "../../account/account.routes.js";
import dnsRoutes from "../../dns/dns.routes.js";
import warmupRoutes from "../../warmup/warmup.routes.js";
import billingRoutes from "../../billing/billing.routes.js";
import leadsRoutes from "../../leads/leads.routes.js";
import campaignRoutes from "../../campaigns/campaign.routes.js";
import campaignV2Routes from "../../campaign-v2/campaign-v2.routes.js";
import uniBoxRoutes from "../../unibox/unibox.routes.js";
import adminRoutes from "../../admin/admin.routes.js";
import appSumoRoutes from "../../appsumo/appsumo.routes.js";
import intercomRoutes from "../../intercom/intercom.routes.js";
import tagRoutes from "../../tag/tag.routes.js";
import integrationRoutes from "../../integration/integration.routes.js";
import workSpaceRoutes from "../../workSpaces/workSpace.routes.js";
import dfySetupRoutes from "../../DFYInfraSetUp/DFYInfraSetUp.routes.js";
import toolsRoutes from "../../tools/tools.routes.js"; 
import multichannelRoutes from "../../multiChannel/multichannel.routes.js";
import elasticSearchRoutes from "../../elastic-search/elastic-search.routes.js";
import kanbanDashboardRoutes from "../../DealPipeLineCRM/kanban-dashboard.route.js";
import listRoutes from "../../lists/list.routes.js";
import dealPipelineAICRMRoutes from "../../dealPipelineAICRM/dealpipeline.routes.js";
import whiteLabelPartnerBrandingRoutes from "../../whitelabel/partners/details/routes.js";
import customPlanDetailsRoutes from "../../whitelabel/custom-plans/routes.js";
import whiteLabelPartnerSubUsersRoutes from "../../whitelabel/partners/sub-users/routes.js";
import managePartnersRoutes from "../../whitelabel/partners/manage/routes.js";
import whiteLabelTeamManagementRoutes from "../../whitelabel/team-management/routes.js";
import smtpRoutes from "../../whitelabel/smtp/routes.js";
import creditRenewalLogsRoutes from "../../whitelabel/credit-renewal-logs/routes.js";
import freeTrialExpiresUpdateLogs from "../../whitelabel/free-trial-expiry-date-update-logs/routes.js";
import manuallyRunCronJob from "../../manuallyRunCronJob/route.js";
import planRoutes from "../../whitelabel/partner-plans/routes.js";
import googleSheetSyncRoutes from "../../integration/google-sheet/google-sheet-sync.routes.js";
import aclPermissionsRoutes from "../../secure-query-gateway/acl-permissions/routes.js";
import aclUsersRoutes from "../../secure-query-gateway/acl-users/routes.js";
import aclExecuteQueryRoutes from "../../secure-query-gateway/acl-execute-query/routes.js"
import aclAuditLogs from "../../secure-query-gateway/acl-audit-log/routes.js";
import customMenuRoutes from "../../custom-menu/routes.js";
import whitelabelDFYRoutes from "../../WhitelabelDFY/routes.js";
import adminWhitelabelDFYRoutes from "../../WhitelabelDFY/admin-route/routes.js";
import runtimeControlRoutes from "../../runtime-control/runtime-control.routes.js";
const router = express.Router();

router.use("/auth", authRoutes);
router.use("/users", userRoutes);
router.use("/tfa", tfaRoutes);
router.use("/accounts", accountRoutes);
router.use("/dns", dnsRoutes);
router.use("/warmup", warmupRoutes);
router.use("/billing", billingRoutes);
router.use("/leads", leadsRoutes);
// Campaign routes - v2 uses Lambda, v1 uses Email Engine
const USE_CAMPAIGN_V2 = process.env.USE_CAMPAIGN_V2 === 'true';
if (USE_CAMPAIGN_V2) {
  // When V2 is enabled, route /campaigns to V2 (Lambda)
  router.use("/campaigns", campaignV2Routes);
  // Keep v1 routes available at /v1/campaigns for fallback if needed
  router.use("/v1/campaigns", campaignRoutes);
} else {
  // When V2 is disabled, use old routes at /campaigns
  router.use("/campaigns", campaignRoutes);
  // Make v2 available at separate endpoint for testing
  router.use("/v2/campaigns", campaignV2Routes);
}
router.use("/unibox", uniBoxRoutes);
router.use("/admin", adminRoutes);
router.use("/appsumo", appSumoRoutes);
router.use("/intercom", intercomRoutes);
router.use("/tags", tagRoutes)
router.use("/integrations",integrationRoutes)
router.use("/workSpaces",workSpaceRoutes)
router.use("/dfy-setup",dfySetupRoutes)
router.use("/tools",toolsRoutes)
router.use("/multichannel", multichannelRoutes);
router.use("/elastic-search", elasticSearchRoutes);
router.use("/kanbanDashboard", kanbanDashboardRoutes);
router.use("/deal-pipelines", dealPipelineAICRMRoutes);
router.use("/sub-user-management", whiteLabelPartnerSubUsersRoutes);
router.use("/custom-plan-details", customPlanDetailsRoutes);
router.use("/branding-management", whiteLabelPartnerBrandingRoutes);
router.use("/manage-partners", managePartnersRoutes);
router.use("/team-management", whiteLabelTeamManagementRoutes);
router.use("/smtp", smtpRoutes);
router.use("/credit-renewal", creditRenewalLogsRoutes);
router.use("/manually-run-cron", manuallyRunCronJob);
router.use("/free-trial-expires-update-logs", freeTrialExpiresUpdateLogs);
router.use("/lists", listRoutes);
router.use('/partner-plan', planRoutes);
router.use('/acl-permissions', aclPermissionsRoutes);
router.use('/acl-users', aclUsersRoutes);
router.use('/acl-execute-query', aclExecuteQueryRoutes)
router.use('/acl-audit-logs', aclAuditLogs)
router.use('/custom-menu', customMenuRoutes)
router.use('/whitelabel-dfy', whitelabelDFYRoutes)
router.use('/admin-whitelabel-dfy', adminWhitelabelDFYRoutes)
router.use('/runtime-control', runtimeControlRoutes)

router.use('/google', googleSheetSyncRoutes)
export default router;
