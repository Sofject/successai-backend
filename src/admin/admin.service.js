import * as tokenService from "../token/token.service.js";
import * as userService from "../user/user.service.js";
import Admin from "./model/admin.model.js";
import User from "../user/models/user.model.js";
import PartnerDetails from '../whitelabel/partners/details/model.js';
import bcrypt from "bcrypt";
import HttpErrors from "http-errors";
import * as billingService from "../billing/billing.service.js";
import * as appSumoService from "../appsumo/appsumo.service.js";
import UserTypes from "./enum/userType.enum.js";
import moment from "moment";
import Coupon from "../appsumo/models/coupon.model.js";
import * as warmupService from "../warmup/warmup.service.js";
import * as accountService from "../account/account.service.js";
import { warmupSettings } from "../account/warmup.settings.js";
import * as monitorService from '../monitor/monitor.service.js';
import SearchFilter from "../account/enum/search-filter.enum.js";
import mongoose from 'mongoose';
import AccountStatus from "../account/enum/account-status.enum.js";
import WarmupStatus from "../account/enum/warmup-status.enum.js";
import Account from "../account/models/account.model.js";
import GlobalBlocklist from "../warmup/models/global-blocklist.model.js";
import blocklistImportType from "../warmup/enum/blocklist-import-type.enum.js";
import rollbar from "../common/utils/rollbar.js";
import WorkSpace from "../workSpaces/models/workSpace.model.js";
import Plan from "../billing/models/plan.model.js";
import BillingCategory from "../billing/enum/billing-category.js";
import Stripe from "stripe";
import MultiChannel from "../multiChannel/models/multichannel.model.js";
import WorkspacePlan from "../billing/models/workspace-plan.model.js";
import RateLimits from "../workSpaces/models/api-rate-limits.model.js";
import BillingPeriod from "../billing/enum/billing-period.enum.js";
import DefaultUsage from "../billing/enum/default-usage.js";
import { v4 as uuidv4 } from "uuid";
import DFYInfraSetUp from "../DFYInfraSetUp/models/DFYInfraSetup.model.js";
import { fieldsToCheck,getSubUsers } from "../whitelabel/partners/sub-users/service.js";
import { TeamMember } from "../whitelabel/team-management/model.js";
import BatchCsvData from "../leads/csvData.model.js";
import LeadCampaignSaved from "../leads/models/leads.saved.campaign.model.js";
import LeadSaved from "../leads/models/leads.saved.model.js";
import List from "../lists/models/list.model.js";
import ComapnyBatchCsvData from "../leads/companyCsvData.model.js";
import LeadsList from "../leads/models/leads-list.model.js";
import { createListLog } from "../lists/list.service.js";
import eEngineStatus from "../account/enum/eEngine-Status.js";
import Campaign from "../campaigns/models/campaign.model.js";
import CampaignActivity from "../campaigns/models/campaign-activity.model.js";
import CampaignEmail from "../campaigns/models/campaign-email.model.js";
import CampaignEmailLabel from "../campaigns/models/campaign-email-label.model.js";
import { Analytics } from "../analytics/models/analytics.model.js";
import WarmupEmail from "../warmup/models/warmup-email.model.js";
import {
  warmupQueue,
  warmupReplyQueue,
  warmupActionsQueue
} from "../workers/warmupQueue.js";
import { campaignScheduleQueue } from "../workers/campaignQueue.js";
import { sequenceVariantsQueue } from "../workers/sequenceQueue.js";
import { readEmulationQueue } from "../workers/readEmulationQueue.js";
import {
  warmupLabelMoveQueue,
  inboxSpamCountQueue,
  advanceSettingQueue
} from "../workers/warmupMaintenanceQueue.js";
import {
  sentReceivedStatsQueue,
  generateEmailsQueue,
  removeQueuedEmailsQueue
} from "../workers/emailMaintenanceQueue.js";
import {
  leadsCampaignStatusQueue,
  leadsCsvStatusQueue,
  leadsCampaignSavedStatusQueue
} from "../workers/leadsStatusQueue.js";
import { errorEmailQueue } from "../workers/errorEmailQueue.js";
import {
  updateEmailEngineStatusQueue,
  removeErrorEmailAccountsQueue,
  syncEmailEngineAccountStatusQueue
} from "../workers/emailEngineAccountQueue.js";
import {
  updateDkimSelectorQueue,
  removeWarmupEmailsQueue,
  makeIsReadFalseQueue
} from "../workers/highPriorityCronQueue.js";
import {
  intercomUsersQueue,
  billingMaintenanceQueue,
  emailEngineHealthQueue,
  linkedinLimitResetQueue,
  uploadCsvFromLeadSavedQueue
} from "../workers/mediumPriorityCronQueue.js";
import { getPipelineQueueName, isPipelineV2Enabled, pipelineQueues } from "../workers/pipelineQueue.js";
const {
  SENDING_WARMUP_MONTHLY_GROWTH_PRICE_ID,
  SENDING_WARMUP_MONTHLY_SKYROCKET_PRICE_ID,
  SENDING_WARMUP_MONTHLY_SCALE_PRICE_ID,
  SENDING_WARMUP_YEARLY_GROWTH_PRICE_ID,
  SENDING_WARMUP_YEARLY_SKYROCKET_PRICE_ID,
  SENDING_WARMUP_YEARLY_SCALE_PRICE_ID,
  LEADS_MONTHLY_SKYROCKET_PRICE_ID,
  LEADS_MONTHLY_GROWTH_PRICE_ID,
  LEADS_MONTHLY_SCALE_PRICE_ID,
  LEADS_YEARLY_SKYROCKET_PRICE_ID,
  LEADS_YEARLY_GROWTH_PRICE_ID,
  LEADS_YEARLY_SCALE_PRICE_ID,
  LEADS_YEARLY_SUMMER_GROWTH_PRICE_ID,
  LEADS_YEARLY_SUMMER_SKYROCKET_PRICE_ID,
  LEADS_YEARLY_SUMMER_SCALE_PRICE_ID,
  SENDING_WARMUP_YEARLY_SUMMER_GROWTH_PRICE_ID,
  SENDING_WARMUP_YEARLY_SUMMER_SKYROCKET_PRICE_ID,
  SENDING_WARMUP_YEARLY_SUMMER_SCALE_PRICE_ID,
  SENDING_WARMUP_YEARLY_50_PERCENT_GROWTH_PRICE_ID,
  SENDING_WARMUP_YEARLY_50_PERCENT_SKYROCKET_PRICE_ID,
  SENDING_WARMUP_YEARLY_50_PERCENT_SCALE_PRICE_ID,
  LEADS_YEARLY_50_PERCENT_GROWTH_PRICE_ID,
  LEADS_YEARLY_50_PERCENT_SKYROCKET_PRICE_ID,
  LEADS_YEARLY_50_PERCENT_SCALE_PRICE_ID,
  SENDING_WARMUP_MONTHLY_90_PERCENT_GROWTH_PRICE_ID,
  SENDING_WARMUP_MONTHLY_40_PERCENT_GROWTH_PRICE_ID,
  SENDING_WARMUP_MONTHLY_40_PERCENT_SKYROCKET_PRICE_ID,
  SENDING_WARMUP_MONTHLY_40_PERCENT_SCALE_PRICE_ID,
  SENDING_WARMUP_YEARLY_40_PERCENT_GROWTH_PRICE_ID,
  SENDING_WARMUP_YEARLY_40_PERCENT_SKYROCKET_PRICE_ID,
  SENDING_WARMUP_YEARLY_40_PERCENT_SCALE_PRICE_ID,
  SENDING_WARMUP_YEARLY_CUSTOM_GROWTH_PRICE_ID,
} = process.env;

const MAX_ANALYTICS_USER_PAGE_SIZE = 50;

const parseAnalyticsCursor = (cursor) => {
  if (!cursor) {
    return null;
  }

  if (!mongoose.Types.ObjectId.isValid(cursor)) {
    throw new HttpErrors.BadRequest("Invalid cursor");
  }

  return new mongoose.Types.ObjectId(cursor);
};

const buildCursorFilter = (filter = {}, cursorObjectId = null) => {
  if (!cursorObjectId) {
    return filter;
  }

  const existingIdFilter =
    filter && typeof filter._id === "object" && !Array.isArray(filter._id)
      ? filter._id
      : null;

  return {
    ...filter,
    _id: existingIdFilter
      ? { ...existingIdFilter, $lt: cursorObjectId }
      : { $lt: cursorObjectId },
  };
};

const deriveCursorForPage = async ({ userFilter, page, limit }) => {
  if (page <= 1) {
    return null;
  }

  let cursor = null;

  for (let currentPage = 1; currentPage < page; currentPage += 1) {
    const batch = await User.find(buildCursorFilter(userFilter, cursor))
      .select("_id")
      .sort({ _id: -1 })
      .limit(limit)
      .lean();

    if (!batch.length) {
      return cursor;
    }

    cursor = batch[batch.length - 1]._id;
  }

  return cursor;
};

export async function getAccessToken(id) {
  const user = await userService.findById(id);
  if (!user) throw new HttpErrors.Unauthorized("Invalid User ID");
  const authToken = tokenService.generateLoginToken(id);
  return authToken;
}





export function findOne(filter) {
  return Admin.findOne(filter);
}

export function findById(id) {
  return Admin.findById(id);
}

export async function create(adminDetails) {
  const admin = await Admin.create(adminDetails);
  return admin;
}

export async function register(adminDetails) {
  const { email, password } = adminDetails;

  const emailExists = await findOne({ email });
  if (emailExists) throw new HttpErrors.BadRequest("Email already exists");

  adminDetails.password = await bcrypt.hash(password, 10);
  const admin = await create(adminDetails);

  //Send verifictaion mail for admin user
  // await mailerService.sendEmailVerificationMail(admin);
  return admin;
}

export async function verify(token) {
  let adminId;
  try {
    ({ userId: adminId } = tokenService.verifyAuthToken(token));
  } catch {
    throw new HttpErrors.BadRequest("Invalid Token");
  }

  const admin = await update(adminId, { emailVerified: true });

  const authToken = tokenService.generateAuthToken(admin._id);
  return authToken;
}

export async function login({ email, password }) {
  const admin = await findOne({ email });
  if (!admin) throw new HttpErrors.Unauthorized("Invalid email or password");

  const isValidPassword = await bcrypt.compare(password, admin.password);
  // console.log("isValidPassword", isValidPassword)
  if (!isValidPassword) {
    throw new HttpErrors.Unauthorized("Invalid email or password");
  }

  if (!admin.emailVerified) {
    throw new HttpErrors.BadRequest("Email not verified");
  }

  const authToken = tokenService.generateAuthToken(admin._id);
  return authToken;
}

export async function update(id, adminDetails) {
  const admin = await Admin.findByIdAndUpdate(id, adminDetails, { new: true });
  if (!admin) throw new HttpErrors.NotFound("Admin not found");
  return admin;
}

export function logout(admin) {
  return update(admin._id, { lastLogout: new Date() });
}
export async function resetUserPassword(data, skipSamePassowrdCheck = false) {

  const email = data.email.toLowerCase();
  const user = await User.findOne({ email: email });

  const isSamePassword = await bcrypt.compare(data.newPassword, user.password);
  if (!skipSamePassowrdCheck && isSamePassword) {
    // throw new HttpErrors.Unauthorized("New and old password are same");
    return {
      status: 400,
      message: "New and old password are same"
    }
  }

  const updatedPassword = await bcrypt.hash(data?.newPassword, 10);
  const changePasswordResult = await User.updateOne({ email: email }, { $set: { password: updatedPassword } })

  return {
    ...changePasswordResult,
    status: 200,
    message: "Password changed successfully"
  }

}

export async function resetUserEmail(id, data) {
  try {
    const formattedEmail = data.email.trim().toLowerCase();

    const existingUser = await User.findOne({ email: formattedEmail });
    if (existingUser) {
      return {
        status: 400,
        message: "Email already exists"
      };
    }

    const user = await User.findById(id);
    if (!user) {
      return {
        status: 404,
        message: "User not found"
      };
    }

    if (user.email === formattedEmail) {
      return {
        status: 400,
        message: "New email is the same as the current email"
      };
    }

    let updatedUser;

    if (!user.isEarlyBirdAccessUser) {
      updatedUser = await User.findByIdAndUpdate(
        id,
        { email: formattedEmail },
        { new: true }
      );
    } else {
      const earlyBirdUser = await WorkspacePlan.findOne({ "EarlyBidDetails.primaryEmail": user.email });

      if (!earlyBirdUser) {
        updatedUser = await User.findByIdAndUpdate(
          id,
          { email: formattedEmail },
          { new: true }
        );
        return {
          status: 200,
          message: "User email updated successfully, but EarlyBird user not found",
          user: {
            id: updatedUser._id,
            email: updatedUser.email
          }
        };
      }

      // Update the existing document and save
      earlyBirdUser.EarlyBidDetails.primaryEmail = formattedEmail;
      await earlyBirdUser.save();

      updatedUser = await User.findByIdAndUpdate(
        id,
        { email: formattedEmail },
        { new: true }
      );
    }

    if (updatedUser) {
      return {
        status: 200,
        message: "Email updated successfully",
        user: {
          id: updatedUser._id,
          email: updatedUser.email
        }
      };
    } else {
      return {
        status: 500,
        message: "Failed to update email"
      };
    }
  } catch (error) {
    return {
      status: 500,
      message: "Internal server error",
      error: error.message
    };
  }
}

