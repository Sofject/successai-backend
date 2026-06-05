import User from "../../../user/models/user.model.js";
import UserTypes from "../../../admin/enum/userType.enum.js";
import * as billingService from "../../../billing/billing.service.js";
import CustomPlan from "../../../whitelabel/custom-plans/model.js";
import WorkspacePlan from "../../../billing/models/workspace-plan.model.js"
import WorkSpace from "../../../workSpaces/models/workSpace.model.js";
import Stripe from "stripe";
import moment from "moment";
import DefaultUsage from "../../../billing/enum/default-usage.js";
import rollbar from "../../../common/utils/rollbar.js";
import { TeamMember } from "../../team-management/model.js";
import { findUserPlanUsage } from "../../../billing/billing.service.js";
import HttpErrors from "http-errors";
import mongoose from 'mongoose';
import * as userService from "../../../user/user.service.js"
import { creditTypeToLabel } from "../../custom-plans/service.js";

const stripe = new Stripe(process.env.STRIPE_SECRET_KEY);

export const fieldsToCheck = {
  planUsages: [
    'activeLeads',
    'monthlyEmails',
    'aiWriterCredits',
    'leadsCredits',
    'linkedinCredits',
    'dailyLeadLimit',
    'emailAccountsLimit',
    'bounceCredit',
    'dealPipeline',
    'dataEnrichmentCredits',
    'buyerIntendDataTopiscs',
    'savedContacts'
  ]
};

const DEFAULT_PLAN_VALUES = {
  activeLeads: 1000,
  monthlyEmails: 300,
  aiWriterCredits: 300,
  linkedinCredits: 0,
  leadsCredits: 50,
  dailyLeadLimit: 100000,
  emailAccountsLimit: 2,
  bounceCredit: 10,
  savedContacts: 20000,
  dealPipeline: 1,
  dataEnrichmentCredits: 100,
};

export async function removeAssignedPlan(userId) {
  try {
    // Fetch user with required fields
    const user = await User.findById(userId).select("currentWorkspace partnerAccountId").lean();
    if (!user) {
      return {
        success: false,
        message: "User not found",
        status: 404,
      };
    }

    // Fetch sub-user workspace plan
    const subUserWorkSpace = await WorkspacePlan.findOne({
      user: user._id,
      workspace: user.currentWorkspace,
    });

    if (!subUserWorkSpace) {
      return {
        success: false,
        message: "Workspace plan not found",
        status: 404,
      };
    }

    // Handle partner credit restoration if partner exists
    if (user.partnerAccountId) {
      await restorePartnerCredits(user.partnerAccountId, subUserWorkSpace);
    }

    // Reset sub-user plan to default values
    Object.assign(subUserWorkSpace.planUsage, DEFAULT_PLAN_VALUES);
    subUserWorkSpace.customPlanId = null;
    await subUserWorkSpace.save();

    return {
      success: true,
      message: "Plan removed successfully",
      status: 200,
    };
  } catch (error) {
    throw error;
  }
}

async function restorePartnerCredits(partnerAccountId, subUserWorkSpace) {
  const partner = await User.findById(partnerAccountId).select("currentWorkspace").lean();

  if (!partner) return;

  const partnerWorkspacePlan = await WorkspacePlan.findOne({
    user: partner._id,
    workspace: partner.currentWorkspace,
  });

  if (!partnerWorkspacePlan) return;

  // Add credits back to partner's plan
  const creditFields = Object.keys(DEFAULT_PLAN_VALUES);
  creditFields.forEach((field) => {
    partnerWorkspacePlan.planUsage[field] += subUserWorkSpace.planUsage[field];
  });

  await partnerWorkspacePlan.save();
}

