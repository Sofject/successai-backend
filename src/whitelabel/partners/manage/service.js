import User from '../../../user/models/user.model.js';
import Admin from "../../../admin/model/admin.model.js";
import UserTypes from "../../../admin/enum/userType.enum.js";
import mongoose from 'mongoose';
import WorkspacePlan from '../../../billing/models/workspace-plan.model.js';
import { upsertWorkspacePlan } from '../sub-users/service.js';
import PartnerDetails from '../details/model.js';
import PartnerOldCredits from './model.js';

export async function updateUserPartnerStatus(userId, isPartnerStatus) {
  try {
    if (!userId) {
      throw new Error("User ID is required");
    }

    if (typeof isPartnerStatus !== 'boolean') {
      throw new Error("isPartnerStatus must be a boolean");
    }

    const result = await User.findByIdAndUpdate(
      userId,
      { $set: { isPartner: isPartnerStatus } },
      { new: true }
    );

    if (!result) {
      throw new Error("User not found");
    }

    return result;
  } catch (error) {
    throw error;
  }
}

export async function getPartnersList(req) {
  try {
    const {
      search = "",
      sortBy = "createdAt",
      limit = 15,
      page = 1,
      order = "desc",
      userType,
      start,
      end,
    } = req.query;

    const pageNum = Math.max(1, Number(page) || 1);
    const limitNum = Math.max(1, Number(limit) || 15);
    const skip = (pageNum - 1) * limitNum;

    const normalizedUserType = String(userType || "")
      .trim()
      .toLowerCase()
      .replace(/\s+/g, "");

    const query = {
      isPartner: true,
    };

    if (search.trim()) {
      const escapedSearch = search.replace(/[^a-zA-Z0-9]/g, "\\$&");
      const searchRegex = new RegExp(escapedSearch, "i");

      query.$or = [
        { email: searchRegex },
        { "name.first": searchRegex },
        { "name.last": searchRegex },
        { warmupTag: searchRegex },
      ];
    }

    if (start && end) {
      const startDate = new Date(Number(start));
      const endDate = new Date(Number(end));

      startDate.setHours(0, 0, 0, 0);
      endDate.setHours(23, 59, 59, 999);

      query.createdAt = {
        $gte: startDate,
        $lte: endDate,
      };
    }

    if (normalizedUserType === "active") {
      query.isDeleted = false;
    } else if (normalizedUserType === "notactive") {
      query.isDeleted = true;
    }

    const sortOption = {
      [sortBy]: order === "asc" ? 1 : -1,
    };

    const selectFields =
      "name email warmupTag createdAt lastLogout isDeleted currentWorkspace deletedBy";

    const projection = {
      name: 1,
      email: 1,
      warmupTag: 1,
      createdAt: 1,
      lastLogout: 1,
      isDeleted: 1,
      currentWorkspace: 1,
      deletedBy: 1,
    };

    const [totalDocs, users] = await Promise.all([
      User.collection.countDocuments(query),
      User.collection
        .find(query, { projection })
        .sort(sortOption)
        .skip(skip)
        .limit(limitNum)
        .toArray(),
    ]);

    const processedUsers = await processUserDetails(users);
    const totalPages = Math.ceil(totalDocs / limitNum);

    return {
      docs: processedUsers,
      totalDocs,
      limit: limitNum,
      page: pageNum,
      totalPages,
      hasPrevPage: pageNum > 1,
      hasNextPage: pageNum < totalPages,
      prevPage: pageNum > 1 ? pageNum - 1 : null,
      nextPage: pageNum < totalPages ? pageNum + 1 : null,
      pagingCounter: skip + 1,
    };
  } catch (error) {
    throw error;
  }
}

