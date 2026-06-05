import * as adminService from "./admin.service.js";
import * as warmupService from "../warmup/warmup.service.js"
import * as warmupPoolManager from "../warmup/warmup-pool-manager.service.js";
import * as warmupMonitoring from "../warmup/warmup-monitoring.service.js";
import * as warmupRebalancing from "../warmup/warmup-pool-rebalancing.service.js";
import HttpErrors from "http-errors";
import { normalizeDomain } from "../common/services/blocklist.service.js";
import fs from "fs";

export function adminDetails(req, res) {
  res.send(req.user);
}

export async function togglePartnerAiSuperSearch(req, res) {
  const { partnerId, enabled } = req.body;
  const result = await adminService.togglePartnerAiSuperSearch(partnerId, enabled);
  res.send({message: `AI Super Search ${enabled ? 'enabled' : 'disabled'} successfully`,data: result});
}

export async function getPartnerAiSuperSearch(req, res) {
  const { partnerId } = req.query;
  const result = await adminService.getPartnerAiSuperSearch(partnerId);
  res.send(result);
}

export async function getAccessToken(req, res) {
  const { id } = req.body;
  const authToken = await adminService.getAccessToken(id);
  res.send({ authToken });
}

export async function register(req, res) {
  const user = await adminService.register(req.body);
  res.send({ message: "Successfully Registered", user });
}

export async function verify(req, res) {
  const { token } = req.body;
  const authToken = await adminService.verify(token);
  res.send({ authToken });
}

export async function login(req, res) {
  const authToken = await adminService.login(req.body);
  res.send({ message: "Logged In", authToken });
}

export async function logout(req, res) {
  await adminService.logout(req.user);
  res.send({ message: "Logged Out" });
}

export async function resetUserPassword(req, res) {
  const data = req.body

  const result = await adminService.resetUserPassword(data);
  res.send(result);
}

export async function resetUserEmail(req, res) {
  const {id} = req.params;
  const email = req.body;

  const result = await adminService.resetUserEmail(id, email);
  res.send(result);
}

export async function getAllUsers(req, res) {
  const users = await adminService.getAllUsers(req);
  res.send({ users });
}
export async function updateUsage(req,res) {
  const { id } = req.params
  const data = req.body
  const invoices = await adminService.usageUpdate(id, data)
  res.send(invoices)
}

export async function getPlanUsage(req, res) {
  const { id } = req.params
  const planUsage = await adminService.getPlanUsage(id);
  res.send(planUsage)
}

export async function cancelSubscription(req, res) {
  const {
    userId,
    planId
  } = req.body;
  const response = await adminService.cancelSubscription(userId, planId);
  res.send(response);
}

export async function updatePassword(req, res) {
  const { currentPassword, newPassword } = req.body;
  await adminService.updatePassword(req.user._id, currentPassword, newPassword);
  res.send({ message: 'Password updated' });
}

export async function update(req, res) {
  const admin = await adminService.update(req.user._id, req.body);
  res.send({ message: 'Successfully updated', admin });
}

export async function appSumoRegister(req, res) {
  const user = await adminService.appSumoRegister(req.body);
  res.send({ message: "Successfully Registered", user });
}

export async function getInterComLogs(req, res) {
  const logFilePath = "intercom.log";

 fs.readFile(logFilePath, 'utf8', (err, data) => {
    if (err) {
      // Log file doesn't exist or is not readable
      return res.status(404).send('Log file not found');
    }

    res.setHeader('Content-Type', 'text/html');

    // Create an HTML page with a table for log data
    const htmlContent = `
      <!DOCTYPE html>
      <html>
        <head>
          <style>
            table {
              border-collapse: collapse;
              width: 100%;
            }

            table, th, td {
              border: 1px solid black;
            }

            th, td {
              padding: 8px;
              text-align: left;
            }
          </style>
        </head>
        <body>
          <h1>Log Data</h1>
          <table>
            <tr>
              <th>Timestamp</th>
              <th>Level</th>
              <th>Message</th>
            </tr>
            ${data.split('\n').map(line => `
              <tr>
                <td>${line.split(' ')[0]||""}</td>
                <td>${line.split(' ')[1]||""}</td>
                <td>${line.split(' ').slice(2).join(' ')||""}</td>
              </tr>
            `).join('')||""}
          </table>
        </body>
      </html>
    `;

    res.send(htmlContent);
  });
}

