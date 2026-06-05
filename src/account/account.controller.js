import * as accountService from "./account.service.js";
import * as uniboxService from "../unibox/unibox.service.js";
import HttpErrors from "http-errors";
import WarmupStatus from "./enum/warmup-status.enum.js";
import SearchFilter from "./enum/search-filter.enum.js";
import AccountStatus from "./enum/account-status.enum.js";
import * as campaignService from "../campaigns/campaign.service.js";
import Account from "./models/account.model.js";
import rollbar from "../common/utils/rollbar.js";
import * as workspaceService from "../workSpaces/workSpace.service.js"
import IntegrationApiKey from "../integration/models/integration-api-key.model.js";
import User from '../user/models/user.model.js';
import { generateAuthToken } from "../token/token.service.js";
import WorkSpace from "../workSpaces/models/workSpace.model.js";
import CampaignEmail from "../campaigns/models/campaign-email.model.js";
import GlobalBlocklist from '../warmup/models/global-blocklist.model.js';
import { enqueueCampaignScheduleForWorkspace } from "../workers/campaignQueue.js";
import {
  enrichAccountConnectionHealth,
  getAccountConnectionHealth,
} from "./account-health.service.js";
import { autoAssignFilterTag, validateWarmupEligibility } from "../warmup/warmup-pool-manager.service.js";
import {
  getMailboxReadiness,
  getReadinessMessages,
} from "./mailbox-readiness.service.js";

function assertOperationalForWarmup(account, actionLabel) {
  const health = getAccountConnectionHealth(account);

  if (health.needsReconnect) {
    throw new HttpErrors.BadRequest(
      `Cannot ${actionLabel}. Account requires reconnect (${health.reason || "health_issue"}). Please reconnect the account first.`
    );
  }

  return health;
}

export async function connectMicrosoftAccount(req, res) {
  const account = await accountService.connectMicrosoftAccount(
    req.body.code,
    req.query.reconnect,
    req?.body?.workspaceId,
    req.query.iframe,
    req?.user,
    req?.body?.isWhitelabelCustomSMTPMail
  );

  res.send({ message: "Account Connected", account });
}

export async function connectCustomImapSmtpAccount(req, res) {
  if (req.body.warmup?.enabled) {
    req.body.warmup.status = req.body.warmup.enabled
      ? WarmupStatus.Enabled
      : WarmupStatus.Paused;
  }
  const account = await accountService.connectCustomImapSmtpAccount(
    req.body,
    req.user,
    req.query.reconnect,
    req.query.iframe
  );

  res.send({ message: "Account Connected", account });
}

export async function connectGoogleAccount(req, res) {
  const account = await accountService.connectGoogleAccount(
    req.body.code,
    req.query.reconnect,
    req?.body?.workspace,
    req?.query.iframe,
    req?.user,
    req?.body?.isWhitelabelCustomSMTPMail
  );
  const logMessage = 'Account connected'
  await createLog({ createdBy: account?.createdBy, account: account?._id, logMessage });
  res.send({ message: "Account Connected", account });
}

export async function connectGoogleImapSmtp(req, res) {
  const account = await accountService.connectGoogleImapSmtp(
    req.body,
    req.user,
    req.query.reconnect,
    req.query.iframe,
  );

  res.send({ message: "Account Connected", account });
}

export async function getAllAccountsLength(req, res) {
  const accounts = await accountService.getAllAccountsLengthFromWorkspace(req.query);
  res.send(accounts);
}

export async function getIssueSummary(req, res) {
  const { workspaceId } = req.query;
  if (!workspaceId) throw new HttpErrors.BadRequest('workspaceId required');
  const summary = await accountService.getWorkspaceIssueSummary(workspaceId);
  res.json(summary);
}