export async function getAllUsers(filters, partnerId, reqUser) {
  try {
    const {
      search,
      sortBy = "createdAt",
      limit = 15,
      page = 1,
      order = "asc",
      userType = UserTypes.Active,
      start,
      end,
    } = filters;

    const startDate = start ? new Date(parseInt(start)) : null;
    const endDate = end ? new Date(parseInt(end)) : null;

    if (startDate && endDate) {
      startDate.setHours(0, 0, 0, 0);
      endDate.setHours(23, 59, 59, 999);
    }

    // 🔍 Build search conditions only if search is provided
    const searchConditions = search
      ? {
          $or: [
            { email: new RegExp(search, "i") },
            { "name.first": new RegExp(search, "i") },
            { "name.last": new RegExp(search, "i") },
            { warmupTag: new RegExp(search, "i") },
          ],
        }
      : {};

    const isTeamMemberConditions = {
      $or: [{ isTeamMember: { $exists: false } }, { isTeamMember: false }],
    };

    const baseQuery = {
      partnerAccountId: partnerId,
      isPartner: false,
      $and: [isTeamMemberConditions],
    };

    if (Object.keys(searchConditions).length > 0) {
      baseQuery.$and.push(searchConditions);
    }

    if (startDate && endDate) {
      baseQuery.createdAt = { $gte: startDate, $lte: endDate };
    }

    // 🔁 Handle sub-user restriction if current user is a team member
    if (reqUser?.isTeamMember) {
      const subUserIds = reqUser?.teamMemberDetails?.permissions?.assignedSubUsers || [];
      if (subUserIds.length > 0) {
        baseQuery._id = { $in: subUserIds };
      }
    }

    // ⚙️ Handle userType filter
    let query = { ...baseQuery };
    
    switch (userType) {
      case "Active":
        query.isDeleted = false;
        break;
      case "Not Active":
        query.isDeleted = true;
        break;
      case "All":
        // For "All", don't add isDeleted filter - will fetch both
        break;
      default:
        query.isDeleted = false;
        break;
    }

    let totalDocs = 0;
    let combinedDocs = [];
    const skip = (page - 1) * limit;

    // ⚡ Handle different userType cases
    if (userType === "All") {
      // Use aggregation pipeline to get both deleted and active users with proper pagination
      const pipeline = [
        { $match: baseQuery },
        {
          $facet: {
            // Count pipeline
            metadata: [{ $count: "total" }],
          
            // Data pipeline
            data: [
              {
                $sort: {
                  [sortBy]: order === "asc" ? 1 : -1
                }
              },
              { $skip: skip },
              { $limit: parseInt(limit) },
              // 🔗 Lookup workspace to get timezone
              {
                $lookup: {
                  from: "work_space",
                  let: { workspaceId: { $toObjectId: "$currentWorkspace" } },
                  pipeline: [
                    {
                      $match: {
                        $expr: { $eq: ["$_id", "$$workspaceId"] }
                      }
                    },
                    {
                      $project: {
                        timezone: 1,
                        _id: 0
                      }
                    }
                  ],
                  as: "workspaceData"
                }
              },
              {
                $project: {
                  name: 1,
                  email: 1,
                  warmupTag: 1,
                  createdAt: 1,
                  lastLogin: 1,
                  isDeleted: 1,
                  currentWorkspace: 1,
                  // Extract timezone from the workspace lookup
                  timezone: {
                    $ifNull: [
                      { $arrayElemAt: ["$workspaceData.timezone", 0] },
                      null
                    ]
                  }
                }
              }
            ]
          }
        }
      ];

      const result = await User.aggregate(pipeline);

      totalDocs = result[0]?.metadata[0]?.total || 0;
      combinedDocs = result[0]?.data || [];
    } else {
      // Active or Not Active - use population for better performance
      totalDocs = await User.countDocuments(query);

      // Convert currentWorkspace string to ObjectId for population
      const users = await User.find(query)
        .sort({ [sortBy]: order === "asc" ? 1 : -1 })
        .skip(skip)
        .limit(parseInt(limit))
        .select("name email warmupTag createdAt lastLogin isDeleted currentWorkspace")
        .lean();

      // 🔗 Populate workspace timezone manually using aggregation
      // This approach handles the string-to-ObjectId conversion
      if (users.length > 0) {
        const workspaceIds = users
          .filter(user => user.currentWorkspace)
          .map(user => {
            try {
              return new mongoose.Types.ObjectId(user.currentWorkspace);
            } catch (err) {
              return null;
            }
          })
          .filter(id => id !== null);

        const workspaces = await WorkSpace.find(
          { _id: { $in: workspaceIds } },
          { _id: 1, timezone: 1 }
        ).lean();

        // Create a map for quick lookup
        const workspaceMap = new Map(
          workspaces.map(ws => [ws._id.toString(), ws.timezone])
        );

        // Attach timezone to each user
        combinedDocs = users.map(user => ({
          ...user,
          timezone: user.currentWorkspace
            ? workspaceMap.get(user.currentWorkspace) || null
            : null
        }));
      } else {
        combinedDocs = users;
      }
    }

    // 🧩 Optional: process user details
    const processedUsers = await processUserDetails(combinedDocs);

    // 📊 Pagination
    const totalPages = Math.ceil(totalDocs / limit);
    const deletedUsersCount = await User.countDocuments({
      partnerAccountId: partnerId,
      isPartner: false,
      isDeleted: true,
    });

    const activeUsersCount = await User.countDocuments({
      partnerAccountId: partnerId,
      isPartner: false,
      isDeleted: false,
    });

    // ✅ Final Response
    return {
      docs: processedUsers,
      hasNextPage: Number(page) < totalPages,
      hasPrevPage: Number(page) > 1,
      limit: Number(limit),
      nextPage: Number(page) < totalPages ? Number(page) + 1 : null,
      page: Number(page),
      pagingCounter: (Number(page) - 1) * limit + 1,
      prevPage: Number(page) > 1 ? Number(page) - 1 : null,
      totalDocs,
      totalPages,
      statistics: {
        deletedUsers: deletedUsersCount,
        activeUsers: activeUsersCount,
      },
    };
  } catch (error) {
    throw error;
  }
}