export async function getAllUsers(req) {
  const {
    search,
    sortBy = "createdAt",
    limit = 15,
    page = 1,
    order = "asc",
    userType = UserTypes.Active,
    start,
    end,
  } = req.query;

  // Convert limit & page once
  const limitNum = parseInt(limit, 10);
  const pageNum = parseInt(page, 10);

  // Construct a base query
  const query = {};

  // Apply search if present
  if (search) {
    // Safely escape special characters in regex
    const escapedSearch = search.replace(/[^a-zA-Z0-9]/g, "\\$&");
    query.$or = [
      { email: new RegExp(escapedSearch, "i") },
      { "name.first": new RegExp(escapedSearch, "i") },
      { "name.last": new RegExp(escapedSearch, "i") },
      { warmupTag: new RegExp(escapedSearch, "i") },
    ];
  }

  // Apply date filters if both `start` and `end` exist
  if (start && end) {
    const startDate = new Date(parseInt(start, 10));
    const endDate = new Date(parseInt(end, 10));
    startDate.setHours(0, 0, 0, 0);
    endDate.setHours(23, 59, 59, 999);
    query.createdAt = { $gte: startDate, $lte: endDate };
  }

  // Hard-coded placeholders for paid/free user arrays
  const paidUsers = {}; // e.g. from getUserCounts().paidUsers
  const freeUsers = {}; // e.g. from getUserCounts().freeUsers

  // Example: Gathering some global stats
  const deletedUsers = await User.findDeleted();
  const lifeTimeUser = await User.countDocuments({ isEarlyBirdAccessUser: true });

  // Switch logic for userType
  switch (userType) {
    case "Active":
      query.isDeleted = false;
      break;
    case "Not Active":
      query.isDeleted = true;
      break;
    case "Paid":
      query._id = { $in: paidUsers };
      break;
    case "Free":
      query._id = { $in: freeUsers };
      break;
    case "Appsumo":
      query.appSumoCode = { $ne: null };
      break;
    case "Appsumo Refunded":
      query.isAppSumoRefund = true;
      break;
    case "LifeTimeUser":
      query.EarlyBirdPlan = { $ne: null };
      break;
    case "All":
      // Handled separately below for merging active + inactive
      break;
    default:
      break;
  }

  // Build sort object
  const sortObj = { [sortBy]: order === "asc" ? 1 : -1 };

  let combinedDocs = [];
  let totalDocs = 0;

  if (userType === "All") {
    // Query active users first
    const activeUsers = await User.find({ ...query, isDeleted: false })
      .sort(sortObj)
      .skip((pageNum - 1) * limitNum)
      .limit(limitNum)
      .lean();

    // Count active/inactive
    const activeCount = await User.countDocuments({ ...query, isDeleted: false });
    const inActiveCount = await User.countDocuments({ ...query, isDeleted: true });

    combinedDocs.push(...activeUsers);
    totalDocs = activeCount + inActiveCount;

    // If we still have room, get some inactive
    const remainingLimit = limitNum - activeUsers.length;
    if (remainingLimit > 0) {
      const inactiveUsers = await User.find({ ...query, isDeleted: true })
        .sort(sortObj)
        .limit(remainingLimit)
        .lean();

      combinedDocs.push(...inactiveUsers);
    }
  } else {
    // Single query for all userTypes except "All"
    totalDocs = await User.countDocuments(query);

    combinedDocs = await User.find(query)
      .sort(sortObj)
      .skip((pageNum - 1) * limitNum)
      .limit(limitNum)
      .lean();
  }

  // Process user details (attach plan info, etc.)
  const processedUsers = await processUserDetails(combinedDocs);

  // Additional stats
  const activeUsers = await User.countDocuments(); // total user count
  const appSumoUsers = await User.countDocuments({ appSumoCode: { $ne: null } });

  // Pagination details
  const totalPages = Math.ceil(totalDocs / limitNum);
  const hasNextPage = pageNum < totalPages;
  const hasPrevPage = pageNum > 1;

  return {
    docs: processedUsers,
    hasNextPage,
    hasPrevPage,
    limit: limitNum,
    nextPage: hasNextPage ? pageNum + 1 : null,
    page: pageNum,
    pagingCounter: (pageNum - 1) * limitNum + 1,
    prevPage: hasPrevPage ? pageNum - 1 : null,
    totalDocs,
    totalPages,
    statistics: {
      paidUsers: paidUsers?.length || 0,
      freeUsers: freeUsers?.length || 0,
      deletedUsers: deletedUsers?.length || 0,
      activeUsers,
      appSumoUsers,
      lifeTimeUser,
    },
  };
}

async function processUserDetails(users) {
  const updatedUsers = [];
  for (const user of users) {
    const userDeletedDetails = {};
    if(user.deletedBy){
      if(user.deletedBy.role === 'cronjob'){
        userDeletedDetails.role = 'cronjob'
        userDeletedDetails.name = ''
        userDeletedDetails.email = ''
      } else {
        if(user.deletedBy.role === 'admin' || user.deletedBy.role === 'partner user is no more partner'){
          const adminUserDetails = await Admin.findById(user.deletedBy.userId).select('name email');
          userDeletedDetails.role = user.deletedBy.role
          userDeletedDetails.name = adminUserDetails?.name
          userDeletedDetails.email = adminUserDetails?.email
        } else {
          const partnerOrTeamMemberDetails = await User.findById(user.deletedBy.userId).select('name email')
          userDeletedDetails.role = user.deletedBy.role
          userDeletedDetails.name = partnerOrTeamMemberDetails?.name
          userDeletedDetails.email = partnerOrTeamMemberDetails?.email
        }
      }
    }
    const plan = await billingService.getUserPlan({ user: user._id });
    const workspaces = await WorkSpace.find({
      $or: [
        { createdBy: user._id },
        { "members.email": user.email }
      ]
    }, { _id: 1, name: 1 }).lean();
      updatedUsers.push({
      ...user,
      plan,
      userDeletedDetails,
      workspaces: workspaces.map(ws => ({
        id: ws._id,
        name: ws.name
      }))
    });
  }
  return updatedUsers;
}


export async function usageUpdate(userId, data) {
  try {
    const workspacePlan = await WorkspacePlan.findOne({ workspace: data?.selectedWorkspace });
    if (!workspacePlan) {
      throw new HttpErrors.NotFound('Workspace plan not found');
    }
    const [user, subUsers] = await Promise.all([
      userService.findById(workspacePlan.user),
      getSubUsers(workspacePlan.user),
    ]);

    let teamMembers = [];

    const userDocument = await User.findOne({ _id: userId }).lean();
    if (userDocument && userDocument.isPartner) {
      const teamMemberDocuments = await TeamMember.find(
        { partnerId: userId },
        { _id: 1, email: 1 }
      ).lean();

      if (teamMemberDocuments.length > 0) {
        const teamMemberEmails = teamMemberDocuments.map((teamMemberDetails) => teamMemberDetails.email);
        if (teamMemberEmails.length > 0) {
          teamMembers = await User.find({ email: { $in: teamMemberEmails }, isDeleted: true }).lean();
        }
      }
    }

    if (user.isPartner && subUsers && subUsers?.length > 0) {

      const userIds = subUsers.map((user) => user._id)

      await WorkspacePlan.updateMany(
        { user: { $in: userIds } },
        {
          $set: { "freeTrialExpiresAt": data?.freeTrialExpiresAt }
        }
      )
    }

    const allUsers = [user, ...subUsers];

    if(user.isPartner || user.partnerAccountId){
      const allFieldsPositive = fieldsToCheck.planUsages.every(field => Number(data?.[field]) > 0);
      if (allFieldsPositive) {
        const deletedUsers = allUsers.filter((u) => !!u.isDeleted);
        if (deletedUsers.length > 0) {
          // restore user if disabled
          await Promise.all(deletedUsers.map((u) => restoreDeletedUser(u._id)));
        }
        if (teamMembers.length > 0) {
          const deletedTeamMemberRestorePromises = teamMembers
            .filter((member) => member.isDeleted)
            .map((member) =>
              User.restore({
                email: member.email,
                isDeleted: true,
                isTeamMember: true,
              })
            )
          await Promise.all(deletedTeamMemberRestorePromises)
        }        
      }
    }



    const updatedUsage = await WorkspacePlan.findOneAndUpdate(
      { workspace: data?.selectedWorkspace },
      {
        $set: {
          'planUsage.activeLeads': data?.activeLeads,
          'planUsage.activeLeadsRecurring': data?.activeLeadsRecurring,
          'planUsage.monthlyEmails': data?.monthlyEmails,
          'planUsage.monthlyEmailsRecurring': data?.monthlyEmailsRecurring,
          'planUsage.aiWriterCredits': data?.aiWriterCredits,
          'planUsage.aiWriterCreditsRecurring': data?.aiWriterCreditsRecurring,
          'planUsage.linkedinCredits': data?.linkedinCredits,
          'planUsage.linkedinCreditsRecurring': data?.linkedinCreditsRecurring,
          'planUsage.leadsCredits': data?.leadsCredits,
          'planUsage.leadsCreditsRecurring': data?.leadsCreditsRecurring,
          'planUsage.dailyLeadLimit': data?.dailyLeadLimit,
          'planUsage.dailyLeadLimitRecurring': data?.dailyLeadLimitRecurring,
          'planUsage.emailAccountsLimit': data?.emailAccountsLimit,
          'planUsage.emailAccountsLimitRecurring': data?.emailAccountsLimitRecurring,
          'planUsage.bounceCredit': data?.bounceCredit,
          'planUsage.bounceCreditRecurring': data?.bounceCreditRecurring,
          'planUsage.savedContacts': data?.savedContacts,
          'planUsage.savedContactsRecurring': data?.savedContactsRecurring,
          'planUsage.dealPipeline': data?.dealPipeline,
          'planUsage.dealPipelineRecurring': data?.dealPipelineRecurring,
          'planUsage.dataEnrichmentCredits': data?.dataEnrichmentCredits,
          'planUsage.dataEnrichmentCreditsRecurring': data?.dataEnrichmentCreditsRecurring,
          'planUsage.buyerIntendDataTopiscs': data?.buyerIntendDataTopiscs,
          'planUsage.buyerIntendDataTopiscsRecurring': data?.buyerIntendDataTopiscsRecurring,
          'planUsage.buyerIntendData': data?.buyerIntendData,
          'planUsage.advancedApis': data?.advancedApis,
          'planUsage.multiChannelLinkedinOutreach': data?.multiChannelLinkedinOutreach,
          'planUsage.advancedFilters': data?.advancedFilters,
          'planUsage.abTesting': data?.abTesting,
          'planUsage.aiFilters': data?.aiFilters,
          'planUsage.mailboxConnection': data?.mailboxConnection,
          'planUsage.customDomainTracking': data?.customDomainTracking,
          'planUsage.globalBlocklist': data?.globalBlocklist,
          'planUsage.emailWarmup': data?.emailWarmup,
          'planUsage.unibox': data?.unibox,
          'planUsage.aiAutoReplies': data?.aiAutoReplies,
          'planUsage.zapierIntegration': data?.zapierIntegration,
          'planUsage.hubspotIntegration': data?.hubspotIntegration,
          'planUsage.salesforceIntegration': data?.salesforceIntegration,
          'planUsage.pipedriveIntegration': data?.pipedriveIntegration,
          'planUsage.webhookIntegration': data?.webhookIntegration,
          'planUsage.enableAllIntegration': data?.enableAllIntegration,
          // // "subscription.sendingWarmup.expiresAt": data?.sendingWarmupExpiresAt,
          // // "subscription.leads.expiresAt": data?.leadsExpiresAt
        },
      },
      { new: true, runValidators: true } // Return the updated document
    );

    // Step 2: Update `apiRateLimit` fields
    await WorkspacePlan.findOneAndUpdate(
      { workspace: data?.selectedWorkspace },
      {
        $set: {
          'apiRateLimit.limits.perMin': data?.perMin,
          'apiRateLimit.limits.perHour': data?.perHour,
          'apiRateLimit.limits.perDay': data?.perDay,
        },
      },
      { new: true, runValidators: true }
    );

    // Step 3: Keep the top-level workspace plan trial date in sync.
    await WorkspacePlan.findOneAndUpdate(
      { workspace: data?.selectedWorkspace },
      {
        $set: {
          freeTrialExpiresAt: data?.freeTrialExpiresAt,
        },
      },
      { new: true, runValidators: true }
    );

    return updatedUsage;
  } catch (error) {
    rollbar.error("Error updating usage:", error);
    if (error?.statusCode) throw error;
    throw new HttpErrors.BadRequest(error?.message || "Error updating usage");
  }
}

export async function getPlanUsage(id) {
  try {
    // const user = await userService.findById(id);
    const workspace = await WorkSpace.findOne({ _id: id });
    const usage = await billingService.findUserPlanUsage(workspace);
    const plan = await billingService.getUserPlan({ workspace: workspace });
    const accounts = await accountService.getAllAdmin(workspace?._id);
    const filteredAccounts = accounts.filter(
      (account) =>
        account.warmup?.warmupRejectTotal >= warmupSettings.sendingErrorCount
    );
    const userPlanDetails = { usage, plan, filteredAccounts };
    return userPlanDetails;
  } catch (error) {
    throw new HttpErrors.BadRequest("Error retrieving usage:", error);
  }
}

export async function cancelSubscription(userId, planId) {
  try {
    const user = await userService.findById(userId);
    const subscription = await billingService.cancelSubscription(
      { user },
      planId
    );
    return subscription;
  } catch (error) {
    throw new HttpErrors.BadRequest("Error While canceling subscription:");
  }
}

export async function updatePassword(id, currentPassword, newPassword) {
  const admin = await Admin.findById(id);
  if (!admin) throw new HttpErrors.NotFound("User not found");

  const isValid = await bcrypt.compare(currentPassword, admin.password);
  if (!isValid) throw new HttpErrors.BadRequest("Invalid password");

  admin.password = await bcrypt.hash(newPassword, 10);
  return admin.save();
}

export async function appSumoRegister(userDetails) {
  const user = await appSumoService.register(userDetails);
  return user;
}

export async function softDeleteUser(id, user=null) {
  try {
      const numberDeletedElements = await User.softDelete({ _id: id });
      await User.updateOne(
        { _id: new mongoose.Types.ObjectId(id) },           
        {
          $set: {
            deletedBy: {
              userId: user?._id,
              role: user?.role || (user?.isPartner && "partner") || (user?.isTeamMember && "team-member") || "cronjob"
            }
          }
        }
      );
    const isPartner = await isPartnerUser(id)
    if(isPartner){
      await User.updateMany(
        { partnerAccountId: new mongoose.Types.ObjectId(id) },           
        {
          $set: {
            isDeleted: true,
            deleteAt: new Date(),
            deletedBy: {
              userId: user?._id,
              role: user?.role || (user?.isPartner && "partner") || (user?.isTeamMember && "team-member") || "cronjob"
            }
          }
        }
      );
    }
    return numberDeletedElements;
  } catch (error) {
    throw error;
  }
}

export async function restoreDeletedUser(id) {
  const numberRestoredElements = await User.restore({ _id: id });
  await User.updateOne(
    { _id: new mongoose.Types.ObjectId(id) },
    {
      $unset: { deletedBy: null } 
    }
  );
  const isPartner = await isPartnerUser(id)
  if(isPartner){
    await User.updateMany(
      { partnerAccountId: new mongoose.Types.ObjectId(id) },           
      {
        $set: {
          isDeleted: false,
          deleteAt: null,
          deletedBy: null
        }
      }
    );
  }
  return numberRestoredElements;
}

export async function verifyUserEmail(userId) {
  const user = await User.findById(userId);
  if (!user) throw new HttpErrors.NotFound("User not found");
  if (user.emailVerified) {
    return { message: "Already verified", user };
  }
  user.emailVerified = true;
  await user.save();
  return { message: "Email verified", user };
}