async function processUserDetails(users) {
  try {
    const workspaceIds = users
      .map((user) => user.currentWorkspace)
      .filter(Boolean);

    const deletedByAdminIds = users
      .filter(
        (user) =>
          user.isDeleted &&
          user.deletedBy?.userId &&
          (user.deletedBy.role === 'admin' || user.deletedBy.role === 'partner user is no more partner')
      )
      .map((user) => user.deletedBy.userId);

    const deletedByUserIds = users
      .filter(
        (user) =>
          user.isDeleted &&
          user.deletedBy?.userId &&
          user.deletedBy.role !== 'admin' &&
          user.deletedBy.role !== 'partner user is no more partner' &&
          user.deletedBy.role !== 'cronjob'
      )
      .map((user) => user.deletedBy.userId);

    const [plans, adminUsers, partnerOrTeamMembers] = await Promise.all([
      WorkspacePlan.find(
        { workspace: { $in: workspaceIds } },
        { workspace: 1, freeTrialExpiresAt: 1, partnerPlanId: 1 }
      ).lean(),
      deletedByAdminIds.length
        ? Admin.find({ _id: { $in: deletedByAdminIds } }).select('name email').lean()
        : [],
      deletedByUserIds.length
        ? User.find({ _id: { $in: deletedByUserIds } }).select('name email').lean()
        : [],
    ]);

    const planMap = new Map(
      plans.map((plan) => [
        String(plan.workspace),
        {
          freeTrialExpiresAt: plan.freeTrialExpiresAt ?? null,
          partnerPlanId: plan.partnerPlanId ?? null,
        },
      ])
    );

    const adminMap = new Map(
      adminUsers.map((admin) => [String(admin._id), admin])
    );

    const userMap = new Map(
      partnerOrTeamMembers.map((member) => [String(member._id), member])
    );

    return users.map((user) => {
      let deletedBy = user.deletedBy;

      if (user.isDeleted && user.deletedBy?.role) {
        if (user.deletedBy.role === 'cronjob') {
          deletedBy = {
            ...user.deletedBy,
            role: 'cronjob',
            name: '',
            email: '',
          };
        } else if (user.deletedBy.userId) {
          const relatedUser =
            user.deletedBy.role === 'admin' || user.deletedBy.role === 'partner user is no more partner'
              ? adminMap.get(String(user.deletedBy.userId))
              : userMap.get(String(user.deletedBy.userId));

          deletedBy = {
            ...user.deletedBy,
            name: relatedUser?.name ?? '',
            email: relatedUser?.email ?? '',
          };
        }
      }

      return {
        ...user,
        deletedBy,
        plan: planMap.get(String(user.currentWorkspace)) ?? null,
      };
    });
  } catch (error) {
    throw error;
  }
}

export async function configurePartnerAccount(data, adminId) {
  try {
    const { userId, partnerStatus, freeTrialExpiresAt } = data;

    const userWorkspace = await User.findOne({ _id: userId }).select('currentWorkspace').lean();
    
    if (!userWorkspace) {
      return { success: false, message: "User not found", status: 404 };
    }

    // Check same currentWorkspace is available in another user for given condition
    const countWorkspace = await User.countDocuments({
      $and: [
        { _id: { $ne: userId } },
        { currentWorkspace: userWorkspace?.currentWorkspace },
        {
          $or: [
            { isPartner: true },
            { partnerAccountId: { $ne: null } }
          ]
        }
      ]
    });

    if (countWorkspace > 0) {
      return {
        success: false,
        message: "Another user is already linked to this workspace as a partner. You cannot assign it again as a partner.",
        status: 400
      };
    }

    const updatedUser = await User.findByIdAndUpdate(
      userId,
      { $set: { isPartner: partnerStatus } },
      { new: true }
    );

    if (partnerStatus) {
      const existingPartner = await PartnerDetails.findOne({ createdBy: userId }).lean();

      if (!existingPartner) {
        const defaultTheme = {
          createdBy: userId,
          theme: {
            companyName: 'Success.ai',
            supportEmail: 'support@success.ai',
            companyAddress: 'DEMO ADDRESS 47 W 13th St, New York, NY 10011, USA',
            companyWebsite: 'www.success.ai',
            scriptContent: '',
            colors: {
              light: '#EBEFFF',
              main: '#216fed',
              dark: '#004EEB',
              contrastText: '#FFFFFF',
              primaryText: '#28287B'
            },
            logo: null,
            favicon: null
          },
          customDomain: {
            name: process.env.NODE_ENV === 'development' ? 'staging.success.ai' : 'app.success.ai'
          },
          seo: {
            title: 'Success ai',
            description: 'Find and win your ideal customers with Success.ai.'
          },
          configs: {
            calendlyURL: 'https://calendly.com/d/cmh7-chj-pcz/success-ai-demo-session'
          },
        };

        await PartnerDetails.create(defaultTheme);
        await WorkspacePlan.findOneAndUpdate(
          { workspace: new mongoose.Types.ObjectId(updatedUser.currentWorkspace) },
          {
            $set: { freeTrialExpiresAt: new Date(freeTrialExpiresAt) }
          },
          { new: true, runValidators: true }
        );
      } else {
        const partnerOldCredits = await PartnerOldCredits.findOne({ partnerId: userId }).lean();
        const updatedUsage = await WorkspacePlan.findOneAndUpdate(
          { workspace: new mongoose.Types.ObjectId(updatedUser.currentWorkspace) },
          [
            {
              $set: {
                planUsage: {
                  $mergeObjects: [
                    "$planUsage",
                    {
                      activeLeads: partnerOldCredits?.activeLeads || 1000,
                      monthlyEmails: partnerOldCredits?.monthlyEmails || 300,
                      aiWriterCredits: partnerOldCredits?.aiWriterCredits || 300,
                      linkedinCredits: partnerOldCredits?.linkedinCredits || 0,
                      leadsCredits: partnerOldCredits?.leadsCredits || 50,
                      dailyLeadLimit: partnerOldCredits?.dailyLeadLimit || 100000,
                      emailAccountsLimit: partnerOldCredits?.emailAccountsLimit || 2,
                      bounceCredit: partnerOldCredits?.bounceCredit || 10,
                      savedContacts: partnerOldCredits?.savedContacts || 20000,
                      dealPipeline: partnerOldCredits?.dealPipeline || 1,
                      dataEnrichmentCredits: partnerOldCredits?.dataEnrichmentCredits || 100,
                      buyerIntendDataTopiscs: partnerOldCredits?.buyerIntendData ? 12 : 0,
                    }
                  ]
                },
                // root-level field updated separately
                freeTrialExpiresAt: new Date(freeTrialExpiresAt)
              }
            }
          ],
          { new: true }
        );

        if (!updatedUsage) {
          await User.findByIdAndUpdate(
            userId,
            { $set: { isPartner: !partnerStatus } }
          );
          return { success: false, message: "Workspace not found", status: 404 };
        } else {
          await PartnerOldCredits.findByIdAndDelete(partnerOldCredits._id);
        }
      }

      if (updatedUser.isDeleted) {
        await Promise.all([
          await User.updateMany(
            { partnerAccountId: userId },
            {
              $set: {
                isDeleted: true,
                deletedAt: new Date(),
                deletedBy: {
                  userId: adminId,
                  role: "admin"
                }
              }
            }
          ),
        ]);
      } else {
        await Promise.all([
          User.updateMany(
            { partnerAccountId: userId },
            {
              $set: {
                isDeleted: false,
                deletedAt: null,
                deletedBy: ""
              }
            }
          )
        ]);
      }
    } else {
      const workspaceId = new mongoose.Types.ObjectId(updatedUser.currentWorkspace);

      // Run independent operations in parallel
      const [_, WorkspacePlanUsage] = await Promise.all([
        await User.updateMany(
          { partnerAccountId: userId },
          {
            $set: {
              isDeleted: true,
              deletedAt: new Date(),
              deletedBy: {
                userId: adminId,
                role: "partner user is no more partner"
              }
            }
          }
        ),
        WorkspacePlan.findOne({ workspace: workspaceId }, { planUsage: 1 }).lean()
      ]);

      if (!WorkspacePlanUsage?.planUsage) {
        throw new Error("Workspace plan usage not found");
      }

      const { planUsage } = WorkspacePlanUsage;

      // Save old credits
      await PartnerOldCredits.create({
        partnerId: userId,
        ...planUsage
      });

      // Update plan usage defaults
      await WorkspacePlan.findOneAndUpdate(
        { workspace: workspaceId },
        {
          $set: {
            planUsage: {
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
              buyerIntendDataTopiscs: 12
            },
          },
        },
        { new: true, runValidators: true }
      );
    }

    return {
      success: true,
      message: `Partner account ${partnerStatus ? 'configured' : 'disabled'} successfully`,
      status: 200,
    };
  } catch (error) {
    throw error;
  }
}