async function processUserDetails(users) {
  try {
    const userPromises = users.map(async (user) => {
      try {
        const plan = await billingService.getUserPlan({ user: user._id });

        const workspaces = await WorkSpace.find({
          $or: [
            { createdBy: user._id },
            { "members.email": user.email }
          ]
        }, { _id: 1, name: 1 }).lean();
        return { 
          ...user, 
          plan,
          workspaces: workspaces.map(ws => ({
            id: ws._id,
            name: ws.name
          }))
        };
      } catch (error) {
        throw error;
      }
    });

    const results = await Promise.allSettled(userPromises);

    // Filter and process only the fulfilled results
    const updatedUsers = results.map((result) => {
      if (result.status === "fulfilled") {
        return result.value;
      } else {
        return null;
      }
    }).filter(Boolean);

    return updatedUsers;
  } catch (error) {
    throw error;
  }
}

export async function assignPlan(partnerId, userId, planId) {
  try {
    let usersWorkspace;
    let partnerWorkspaceUsage;
    let isSmallerPlan = false;

    const partnerUser = await User.findById(partnerId).lean();
    if (!partnerUser) {
      return { success: false, message: "Partner Not Found.", status: 404 };
    }

    // Fetch plan and user data concurrently
    const [planDetailsResult, userResult, workspaceUsageResult] = await Promise.allSettled([
      CustomPlan.findById(planId),
      User.findById(userId),
      WorkspacePlan.findOne({ workspace: partnerUser.currentWorkspace })
    ]);

    const planDetails = planDetailsResult.status === 'fulfilled' ? planDetailsResult.value : null;
    const user = userResult.status === 'fulfilled' ? userResult.value : null;
    partnerWorkspaceUsage = workspaceUsageResult.status === 'fulfilled' ? workspaceUsageResult.value : null;

    // Validate existence of user, plan, and workspace usage
    if (!user) {
      return { success: false, message: "User Not Found.", status: 404 };
    }
    if (!planDetails) {
      return { success: false, message: "Plan Not Found.", status: 404 };
    }
    if (!partnerWorkspaceUsage) {
      // create plan for partner
      const createdPartnerPlan = await upsertWorkspacePlan(partnerUser, partnerUser.currentWorkspace);
      partnerWorkspaceUsage = createdPartnerPlan;
    }

    usersWorkspace = await WorkspacePlan.findOne({ workspace: user.currentWorkspace });
    if (!usersWorkspace) {
      // create plan for partner's user
      usersWorkspace = await upsertWorkspacePlan(user, user.currentWorkspace);
    }

    if (usersWorkspace.customPlanId) {
      const currentPlan = await CustomPlan.findById(usersWorkspace.customPlanId).lean();
      isSmallerPlan = checkToAssignBiggerPlanThenCurrentPlan(currentPlan, planDetails);

      if (isSmallerPlan) {
        // Handle downgrade scenario
        downgradePlanDetails(currentPlan, planDetails, usersWorkspace, partnerWorkspaceUsage);
      }
      else {
        upgradePlanDetails(currentPlan, planDetails, usersWorkspace, partnerWorkspaceUsage);
      }
    }

    const insufficientCredits = checkAvailableCredits(partnerWorkspaceUsage, planDetails, isSmallerPlan);
    if (insufficientCredits) {
      return {
        success: false,
        message: 'Insufficient credits. Assign this plan to the user.',
        status: 400,
      };
    }


    // Prepare updated data for workspace plan
    const workspacePlanUpdatedData = {
      planUsage: Object.fromEntries(
        fieldsToCheck.planUsages.map((field) => [field, !usersWorkspace.customPlanId ? planDetails[field] : usersWorkspace.planUsage[field]])
      ),
      customPlanId: planDetails._id,
    };

    // Calculate remaining credits
    const updatedCredits = {
      planUsage: Object.fromEntries(
        fieldsToCheck.planUsages.map((field) => [
          field,
          field !== 'buyerIntendDataTopiscs' ? (isSmallerPlan ? Math.max(partnerWorkspaceUsage.planUsage[field], 0) : !usersWorkspace.customPlanId ? (partnerWorkspaceUsage.planUsage[field] - planDetails[field]) : Math.max(partnerWorkspaceUsage.planUsage[field] + usersWorkspace.planUsage[field] - planDetails[field], 0)) : Math.max(partnerWorkspaceUsage.planUsage[field], 0)
        ])
      ),
    };

    // Update workspace plan and subtract credits from sub-user's workspace
    await WorkspacePlan.updateOne(
      { workspace: user.currentWorkspace },
      { $set: workspacePlanUpdatedData },
    );

    // Update partner's workspace plan with the remaining credits
    await WorkspacePlan.updateOne(
      { workspace: partnerUser.currentWorkspace },
      { $set: updatedCredits },
    );

    return { success: true, message: "Plan assigned successfully", status: 200 };
  } catch (error) {
    return { success: false, message: error.message, status: 500 };
  }
}