export async function disableEnterprise(id) {
  const updateFields = {
    enterprise: false,
    'warmup.warmupPlan': false,
    'warmup.uiForWarmup': false,
    'campaign.campaignPlan': false,
    'campaign.uiForCampaign': false,
    'analytics.uiForAnalytics': false,
    'analytics.uiForUnibox': false,
  };
  const user = await WorkSpace.findByIdAndUpdate(
    { _id: id },
    updateFields,
    { new: true }
  );
  return user;
}

export async function enableEnterprise(id) {
  const user = await WorkSpace.findByIdAndUpdate(
    { _id: id },
    { enterprise: true },
    { new: true }
  );
  return user;
}

export async function findDeletedUsers() {
  const deletedElements = await User.findDeleted();
  return deletedElements;
}
export async function addCoupons(coupons, priceId) {
  const processEntry = async (entry) => {
    try {
      const existingEntry = await Coupon.findOne({ code: entry });
      if (existingEntry) {
        if (existingEntry.isDeleted) {
          await Coupon.restore({ _id: existingEntry._id });
        }
      } else {
        const res = await Coupon.create({ code: entry, priceId: priceId });
      }
    } catch (error) {
      rollbar.error(`Error processing entry '${entry}': ${error.message}`);
    }
  };
  const processAllEntries = async () => {
    try {
      await Promise.all(coupons.map(processEntry));
    } catch (error) {
      throw new Error(`Error processing entries: ${error.message}`);
    } finally {
      return { msg: "All coupons added successfully." };
    }
  };
  return await processAllEntries();
}

async function getUserCounts() {
  try {
    const result = await User.aggregate([
      {
        $lookup: {
          from: "user_plans",
          localField: "_id",
          foreignField: "user",
          as: "userPlanDetails",
        },
      },
      {
        $unwind: {
          path: "$userPlanDetails",
          preserveNullAndEmptyArrays: false,
        },
      },
      {
        $addFields: {
          hasActiveLeadsSubscription: {
            $ifNull: ["$userPlanDetails.subscription.leads.active", false],
          },
          hasActiveSendingWarmupSubscription: {
            $ifNull: [
              "$userPlanDetails.subscription.sendingWarmup.active",
              false,
            ],
          },
          hasFreeTrial: {
            $gte: ["$userPlanDetails.freeTrialExpiresAt", moment().toDate()],
          },
        },
      },
      {
        $addFields: {
          isPaidUser: {
            $cond: [
              {
                $or: [
                  "$hasActiveLeadsSubscription",
                  "$hasActiveSendingWarmupSubscription",
                ],
              },
              true,
              false,
            ],
          },
        },
      },
      {
        $group: {
          _id: null,
          paidUsers: { $addToSet: { $cond: ["$isPaidUser", "$_id", null] } },
          freeUsers: {
            $addToSet: {
              $cond: [
                {
                  $and: [
                    { $eq: ["$hasFreeTrial", true] },
                    { $eq: ["$isPaidUser", false] },
                  ],
                },
                "$_id",
                null,
              ],
            },
          },
        },
      },
      {
        $project: {
          _id: 0,
          paidUsers: {
            $filter: {
              input: "$paidUsers",
              as: "paidUser",
              cond: { $ne: ["$$paidUser", null] },
            },
          },
          freeUsers: {
            $filter: {
              input: "$freeUsers",
              as: "freeUser",
              cond: { $ne: ["$$freeUser", null] },
            },
          },
        },
      },
    ]);

    if (result.length > 0) {
      return result[0];
    } else {
      return {
        paidUsers: [],
        freeUsers: [],
      };
    }
  } catch {
    throw new HttpErrors.BadRequest("Error while getting user counts");
  }
}

export async function getExportUsers(req) {
  try {
    const {
      search,
      sortBy = "createdAt",
      order = "desc",
      userType ,
      isPartner =true,
      start,
      end,
    } = req.query;

    const normalizedUserType = String(userType || UserTypes.Active)
      .trim()
      .toLowerCase()
      .replace(/\s+/g, "");

    const query = {};

    if (typeof isPartner !== "undefined") {
      query.isPartner = String(isPartner).toLowerCase() === "true";
    }

    if (start && end) {
      const startDate = new Date(parseInt(start));
      const endDate = new Date(parseInt(end));
      startDate.setHours(0, 0, 0, 0);
      endDate.setHours(23, 59, 59, 999);
      query.createdAt = { $gte: startDate, $lte: endDate };
    }

    if (search) {
      const escapedSearch = search.replace(/[^a-zA-Z0-9]/g, "\\$&");
      query.$or = [
        { email: new RegExp(escapedSearch, "i") },
        { "name.first": new RegExp(escapedSearch, "i") },
        { "name.last": new RegExp(escapedSearch, "i") },
        { warmupTag: new RegExp(escapedSearch, "i") },
      ];
    }

    const { paidUsers, freeUsers } = await getUserCounts();

    switch (normalizedUserType) {
      case "active":
        query.isDeleted = false;
        break;
      case "notactive":
        query.isDeleted = true;
        break;
      case "paid":
        query._id = { $in: paidUsers };
        break;
      case "free":
        query._id = { $in: freeUsers };
        break;
      case "appsumo":
        query.appSumoCode = { $ne: null };
        break;
      case "appsumorefunded":
        query.isAppSumoRefund = true;
        break;
      case "lifetimeuser":
        query.EarlyBirdPlan = { $ne: null };
        break;
      case "all":
        break;
      default:
        break;
    }

    const users = await User.collection
      .find(query)
      .sort({ [sortBy]: order === "asc" ? 1 : -1 })
      .toArray();

    return users;
  } catch (error) {
    rollbar.error("Error in getExportUsers:", error);
    throw error;
  }
}

export async function getUserPlan(req) {
  const {
    search,
    sortBy = "createdAt",
    limit = 15,
    page,
    order = "asc",
    start,
    end,
    planType,
    lastId,
  } = req.query;
  const limitNum = parseInt(limit, 10);
  const cursorFilter = lastId && mongoose.isValidObjectId(lastId)
    ? { _id: { $gt: new mongoose.Types.ObjectId(lastId) } }
    : {};

  let sendingWarmup = [];
  let leads = [];

  const plans = {
    sendingWarmup: {
      growth: [
        SENDING_WARMUP_MONTHLY_GROWTH_PRICE_ID,
        SENDING_WARMUP_YEARLY_GROWTH_PRICE_ID,
        SENDING_WARMUP_YEARLY_SUMMER_GROWTH_PRICE_ID,
        SENDING_WARMUP_YEARLY_50_PERCENT_GROWTH_PRICE_ID,
        SENDING_WARMUP_MONTHLY_40_PERCENT_GROWTH_PRICE_ID,
        SENDING_WARMUP_MONTHLY_90_PERCENT_GROWTH_PRICE_ID,
        SENDING_WARMUP_YEARLY_40_PERCENT_GROWTH_PRICE_ID,
        SENDING_WARMUP_YEARLY_CUSTOM_GROWTH_PRICE_ID
      ],
      scale: [
        SENDING_WARMUP_MONTHLY_SCALE_PRICE_ID,
        SENDING_WARMUP_YEARLY_SCALE_PRICE_ID,
        SENDING_WARMUP_YEARLY_SUMMER_SCALE_PRICE_ID,
        SENDING_WARMUP_YEARLY_50_PERCENT_SCALE_PRICE_ID,
        SENDING_WARMUP_MONTHLY_40_PERCENT_SCALE_PRICE_ID,
        SENDING_WARMUP_YEARLY_40_PERCENT_SCALE_PRICE_ID,
      ],
      skyrocket: [
        SENDING_WARMUP_MONTHLY_SKYROCKET_PRICE_ID,
        SENDING_WARMUP_YEARLY_SKYROCKET_PRICE_ID,
        SENDING_WARMUP_YEARLY_SUMMER_SKYROCKET_PRICE_ID,
        SENDING_WARMUP_YEARLY_50_PERCENT_SKYROCKET_PRICE_ID,
        SENDING_WARMUP_MONTHLY_40_PERCENT_SKYROCKET_PRICE_ID,
        SENDING_WARMUP_YEARLY_40_PERCENT_SKYROCKET_PRICE_ID,
      ],
    },

    leads: {
      growth: [LEADS_MONTHLY_GROWTH_PRICE_ID, LEADS_YEARLY_GROWTH_PRICE_ID, LEADS_YEARLY_SUMMER_GROWTH_PRICE_ID, LEADS_YEARLY_50_PERCENT_GROWTH_PRICE_ID],
      skyrocket: [
        LEADS_MONTHLY_SKYROCKET_PRICE_ID,
        LEADS_YEARLY_SKYROCKET_PRICE_ID,
        LEADS_YEARLY_SUMMER_SKYROCKET_PRICE_ID,
        LEADS_YEARLY_50_PERCENT_SKYROCKET_PRICE_ID,
      ],
      scale: [LEADS_MONTHLY_SCALE_PRICE_ID, LEADS_YEARLY_SCALE_PRICE_ID, LEADS_YEARLY_SUMMER_SCALE_PRICE_ID, LEADS_YEARLY_50_PERCENT_SCALE_PRICE_ID],
    },
  };

  switch (planType) {
    case "growth":
      {
        sendingWarmup = [...plans.sendingWarmup.growth];
        leads = [...plans.leads.growth];
      }
      break;
    case "skyrocket":
      {
        sendingWarmup = [...plans.sendingWarmup.skyrocket];
        leads = [...plans.leads.skyrocket];
      }
      break;
    case "scale":
      {
        sendingWarmup = [...plans.sendingWarmup.scale];
        leads = [...plans.leads.scale];
      }
      break;
    default:
      break;
  }

  let searchFilter = {};
  if (search?.trim()) {
    const escapedSearch = search
      .trim()
      .replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const searchRegex = new RegExp(escapedSearch, "i");

    searchFilter = {
      $or: [
        { "userPlanDetails.email": searchRegex },
        { "userPlanDetails.name.first": searchRegex },
        { "userPlanDetails.name.last": searchRegex },
      ],
    };
  }

  let planFilter = {};
  if (planType !== "all") {
    planFilter = {
      $or: [
        { "subscription.sendingWarmup.planId": { $in: sendingWarmup } },
        { "subscription.leads.planId": { $in: leads } },
      ],
    };
  } else {
    planFilter = {
      $or: [
        { "subscription.sendingWarmup": { $ne: null } },
        { "subscription.leads": { $ne: null } },
      ],
    };
  }

  let dateFilter = {};
  if (start && end) {
    const startDate = new Date(parseInt(start));
    const endDate = new Date(parseInt(end));

    // As time selection not provided
    startDate.setHours(0, 0, 0, 0); // Set to the start of the day
    endDate.setHours(23, 59, 59, 999); // Set to the end of the day

    dateFilter = {
      "userPlanDetails.createdAt": {
        $gte: startDate,
        $lte: endDate,
      },
    };
  }
  const response = await WorkspacePlan.aggregate([
    {
      $match: {
        $and: [
          {
            $or: [
              { "subscription.sendingWarmup": { $ne: null } },
              { "subscription.leads": { $ne: null } },
            ],
          },
          planFilter,
        ],
      },
    },
    {
      $lookup: {
        from: "users",
        localField: "user",
        foreignField: "_id",
        as: "userPlanDetails",
      },
    },
    {
      $unwind: {
        path: "$userPlanDetails",
        preserveNullAndEmptyArrays: false,
      },
    },
    {
      $match: {
        $and: [
          searchFilter,
          dateFilter,
        ],
      },
    },
    {
      $facet: {
        paginatedResults: [
          { $match: cursorFilter },
          { $sort: { _id: 1 } },
          {
            $addFields: {
              user: "$userPlanDetails",
            },
          },
          { $limit: limitNum },
          {
            $project: {
              userPlanDetails: 0,
            },
          },
        ],
        totalCount: [{ $count: "value" }],
      },
    },
  ]);
  let docs = [];
  let totalDocs = 0;
  if (response?.length > 0) {
    docs = response[0].paginatedResults;
    totalDocs = response[0]?.totalCount[0]?.value;
  }

  const totalPages = Math.ceil(totalDocs / limit);
  return {
    docs,
    hasNextPage: Number(page) < totalPages,
    hasPrevPage: Number(page) > 1,
    limit,
    nextPage: Number(page) < totalPages ? Number(page) + 1 : null,
    page: Number(page),
    pagingCounter: (Number(page) - 1) * limit + 1,
    prevPage: Number(page) > 1 ? Number(page) - 1 : null,
    totalDocs: totalDocs,
    totalPages,
  };
}

export async function getUserInvoices(req) {
  const { customerId, limit, start, end, startingAfter, endingBefore, page } =
    req.query;

  let created = {};
  if (start && end) {
    const startDate = new Date(parseInt(start));
    const endDate = new Date(parseInt(end));
    // As time selection not provided
    startDate.setHours(0, 0, 0, 0); // Set to the start of the day
    endDate.setHours(23, 59, 59, 999); // Set to the end of the day

    created = {
      gte: startDate,
      lte: endDate,
    };

   
  }

  const response = await billingService.getUserSubscriptions(
    customerId,
    limit,
    created,
    startingAfter,
    endingBefore
  );

  const totalDocs = response.total_count;
  const totalPages = Math.ceil(totalDocs / limit);

  const hasNextPage = Number(page) < totalPages;
  const hasPrevPage = Number(page) > 1;
  const nextPage = hasNextPage ? Number(page) + 1 : null;
  const prevPage = hasPrevPage ? Number(page) - 1 : null;
  const pagingCounter = (Number(page) - 1) * limit + 1;

  return {
    ...response,
    totalDocs,
    totalPages,
    nextPage,
    prevPage,
    pagingCounter,
  };
}

export async function getExportUserPlans() {
  const response = await WorkspacePlan.aggregate([
    {
      $lookup: {
        from: "users",
        localField: "user",
        foreignField: "_id",
        as: "userPlanDetails",
      },
    },
    {
      $unwind: {
        path: "$userPlanDetails",
        preserveNullAndEmptyArrays: false,
      },
    },
    {
      $match: {
        $and: [
          {
            $or: [
              { "subscription.sendingWarmup": { $ne: null } },
              { "subscription.leads": { $ne: null } },
            ],
          },
          { userPlanDetails: { $ne: null } },
        ],
      },
    },
    {
      $addFields: {
        user: "$userPlanDetails",
      },
    },
    {
      $project: {
        userPlanDetails: 0,
      },
    },
  ]);

  return response;
}