export async function disableUser(req, res) {
  const {
    userId
  } = req.body;
  const response = await adminService.softDeleteUser(userId, req.user);
  res.send(response);
}

export async function enableUser(req, res) {
  const {
    userId
  } = req.body;
  const response = await adminService.restoreDeletedUser(userId);
  res.send(response);
}

export async function disableEnterprise(req, res) {
  const {
    workspaceId
  } = req.body;
  const response = await adminService.disableEnterprise(workspaceId);
  res.send(response);
}

export async function enableEnterprise(req, res) {
  const {
    workspaceId
  } = req.body;
  const response = await adminService.enableEnterprise(workspaceId);
  res.send(response);
}

export async function deletedUsers(req, res) {
  const {
    userId
  } = req.body;
  const response = await adminService.findDeletedUsers(userId);
  res.send(response);
}
export async function addCoupons(req, res) {
  const {
    coupons,
    priceId
  } = req.body;
  const response = await adminService.addCoupons(coupons, priceId);
  res.send(response);
}
export async function getExportUsers(req, res) {
  const users = await adminService.getExportUsers(req);
  res.send({ users });
}
export async function getUserPlan(req, res) {
  const plans = await adminService.getUserPlan(req);
  res.send({ plans });
}

export async function getUserSubscriptions(req, res) {
  const invoices = await adminService.getUserInvoices(req);
  res.send({ invoices });
}

export async function getExportUserPlans(req, res) {
  const allUsers = await adminService.getExportUserPlans(req);
  res.send({ allUsers });
}
export async function getFilterUserPlans(req, res) {
  const allUsers = await adminService.getFilterUserPlans(req);
  res.send({ allUsers });
}
export async function getRevenueAnalytics(req, res) {
  const response = await adminService.getRevenueAnalytics(req);
  res.send(response);
}
export async function getSignupUser(req, res) {
  const response = await adminService.getSignupUser(req);
  res.send(response);
}

export async function deleteUser(req, res) {
  const response = await adminService.deleteUser(req);
  res.send(response);
}

export async function updateAppSumoPlan(req, res){
  const response = await adminService.updateAppSumoPlan(req);
  res.send(response);
}

export async function getUserCurrentStandardPlan(req,res){
  const {id} = req?.params;
  const currentStandardPlan = await adminService.getUserCurrentStandardPlan(id);
  res.send(currentStandardPlan);
}

export async function createStandardPlan(req,res){
  try {
    const {user, priceId, workspace, isYearly} = req?.body;

    const plan = await adminService.getPlan({priceId});
    if (!plan) {
      throw new HttpErrors.NotFound("Plan not found for priceId: " + priceId);
    }

    const newPlan = await adminService.createStandardPlan(user, plan, workspace, isYearly, priceId);
    res.send(newPlan);
  } catch (error) {
    if (error.statusCode) {
      return res.status(error.statusCode).json({
        success: false,
        message: error.message
      });
    }

    return res.status(500).json({
      success: false,
      message: error.message || 'Internal server error'
    });
  }
}

export async function createNewPlan(req,res){
  try {
    const { user, priceId, workspace, isYearly, planType } = req?.body;

    if (priceId === "free") {
      const freePlan = await adminService.setFreePlan(workspace, planType);
      return res.status(200).json({
        success: true,
        message: "Free plan activated",
        data: freePlan
      });
    }

    const plan = await adminService.getPlan({priceId});
    // if (!plan) {
    //   throw new HttpErrors.NotFound("Plan not found for priceId: " + priceId);
    // }

    const newPlan = await adminService.createStandardPlan(user, plan, workspace, isYearly, priceId);
    res.send(newPlan);
  } catch (error) {

    if (error.statusCode) {
      return res.status(error.statusCode).json({
        success: false,
        message: error.message
      });
    }

    return res.status(500).json({
      success: false,
      message: error.message || 'Internal server error'
    });
  }
}