export const checkAvailableCredits = (availableCredits, requiredCredits, isSmallerPlan) => {
  const hasInsufficientCredits = fieldsToCheck.planUsages.some((field) => {
    if (availableCredits.planUsage[field] === 0) {
      return true;
    }
    if (isSmallerPlan && availableCredits.planUsage[field] <= 0) {
      return true;
    } else {
      return availableCredits.planUsage[field] < requiredCredits[field];
    }
  });

  return hasInsufficientCredits;
}

export const checkToAssignBiggerPlanThenCurrentPlan = (currentPlan, newPlan) => {
  const hasSmallerPlanCreditsthenCurrentPlan = fieldsToCheck.planUsages.some(
    (field) => currentPlan[field] > newPlan[field]
  );

  return hasSmallerPlanCreditsthenCurrentPlan;
}

export const downgradePlanDetails = (currentPlan, newPlan, usersWorkspace, partnerWorkspaceUsage = null) => {
  for (const field of fieldsToCheck.planUsages) {
    const currentCredit = currentPlan[field] || 0;
    const newCredit = newPlan[field] || 0;
    const usedCredit = currentCredit - (usersWorkspace.planUsage[field] || 0);
    const creditDiff = newCredit - currentCredit;

    if (field == 'buyerIntendDataTopiscs') {
      usersWorkspace.planUsage[field] = newCredit;
    } else if (creditDiff < 0) {
      const absDiff = Math.abs(creditDiff);
      if (usedCredit >= absDiff) {
        // Scenario 1: Reduce user credit and return difference to partner
        usersWorkspace.planUsage[field] -= absDiff;
        if (partnerWorkspaceUsage?.planUsage) {
          partnerWorkspaceUsage.planUsage[field] += absDiff;
        }
      } else {
        const remaining = absDiff - usedCredit;
        usersWorkspace.planUsage[field] = Math.max(usersWorkspace.planUsage[field] - absDiff, 0);
        if (partnerWorkspaceUsage?.planUsage) {
          partnerWorkspaceUsage.planUsage[field] += remaining;
        }
      }
    }
  }

  return currentPlan;
};