export async function getFilterUserPlans(req) {
  const { start, end } = req.query;
  let startDate;
  let endDate;

  const sendingWarmup = [
    SENDING_WARMUP_MONTHLY_GROWTH_PRICE_ID,
    SENDING_WARMUP_YEARLY_GROWTH_PRICE_ID,
    SENDING_WARMUP_YEARLY_SUMMER_GROWTH_PRICE_ID,
    SENDING_WARMUP_MONTHLY_SCALE_PRICE_ID,
    SENDING_WARMUP_YEARLY_SCALE_PRICE_ID,
    SENDING_WARMUP_YEARLY_SUMMER_SCALE_PRICE_ID,
    SENDING_WARMUP_MONTHLY_SKYROCKET_PRICE_ID,
    SENDING_WARMUP_YEARLY_SKYROCKET_PRICE_ID,
    SENDING_WARMUP_YEARLY_SUMMER_SKYROCKET_PRICE_ID,
    SENDING_WARMUP_YEARLY_50_PERCENT_GROWTH_PRICE_ID,
    SENDING_WARMUP_YEARLY_50_PERCENT_SKYROCKET_PRICE_ID,
    SENDING_WARMUP_YEARLY_50_PERCENT_SCALE_PRICE_ID,
    SENDING_WARMUP_MONTHLY_90_PERCENT_GROWTH_PRICE_ID,
    SENDING_WARMUP_MONTHLY_40_PERCENT_GROWTH_PRICE_ID,
    SENDING_WARMUP_MONTHLY_40_PERCENT_SKYROCKET_PRICE_ID,
    SENDING_WARMUP_MONTHLY_40_PERCENT_SCALE_PRICE_ID,
    SENDING_WARMUP_YEARLY_40_PERCENT_GROWTH_PRICE_ID,
    SENDING_WARMUP_YEARLY_CUSTOM_GROWTH_PRICE_ID,
    SENDING_WARMUP_YEARLY_40_PERCENT_SKYROCKET_PRICE_ID,
    SENDING_WARMUP_YEARLY_40_PERCENT_SCALE_PRICE_ID,
  ];

  const lead = [
    LEADS_MONTHLY_GROWTH_PRICE_ID,
    LEADS_YEARLY_GROWTH_PRICE_ID,
    LEADS_YEARLY_SUMMER_GROWTH_PRICE_ID,
    LEADS_MONTHLY_SKYROCKET_PRICE_ID,
    LEADS_YEARLY_SKYROCKET_PRICE_ID,
    LEADS_YEARLY_SUMMER_SKYROCKET_PRICE_ID,
    LEADS_MONTHLY_SCALE_PRICE_ID,
    LEADS_YEARLY_SCALE_PRICE_ID,
    LEADS_YEARLY_SUMMER_SCALE_PRICE_ID,
    LEADS_YEARLY_50_PERCENT_GROWTH_PRICE_ID,
    LEADS_YEARLY_50_PERCENT_SKYROCKET_PRICE_ID,
    LEADS_YEARLY_50_PERCENT_SCALE_PRICE_ID,
  ];

  const sendingWarmupFilter = [
    { "subscription.sendingWarmup.planId": { $ne: null } },
    { "subscription.sendingWarmup.planId": { $in: sendingWarmup } },
  ];
  const leadsFilter = [
    { "subscription.leads.planId": { $ne: null } },
    { "subscription.leads.planId": { $in: lead } },
  ];
  if (start && end) {
    startDate = new Date(parseInt(start));
    endDate = new Date(parseInt(end));
    // As time selection not provided
    startDate.setHours(0, 0, 0, 0); // Set to the start of the day
    endDate.setHours(23, 59, 59, 999); // Set to the end of the day

    endDate.setDate(endDate.getDate() + 30);
    startDate.setDate(startDate.getDate() + 30);
    sendingWarmupFilter.push({
      "subscription.sendingWarmup.expiresAt": {
        $gte: startDate,
        $lte: endDate,
      },
    });
    leadsFilter.push({
      "subscription.leads.expiresAt": {
        $gte: startDate,
        $lte: endDate,
      },
    });
  }

  const combinedQuery = await WorkspacePlan.aggregate([
    {
      $facet: {
        sendingWarmups: [
          {
            $match: {
              $and: sendingWarmupFilter,
            },
          },
        ],
        leads: [
          {
            $match: {
              $and: leadsFilter,
            },
          },
        ],
      },
    },
  ]);

  return {
    sendingWarmups: combinedQuery[0].sendingWarmups,
    leads: combinedQuery[0].leads,
  };
}

export async function getRevenueAnalytics(req) {
  const { start, end } = req.query;

  return await billingService.getRevenueData(start, end);
}
export async function getSignupUser(req) {
  const { start, end } = req.query;

  let query = {};

  if (start && end) {
    const startDate = new Date(parseInt(start));
    const endDate = new Date(parseInt(end));
    startDate.setHours(0, 0, 0, 0);
    endDate.setHours(23, 59, 59, 999);

    query = {
      createdAt: {
        $gte: startDate,
        $lte: endDate,
      },
    };
  }
  try {
    const result = await User.find(query).sort({ createdAt: -1 });
    return result;
  } catch (error) {
    rollbar.error("Error fetching user data from MongoDB:", error);
    throw error;
  }
}

export async function deleteUser(req) {
  const response = await userService.deleteUser(req);
  return response
}

export async function updateAppSumoPlan(req) {
  const response = await appSumoService.updateAppSumoPlan(req);
  return response
}
export async function getAllRequests(req) {
  const result = await monitorService.getAllRequests(req.query);
  return result
}

export async function getAllEmailAnalytics(req) {
  const result = await monitorService.getAllEmailAnalytics(req.query);
  return result
}

export async function getEmailAnalyticsChart(req) {
  const { start, end, type, id, search } = req.query;
  const result = await monitorService.getEmailAnalyticsChart({ start, end, type, id, search });
  return result
}

export async function getAllRequestsChart(req) {
  const { start, end, id, search, grpby = "day" } = req.query;
  const result = await monitorService.getAllRequestsChart({ start, end, id, search, grpby });
  return result
}
export async function getMultichannelAccounts(req) {
  const { search, filter, offset = 0, limit = 15, start, end, id } = req.query;

  const multichannelPipeline = [];

  // Step 1: Filter by date range
  if (start && end) {
    const startDate = new Date(parseInt(start));
    const endDate = new Date(parseInt(end));
    startDate.setHours(0, 0, 0, 0);
    endDate.setHours(23, 59, 59, 999);

    multichannelPipeline.push({
      $match: {
        createdAt: {
          $gte: startDate,
          $lte: endDate,
        },
      },
    });
  }

  // Step 2: Filter by user ID if provided
  if (id) {
    multichannelPipeline.push({
      $match: {
        createdBy: new mongoose.Types.ObjectId(id),
      },
    });
  }

  // Step 3: Add search functionality (search by email)
  if (search) {
    const regexString = search.replace(/[^a-zA-Z0-9]/g, "\\$&");
    const searchRegex = new RegExp(regexString, "i");

    multichannelPipeline.push({
      $match: {
        email: searchRegex,
      },
    });
  }

  // Step 4: Add filter for account_type (LinkedIn or WhatsApp)
  if (filter) {
    const allowedFilters = {
      linkedin: "LINKEDIN",
      whatsapp: "WHATSAPP",
    };

    if (allowedFilters[filter.toLowerCase()]) {
      multichannelPipeline.push({
        $match: {
          account_type: allowedFilters[filter.toLowerCase()],
        },
      });
    }
  }

  // Step 5: Project the required fields
  multichannelPipeline.push({
    $project: {
      email: 1,
      account_id: 1,
      account_type: 1,
      account_status: 1,
      workspace_id: 1,
      account_obj: 1, // Include account_obj field
      createdAt: 1,   // For sorting
    },
  });

  // Step 6: Apply sorting, pagination, and limits
  multichannelPipeline.push(
    { $sort: { createdAt: -1 } }, // Sort by creation date (descending)
    { $skip: Number(offset) }, // Skip for pagination
    { $limit: Number(limit) } // Limit the results
  );

  // Execute the pipeline
  const result = await MultiChannel.aggregate(multichannelPipeline);
  const total = await MultiChannel.countDocuments({});
  // Handle result
  return { result, total };
}




function buildFilterMatch(filter) {
  switch (filter) {
    case SearchFilter.Paused:
      return { status: AccountStatus.Paused };

    case SearchFilter.HasErrors:
      return {
        status: { $in: [AccountStatus.Reconnect, AccountStatus.Disconnected] }
      };

    case SearchFilter.NoCustomTrackingDomain:
      return { "customDomain.isEnable": false };

    case SearchFilter.WarmupActive:
      return { "warmup.status": WarmupStatus.Enabled };

    case SearchFilter.WarmupPaused:
      return { "warmup.status": WarmupStatus.Paused };

    case SearchFilter.WarmupHasErrors:
      return { "warmup.status": WarmupStatus.Disabled };

    default:
      return null;
  }
}

export async function getEmailAccounts(query) {
  const requestQuery = query?.query || query || {};
  const {
    search,
    filter,
    offset,
    page = 1,
    limit = 15,
    start,
    end,
    id,
    sortBy = "createdAt",
    order = "desc"
  } = requestQuery;

  const numericLimit = Math.max(1, Number(limit) || 15);
  const numericPage = Math.max(1, Number(page) || 1);
  const numericOffset =
    offset !== undefined
      ? Math.max(0, Number(offset) || 0)
      : (numericPage - 1) * numericLimit;

  const allowedSortFields = {
    email: "email",
    createdAt: "createdAt"
  };
  const normalizedSortField = allowedSortFields[sortBy] || "createdAt";
  const normalizedSortOrder = String(order).toLowerCase() === "asc" ? 1 : -1;
  const sortStage = { [normalizedSortField]: normalizedSortOrder, _id: -1 };

  const pipeline = [];

  if (start && end) {
    const startDate = new Date(parseInt(start, 10));
    const endDate = new Date(parseInt(end, 10));

    startDate.setHours(0, 0, 0, 0);
    endDate.setHours(23, 59, 59, 999);

    pipeline.push({
      $match: {
        createdAt: {
          $gte: startDate,
          $lte: endDate
        }
      }
    });
  }

  const filterMatch = buildFilterMatch(filter);
  if (filterMatch) {
    pipeline.push({ $match: filterMatch });
  }

  pipeline.push(
    {
      $lookup: {
        from: "users",
        localField: "createdBy",
        foreignField: "_id",
        as: "createdBy"
      }
    },
    {
      $unwind: "$createdBy"
    }
  );

  const baseMatch = {};

  if (id) {
    baseMatch["createdBy._id"] = new mongoose.Types.ObjectId(id);
  }

  if (search) {
    const searchRegex = new RegExp(escapeRegex(search), "i");
    baseMatch.$or = [
      { email: searchRegex },
      { "createdBy.email": searchRegex }
    ];
  }

  if (Object.keys(baseMatch).length > 0) {
    pipeline.push({
      $match: baseMatch
    });
  }

  pipeline.push({
      $facet: {
      docs: [
        { $sort: sortStage },
        {
          $project: {
            _id: 1,
            email: 1,
            provider: 1,
            status: 1,
            createdAt: 1,

            "name.first": 1,
            "name.last": 1,

            "campaign.dailyLimit": 1,
            "campaign.waitTime": 1,

            "customDomain.isEnable": 1,

            "warmup.status": 1,
            "warmup.warmupRejectTotal": 1,
            "warmup.warmupBounceCount": 1,
            "warmup.warmupDisable": 1,

            "createdBy._id": 1,
            "createdBy.email": 1,
            "createdBy.name.first": 1,
            "createdBy.name.last": 1
          }
        },
        { $skip: numericOffset },
        { $limit: numericLimit }
      ],

      totalCount: [
        { $count: "total" }
      ],

      analytics: [
        {
          $group: {
            _id: null,
            totalCount: { $sum: 1 },

            countPaused: {
              $sum: {
                $cond: [{ $eq: ["$status", AccountStatus.Paused] }, 1, 0]
              }
            },

            countHasErrors: {
              $sum: {
                $cond: [
                  {
                    $in: [
                      "$status",
                      [AccountStatus.Reconnect, AccountStatus.Disconnected]
                    ]
                  },
                  1,
                  0
                ]
              }
            },

            countNoCustomTrackingDomain: {
              $sum: {
                $cond: [{ $eq: ["$customDomain.isEnable", false] }, 1, 0]
              }
            },

            countWarmupActive: {
              $sum: {
                $cond: [{ $eq: ["$warmup.status", WarmupStatus.Enabled] }, 1, 0]
              }
            },

            countWarmupPaused: {
              $sum: {
                $cond: [{ $eq: ["$warmup.status", WarmupStatus.Paused] }, 1, 0]
              }
            },

            countWarmupHasErrors: {
              $sum: {
                $cond: [{ $eq: ["$warmup.status", WarmupStatus.Disabled] }, 1, 0]
              }
            }
          }
        }
      ]
    }
  });

  const [result] = await Account.aggregate(pipeline);

  return {
    docs: result?.docs || [],
    total: result?.totalCount?.[0]?.total || 0,
    analytics: result?.analytics?.[0] || {
      totalCount: 0,
      countPaused: 0,
      countHasErrors: 0,
      countNoCustomTrackingDomain: 0,
      countWarmupActive: 0,
      countWarmupPaused: 0,
      countWarmupHasErrors: 0
    }
  };
}




export async function updateEmailAccounts(userDetails) {
  const response = await accountService.updateEmailAccounts(userDetails);
  return response;
}

export async function getEmailAccountAutofill(id) {
  return accountService.getEmailAccountAutofill(id);
}

async function getWorkspaceScopeForUserEmail(email) {
  const user = await User.findOne({ email }).exec()
  if (!user) {
    throw new Error(`User not found for email "${email}"`)
  }

  // Include workspaces where user is owner OR a member
  const workspaces = await WorkSpace.find({
    $or: [
      { createdBy: user._id },
      { 'members.email': user.email }
    ]
  }).select('_id').lean().exec()

  const workspaceIds = workspaces.map((workspace) => workspace._id)

  return { user, workspaceIds }
}

function didAccountResumeSucceed(result) {
  const responses = Array.isArray(result?.responses) ? result.responses : []
  if (!responses.length) return false

  const allResponsesSuccessful = responses.every((response) => response?.status_code === 200)
  if (!allResponsesSuccessful) return false

  return result?.account?.status === AccountStatus.Connected
}