export async function getAllPlans(req, res) {
  const plans = await adminService.getAllPlans(req);
  res.send(plans);
}

export async function getAllRequests(req, res) {
  const requests = await adminService.getAllRequests(req);
  res.send(requests);
}

export async function getAllEmailAnalytics(req, res) {
  const analytics = await adminService.getAllEmailAnalytics(req);
  res.send(analytics);
}

export async function getEmailAnalyticsChart(req, res) {
  const response = await adminService.getEmailAnalyticsChart(req);
  res.send(response);
}

export async function getAllRequestsChart(req, res) {
  const response = await adminService.getAllRequestsChart(req);
  res.send(response);
}

export async function getEmailAccounts(req, res) {
  const response = await adminService.getEmailAccounts(req);
  res.send(response);
}

export async function getMultichannelAccounts(req,res){
  const response = await adminService.getMultichannelAccounts(req);
  res.send(response);
}

export async function updateEmailAccounts(req, res) {
  const response = await adminService.updateEmailAccounts(req.body);
  res.send(response);
}

export async function getEmailAccountAutofill(req, res) {
  const { id } = req.params;
  const response = await adminService.getEmailAccountAutofill(id);
  res.send(response);
}

export async function getReplyMappingFailures(req, res) {
  const response = await adminService.getReplyMappingFailures(req);
  res.send(response);
}

export async function migrateAccountSendRoute(req, res) {
  try {
    const { mode, force } = req.body;
    const accountId = req.params.id;
    const result = await adminService.migrateAccountSendRoute({
      accountId,
      mode,
      force: !!force,
    });
    res.send(result);
  } catch (error) {
    res.status(400).send({ message: error.message });
  }
}

export async function updateAccountsWarmup(req, res) {
  try {
    const { email, status } = req.body;
    const result = await adminService.updateAccountsWarmup(email, status);
    res.send({
      message: `Warmup status updated for ${result?.modifiedCount} account${result?.modifiedCount !== 1 ? 's' : ''}`,
      modifiedCount: result?.modifiedCount,
    })
  } catch (error) {
    res.status(400).send({ message: error.message });
  }
}

export async function bulkResumeAccounts(req, res) {
  try {
    const { email } = req.body;
    const result = await adminService.bulkResumeAccounts(email);
    let msg
    if (result.resumed > 0 && result.failed > 0) {
      msg = `${result.resumed} of ${result.total} account${result.total !== 1 ? 's' : ''} resumed successfully, ${result.failed} failed (SMTP/IMAP test failed)`
    } else if (result.resumed > 0) {
      msg = `${result.resumed} account${result.resumed !== 1 ? 's' : ''} resumed successfully`
    } else {
      msg = `All ${result.total} account${result.total !== 1 ? 's' : ''} failed to resume (SMTP/IMAP test failed)`
    }
    res.send({ message: msg, ...result })
  } catch (error) {
    res.status(400).send({ message: error.message });
  }
}

export async function getEmailAccountsAnalytics(req, res) {
  const response = await adminService.getEmailAccountsAnalytics(req, res);
  res.send(response);
}

export async function getExportAccounts(req, res) {
  const response = await adminService.getExportAccounts(req);
  res.send(response);
}

export async function getDkimData(req, res) {
  const response = await adminService.getDkimData(req);
  res.send(response);
}