export async function upsertWorkspacePlan(user, workspace) {
  try {
    let partnerPlan = null;

    if (user?.partnerAccountId) {
      const partnerExists = await User.findById(user?._id).select("currentWorkspace").lean();
      partnerPlan = await WorkspacePlan.findOne({ workspace: partnerExists.currentWorkspace }).lean();
    }

    const freeTrialExpiresAt = partnerPlan ? partnerPlan?.freeTrialExpiresAt : moment(user.createdAt).add(7, "days");

    // Define default plan usage
    const planUsage = {
      activeLeads: DefaultUsage.activeLeads || 0,
      monthlyEmails: DefaultUsage.monthlyEmails || 0,
      aiWriterCredits: DefaultUsage.aiWriterCredits || 0,
      linkedinCredits: DefaultUsage.linkedinCredits || 10,
      leadsCredits: DefaultUsage.leadsCredits || 0,
      dailyLeadLimit: DefaultUsage.dailyLeadLimit || 0,
      emailAccountsLimit: DefaultUsage.emailAccountsLimit || 10,
      bounceCredit: DefaultUsage.bounceCredit || 0,
      savedContacts: DefaultUsage.savedContacts || 0,
      dealPipeline: DefaultUsage.dealPipeline || 0,
      dataEnrichmentCredits: DefaultUsage.dataEnrichmentCredits || 0,
      buyerIntendDataTopiscs: DefaultUsage.buyerIntendDataTopiscs || 0,
      buyerIntendData: false,
      advancedFilters: false,
      abTesting: false,
      aiFilters: false,
      mailboxConnection: false,
      customDomainTracking: false,
      globalBlocklist: false,
      emailWarmup: false,
      multiChannelLinkedinOutreach: false,
      unibox: false,
      aiAutoReplies: false,
      zapierIntegration: false,
      hubspotIntegration: false,
      salesforceIntegration: false,
      pipedriveIntegration: false,
      webhookIntegration: false,
      advancedApis: false,
    };

    // Upsert the workspace plan
    const userPlan = await WorkspacePlan.findOneAndUpdate(
      { workspace: workspace }, // Filter condition
      {
        $set: {
          user,
          freeTrialExpiresAt,
          planUsage,
        },
      },
      {
        new: true, // Return the updated document
        upsert: true, // Insert if not found
        setDefaultsOnInsert: true, // Apply defaults for new documents
      }
    );

    return userPlan;
  } catch (error) {
    rollbar.error("Error upserting user plan:", error);
    throw error;
  }
}

export const getSubUsers = async (partnerId) => {
  const projection = {
    _id: 1,
    currentWorkspace: 1,
    email: 1,
    isDeleted: 1
  };

  const activeSubUsers = await User.find(
    {
      partnerAccountId: partnerId,
      isDeleted: false,
    },
    projection
  ).lean();

  const inactiveSubUsers = await User.find(
    {
      partnerAccountId: partnerId,
      isDeleted: true,
    },
    projection
  ).lean();

  return [...activeSubUsers, ...inactiveSubUsers];
}

export const upgradePlanDetails = (currentPlan, newPlan, usersWorkspace, partnerWorkspaceUsage = null) => {
  for (const field of fieldsToCheck.planUsages) {
    const currentCredit = currentPlan[field] || 0;
    const newCredit = newPlan[field] || 0;
    const usedCredit = currentCredit - (usersWorkspace.planUsage[field] || 0);
    const creditDiff = newCredit - currentCredit;

    if (field == 'buyerIntendDataTopiscs') {
      usersWorkspace.planUsage[field] = newCredit;
    } else if (creditDiff > 0) {
      const absDiff = Math.abs(creditDiff);
      if (usedCredit <= absDiff) {
        usersWorkspace.planUsage[field] += absDiff;
        if (partnerWorkspaceUsage?.planUsage) {
          partnerWorkspaceUsage.planUsage[field] -= absDiff;
        }
      }
    }
  }

  return currentPlan;
};

export const getTeamMembers = async (partnerId) => {
  const teamMemberDocuments = await TeamMember.find(
    { partnerId: partnerId },
    { _id: 1, email: 1 }
  ).lean();

  if (teamMemberDocuments.length > 0) {
    const teamMemberEmails = teamMemberDocuments.map((teamMemberDetails) => teamMemberDetails.email);
    if (teamMemberEmails.length > 0) {
      const teamMembers = await User.find({ email: { $in: teamMemberEmails } }).lean();
      return teamMembers;
    }
  }
  return [];
}

export async function getUserPlanUsage(partnerId) {
  try {
    const partnerUser = await User.findById(partnerId).select("currentWorkspace").lean();
    if (!partnerUser) {
      return { success: false, message: "Partner Not Found.", status: 404 };
    }

    const planUsage = await findUserPlanUsage(partnerUser.currentWorkspace);
    return { status: 200, message: 'usage Plan Fetch Successfully.', planUsage: planUsage }
  } catch (error) {
    console.log(error)
    throw error;
  }
}