export async function updateAccountsWarmup(email, status) {
  const { workspaceIds } = await getWorkspaceScopeForUserEmail(email)

  if (!Object.values(WarmupStatus).includes(status)) {
    throw new Error(`Invalid warmup status "${status}". Must be one of: ${Object.values(WarmupStatus).join(', ')}`)
  }

  const isEnable = status === WarmupStatus.Enabled

  const filter = {
    workspaceId: { $in: workspaceIds },
    ...(isEnable && { status: AccountStatus.Connected }),
  }

  const updateDoc = {
    'warmup.status': status,
    ...(isEnable && {
      'warmup.warmupDisable': false,
      'warmup.warmupBounceCount': 0,
      'warmup.softBounceCount': 0,
      'warmup.error': null,
    })
  }

  const result = await Account.updateMany(
    filter,
    { $set: updateDoc }
  ).exec()

  return result
}

export async function bulkResumeAccounts(email) {
  const { workspaceIds } = await getWorkspaceScopeForUserEmail(email)

  const accounts = await Account.find({
    workspaceId: { $in: workspaceIds },
    status: { $in: [AccountStatus.Paused, AccountStatus.Disconnected, AccountStatus.Reconnect] },
  }).exec()

  if (!accounts.length) {
    throw new Error('No accounts found to resume')
  }

  let resumed = 0
  let failed = 0

  for (const account of accounts) {
    try {
      // Reuse the existing resume health check path.
      // Native OAuth accounts return one token-validation response;
      // SMTP/IMAP accounts return separate SMTP + IMAP responses.
      const result = await accountService.testSmtpImap(account._id)
      if (didAccountResumeSucceed(result)) {
        // Clear warmup errors on successful resume
        await Account.updateOne(
          { _id: account._id },
          {
            $set: {
              accountError: '',
              'warmup.error': null,
              'warmup.warmupDisable': false,
              'warmup.warmupBounceCount': 0,
              'warmup.softBounceCount': 0,
              'warmup.warmupRejectTotal': 0,
            }
          }
        )
        resumed++
      } else {
        failed++
      }
    } catch (err) {
      failed++
    }
  }

  return { resumed, failed, total: accounts.length }
}

export async function getEmailAccountsAnalytics(req, res) {
  const { userId, search, start, end } = req.query;
  const response = await accountService.getAccountAnalytics(userId, search, start, end);
  return response;
}

export async function getExportAccounts(req) {
  const { search, filter, start, end, id } = req.query;

  const pipeline = [];

  if (start && end) {
    const startDate = new Date(parseInt(start));
    const endDate = new Date(parseInt(end));
    startDate.setHours(0, 0, 0, 0);
    endDate.setHours(23, 59, 59, 999);

    pipeline.push({
      $match: {
        createdAt: {
          $gte: startDate,
          $lte: endDate
        }
      }
    });
  }

  pipeline.push({
    $lookup: {
      from: "users",
      localField: "createdBy",
      foreignField: "_id",
      as: "createdBy"
    }
  });

  pipeline.push({
    $unwind: "$createdBy"
  });

  if (id) {
    pipeline.push({
      $match: {
        "createdBy._id": new mongoose.Types.ObjectId(id)
      }
    });
  }

  if (search) {
    const regexString = search.replace(/[^a-zA-Z0-9]/g, "\\$&");
    const searchRegex = new RegExp(regexString, "i");

    pipeline.push({
      $match: {
        $or: [
          { email: searchRegex },
          { "createdBy.email": searchRegex }
        ]
      }
    });
  }

  switch (filter) {
    case SearchFilter.Paused:
      pipeline.push({
        $match: {
          status: AccountStatus.Paused
        }
      });
      break;
    case SearchFilter.HasErrors:
      pipeline.push({
        $match: {
          status: { $in: [AccountStatus.Reconnect, AccountStatus.Disconnected] }
        }
      });
      break;
    case SearchFilter.NoCustomTrackingDomain:
      pipeline.push({
        $match: {
          "customDomain.isEnable": false
        }
      });
      break;
    case SearchFilter.WarmupActive:
      pipeline.push({
        $match: {
          "warmup.status": WarmupStatus.Enabled
        }
      });
      break;
    case SearchFilter.WarmupPaused:
      pipeline.push({
        $match: {
          "warmup.status": WarmupStatus.Paused
        }
      });
      break;
    case SearchFilter.WarmupHasErrors:
      pipeline.push({
        $match: {
          "warmup.status": WarmupStatus.Disabled
        }
      });
      break;
  }

  pipeline.push({
    $group: {
      _id: null,
      total: { $sum: 1 },
      docs: { $push: "$$ROOT" }
    }
  });

  pipeline.push({
    $project: {
      _id: 0,
      total: 1,
      docs: 1
    }
  });

  const result = await Account.aggregate(pipeline);

  const { docs } = result.length > 0 ? result[0] : { docs: [], total: 0 };
  return docs;
}

export async function getDkimData(req) {
  const response = await accountService.getDKIMDataofAccount(req.body);
  return response;
}

export async function getGlobalBlockList(query, options) {
  return GlobalBlocklist.paginate(query, options);
}

export async function addToAdminBlocklist(docs = []) {
  try {
    if (!docs.length) return 0;

    const ops = docs.map((doc) => {
      const filter = {};
      if (doc.listType === 'email') {
        filter.email = doc.email;
        filter.listType = 'email';
      } else {
        filter.domain = doc.domain;
        filter.listType = 'domain';
      }

      return {
        updateOne: {
          filter,
          update: { $setOnInsert: doc },
          upsert: true,
        },
      };
    });

    const result = await GlobalBlocklist.bulkWrite(ops, { ordered: false });
    return result.upsertedCount;
  } catch (error) {
    return false;
  }
}

export async function deleteAdminBlockList({
  selectAll = false,
  excludedIds = [],
  includedIds = [],
} = {}) {
  const normalizedExcludedIds = Array.isArray(excludedIds) ? excludedIds.filter(Boolean) : [];
  const normalizedIncludedIds = Array.isArray(includedIds) ? includedIds.filter(Boolean) : [];

  if (selectAll) {
    return GlobalBlocklist.deleteMany(
      normalizedExcludedIds.length
        ? {
            _id: {
              $nin: normalizedExcludedIds,
            },
          }
        : {}
    );
  }

  if (!normalizedIncludedIds.length) {
    return { acknowledged: true, deletedCount: 0 };
  }

  return GlobalBlocklist.deleteMany({
    _id: {
      $in: normalizedIncludedIds,
    },
  });
}

export async function deleteAdminLeads(workspaceId) {
  try {
    const batch = await BatchCsvData.deleteMany({ workspaceId });
    const leadCampaign = await LeadCampaignSaved.deleteMany({ workspaceId });
    const leadSave = await LeadSaved.deleteMany({ workspaceId });
    const list = await List.deleteMany({ workspaceId, masterLists: false });
    const deletedCompanyBatchCsvData = await ComapnyBatchCsvData.deleteMany({ workspaceId });
    const deletedLeadsList = await LeadsList.deleteMany({ workspaceId });
    if (batch?.deletedCount === 0 && leadCampaign?.deletedCount === 0 && leadSave?.deletedCount === 0 && list?.deletedCount === 0,deletedCompanyBatchCsvData?.deletedCount === 0 && deletedLeadsList?.deletedCount === 0) {
    return "No data deleted"
  }
   const message = `${batch?.deletedCount} batch, ${leadCampaign?.deletedCount} lead Campaign, ${leadSave?.deletedCount} leadSave, ${list?.deletedCount} list, ${deletedCompanyBatchCsvData?.deletedCount} company batch CSV, ${deletedLeadsList?.deletedCount} leads list deleted from admin`;
    await createListLog({
      listId: workspaceId,
      workspaceId: workspaceId,
      listName: "Deleted",
      leadsLength: 0,
      logMessage: "Deleted all leads for workspace",
      useBounce: false
    });
   return message
  }catch (error) {
    rollbar.error('Error in admin service:', error);
    throw error;
  }
}

export async function getWorkspaces(id) {
  return WorkSpace.find({ createdBy: id });
}

export async function updateWorkspaceAccountLimit({ workspaceId, limit, enterprisePlans }) {
  try {
    const updateFields = {
      ...(limit && { totalAccounts: limit }),
      'warmup.warmupPlan': enterprisePlans.warmupPlan,
      'warmup.uiForWarmup': enterprisePlans.warmupUiPlan,
      'campaign.campaignPlan': enterprisePlans.campaignPlan,
      'campaign.uiForCampaign': enterprisePlans.campaignUiPlan,
      'analytics.uiForAnalytics': enterprisePlans.analyticsUiPlan,
      'analytics.uiForUnibox': enterprisePlans.uniboxUiPlan,
    };

    const updatedWorkspace = await WorkSpace.findByIdAndUpdate(
      workspaceId,
      updateFields,
      { new: true }
    );
    return updatedWorkspace;
  } catch (error) {
    throw error;
  }
}

export async function getUserCurrentStandardPlan(workspace) {

  try {
    const userPlan = await WorkspacePlan.findOne({ workspace });
    return userPlan;
  } catch (error) {
    return `Error: ${error.message}`;
  }
}

export async function setFreePlan(workspace, planType) {
  const userPlan = await WorkspacePlan.findOne({ workspace });
  if (!userPlan) throw new Error("User plan not found");

 if (planType === "LEADS") {
    userPlan.subscription.leads = null;
  } 
  
  else if (planType === "OUTREACH") {
    userPlan.subscription.sendingWarmup = null;
  } 

  userPlan.planUsage = {
    activeLeads: 0,
    savedContacts: 0,
    dealPipeline: 0,
    emailAccountsLimit: 0,
    dataEnrichmentCredits: 0,
    buyerIntendDataTopiscs: 0,
    monthlyEmails: 0,
    aiWriterCredits: 0,
    dailyLeadLimit: 0,
    bounceCredit: 0,
    leadsCredits: 0,
    linkedinCredits: 0,
  };

  userPlan.apiRateLimit = {
    limits: {
      perMin: 0,
      perHour: 0,
      perDay: 0,
    }
  };

  await userPlan.save();

  return { success: true, message: "Free plan activated" };
}


export async function createStandardPlan(user, plan, workspace, isYearly, priceId) {

  try {
    const userPlan = await WorkspacePlan.findOne({ workspace });
    if (!userPlan) {
      return "User plan not found";
    }

    const expiresAt = isYearly
      ? moment().add(1, "year").toDate()
      : moment().add(30, "days").toDate()

    const resetDate = moment().add(30, "days").toDate();
    const uId = uuidv4();
    const subscriptionCreate = {
      id: uId,
      planId: plan.priceId,
      active: true,
      resetDate,
      planType: plan.billingPeriod,
      expiresAt,
    };
    const subscription = subscriptionCreate;

    if (plan.category === BillingCategory.SendingWarmup) {
      userPlan.subscription.sendingWarmup = subscription;
    } else if (plan.category === BillingCategory.Leads) {
      userPlan.subscription.leads = subscription;
    }

    const featureUpdates = {
      activeLeads: plan?.features?.activeLeads || 0,
      savedContacts: plan?.features?.savedContacts || 0,
      dealPipeline: plan?.features?.dealPipeline || 0,
      emailAccountsLimit: plan?.features?.emailAccountsLimit || 0,
      dataEnrichmentCredits: plan?.features?.dataEnrichmentCredits || 0,
      buyerIntendDataTopiscs: plan?.features?.buyerIntendDataTopiscs || 0,
      monthlyEmails: plan?.features?.monthlyEmails || 0,
      aiWriterCredits: plan?.features?.aiWriterCredits || 0,
      dailyLeadLimit: DefaultUsage?.dailyLeadLimit || 0,
      bounceCredit: DefaultUsage?.bounceCredits || 0,
    };

    const specialPriceIds = [
      process.env.SENDING_WARMUP_MONTHLY_90_PERCENT_GROWTH_PRICE_ID,
      process.env.SENDING_WARMUP_MONTHLY_40_PERCENT_GROWTH_PRICE_ID,
      process.env.SENDING_WARMUP_MONTHLY_40_PERCENT_SKYROCKET_PRICE_ID,
      process.env.SENDING_WARMUP_MONTHLY_40_PERCENT_SCALE_PRICE_ID,
      process.env.SENDING_WARMUP_YEARLY_40_PERCENT_GROWTH_PRICE_ID,
      process.env.SENDING_WARMUP_YEARLY_40_PERCENT_SKYROCKET_PRICE_ID,
      process.env.SENDING_WARMUP_YEARLY_40_PERCENT_SCALE_PRICE_ID,
      process.env.OUTREACH_STARTER_MONTHLY_PRICE_ID,
      process.env.OUTREACH_STARTER_YEARLY_PRICE_ID,
      process.env.OUTREACH_GROWTH_MONTHLY_PRICE_ID,
      process.env.OUTREACH_GROWTH_YEARLY_PRICE_ID,
      process.env.OUTREACH_INFINITY_MONTHLY_PRICE_ID,
      process.env.OUTREACH_INFINITY_YEARLY_PRICE_ID,
      process.env.SENDING_STARTER_LEAD_DATABASE_MONTHLY_PRICE_ID,
      process.env.SENDING_STARTER_LEAD_DATABASE_YEARLY_PRICE_ID,
      process.env.SENDING_GROWTH_LEAD_DATABASE_MONTHLY_PRICE_ID,
      process.env.SENDING_GROWTH_LEAD_DATABASE_YEARLY_PRICE_ID,
      process.env.SENDING_INFINITY_LEAD_DATABASE_MONTHLY_PRICE_ID,
      process.env.SENDING_INFINITY_LEAD_DATABASE_YEARLY_PRICE_ID,
      process.env.SENDING_WARMUP_YEARLY_CUSTOM_GROWTH_PRICE_ID,
    ];
    if (specialPriceIds.includes(plan.priceId)) {
      featureUpdates.linkedinCredits = plan?.features?.linkedinCredits || 0;
      featureUpdates.leadsCredits = plan?.features?.leadsCredits || 0;
    }

    const updateSuccess = await billingService.updateUserUsage(userPlan.workspace, featureUpdates);
    if (!updateSuccess) {
      await billingService.createUsageForPlan(
        userPlan.user,
        featureUpdates,
        userPlan.workspace
      );
    }

    const sendingWarmupPlanId = userPlan?.subscription?.sendingWarmup?.planId;
    const limits = await getRateLimits(sendingWarmupPlanId);

    if (!limits) {
      return "Rate limit configuration not found";
    }

    userPlan.apiRateLimit ??= {};

    userPlan.apiRateLimit.limits = {
      ...userPlan.apiRateLimit.limits,
      perMin: limits.perMin,
      perHour: limits.perHour,
      perDay: limits.perDay,
    };

    await userPlan.save();
    return true;
  } catch (error) {
    throw error;
  }
}