export async function getAll(req, res) {
  const { search, filter, tagFilter, offset = 0, limit = 10, unibox = false, option = false, workspaceId, client = false } = req.query;
  const workspace = await WorkSpace.findById(workspaceId);
  const timezone = workspace?.timezone?.split(' ')[0];
  const query = {
    email: new RegExp(search?.replace(/[^a-zA-Z0-9]/g, "\\$&"), "i"),
    workspaceId: workspaceId,
    // partnerAccountId: null,
  };

  switch (filter) {
    case SearchFilter.Paused:
      query.status = AccountStatus.Paused;
      break;
    case SearchFilter.HasErrors:
      query.$or = [
        { status: { $in: [AccountStatus.Reconnect, AccountStatus.Disconnected] } },
        { accountError: { $exists: true, $nin: ["", null] } },
      ];
      break;
    case SearchFilter.NoCustomTrackingDomain:
      query["customDomain.isEnable"] = false;
      break;
    case SearchFilter.WarmupActive:
      query["warmup.status"] = WarmupStatus.Enabled;
      break;
    case SearchFilter.WarmupPaused:
      query["warmup.status"] = WarmupStatus.Paused;
      break;
    case SearchFilter.WarmupHasErrors:
      query["warmup.status"] = WarmupStatus.Disabled;
      break;
  }

  // Add tag filtering
  if (tagFilter) {
    query["tags.label"] = tagFilter;
  }

  const options = { offset, limit };

  if (limit === 10) {
    delete options.offset;
    delete options.limit;
  }

  let accounts = await accountService.getPaginated(query, options);
  const warmupStats = await accountService.getWarmupStats(
    accounts.docs.map((a) => a._id),
    timezone
  );
  let campaignStats;
  let errorStats;
  if (client) {
    campaignStats = await accountService.getCampaignStats(
      accounts.docs.map((a) => a._id),
      timezone
    );

    errorStats = await accountService.getErrorStats(
      accounts.docs.map((a) => a.email)
    );
  }

  if (unibox && option) {
    accounts = await accountService.getAll(query)
    return res.send({ docs: accounts.map((account) => enrichAccountConnectionHealth(account.toObject())) });
  }

  if (unibox) {
    accounts = await accountService.getPaginated(query, options);
    const accountsWithUnreadCount = await Promise.all(
      accounts.docs.map(async (account) => {
        const actualUnreadCount = await CampaignEmail.countDocuments({
          from: account._id,
          portal_email_opened: false,
          email_replied: true,
          isDeleted: { $ne: true }
        });
        return {
          ...enrichAccountConnectionHealth(account._doc),
          actualUnreadCount
        };
      })
    );

    return res.send({ docs: accountsWithUnreadCount, total: accounts.totalDocs });
  }

  const campaignSend = await campaignService.getCamapaignSendCount(
    accounts.docs.map((a) => a._id),
    timezone
  );

  accounts.docs.forEach((account) => {
    account.warmupStats = warmupStats.find(
      (stat) => stat._id === account.email
    );

    if (client) {
      account.campaignStats = campaignStats.find((stat) => {
        if (stat?._id && account?._id && (stat?._id.equals(account?._id))) {
          return true;
        }
        return false;
      });

      account.error = errorStats.find(
        (stat) => stat.from === account.email
      );
    }
    const find = campaignSend.find(
      (a) => JSON.stringify(a._id) === JSON.stringify(account._id)
    );

    account.campaignSend = find?.campaignSend ? find?.campaignSend : 0;
    Object.assign(account, enrichAccountConnectionHealth(account.toObject()));

  });

  res.send(accounts);
}

// Get Owned Account of User
async function getOwnedAccount(req, admin) {
  const account = await accountService.findById(req.params.id);
  if (!account) throw new HttpErrors.NotFound("Account not found");
  if (!admin) {
    const workspaceId = req.workspace?._id || req.workspace;
    if (!account.workspaceId || !account.workspaceId.equals(workspaceId)) throw new HttpErrors.Forbidden();
  }
  return account;
}
export async function getAccount(req, res) {
  let email = req.query.search;
  if (email.includes(' ')) {
    email = email.replace(/ /g, '+');
  }
  const account = await accountService.findOne({ email: email });
  if (!account) throw new HttpErrors.NotFound("Account not found");
  // if (!account.createdBy.equals(req.user._id)) throw new HttpErrors.Forbidden();
  res.send({ message: "Account", account: enrichAccountConnectionHealth(account.toObject()) });
}

export async function getErrorLogs(req, res) {
  const errors = await accountService.getErrorLogs(req?.body);
  res.send({ errors: errors })
}

export async function createLog({ createdBy, account, logMessage }) {
  const log = await accountService.createLogs({
    createdBy: createdBy,
    logMessage: logMessage,
    accountId: account,
  });
}