export async function usageUpdate(data, {signInUserId=null, role=null}={}) {
  try {
    const workspacePlan = await WorkspacePlan.findOne({ workspace: new mongoose.Types.ObjectId(data?.selectedWorkspace) }).lean();
    if (!workspacePlan) {
      throw new HttpErrors.NotFound('Workspace plan not found');
    }

    const user = await userService.findById(workspacePlan.user).lean();

    if (user?.partnerAccountId) {
      const partnerWorkspacePlan = await WorkspacePlan.findOne({ user: user?.partnerAccountId }).lean();
      if (partnerWorkspacePlan?.planUsage) {
        Object.entries(partnerWorkspacePlan.planUsage || {}).filter(([name]) => name !== 'buyerIntendDataTopiscs').map(([name, partnerCredit]) => {
          const newCredit = data[name] || 0;
          const oldCredit = workspacePlan?.planUsage?.[name] || 0;
          if (newCredit < 0) {
            throw new HttpErrors.BadRequest(`Negative credit for usage not allowed.`);
          }

          if (partnerCredit >= newCredit) {
            partnerWorkspacePlan.planUsage[name] = partnerCredit - (newCredit - oldCredit) || 0
          }
          else {
            throw new HttpErrors.BadRequest(`Entered credit is greater than available partner credit for - ${creditTypeToLabel[name] || ""}`);
          }
        });

        const allowedKeys = ['activeLeads', 'monthlyEmails', 'aiWriterCredits', 'linkedinCredits', 'leadsCredits', 'dailyLeadLimit', 'emailAccountsLimit', 'bounceCredit', 'savedContacts', 'dealPipeline', 'dataEnrichmentCredits', 'buyerIntendDataTopiscs', 'buyerIntendData', 'advancedApis', 'multiChannelLinkedinOutreach', 'advancedFilters', 'abTesting', 'aiFilters', 'mailboxConnection', 'customDomainTracking', 'globalBlocklist', 'emailWarmup', 'unibox', 'aiAutoReplies', 'zapierIntegration', 'hubspotIntegration', 'salesforceIntegration', 'pipedriveIntegration', 'webhookIntegration', 'enableAllIntegration'];

        const setPlanUsage = Object.fromEntries(
          Object.entries(partnerWorkspacePlan.planUsage || {}).filter(([key]) => allowedKeys.includes(key))
        );

        await WorkspacePlan.findOneAndUpdate(
          { user: user.partnerAccountId },
          { $set: { planUsage: setPlanUsage } },
          { new: true, runValidators: true }
        );
      }
    }

    const { activeLeads, monthlyEmails, aiWriterCredits, linkedinCredits, leadsCredits, dailyLeadLimit, emailAccountsLimit, bounceCredit, savedContacts, dealPipeline, dataEnrichmentCredits, buyerIntendDataTopiscs, buyerIntendData, advancedApis, multiChannelLinkedinOutreach, advancedFilters, abTesting, aiFilters, mailboxConnection, customDomainTracking, globalBlocklist, emailWarmup, unibox, aiAutoReplies, zapierIntegration, hubspotIntegration, salesforceIntegration, pipedriveIntegration, webhookIntegration, enableAllIntegration } = data;

    const updatedUsage = await WorkspacePlan.findOneAndUpdate(
        { workspace: data?.selectedWorkspace },
      {
        $set: {
          planUsage: {
            activeLeads,
            monthlyEmails,
            aiWriterCredits,
            linkedinCredits,
            leadsCredits,
            dailyLeadLimit,
            emailAccountsLimit,
            bounceCredit,
            savedContacts,
            dealPipeline,
            dataEnrichmentCredits,
            buyerIntendDataTopiscs,
            buyerIntendData,
            advancedApis,
            multiChannelLinkedinOutreach,
            advancedFilters,
            abTesting,
            aiFilters,
            mailboxConnection,
            customDomainTracking,
            globalBlocklist,
            emailWarmup,
            unibox,
            aiAutoReplies,
            zapierIntegration,
            hubspotIntegration,
            salesforceIntegration,
            pipedriveIntegration,
            webhookIntegration,
            enableAllIntegration
          }
        }
      },
      { new: true, runValidators: true } // Return the updated document
    );
    return updatedUsage;
   } catch (error) {
    throw new HttpErrors.BadRequest(error);
  }
}