export async function getPlan(filter) {
  const plan = await Plan.findOne(filter);
  return plan;
}

export async function findUserPlanUsage(workspace) {
  const workspacePlan = await WorkspacePlan.findOne({ workspace })
  return workspacePlan.planUsage;
}

export function getAllPlans(req) {
  return Plan.find({});
}

async function getRateLimits(priceId) {
  const rateLimit = await RateLimits.findOne({ priceId: priceId });

  if (!rateLimit) {
    return { perMin: 0, perHour: 0, perDay: 0 };
  }

  const { perMin, perHour, perDay } = rateLimit;
  return { perMin, perHour, perDay };
}


export const getOrderUsersService = async (req, res) => {
  try {
    const { limit = 10, page = 1, query, status } = req.query;

    const parsedLimit = Math.max(1, Number(limit));
    const parsedPage = Math.max(1, Number(page));

    const normalizedQuery = query?.trim();
    const normalizedStatus = status?.trim()?.toLowerCase();

    const allOrders = await DFYInfraSetUp.find({})
      .sort({ createdAt: -1 })
      .lean();

    const { newOrders, legacyOrdersByUser } = splitOrdersBySchema(allOrders);

    const userIdsByEmail = await fetchUserIdsByEmail([
      ...newOrders.map(order => order.user),
      ...Array.from(legacyOrdersByUser.keys()),
    ]);

    const transformedNewOrders = newOrders.map(order =>
      transformNewOrder(order, userIdsByEmail)
    );

    const transformedLegacyOrders = Array.from(legacyOrdersByUser.values()).map(
      orders => transformLegacyOrderGroup(orders, userIdsByEmail)
    );

    let result = [...transformedNewOrders, ...transformedLegacyOrders];

    const statusCounts = result.reduce(
      (acc, order) => {
        const groupedStatus = mapOrderStatusForSummary(order?.status);
        if (groupedStatus === "pending") acc.pending += 1;
        if (groupedStatus === "active") acc.active += 1;
        if (groupedStatus === "cancelled") acc.cancelled += 1;
        return acc;
      },
      { pending: 0, active: 0, cancelled: 0 }
    );

    const overallTotal = result.length;

    if (normalizedQuery) {
      const normalizedQueryLower = normalizedQuery.toLowerCase();
      result = result.filter(order =>
        String(order?.user || "").toLowerCase().includes(normalizedQueryLower)
      );
    }

    if (normalizedStatus) {
      const groupedStatuses = new Set(["pending", "active", "cancelled"]);
      result = result.filter(order => {
        if (groupedStatuses.has(normalizedStatus)) {
          return mapOrderStatusForSummary(order?.status) === normalizedStatus;
        }
        return order.status === normalizedStatus;
      });
    }

    result.sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));

    const total = result.length;
    const startIndex = parsedLimit * (parsedPage - 1);
    const paginatedData = result.slice(startIndex, startIndex + parsedLimit);


    return {
      status: true,
      data: paginatedData,
      total,
      overallTotal,
      page: parsedPage,
      totalPages: Math.ceil(total / parsedLimit),
      counts: statusCounts,
    };
  } catch (error) {
    throw new Error(error.message || "Server error");
  }
};

/* Helpers*/

const mapOrderStatusForSummary = (status = "") => {
  const normalizedStatus = normalizeOrderStatus(status);

  const pendingStatuses = new Set(["new_order", "purchased", "pending"]);
  const activeStatuses = new Set(["setup_complete", "ready"]);
  const cancelledStatuses = new Set(["need_to_cancel", "cancelled"]);

  if (pendingStatuses.has(normalizedStatus)) return "pending";
  if (activeStatuses.has(normalizedStatus)) return "active";
  if (cancelledStatuses.has(normalizedStatus)) return "cancelled";

  return "";
};

const splitOrdersBySchema = (orders = []) => {
  const newOrders = [];
  const legacyOrdersByUser = new Map();

  for (const order of orders) {
    const hasNewSchema = Array.isArray(order.domains) && order.domains.length > 0;
    const hasLegacySchema = !!order.domain;

    if (hasNewSchema) {
      newOrders.push(order);
      continue;
    }

    if (hasLegacySchema) {
      if (!legacyOrdersByUser.has(order.user)) {
        legacyOrdersByUser.set(order.user, []);
      }
      legacyOrdersByUser.get(order.user).push(order);
    }
  }

  return { newOrders, legacyOrdersByUser };
};

const fetchUserIdsByEmail = async (emails = []) => {
  const uniqueEmails = [...new Set(emails.filter(Boolean))];

  if (!uniqueEmails.length) {
    return new Map();
  }

  const users = await User.find({ email: { $in: uniqueEmails } })
    .select("_id email")
    .lean();

  return new Map(users.map(user => [user.email, user._id]));
};

const computeUnifiedStatus = (domains = []) => {
  const statuses = [];

  for (const domain of domains) {
    if (domain?.status) {
      statuses.push(domain.status.toLowerCase());
    }

    if (Array.isArray(domain?.contactDetails)) {
      for (const contact of domain.contactDetails) {
        if (contact?.status) {
          statuses.push(contact.status.toLowerCase());
        }
      }
    }
  }

  if (statuses.includes("pending")) return "pending";
  if (statuses.length && statuses.every(status => status === "cancelled")) return "cancelled";
  if (statuses.includes("cancelled")) return "cancelled";
  if (statuses.length && statuses.every(status => status === "completed")) return "completed";
  if (statuses.includes("accepted")) return "accepted";

  return "pending";
};

const normalizeOrderStatus = (status) =>
  typeof status === "string" ? status.trim().toLowerCase() : "";

const resolveStatusFromOrders = (orders = []) => {
  const statuses = orders
    .map(order => normalizeOrderStatus(order?.status))
    .filter(Boolean);

  if (!statuses.length) return "";

  const uniqueStatuses = new Set(statuses);
  if (uniqueStatuses.size === 1) return statuses[0];

  const priority = [
    "new_order",
    "purchased",
    "need_to_cancel",
    "pending",
    "accepted",
    "setup_complete",
    "ready",
    "completed",
    "cancelled",
  ];

  return priority.find(s => uniqueStatuses.has(s)) || statuses[0];
};

const countTotalEmails = (domains = []) => {
  return domains.reduce(
    (sum, domain) => sum + (domain.contactDetails?.length || 0),
    0
  );
};

const transformNewOrder = (order, userIdsByEmail) => {
  const totalDomains = order.domains.length;
  const totalEmails = countTotalEmails(order.domains);
  const computedStatus = normalizeOrderStatus(order.status) || computeUnifiedStatus(order.domains);

  return {
    _id: order._id,
    user: order.user,
    userId: userIdsByEmail.get(order.user) || null,
    status: computedStatus,
    createdAt: order.createdAt,
    purchaseDate: order.createdAt,
    expiresAt: order.expiresAt || null,
    totalDomains,
    totalEmails,
    paymentStatus: order.paymentStatus || "N/A",
  };
};

const transformLegacyOrderGroup = (orders, userIdsByEmail) => {
  const baseOrder = orders[0];

  const domains = orders.map(order => ({
    domain: order.domain,
    provider: order.provider,
    forwardDomain: order.forwardDomain,
    subscriptionId: order.subscriptionId,
    startDate: order.startDate,
    endDate: order.endDate,
    status: order.status,
    contactDetails: order.contactDetails || [],
    extraDomains: order.extraDomains || [],
  }));

  const totalDomains = domains.length;
  const totalEmails = countTotalEmails(domains);
  const computedStatus = resolveStatusFromOrders(orders) || computeUnifiedStatus(domains);

  return {
    _id: baseOrder.subscriptionId,
    user: baseOrder.user,
    userId: userIdsByEmail.get(baseOrder.user) || null,
    status: computedStatus,
    createdAt: baseOrder.createdAt,
    purchaseDate: baseOrder.startDate,
    expiresAt: baseOrder.endDate || null,
    endDate: baseOrder.endDate,
    totalDomains,
    totalEmails,
    cancelledFromDFY: baseOrder.cancelledFromDFY ?? "NA",
    paymentStatus: baseOrder.paymentStatus || "N/A",
  };
};

const sortOrders = (a, b) => {
  if (a.status === "pending" && b.status !== "pending") return -1;
  if (b.status === "pending" && a.status !== "pending") return 1;
  return new Date(b.createdAt) - new Date(a.createdAt);
};

export const getOrdersService = async (req, res) => {
  try {
    const { orderId, status } = req.query;

    if (!orderId) {
      return res.status(400).json({
        status: false,
        message: 'orderId is required',
      });
    }

    const isObjectId = mongoose.Types.ObjectId.isValid(orderId);
    if (isObjectId) {
      const order = await DFYInfraSetUp.findById(orderId).lean();

      if (order && order.status === 'pending') {
        return res.status(404).json({
          status: false,
          message: 'Order not found',
        });
      }

      if (order && Array.isArray(order.domains)) {
        let domains = order.domains;

        if (status) {
          const s = status.toLowerCase();
          domains = domains
            .map(d => {
              const contacts = d.contactDetails?.filter(cd => cd.status === s) || [];
              return contacts.length ? { ...d, contactDetails: contacts } : null;
            })
            .filter(Boolean);
        }

        return res.json({
          status: true,
          data: {
            ...order,
            domains,
            status: order?.status,
          },
          total: domains.length,
        });
      }
    }

    /**
     * 2. LEGACY FLOW (subscriptionId)
     */
    const legacyOrders = await DFYInfraSetUp
      .find({ subscriptionId: orderId, status: { $ne: 'pending' } })
      .lean();

    if (!legacyOrders.length) {
      return res.status(404).json({
        status: false,
        message: 'Order not found',
      });
    }

    let domains = legacyOrders.map(o => ({
      domain: o.domain,
      provider: o.provider,
      forwardDomain: o.forwardDomain,
      subscriptionId: o.subscriptionId,
      startDate: o.startDate,
      endDate: o.endDate,
      status: o.status,
      contactDetails: o.contactDetails || [],
      extraDomains: o.extraDomains || [],
    }));

    if (status) {
      const s = status.toLowerCase();
      domains = domains
        .map(d => {
          const contacts = d.contactDetails.filter(cd => cd.status === s);
          return contacts.length ? { ...d, contactDetails: contacts } : null;
        })
        .filter(Boolean);
    }

    const base = legacyOrders[0];
    return res.json({
      status: true,
      data: {
        _id: base.subscriptionId, // virtual ID
        user: base.user,
        domains,
        status: base.status,
        createdAt: base.createdAt,
        purchaseDate: base.startDate,
        legacy: true,
        paymentStatus: base.paymentStatus || "N/A",
      },
      total: domains.length,
    });

  } catch (error) {
    return res.status(500).json({
      status: false,
      error: error.message,
    });
  }
};

export const cancelledFromDfyOrdersService = async (req, res) => {
  try {
    const { orderId } = req.params;
    const { cancelledFromDFY } = req.body;

    if (!orderId) {
      return res.status(400).json({
        status: false,
        message: 'orderId is required',
      });
    }

    let orders;

    if (orderId.startsWith('sub_')) {
      // Case: orderId is a subscriptionId (could be multiple)
      orders = await DFYInfraSetUp.find({ subscriptionId: orderId });
    } else if (mongoose.Types.ObjectId.isValid(orderId)) {
      // Case: orderId is a valid Mongo ObjectId
      const order = await DFYInfraSetUp.findById(orderId);
      orders = order ? [order] : [];
    } else {
      return res.status(400).json({
        status: false,
        message: 'Invalid orderId format',
      });
    }

    if (!orders || orders.length === 0) {
      return res.status(404).json({
        status: false,
        message: 'Order(s) not found',
      });
    }

    // Update all matching orders
    const updatedOrders = [];
    for (const order of orders) {
      order.cancelledFromDFY = cancelledFromDFY;
      await order.save();
      updatedOrders.push(order);
    }

    return res.json({
      status: true,
      message: 'Order(s) updated successfully',
      data: updatedOrders,
    });

  } catch (error) {
    return res.status(500).json({
      status: false,
      error: error.message,
    });
  }
};

const isPartnerUser = async (user) => {
  const isPartner =  await User.findById(user)
  return isPartner?.isPartner || false
}
export async function togglePartnerAiSuperSearch(partnerId, enabled) {
  const user = await User.findById(partnerId);
  if (!user) {
    throw new HttpErrors.NotFound('Partner user not found');
  }

  if (!user.isPartner) {
    throw new HttpErrors.BadRequest('User is not a whitelabel partner');
  }

  const partner = await PartnerDetails.findOne({ createdBy: partnerId });
  
  if (!partner) {
    throw new HttpErrors.NotFound('Partner details not found');
  }

  const updatedPartner = await PartnerDetails.findByIdAndUpdate(
    partner._id,
    { $set: { 'configs.aiSuperSearchEnabled': enabled } },
    { new: true }
  );

  return {
    partnerId: user._id,
    partnerEmail: user.email,
    aiSuperSearchEnabled: updatedPartner.configs.aiSuperSearchEnabled
  };
}

export async function getPartnerAiSuperSearch(partnerId) {
  const user = await User.findById(partnerId);
  if (!user) {
    throw new HttpErrors.NotFound('Partner user not found');
  }

  if (!user.isPartner) {
    throw new HttpErrors.BadRequest('User is not a whitelabel partner');
  }

  const partner = await PartnerDetails.findOne({ createdBy: partnerId }).lean();
  
  return {
    partnerId: user._id,
    partnerEmail: user.email,
    aiSuperSearchEnabled: partner?.configs?.aiSuperSearchEnabled ?? false
  };
}