export async function getBlocklist(req, res) {
  const {
    limit = 10,
    offset = 0,
    search,
    listType,
    lstType,
    fromDate,
    toDate,
    sortBy,
    sortOrder = "desc",
  } = req.query;
  const selectedListType = listType || lstType;
  const normalizedSearch = typeof search === "string" ? search.trim() : "";
  const query = {};

  if (selectedListType === "email") {
    query.listType = "email";

    if (normalizedSearch) {
      query.email = new RegExp(normalizedSearch.replace(/[^a-zA-Z0-9]/g, '\\$&'), "i");
    }
  } else if (selectedListType === "domain") {
    // Normalize search term for domain search to match normalized stored domains
    query.listType = "domain";

    if (normalizedSearch) {
      const normalizedDomainSearch = normalizeDomain(normalizedSearch);
      query.domain = new RegExp(normalizedDomainSearch.replace(/[^a-zA-Z0-9]/g, '\\$&'), "i");
    }
  }

  const createdAtFilter = {};

  if (typeof fromDate === "string" && fromDate.trim()) {
    const startDate = new Date(fromDate);

    if (!Number.isNaN(startDate.getTime())) {
      startDate.setUTCHours(0, 0, 0, 0);
      createdAtFilter.$gte = startDate;
    }
  }

  if (typeof toDate === "string" && toDate.trim()) {
    const endDate = new Date(toDate);

    if (!Number.isNaN(endDate.getTime())) {
      endDate.setUTCHours(23, 59, 59, 999);
      createdAtFilter.$lte = endDate;
    }
  }

  if (Object.keys(createdAtFilter).length) {
    query.createdAt = createdAtFilter;
  }

  const allowedSortFields = ["email", "domain", "createdAt", "updatedAt", "type", "listType"];
  const normalizedSortBy = allowedSortFields.includes(sortBy) ? sortBy : "createdAt";
  const normalizedSortOrder = String(sortOrder).toLowerCase() === "asc" ? "" : "-";

  const options = {
    limit: parseInt(limit, 10) || 10,
    offset: parseInt(offset, 10) || 0,
    lean: true,
    select: "-__v",
    sort: `${normalizedSortOrder}${normalizedSortBy}`,
  };
  const emails = await adminService.getGlobalBlockList(query, options);

  res.send(emails);
}

export async function deleteBlockList(req, res) {
  const {
    lists = [],
    selectAll,
    allSelected,
    excludedIds = [],
    includedIds = [],
  } = req.body;

  await adminService.deleteAdminBlockList({
    selectAll: typeof allSelected === "boolean" ? allSelected : Boolean(selectAll),
    excludedIds,
    includedIds: includedIds.length ? includedIds : lists,
  });

  res.send({ message: "Deleted successfully" });
}

export async function deleteLeads(req, res) {
  const { workspaceId } = req.body;
  const message = await adminService.deleteAdminLeads(workspaceId);
  res.send({ message });
}
export async function getWorkspaces(req, res) {
  const { id } = req.query;
  const emails = await adminService.getWorkspaces(id);
  res.send(emails);
}

export async function updateWorkspaceAccountLimit(req, res){
  const workspaceId = req.params.id;
  const { limit, enterprisePlans } = req.body;
  const workspace = await adminService.updateWorkspaceAccountLimit({workspaceId, limit, enterprisePlans});
  res.status(200).send({ message: "Workspace Updated Successfully", workspace });
}

export async function getOrders(req, res) {
  return adminService.getOrdersService(req, res);
}

export async function getOrderUsers(req, res) {
  try {
    const data = await adminService.getOrderUsersService(req, res);
    if (data) {
      return res.send({ ...data, success: true });
    }
    res.status(404).send({ error: "No data found", success: false });
  } catch (error) {
    res.status(500).send({ error: error.message, success: false });
  }
}

export async function cancelledFromDfyOrders(req, res) {
  return adminService.cancelledFromDfyOrdersService(req, res);
}

export async function verifyUserEmail(req, res) {
  const { id } = req.params;
  const result = await adminService.verifyUserEmail(id);
  res.send(result);
}

// Analytics
export async function getAllCampaigns(req, res) {
  const campaigns = await adminService.getCampaignAnalyticsSnapshot();
  res.send(campaigns);
}

export async function getAllLeads(req, res) {
  const leads = await adminService.getLeadsAnalyticsSnapshot();
  res.send(leads);
}