export async function getActivityLogs(req, res) {
  try {
    const {
      id,
      offset = 0,
      limit = 10,
    } = req.query;
    const options = {
      offset,
      limit,
      sort: { timestamp: -1 }
    };
    const thirtyDaysAgo = new Date();
    thirtyDaysAgo.setDate(thirtyDaysAgo.getDate() - 30);
    const query = {
      accountId: id,
      timestamp: { $gte: thirtyDaysAgo },
    };
    const logs = await accountService.getActivityLogs(query, options);
    return res.send(logs);
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
}

export async function update(req, res) {
  const account = await getOwnedAccount(req);
  const value = req.body.accountStatus;
  
  const dailyLimitChanged = req.body.campaign?.dailyLimit && 
    req.body.campaign.dailyLimit !== account.campaign?.dailyLimit;
  
  if (value) {
    const query = { _id: req.params.id };
    const update = { $set: { accountError: "" } };
    const options = { new: true };
    await Account.findOneAndUpdate(query, update, options);
  }
  const updatedAccount = await accountService.update(account._id, req.body, account.workspaceId, req.user._id);

  if (dailyLimitChanged && req.body.campaign.dailyLimit > (account.campaign?.dailyLimit || 0)) {
    try {
      const result = await campaignService.reactivateExhaustedCampaigns([updatedAccount.email]);
      if (result.reactivated > 0) {
        await createLog({ 
          createdBy: account?.createdBy, 
          account: account?._id, 
          logMessage: `Account limit updated. ${result.reactivated} campaign(s) reactivated automatically` 
        });
      }
    } catch (error) {
      console.error("Error reactivating campaigns:", error);
    }
  }
  
  res.send({ message: "Account updated", account: updatedAccount });
}

export async function bulkUpdate(req, res) {
  const { ids, data, options, search } = req?.body;
  const query = {
    email: new RegExp(search?.replace(/[^a-zA-Z0-9]/g, "\\$&"), "i"),
    workspaceId: req?.workspace,
  };

  const updatedAccounts = await accountService.updateAccounts(ids, data, options, query, req.user._id);
  
  if (data.campaign?.dailyLimit) {
    try {
      const accountEmails = updatedAccounts.map(acc => acc.email);
      const result = await campaignService.reactivateExhaustedCampaigns(accountEmails);
      
      if (result.reactivated > 0) {
        console.log(`Bulk update: Reactivated ${result.reactivated} exhausted campaigns`);
      }
    } catch (error) {
      console.error("Error reactivating campaigns after bulk update:", error);
    }
  }
  
  res.send({ message: "Accounts updated", accounts: updatedAccounts });
}

export async function pauseAccount(req, res) {
  const account = await getOwnedAccount(req);
  const updatedAccount = await accountService.update(account._id, {
    status: AccountStatus.Paused,
  }, account.workspaceId);
  const logMessage = 'Account paused'
  await createLog({ createdBy: account?.createdBy, account: account?._id, logMessage });
  res.send({ message: "Account paused", account: updatedAccount });
}

export async function resumeAccount(req, res) {
  const account = await getOwnedAccount(req);

  assertOperationalForWarmup(account, "resume account");

  // Check if email is in Global Blocklist (suspended by Google/Microsoft)
  const isGlobalBlocked = await GlobalBlocklist.findOne({ 
    email: account.email,
    listType: 'warmup_bounce'
  });
  
  if (isGlobalBlocked) {
    throw new HttpErrors.BadRequest(
      'Cannot resume account. Your email account has been suspended or disabled by your email provider. Please contact support.'
    );
  }

  // Check if warmup is permanently disabled due to multiple bounces
  if (account.warmup?.warmupDisable === true) {
    throw new HttpErrors.BadRequest(
      'Cannot resume account. Your account has been permanently disabled due to multiple bounce errors. Please contact support.'
    );
  }

  const updatedAccount = await accountService.update(account._id, {
    status: AccountStatus.Connected,
  }, account.workspaceId);

  try {
    const result = await campaignService.reactivatePausedAccountErrorCampaigns([updatedAccount.email]);
    if (result?.reactivated > 0) {
      await createLog({
        createdBy: account?.createdBy,
        account: account?._id,
        logMessage: `Account resumed. ${result.reactivated} campaign(s) reactivated automatically`
      });
    }
  } catch (error) {
    console.error("Error reactivating campaigns after account resume:", error);
  }

  const logMessage = 'Account resumed';
  await createLog({ createdBy: account?.createdBy, account: account?._id, logMessage });

  try {
    await enqueueCampaignScheduleForWorkspace(updatedAccount?.workspaceId, {
      source: "account_resume",
      accountId: String(updatedAccount?._id || account?._id),
    });
  } catch (error) {
    rollbar.warning("Failed to enqueue campaign intake wakeup after account resume", {
      workspaceId: String(updatedAccount?.workspaceId || ""),
      accountId: String(updatedAccount?._id || account?._id || ""),
      error: error?.message || error,
    });
  }
  
  res.send({ message: "Account resumed", account: updatedAccount });
}

export async function validateWarmup(req, res) {
  const account = await getOwnedAccount(req);

  try {
    const readiness = await getMailboxReadiness(account);
    const validation = await validateWarmupEligibility(account);
    const blockers = [...new Set(validation.blockers || [])];
    const warnings = [...new Set(validation.warnings || [])];
    res.send({
      success: true,
      account: {
        email: account.email,
        provider: account.provider,
        status: account.status,
      },
      ...validation,
      eligible: blockers.length === 0,
      canEnable: blockers.length === 0,
      blockers,
      warnings,
      readiness,
    });
  } catch (error) {
    console.error('[ValidateWarmup] Error:', error);
    rollbar.error('Failed to validate warmup eligibility', {
      accountId: account._id,
      email: account.email,
      error: error?.message || error,
    });
    res.status(500).send({
      success: false,
      error: 'Failed to validate warmup eligibility. Please try again.',
    });
  }
}

export async function enableWarmup(req, res) {
  const account = await getOwnedAccount(req);

  const readiness = await getMailboxReadiness(account);
  if (!readiness.canSendWarmup || !readiness.canReceiveWarmup) {
    const { blockers } = getReadinessMessages(readiness);
    throw new HttpErrors.BadRequest(
      blockers[0] || 'Cannot enable warmup. Please resolve mailbox health issues first.'
    );
  }

  // Check if account is connected
  if (account.status !== AccountStatus.Connected) {
    throw new HttpErrors.BadRequest(
      'Cannot enable warmup. Your account is not connected. Please reconnect your account first.'
    );
  }

  assertOperationalForWarmup(account, "enable warmup");

  // Block warmup if DNS configuration errors exist on this account
  if (account.accountError?.includes('DNS check failed')) {
    throw new HttpErrors.BadRequest(
      'Cannot enable warmup. This account has DNS configuration errors. Fix the DNS records at your domain registrar, then click "Test domain setup" to re-verify and clear the error.'
    );
  }

  // Check if warmup is permanently disabled due to multiple bounces
  if (account.warmup?.warmupDisable === true) {
    throw new HttpErrors.BadRequest(
      'Cannot enable warmup. Your account has been permanently disabled due to multiple bounce errors. Please contact support.'
    );
  }

  // Check if email is in Global Blocklist (suspended by Google/Microsoft)
  const isGlobalBlocked = await GlobalBlocklist.findOne({ 
    email: account.email,
    listType: 'warmup_bounce'
  });
  
  if (isGlobalBlocked) {
    throw new HttpErrors.BadRequest(
      'Cannot enable warmup. Your email account has been suspended or disabled by your email provider. Please contact support.'
    );
  }

  // Auto-assign filterTag if not already assigned
  let filterTag = account.warmup?.filterTag;
  if (!filterTag) {
    try {
      filterTag = await autoAssignFilterTag(account);
      console.log(`[EnableWarmup] Auto-assigned filterTag: ${filterTag} to account: ${account.email}`);
    } catch (error) {
      console.error('[EnableWarmup] Error auto-assigning filterTag:', error);
      rollbar.error('Failed to auto-assign filterTag on warmup enable', {
        accountId: account._id,
        email: account.email,
        error: error?.message || error,
      });
      // Continue with warmup enable even if auto-assignment fails
      // The filterTag will be assigned later by background job
    }
  }

  // Validate warmup eligibility and get warnings (non-blocking)
  let validationWarnings = [];
  try {
    const validation = await validateWarmupEligibility(account);
    validationWarnings = validation.warnings || [];
    if (validationWarnings.length > 0) {
      console.log(`[EnableWarmup] Warnings for ${account.email}:`, validationWarnings);
    }
  } catch (error) {
    console.error('[EnableWarmup] Error validating warmup eligibility:', error);
    // Non-blocking, continue with warmup enable
  }

  // All checks passed, enable warmup
  const createLabel = await accountService.createLabel(account);
  const updatedAccount = await accountService.update(account._id, {
    "warmup.status": WarmupStatus.Enabled,
    "warmup.warmupBounceCount": 0,
    "warmup.softBounceCount": 0,
    "warmup.warmupRejectTotal": 0,
    "warmup.error": null,
    "warmup.warmupDisable": false,
  }, account.workspaceId);

  const logMessage = 'Warmup enabled';
  await createLog({ createdBy: account?.createdBy, account: account?._id, logMessage });

  // Include warnings in response if any
  const response = {
    message: "Warmup enabled",
    account: updatedAccount
  };
  if (validationWarnings.length > 0) {
    response.warnings = validationWarnings;
  }

  res.send(response);
}

export async function enableWarmupAdmin(req, res) {
  const admin = true;
  const account = await getOwnedAccount(req, admin);

  // Check if account is connected
  if (account.status !== AccountStatus.Connected) {
    throw new HttpErrors.BadRequest(
      'Cannot enable warmup. Account is not connected. Please reconnect the account first.'
    );
  }

  assertOperationalForWarmup(account, "enable warmup");

  // Check if email is in Global Blocklist (Admin can override by removing)
  const isGlobalBlocked = await GlobalBlocklist.findOne({ 
    email: account.email,
    listType: 'warmup_bounce'
  });

  // Remove from blocklist if admin is enabling
  if (isGlobalBlocked) {
    await GlobalBlocklist.deleteOne({ email: account.email, listType: 'warmup_bounce' });
  }

  // Auto-assign filterTag if not already assigned
  let filterTag = account.warmup?.filterTag;
  if (!filterTag) {
    try {
      filterTag = await autoAssignFilterTag(account);
      console.log(`[EnableWarmupAdmin] Auto-assigned filterTag: ${filterTag} to account: ${account.email}`);
    } catch (error) {
      console.error('[EnableWarmupAdmin] Error auto-assigning filterTag:', error);
      rollbar.error('Failed to auto-assign filterTag on warmup enable (admin)', {
        accountId: account._id,
        email: account.email,
        error: error?.message || error,
      });
      // Continue with warmup enable even if auto-assignment fails
    }
  }

  const createLabel = await accountService.createLabel(account);
  const updatedAccount = await accountService.update(account._id, {
    "warmup.status": WarmupStatus.Enabled,
    "warmup.warmupBounceCount": 0,
    "warmup.softBounceCount": 0,
    "warmup.warmupRejectTotal": 0,
    "warmup.error": null,
    "warmup.warmupDisable": false,
  });

  const logMessage = isGlobalBlocked
    ? 'Warmup enabled by admin (removed from blocklist)'
    : 'Warmup enabled by admin';

  await createLog({ createdBy: account?.createdBy, account: account?._id, logMessage });
  res.send({ message: "Warmup enabled", account: updatedAccount });
}

export async function pauseWarmupAdmin(req, res) {
  const admin = true
  const account = await getOwnedAccount(req, admin);
  const updatedAccount = await accountService.update(account._id, {
    "warmup.status": WarmupStatus.Paused,
  });
  const logMessage = 'Warmup paused by admin'
  await createLog({ createdBy: account?.createdBy, account: account?._id, logMessage });
  res.send({ message: "Warmup paused", account: updatedAccount });
}

export async function pauseWarmup(req, res) {
  const account = await getOwnedAccount(req);
  const updatedAccount = await accountService.update(account._id, {
    "warmup.status": WarmupStatus.Paused,
  }, account.workspaceId);
  const logMessage = 'Warmup paused';
  await createLog({ createdBy: account?.createdBy, account: account?._id, logMessage });
  res.send({ message: "Warmup paused", account: updatedAccount });
}

export async function bulkDelete(req, res) {
  const { deleteAll, ids, workspaceId } = req.body;

  if (deleteAll) {
    await accountService.deleteMany({ workspaceId: workspaceId });
    return res.send({ message: "All Accounts Deleted" });
  }

  await accountService.deleteMany({ _id: { $in: ids }, workspaceId: workspaceId });
  res.send({ message: "Accounts Deleted" });
}

export async function removeBulkDelete(req, res) {
  const emailsToDelete = req.body;
  try {
    await Account.deleteMany({ email: { $in: emailsToDelete } })
    res.send({ message: "The email account associated with the previous user has been deleted; please connect the account again!" });
  } catch (error) {
    res.send({ message: "Error deleting accounts" });
  }
}

export async function remove(req, res) {
  const account = await getOwnedAccount(req);
  await accountService.deleteOne(account._id);
  res.send({ message: "Account deleted" });
}

export async function deletedAccount(req, res) {
  const { email } = req.params;
  if (email) {
    await Account.deleteOne({ email });
  }
  res.send({ message: "The email account associated with the previous user has been deleted; please connect the account again!" });
}

export async function tagAccounts(req, res) {
  try {
    const { ids, tag, workspaceId, search } = req.body;
    const user = req?.user;
    const accounts = await accountService.assignTagsToAccount(ids, tag, workspaceId, user, search);
    res.send({ message: "Tags assigned", accounts });
  } catch (error) {
    rollbar.error('Error creating tag:', error);
  }
}

export async function checkAccount(req, res) {
  const email = req?.params?.email;
  const accountExist = await Account.findOne({
    email
  });
  res.send(accountExist);
}

export async function testImap(req, res) {
  const { host, port, username, password } = req.body;
  const test = await accountService.testImap({ username, password, host, port }, null);
  if (test.status_code !== 200) {
    throw new HttpErrors.BadRequest('Invalid credentials');
  }
  res.send({ message: "Test connection successful" });
};

export async function testSmtp(req, res) {
  const { host, port, username, password } = req.body;
  const test = await accountService.testSmtp({ username, password, host, port }, null);
  if (test.status_code !== 200) {
    throw new HttpErrors.BadRequest('Invalid credentials');
  }
  res.send({ message: "Test connection successful" });
}

export async function testSmtpImap(req, res) {
  const status = await accountService.testSmtpImap(req.body.id);
  const account = status.account;
  const logMessage = 'Test smtp/imap'
  await createLog({ createdBy: account?.createdBy, account: account?._id, logMessage });
  res.send(status);
}

export async function accountAuthenticationWebhook(req, res) {
  if (req?.body?.event == 'authenticationSuccess') {
    await accountService.updateAccount(req?.body?.account, false);
  } else if (req?.body?.event == 'authenticationError') {
    await accountService.updateAccount(req?.body?.account, true);
  }
  res.status(200).send('success');
}

export async function messageDeliveryError(req, res) {
  await accountService.messageDeliveryError(req?.body);
  res.status(200).send('success');
}

export async function downloadCsv(req, res) {
  const { body } = req;
  const { data, name } = body;
  const user = req.user;
  await accountService.downloadCsv(data, name, user)
  res.status(200).send('success');
}

export async function authenticateEnterpriseUser(req, res) {
  try {
    const apiKey = req.headers['api_key'];

    if (!apiKey) {
      return res.status(400).json({ success: false, error: "API key is required" });
    }

    const validKey = await IntegrationApiKey.findOne({ apiKey: apiKey });
    if (!validKey) {
      return res.status(401).json({ success: false, error: "Invalid API key" });
    }

    const workspace = await WorkSpace.findOne({ _id: validKey?.workspace });

    if (!workspace) {
      return res.status(404).json({ success: false, error: "Workspace not found" });
    }

    const totalAccounts = await Account.countDocuments({
      workspaceId: workspace._id,
    });

    if (totalAccounts >= workspace.totalAccounts) {
      return res.status(403).json({ success: false, error: "Account Limit Reached" });
    }

    const user = await User.findByIdAndUpdate(
      { _id: workspace.createdBy },
      { currentWorkspace: workspace?._id },
      { new: true }
    );

    if (!user) {
      return res.status(404).json({ success: false, error: "User not found" });
    }

    const authToken = generateAuthToken(user._id, user.warmupTag);
    const pageUrl = `${process.env.FRONTEND_URL}/accounts/connect`;

    return res.json({ success: true, pageUrl: pageUrl, token: authToken });

  } catch (error) {
    return res.status(500).json({ success: false, error: "Internal server error" });
  }
}