export const generateAnalyticsSnapshot = async () => {
  // Campaign Status Breakdown (Total Counts)
  const campaignStatusCounts = await Campaign.aggregate([
    {
      $group: {
        _id: "$status",
        count: { $sum: 1 },
      },
    },
  ]);

  const campaignStatusMap = campaignStatusCounts.reduce((acc, item) => {
    acc[item._id] = item.count;
    return acc;
  }, {});

  const totalCampaigns = Object.values(campaignStatusMap).reduce(
    (sum, val) => sum + val,
    0
  );

  // Campaign Daily Chart (Grouped by Day + Status)
  const campaignChartRaw = await Campaign.aggregate([
    {
      $group: {
        _id: {
          date: { $dateTrunc: { date: "$createdAt", unit: "day" } },
          status: "$status",
        },
        count: { $sum: 1 },
      },
    },
    { $sort: { "_id.date": 1 } },
  ]);

  // Convert Campaign Chart into Labels + Series
  const campaignDateMap = {};

  campaignChartRaw.forEach(({ _id, count }) => {
    const date = _id.date.toISOString().slice(0, 10);
    const status = _id.status;

    if (!campaignDateMap[date]) campaignDateMap[date] = {};
    campaignDateMap[date][status] = count;
  });

  const campaignLabels = Object.keys(campaignDateMap).sort();

  const campaignStatuses = [
    "active",
    "paused",
    "draft",
    "completed",
    "error",
    "exhausted",
  ];

  const campaignSeries = campaignStatuses.map((status) => ({
    name: status,
    data: campaignLabels.map((d) => campaignDateMap[d]?.[status] || 0),
  }));

  // Other Campaign Metrics (Parallel)
  const [
    connectedEmailAccounts,
    connectedLinkedinAccounts,
    totalEmailsSent,
    totalDfyInfraSetups,
  ] = await Promise.all([
    Account.countDocuments({ status: "connected" }),
    MultiChannel.countDocuments({ account_status: "OK" }),
    CampaignActivity.countDocuments({ type: "sent" }),
    DFYInfraSetUp.countDocuments(),
  ]);

  const campaignPayload = {
    metrics: {
      totalCampaigns,
      active: campaignStatusMap["active"] || 0,
      paused: campaignStatusMap["paused"] || 0,
      draft: campaignStatusMap["draft"] || 0,
      completed: campaignStatusMap["completed"] || 0,
      error: campaignStatusMap["error"] || 0,
      exhausted: campaignStatusMap["exhausted"] || 0,
      connectedEmailAccounts,
      connectedLinkedinAccounts,
      totalEmailsSent,
      totalDfyInfraSetups,
    },

    chart: {
      labels: campaignLabels,
      series: campaignSeries,
    },
  };

  // Leads Summary Counts
  const [addToListCount, addToCampaignCount] = await Promise.all([
    LeadSaved.countDocuments({}),
    LeadCampaignSaved.countDocuments({}),
  ]);

  // Leads Daily Chart
  const [listChart, campaignChart] = await Promise.all([
    LeadSaved.aggregate([
      {
        $group: {
          _id: { $dateTrunc: { date: "$createdAt", unit: "day" } },
          count: { $sum: 1 },
        },
      },
      { $sort: { _id: 1 } },
    ]),

    LeadCampaignSaved.aggregate([
      {
        $group: {
          _id: { $dateTrunc: { date: "$createdAt", unit: "day" } },
          count: { $sum: 1 },
        },
      },
      { $sort: { _id: 1 } },
    ]),
  ]);

  const leadsDateMap = {};

  listChart.forEach(({ _id, count }) => {
    const date = _id.toISOString().slice(0, 10);
    leadsDateMap[date] = { addToList: count, addToCampaign: 0 };
  });

  campaignChart.forEach(({ _id, count }) => {
    const date = _id.toISOString().slice(0, 10);

    if (!leadsDateMap[date]) {
      leadsDateMap[date] = { addToList: 0, addToCampaign: 0 };
    }

    leadsDateMap[date].addToCampaign = count;
  });

  const leadsLabels = Object.keys(leadsDateMap).sort();

  const leadsPayload = {
    metrics: {
      addToList: addToListCount,
      addToCampaign: addToCampaignCount,
      totalExport: 0,
      leadsCreditsUsed: 0,
    },

    chart: {
      labels: leadsLabels,
      series: [
        {
          name: "Added to List",
          data: leadsLabels.map((d) => leadsDateMap[d].addToList),
        },
        {
          name: "Added to Campaign",
          data: leadsLabels.map((d) => leadsDateMap[d].addToCampaign),
        },
      ],
    },
  };

  // Update Existing Records (Upsert)
  // - If record exists → update it
  // - If record does not exist → create once
  const [campaignAnalytics, leadsAnalytics] = await Promise.all([
    Analytics.findOneAndUpdate(
      { type: "campaigns" },
      {
        type: "campaigns",
        generatedAt: new Date(),
        data: campaignPayload,
      },
      { upsert: true, new: true }
    ),

    Analytics.findOneAndUpdate(
      { type: "leads" },
      {
        type: "leads",
        generatedAt: new Date(),
        data: leadsPayload,
      },
      { upsert: true, new: true }
    ),
  ]);

  return {
    campaigns: campaignAnalytics,
    leads: leadsAnalytics,
  };
};

export const getCampaignAnalyticsSnapshot = async () => {
  const analytics = await Analytics.findOne({ type: "campaigns" }).lean();

  if (!analytics) {
    return {
      metrics: {
        totalCampaigns: 0,
        active: 0,
        paused: 0,
        draft: 0,
        completed: 0,
        error: 0,
        exhausted: 0,
        connectedEmailAccounts: 0,
        connectedLinkedinAccounts: 0,
        totalEmailsSent: 0,
        totalDfyInfraSetups: 0,
      },
      chart: {
        labels: [],
        series: [],
      },
    };
  }

  return {...analytics.data, generatedAt: analytics.generatedAt};
};

export const getLeadsAnalyticsSnapshot = async () => {
  const analytics = await Analytics.findOne({ type: "leads" }).lean();

  if (!analytics) {
    return {
      metrics: {
        addToList: 0,
        addToCampaign: 0,
        totalExport: 0,
        leadsCreditsUsed: 0,
      },
      chart: {
        labels: [],
        series: [],
      },
    };
  }

  return {...analytics.data, generatedAt: analytics.generatedAt};
};

export const getAllUsersLeads = async (
  startDate,
  endDate,
  page = 1,
  limit = 10,
  search = "",
  userIds = [],
  cursor = null
) => {
  const isExportAll = limit === "all";
  const safePage = Math.max(1, Number(page));
  const safeLimit = isExportAll
    ? 1000000
    : Math.min(Math.max(1, Number(limit)), MAX_ANALYTICS_USER_PAGE_SIZE);
  let dateFilter = {};
  let userFilter = {};

  const start = startDate
    ? new Date(startDate)
    : new Date(new Date().setDate(new Date().getDate() - 6));

  const end = endDate ? new Date(endDate) : new Date();
  end.setHours(23, 59, 59, 999);

  dateFilter = {
    createdAt: { $gte: start, $lte: end }
  };

  // Normalize selected userIds
  let normalizedUserIds = [];
  if (userIds) {
    normalizedUserIds = Array.isArray(userIds)
      ? userIds
      : String(userIds)
          .split(",")
          .map((id) => id.trim())
          .filter(Boolean);
  }

  const validSelectedUserIds = normalizedUserIds
    .filter((id) => /^[0-9a-fA-F]{24}$/.test(id))
    .map((id) => new mongoose.Types.ObjectId(id));

  if (validSelectedUserIds.length > 0) {
    userFilter = { _id: { $in: validSelectedUserIds } };
  } else if (search && search.trim()) {
    const trimmed = escapeRegex(search.trim());

    userFilter = {
      $or: [
        { email: { $regex: trimmed, $options: "i" } },
        { "name.first": { $regex: trimmed, $options: "i" } },
        { "name.last": { $regex: trimmed, $options: "i" } },
      ],
    };
  }

  const requestedCursor = parseAnalyticsCursor(cursor);
  const effectiveCursor = isExportAll
    ? null
    : requestedCursor || await deriveCursorForPage({
      userFilter,
      page: safePage,
      limit: safeLimit,
    });
  const paginatedUserFilter = buildCursorFilter(userFilter, effectiveCursor);

  const [users, totalUsers] = await Promise.all([
    User.find(paginatedUserFilter)
      .select("name email")
      .sort({ _id: -1 })
      .limit(isExportAll ? safeLimit : safeLimit + 1)
      .lean(),
    User.countDocuments(userFilter)
  ]);

  const hasMore = !isExportAll && users.length > safeLimit;
  const paginatedUsers = hasMore ? users.slice(0, safeLimit) : users;
  const nextCursor = hasMore
    ? paginatedUsers[paginatedUsers.length - 1]?._id?.toString() || null
    : null;

  if (!paginatedUsers.length) {
    return {
      data: [],
      pagination: {
        total: totalUsers,
        page: safePage,
        limit: safeLimit,
        totalPages: Math.ceil(totalUsers / safeLimit),
        hasMore: false,
        nextCursor: null,
      }
    };
  }

  const fetchedUserIds = paginatedUsers.map((u) => u._id);

  /* 4. Fetch Associated Data */
  const plans = await WorkspacePlan.find({
    user: { $in: fetchedUserIds }
  }).select('subscription user').limit(safeLimit).lean();

  const planMap = {};
  plans.forEach(plan => {
    planMap[plan.user.toString()] = plan;
  });

  // Aggregate lead counts
  const [listAggRaw, campaignAggRaw] = await Promise.all([
    LeadSaved.aggregate([
      {
        $match: {
          ...dateFilter,
          ...(validSelectedUserIds.length > 0
            ? { user: { $in: validSelectedUserIds } }
            : {})
        }
      },
      {
        $group: {
          _id: "$user",
          addedToList: { $sum: 1 }
        }
      }
    ]),
    LeadCampaignSaved.aggregate([
      {
        $match: {
          ...dateFilter,
          ...(validSelectedUserIds.length > 0
            ? { user: { $in: validSelectedUserIds } }
            : {})
        }
      },
      {
        $group: {
          _id: "$user",
          addedToCampaign: { $sum: 1 }
        }
      }
    ])
  ]);

  // Merge aggregation results
  const leadStatsMap = {};

  for (const item of listAggRaw) {
    const normalizedId = extractValidObjectId(item._id);
    if (!normalizedId) continue;

    const key = normalizedId.toString();

    if (!leadStatsMap[key]) {
      leadStatsMap[key] = {
        userId: normalizedId,
        addedToList: 0,
        addedToCampaign: 0
      };
    }

    leadStatsMap[key].addedToList += item.addedToList || 0;
  }

  for (const item of campaignAggRaw) {
    const normalizedId = extractValidObjectId(item._id);
    if (!normalizedId) continue;

    const key = normalizedId.toString();

    if (!leadStatsMap[key]) {
      leadStatsMap[key] = {
        userId: normalizedId,
        addedToList: 0,
        addedToCampaign: 0
      };
    }

    leadStatsMap[key].addedToCampaign += item.addedToCampaign || 0;
  }

  const activityUserIds = Object.values(leadStatsMap)
    .map((item) => item.userId)
    .filter((id) => id instanceof mongoose.Types.ObjectId);

  if (!activityUserIds.length) {
    return {
      data: [],
      pagination: {
        total: 0,
        page: safePage,
        limit: isExportAll ? "all" : safeLimit,
        totalPages: 0
      }
    };
  }

  return {
    data: paginatedUsers.map(user => {
      const id = user._id.toString();
      const stats = leadStatsMap[id] || {
        addedToList: 0,
        addedToCampaign: 0
      };

      return {
        userId: user._id,
        name: user.name,
        email: user.email,
        leads: {
          addedToList: stats.addedToList || 0,
          addedToCampaign: stats.addedToCampaign || 0,
          totalExports: 0,
          creditsUsed: 0
        },
        currentPlan: planMap[id] || null
      };
    }),
    pagination: {
      total: totalUsers,
      page: safePage,
      limit: safeLimit,
      totalPages: Math.ceil(totalUsers / safeLimit),
      hasMore,
      nextCursor,
    }
  };
};