export async function getAllUsersLeads(req, res) {
  const {startDate, endDate, page, limit, search, userIds, cursor} = req.query;
  const leads = await adminService.getAllUsersLeads(startDate, endDate, page, limit, search, userIds, cursor);
  res.send(leads);
}

export async function getAllUsersCampaigns(req, res) {
  const { startDate, endDate, page, limit, search, usageFilter, userIds, lastId } = req.query;
  const campaigns = await adminService.getAllUsersCampaigns(startDate, endDate, page, limit, search, usageFilter, userIds, lastId);
  res.send(campaigns);
}

export async function getVipUsersPerformance(req, res) {
  const { startDate, endDate, page, limit, lastId } = req.query;
  const performance = await adminService.getVipUsersPerformance(startDate, endDate, page, limit, lastId);
  res.send(performance);
}

// Warmup Pool Management Endpoints
export async function getWarmupPoolStats(req, res) {
  try {
    const { providerType = "oauth" } = req.query;

    if (!["oauth", "smtp"].includes(providerType)) {
      throw new HttpErrors.BadRequest('Invalid providerType. Must be "oauth" or "smtp".');
    }

    const distribution = await warmupPoolManager.getPoolDistribution(providerType);
    res.send({
      success: true,
      providerType,
      pools: distribution,
      totalPools: distribution.length,
      totalAccounts: distribution.reduce((sum, pool) => sum + pool.count, 0),
    });
  } catch (error) {
    res.status(error.status || 500).send({
      success: false,
      error: error.message || "Failed to get warmup pool stats",
    });
  }
}

export async function getWarmupPoolHealth(req, res) {
  try {
    const health = await warmupPoolManager.getWarmupPoolHealth();
    res.send({
      success: true,
      ...health,
    });
  } catch (error) {
    res.status(500).send({
      success: false,
      error: error.message || "Failed to get warmup pool health",
    });
  }
}

export async function suggestWarmupRebalancing(req, res) {
  try {
    const { providerType = "oauth" } = req.query;

    if (!["oauth", "smtp"].includes(providerType)) {
      throw new HttpErrors.BadRequest('Invalid providerType. Must be "oauth" or "smtp".');
    }

    const suggestions = await warmupPoolManager.suggestRebalancing(providerType);
    res.send({
      success: true,
      providerType,
      ...suggestions,
    });
  } catch (error) {
    res.status(error.status || 500).send({
      success: false,
      error: error.message || "Failed to suggest rebalancing",
    });
  }
}

export async function executeWarmupRebalancing(req, res) {
  try {
    const { providerType = "oauth", dryRun = true } = req.body;

    if (!["oauth", "smtp"].includes(providerType)) {
      throw new HttpErrors.BadRequest('Invalid providerType. Must be "oauth" or "smtp".');
    }

    const result = await warmupPoolManager.executeRebalancing(
      providerType,
      dryRun === true || dryRun === "true"
    );

    res.send({
      success: true,
      providerType,
      ...result,
    });
  } catch (error) {
    res.status(error.status || 500).send({
      success: false,
      error: error.message || "Failed to execute rebalancing",
    });
  }
}

// Warmup Monitoring Endpoints
export async function getWarmupTrafficMatrix(req, res) {
  try {
    const { timeRange = "7d", providerType = "all" } = req.query;

    if (!["24h", "7d", "30d"].includes(timeRange)) {
      throw new HttpErrors.BadRequest(
        'Invalid timeRange. Must be "24h", "7d", or "30d".'
      );
    }

    if (!["oauth", "smtp", "all"].includes(providerType)) {
      throw new HttpErrors.BadRequest(
        'Invalid providerType. Must be "oauth", "smtp", or "all".'
      );
    }

    const trafficMatrix = await warmupMonitoring.getTrafficMatrix({
      timeRange,
      providerType,
    });

    res.send({
      success: true,
      ...trafficMatrix,
    });
  } catch (error) {
    res.status(error.status || 500).send({
      success: false,
      error: error.message || "Failed to get traffic matrix",
    });
  }
}