export async function updateUserDetails() {
  try {
    await User.updateMany(
      { partnerAccountId: { $exists: false } },
      { $set: { partnerAccountId: null } }
    );
  } catch (error) {
    throw error;
  }
}

export const getPartnerById = async (id) => {
  try {
    let partner = await User.findOne({ _id: id, isPartner: true }).select('email').lean()
    return partner?.email || null
  } catch (error) {
    throw error;
  }
}

export const getCurrentWorkspaceByUserId = async (id) => {
  try {
    let partner = await User.findOne({ _id: id }).select('currentWorkspace').lean();
    return partner?.currentWorkspace || null
  } catch (error) {
    throw error;
  }
}

export const enablePartnerWithSubUsers = async (id) => {
  try {
    // Check if the partner exists and was disabled by cronjob
    const partner = await User.findOne(
      { _id: id, isPartner: true, isDeleted: true, "deletedBy.role": "cronjob" },
      { _id: 1 }
    ).lean();

    if (!partner) {
      return { success: false, message: "Partner is not disabled by cronjob, cannot enable." };
    }

    // Fetch partner + sub-users (only those disabled by cronjob)
    const usersToRestore = await User.find(
      {
        $or: [
          { _id: id },
          { partnerAccountId: id }
        ],
        isDeleted: true,
        "deletedBy.role": "cronjob"
      },
      { _id: 1 }
    ).lean();

    if (!usersToRestore.length) {
      return { success: false, message: "No sub-users disabled by cronjob found." };
    }

    const ids = usersToRestore.map(user => user._id);

    // Restore and unset deletedBy in bulk
    await Promise.all([
      User.restore({ _id: { $in: ids } }),
      User.updateMany(
        { _id: { $in: ids } },
        { $unset: { deletedBy: "" } }
      )
    ]);

    return { success: true, message: "Partner and sub-users enabled successfully" };
  } catch (error) {
    throw error;
  }
}