export const getAllUsersCampaigns = async (
  startDate,
  endDate,
  page = 1,
  limit = 10,
  search = "",
  usageFilter = [],
  userIds = [],
  lastId = null
) => {
  /* Normalize usageFilter */
  const filters = Array.isArray(usageFilter)
    ? usageFilter.map((f) => String(f).trim()).filter(Boolean)
    : typeof usageFilter === "string"
    ? usageFilter.split(",").map((f) => f.trim()).filter(Boolean)
      : [];
  
   let normalizedUserIds = [];
    if (userIds) {
      normalizedUserIds = Array.isArray(userIds) 
        ? userIds 
        : userIds.split(',').map(id => id.trim()).filter(Boolean);
    }

  const campaignThresholds = [];
  const emailThresholds = [];
  let hasEmailAccountsFilter = false;
  let hasLinkedinAccountsFilter = false;

  filters.forEach((filter) => {
    if (filter.startsWith("campaigns_gt_")) {
      const value = Number(filter.replace("campaigns_gt_", ""));
      if (!isNaN(value)) campaignThresholds.push(value);
    }

    if (filter.startsWith("emails_gt_")) {
      const value = Number(filter.replace("emails_gt_", ""));
      if (!isNaN(value)) emailThresholds.push(value);
    }

    if (filter === "has_email_accounts") {
      hasEmailAccountsFilter = true;
    }

    if (filter === "has_linkedin_accounts") {
      hasLinkedinAccountsFilter = true;
    }
  });

  const campaignThreshold =
    campaignThresholds.length > 0 ? Math.max(...campaignThresholds) : null;

  const emailThreshold =
    emailThresholds.length > 0 ? Math.max(...emailThresholds) : null;

  const isExportAll = limit === "all";
  /* Pagination */
  const safePage = Math.max(1, Number(page));
  const safeLimit = isExportAll ? 1000000 : Math.min(Math.max(1, Number(limit)), 50);
  const cursorId = parseCursorObjectId(lastId);

  /* Date Range */
  const parseDate = (d) => {
    if (!d) return null;
    const parsed = new Date(d);
    if (isNaN(parsed.getTime())) throw new HttpErrors.BadRequest(`Invalid date: ${d}`);
    return parsed;
  };
  const start = startDate ? parseDate(startDate) : new Date(new Date().setDate(new Date().getDate() - 6));
  const end = endDate ? new Date(new Date(endDate).setHours(23, 59, 59, 999)) : new Date();

  const pipeline = [];

  if (Array.isArray(normalizedUserIds) && normalizedUserIds.length > 0) {
   const validObjectIds = normalizedUserIds
      .filter(id => id && String(id).match(/^[0-9a-fA-F]{24}$/))
      .map(id => new mongoose.Types.ObjectId(id));
    if (validObjectIds.length > 0) {
      pipeline.push({
        $match: {
          _id: { $in: validObjectIds }
        }
      });
    }
  } 
  else if (search?.trim()) {
    const trimmed = escapeRegex(search.trim());
    pipeline.push({
      $match: {
        $or: [
          { email: { $regex: trimmed, $options: "i" } },
          { "name.first": { $regex: trimmed, $options: "i" } },
          { "name.last": { $regex: trimmed, $options: "i" } },
        ],
      },
    });
  }

  /* Campaign Lookup (Status-wise grouping) */
  pipeline.push({
    $lookup: {
      from: "campaigns",
      let: { userId: "$_id" },
      pipeline: [
        {
          $match: {
            $expr: { $eq: ["$createdBy", "$$userId"] },
            createdAt: { $gte: start, $lte: end },
          },
        },
        {
          $group: {
            _id: "$status",
            count: { $sum: 1 },
          },
        },
      ],
      as: "campaignStats",
    },
  });

  /* Email Accounts */
  pipeline.push({
    $lookup: {
      from: "accounts",
      localField: "_id",
      foreignField: "createdBy",
      as: "emailAccounts",
    },
  });

  /* LinkedIn Accounts */
  pipeline.push({
    $lookup: {
      from: "multichannels",
      localField: "email",
      foreignField: "email",
      as: "linkedinAccounts",
    },
  });

  /* Emails Sent (User -> Account via emailAccounts lookup, then count sent activities) */
  pipeline.push({
    $lookup: {
      from: "campaignactivities",
      let: { accountIds: "$emailAccounts._id" },
      pipeline: [
        {
          $match: {
            $expr: { $in: ["$account_id", "$$accountIds"] },
            type: "sent",
            createdAt: { $gte: start, $lte: end },
          },
        },
        {
          $group: {
            _id: null,
            totalSent: { $sum: 1 },
          },
        },
      ],
      as: "sentStats",
    },
  });

  /* DFY */
  pipeline.push({
    $lookup: {
      from: "dfyinfrasetups",
      localField: "email",
      foreignField: "user",
      as: "dfyStats",
    },
  });

  /* Workspace Plan (Moved Inside Aggregation) */
  pipeline.push({
    $lookup: {
      from: "workspace_plans",
      localField: "_id",
      foreignField: "user",
      as: "currentPlan",
    },
  });

  /* Compute Final Fields */
  pipeline.push({
    $addFields: {
      campaigns: {
        totalCampaigns: { $sum: "$campaignStats.count" },
        active: {
          $sum: {
            $map: {
              input: "$campaignStats",
              as: "c",
              in: {
                $cond: [{ $eq: ["$$c._id", "active"] }, "$$c.count", 0],
              },
            },
          },
        },
        paused: {
          $sum: {
            $map: {
              input: "$campaignStats",
              as: "c",
              in: {
                $cond: [{ $eq: ["$$c._id", "paused"] }, "$$c.count", 0],
              },
            },
          },
        },
        draft: {
          $sum: {
            $map: {
              input: "$campaignStats",
              as: "c",
              in: {
                $cond: [{ $eq: ["$$c._id", "draft"] }, "$$c.count", 0],
              },
            },
          },
        },
        completed: {
          $sum: {
            $map: {
              input: "$campaignStats",
              as: "c",
              in: {
                $cond: [{ $eq: ["$$c._id", "completed"] }, "$$c.count", 0],
              },
            },
          },
        },
        error: {
          $sum: {
            $map: {
              input: "$campaignStats",
              as: "c",
              in: {
                $cond: [{ $eq: ["$$c._id", "error"] }, "$$c.count", 0],
              },
            },
          },
        },
        exhausted: {
          $sum: {
            $map: {
              input: "$campaignStats",
              as: "c",
              in: {
                $cond: [{ $eq: ["$$c._id", "exhausted"] }, "$$c.count", 0],
              },
            },
          },
        },
      },
      connectedEmailAccounts: { $size: "$emailAccounts" },
      connectedLinkedinAccounts: { $size: "$linkedinAccounts" },
      totalEmailsSent: {
        $ifNull: [{ $arrayElemAt: ["$sentStats.totalSent", 0] }, 0],
      },
      totalDfy: { $size: "$dfyStats" },
      currentPlan: { $arrayElemAt: ["$currentPlan", 0] },
    },
  });

  /* Date filter: only show users with activity in the date range */
  if (startDate || endDate) {
    pipeline.push({
      $match: {
        $or: [
          { "campaigns.totalCampaigns": { $gt: 0 } },
          { totalEmailsSent: { $gt: 0 } },
        ],
      },
    });
  }

  /* Usage Filters */
  const usageMatch = {};

  if (campaignThreshold !== null) {
    usageMatch["campaigns.totalCampaigns"] = { $gt: campaignThreshold };
  }

  if (emailThreshold !== null) {
    usageMatch.totalEmailsSent = { $gt: emailThreshold };
  }

  if (hasEmailAccountsFilter) {
    usageMatch.connectedEmailAccounts = { $gt: 0 };
  }

  if (hasLinkedinAccountsFilter) {
    usageMatch.connectedLinkedinAccounts = { $gt: 0 };
  }

  if (Object.keys(usageMatch).length) {
    pipeline.push({ $match: usageMatch });
  }

  /* Define the Projection */
  const projection = {
    $project: {
      userId: "$_id",
      name: 1,
      email: 1,
      campaigns: 1,
      connectedEmailAccounts: 1,
      connectedLinkedinAccounts: 1,
      totalEmailsSent: 1,
      totalDfy: 1,
      currentPlan: 1,
    },
  };

  /* Build the data pipeline dynamically */
  const dataPipeline = [];

  if (cursorId) {
    dataPipeline.push({
      $match: {
        _id: { $gt: cursorId }
      }
    });
  }

  dataPipeline.push({ $sort: { _id: 1 } });

  if (!isExportAll) {
    dataPipeline.push({ $limit: safeLimit + 1 });
  }

  dataPipeline.push(projection);

  /* Final Aggregation Stage */
  pipeline.push({
    $facet: {
      data: dataPipeline,
      totalCount: [{ $count: "count" }],
    },
  });

  /* Execute */
  const result = await User.aggregate(pipeline).allowDiskUse(true);

  const rawData = result[0]?.data || [];
  const total = result[0]?.totalCount[0]?.count || 0;
  const hasMore = !isExportAll && rawData.length > safeLimit;
  const data = hasMore ? rawData.slice(0, safeLimit) : rawData;
  const nextCursor = hasMore
    ? data[data.length - 1]?.userId?.toString() || null
    : null;

  return {
    data,
    pagination: {
      total,
      page: safePage,
      limit: safeLimit,
      totalPages: Math.ceil(total / safeLimit),
      hasMore,
      nextCursor,
    },
  };
};

const escapeRegex = (string) =>
  string.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

const parseCursorObjectId = (value) => {
  if (!value) {
    return null;
  }

  if (!mongoose.Types.ObjectId.isValid(value)) {
    throw new HttpErrors.BadRequest("Invalid lastId");
  }

  return new mongoose.Types.ObjectId(value);
};



export const getVipUsersPerformance = async (startDate, endDate, page = 1, limit = 10, lastId = null) => {
  const pageNum = Math.max(1, parseInt(page, 10) || 1);
  const limitNum = Math.max(1, parseInt(limit, 10) || 10);
  const cursorId = parseCursorObjectId(lastId);

  // Build UTC-safe date filter
  const dateFilter = {};

  if (startDate || endDate) {
    const createdAt = {};

    if (startDate) {
      const start = new Date(`${startDate}T00:00:00.000Z`);
      createdAt.$gte = start;
    }

    if (endDate) {
      const nextDay = new Date(`${endDate}T00:00:00.000Z`);
      nextDay.setUTCDate(nextDay.getUTCDate() + 1);
      createdAt.$lt = nextDay;
    }

    dateFilter.createdAt = createdAt;
  }

  // Step 1: Find account IDs that have sent activity in the date range
  const activeAccountIds = await CampaignActivity.distinct("account_id", {
    type: "sent",
    ...dateFilter
  });

  if (!activeAccountIds.length) {
    return {
      users: [],
      pagination: {
        total: 0,
        page: pageNum,
        limit: limitNum,
        totalPages: 0
      }
    };
  }

  // Step 2: Map active accounts -> workspaces -> users
  const activeAccounts = await Account.findWithDeleted(
    { _id: { $in: activeAccountIds } },
    { _id: 1, workspaceId: 1 }
  ).lean();

  const activeWorkspaceIds = [...new Set(activeAccounts.filter((a) => a.workspaceId).map((a) => a.workspaceId.toString()))];

  const workspaces = await WorkSpace.find(
    { _id: { $in: activeWorkspaceIds.map((id) => new mongoose.Types.ObjectId(id)) } },
    { _id: 1, createdBy: 1 }
  ).lean();

  const workspaceToUserMap = workspaces.reduce((acc, w) => {
    acc[w._id.toString()] = w.createdBy.toString();
    return acc;
  }, {});

  // Map account -> user
  const accountToUserMap = {};
  activeAccounts.forEach((a) => {
    if (!a.workspaceId) return;
    const userId = workspaceToUserMap[a.workspaceId.toString()];
    if (userId) accountToUserMap[a._id.toString()] = userId;
  });

  // Get unique active user IDs
  const activeUserIds = [...new Set(Object.values(accountToUserMap))]
    .map((id) => new mongoose.Types.ObjectId(id));

  const baseUserFilter = { _id: { $in: activeUserIds } };
  const paginatedUserFilter = {
    _id: {
      ...baseUserFilter._id,
      ...(cursorId ? { $gt: cursorId } : {})
    }
  };

  // Step 3: Paginate active users
  const [userResults, totalUsers] = await Promise.all([
    User.find(paginatedUserFilter, { email: 1 })
      .sort({ _id: 1 })
      .limit(limitNum + 1)
      .lean(),
    User.countDocuments(baseUserFilter)
  ]);

  const hasMore = userResults.length > limitNum;
  const users = hasMore ? userResults.slice(0, limitNum) : userResults;
  const nextCursor = hasMore
    ? users[users.length - 1]?._id?.toString() || null
    : null;

  if (!users.length) {
    return {
      users: [],
      pagination: {
        total: totalUsers,
        page: pageNum,
        limit: limitNum,
        totalPages: Math.ceil(totalUsers / limitNum),
        hasMore: false,
        nextCursor: null
      }
    };
  }

  // Step 4: Get account IDs for the paginated users only
  const paginatedUserIdSet = new Set(users.map((u) => u._id.toString()));
  const paginatedAccountIds = Object.entries(accountToUserMap)
    .filter(([, userId]) => paginatedUserIdSet.has(userId))
    .map(([accountId]) => new mongoose.Types.ObjectId(accountId));

  const interestedLabels = await CampaignEmailLabel.find({
    name: { $regex: /interested/i }
  })
    .select("_id")
    .lean();

  const interestedLabelIds = interestedLabels.map((l) => l._id);

  // Step 5: Fetch stats for paginated users' accounts
  const [replyStats, sentStats] = await Promise.all([
    CampaignEmail.aggregate([
      {
        $match: {
          from: { $in: paginatedAccountIds },
          email_replied: true,
          ...dateFilter
        }
      },
      {
        $group: {
          _id: "$from",
          allReplies: { $sum: 1 },
          humanReplies: {
            $sum: {
              $cond: [{ $eq: ["$automatic_reply", false] }, 1, 0]
            }
          },
          interestedReplies: {
            $sum: {
              $cond: [{ $in: ["$label", interestedLabelIds] }, 1, 0]
            }
          },
          labelId: { $first: "$label" }
        }
      }
    ]),
    CampaignActivity.aggregate([
      {
        $match: {
          account_id: { $in: paginatedAccountIds },
          type: "sent",
          ...dateFilter
        }
      },
      {
        $group: {
          _id: "$account_id",
          totalSent: { $sum: 1 }
        }
      }
    ])
  ]);

  const uniqueLabelIds = [
    ...new Set(
      replyStats
        .map((s) => s.labelId)
        .filter(Boolean)
        .map((id) => id.toString())
    )
  ].map((id) => new mongoose.Types.ObjectId(id));

  const labelDetails = uniqueLabelIds.length
    ? await CampaignEmailLabel.find({ _id: { $in: uniqueLabelIds } })
      .select("_id name type createdBy workspaceId valuePerDeal createdAt updatedAt")
      .lean()
    : [];

  const labelMap = labelDetails.reduce((acc, curr) => {
    acc[curr._id.toString()] = curr;
    return acc;
  }, {});

  const replyMap = replyStats.reduce((acc, curr) => {
    const userId = accountToUserMap[curr._id.toString()];
    if (userId) {
      if (!acc[userId]) {
        acc[userId] = { allReplies: 0, humanReplies: 0, interestedReplies: 0, labelId: null };
      }
      acc[userId].allReplies += curr.allReplies;
      acc[userId].humanReplies += curr.humanReplies;
      acc[userId].interestedReplies += curr.interestedReplies;
      if (!acc[userId].labelId && curr.labelId) acc[userId].labelId = curr.labelId;
    }
    return acc;
  }, {});

  const sentMap = sentStats.reduce((acc, curr) => {
    const userId = accountToUserMap[curr._id.toString()];
    if (userId) {
      if (!acc[userId]) {
        acc[userId] = { totalSent: 0 };
      }
      acc[userId].totalSent += curr.totalSent;
    }
    return acc;
  }, {});

  const calculateScore = (sent, replies, type) => {
    if (!replies || replies === 0) return "terrible";

    const ratio = sent / replies;

    if (type === "all") {
      if (ratio < 150) return "good";
      if (ratio <= 500) return "ok";
      return "terrible";
    }

    if (type === "human") {
      if (ratio < 75) return "good";
      if (ratio <= 250) return "ok";
      return "terrible";
    }

    if (type === "interested") {
      if (ratio < 100) return "good";
      if (ratio <= 300) return "ok";
      return "terrible";
    }

    return "terrible";
  };

  const usersWithStats = users.map((user) => {
    const userIdStr = user._id.toString();
    const rStats = replyMap[userIdStr] || {
      allReplies: 0,
      humanReplies: 0,
      interestedReplies: 0,
      labelId: null
    };
    const sStats = sentMap[userIdStr] || { totalSent: 0 };

    const labelData = rStats.labelId
      ? labelMap[rStats.labelId.toString()] || null
      : null;

    return {
      _id: user._id,
      email: user.email,
      label: labelData,
      emailSent: sStats.totalSent || 0,
      allReplies: rStats.allReplies || 0,
      humanReplies: rStats.humanReplies || 0,
      interestedReplies: rStats.interestedReplies || 0,
      allRepliesScore: calculateScore(sStats.totalSent || 0, rStats.allReplies || 0, "all"),
      humanRepliesScore: calculateScore(sStats.totalSent || 0, rStats.humanReplies || 0, "human"),
      interestedRepliesScore: calculateScore(
        sStats.totalSent || 0,
        rStats.interestedReplies || 0,
        "interested"
      )
    };
  });

  return {
    users: usersWithStats,
    pagination: {
      total: totalUsers,
      page: pageNum,
      limit: limitNum,
      totalPages: Math.ceil(totalUsers / limitNum),
      hasMore,
      nextCursor
    }
  };
};