export async function getWarmupHealthScore(req, res) {
  try {
    const { timeRange = "7d" } = req.query;

    if (!["24h", "7d", "30d"].includes(timeRange)) {
      throw new HttpErrors.BadRequest(
        'Invalid timeRange. Must be "24h", "7d", or "30d".'
      );
    }

    const healthScore = await warmupMonitoring.calculateHealthScore({
      timeRange,
    });

    res.send({
      success: true,
      ...healthScore,
    });
  } catch (error) {
    res.status(error.status || 500).send({
      success: false,
      error: error.message || "Failed to get health score",
    });
  }
}

export async function getWarmupAccountMetrics(req, res) {
  try {
    const { accountId } = req.params;
    const { includePartners = "true" } = req.query;

    if (!accountId) {
      throw new HttpErrors.BadRequest("Account ID is required");
    }

    const metrics = await warmupMonitoring.getAccountMetrics(accountId, {
      includePartners: includePartners === "true",
    });

    res.send({
      success: true,
      ...metrics,
    });
  } catch (error) {
    res.status(error.status || 500).send({
      success: false,
      error: error.message || "Failed to get account metrics",
    });
  }
}

// Warmup Pool Rebalancing Endpoints
export async function executeWarmupRebalancingWithHistory(req, res) {
  try {
    const { providerType = "oauth", dryRun = true, notes = "" } = req.body;

    if (!["oauth", "smtp"].includes(providerType)) {
      throw new HttpErrors.BadRequest(
        'Invalid providerType. Must be "oauth" or "smtp".'
      );
    }

    const result = await warmupRebalancing.executeAndLogRebalancing({
      providerType,
      dryRun: dryRun === true || dryRun === "true",
      triggerType: "manual",
      triggeredBy: req.user?._id || null,
      notes,
    });

    res.send({
      success: true,
      ...result,
    });
  } catch (error) {
    res.status(error.status || 500).send({
      success: false,
      error: error.message || "Failed to execute rebalancing with history",
    });
  }
}

export async function getWarmupRebalancingHistory(req, res) {
  try {
    const {
      providerType = null,
      limit = 50,
      offset = 0,
      status = null,
      triggerType = null,
    } = req.query;

    if (providerType && !["oauth", "smtp"].includes(providerType)) {
      throw new HttpErrors.BadRequest(
        'Invalid providerType. Must be "oauth" or "smtp".'
      );
    }

    const history = await warmupRebalancing.getRebalancingHistory({
      providerType,
      limit: parseInt(limit, 10),
      offset: parseInt(offset, 10),
      status,
      triggerType,
    });

    res.send({
      success: true,
      ...history,
    });
  } catch (error) {
    res.status(error.status || 500).send({
      success: false,
      error: error.message || "Failed to get rebalancing history",
    });
  }
}

export async function getWarmupRebalancingStats(req, res) {
  try {
    const { days = 30 } = req.query;

    const stats = await warmupRebalancing.getRebalancingStats({
      days: parseInt(days, 10),
    });

    res.send({
      success: true,
      ...stats,
    });
  } catch (error) {
    res.status(error.status || 500).send({
      success: false,
      error: error.message || "Failed to get rebalancing stats",
    });
  }
}

export async function triggerWarmupPoolHealthCheck(req, res) {
  try {
    const { providerType = null, forceRebalance = false } = req.body;

    if (providerType && !["oauth", "smtp"].includes(providerType)) {
      throw new HttpErrors.BadRequest(
        'Invalid providerType. Must be "oauth", "smtp", or omit for both.'
      );
    }

    let result;
    if (providerType) {
      // Check specific provider type
      result = await warmupRebalancing.checkAndRebalance({
        providerType,
        forceRebalance,
      });
    } else {
      // Check both
      result = await warmupRebalancing.dailyPoolHealthCheck();
    }

    res.send({
      success: true,
      ...result,
    });
  } catch (error) {
    res.status(error.status || 500).send({
      success: false,
      error: error.message || "Failed to trigger pool health check",
    });
  }
}
