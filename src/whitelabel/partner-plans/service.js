import PartnerPlans from "./model.js";
import mongoose from "mongoose";
import WorkspacePlan from "../../billing/models/workspace-plan.model.js";
import User from "../../user/models/user.model.js";
import { fieldsToCheck } from "../../whitelabel/partners/sub-users/service.js";
import { upsertWorkspacePlan } from "../../whitelabel/partners/sub-users/service.js";
import rollbar from '../../common/utils/rollbar.js';
import moment from "moment";
import WorkSpace from "../../workSpaces/models/workSpace.model.js";

const ALLOWED_PLAN_SORT_FIELDS = ['planName', 'createdAt', 'updatedAt', 'yearlyPrice'];
const PARTNER_PLAN_LIST_FIELDS = [
  '_id',
  'createdBy',
  'planName',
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
  'savedContacts',
  'yearlyPrice',
  'createdAt',
  'updatedAt',
].join(' ');
const DEFAULT_PARTNER_PLAN_LIMIT = 100;
const MAX_PARTNER_PLAN_LIMIT = 500;

function escapeRegex(value = '') {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function getPlansFilter(query = {}) {
  const normalizedPlanName = typeof query?.planName === 'string' ? query.planName.trim() : '';
  const normalizedSearch = typeof query?.search === 'string' ? query.search.trim() : '';
  const planNameFilter = normalizedPlanName || normalizedSearch;

  if (!planNameFilter) {
    return {};
  }

  return {
    planName: new RegExp(escapeRegex(planNameFilter), 'i')
  };
}

function getPlansSortOptions(query = {}) {
  const normalizedSortBy = ALLOWED_PLAN_SORT_FIELDS.includes(query?.sortBy)
    ? query.sortBy
    : 'createdAt';
  const normalizedSortOrder = String(query?.sortOrder).toLowerCase() === 'asc' ? 1 : -1;

  return { [normalizedSortBy]: normalizedSortOrder };
}

function getPlansLimit(query = {}) {
  const parsedLimit = Number(query?.limit);

  if (!Number.isFinite(parsedLimit) || parsedLimit <= 0) {
    return DEFAULT_PARTNER_PLAN_LIMIT;
  }

  return Math.min(parsedLimit, MAX_PARTNER_PLAN_LIMIT);
}

export async function getPlans(query = {}) {
  try {
    return await PartnerPlans.find(getPlansFilter(query))
      .select(PARTNER_PLAN_LIST_FIELDS)
      .sort(getPlansSortOptions(query))
      .limit(getPlansLimit(query))
      .lean();
  } catch (error) {
    throw error;
  }
}

export async function getPlanById(planId) {
  try {
    return await PartnerPlans.findById(planId).lean();
  } catch (error) {
    throw error;
  }
}

export async function getAssignedPlanByPartnerId(partnerId) {
  try {
    const data = await WorkspacePlan.findOne({ user: new mongoose.Types.ObjectId(partnerId) })
      .select('partnerPlanId')
      .lean();
    if (!data?.partnerPlanId) {
      return { success: false, message: "No plan assigned to this partner.", status: 404 };
    }
    const planDetails = await PartnerPlans.findById(data.partnerPlanId, { planName: 1 }).lean();
    if (!planDetails) {
      return { success: false, message: "Plan details not found for the assigned plan.", status: 404 };
    }
    return planDetails;
  } catch (error) {
    throw error;
  }
}

export async function createPlan(planDetails) {
  try {
    const isDuplicatePlan = await findDuplicatePlan(planDetails.planName, planDetails.createdBy)
    if (isDuplicatePlan) {
      return {
        success: false,
        message: `The Plan name "${planDetails.planName}" is already taken!`,
        status: 400,
      };
    }

    const whitelabelPlan = await PartnerPlans.create(planDetails);
    return {
      success: true,
      message: 'Plan Created Successfully.',
      status: 201,
      data: whitelabelPlan
    };
  } catch (error) {
    throw { status: error.status || 500, message: 'Failed to create custom plan', details: error.message };
  }
}

export async function updatePlan(planId, updateData, userId) {
  try {
    // Parallel execution of independent checks
    const [isExist, isDuplicatePlan] = await Promise.all([
      PartnerPlans.findById(planId).lean(),
      findDuplicatePlan(updateData.planName, userId, planId)
    ]);

    if (!isExist) {
      return {
        success: false,
        message: 'The selected plan not found',
        status: 404
      };
    }

    if (isDuplicatePlan) {
      return {
        success: false,
        message: `The Plan name "${updateData.planName}" is already taken!`,
        status: 409
      };
    }

    // Update the plan
    const updatedPlan = await PartnerPlans.findByIdAndUpdate(
      planId,
      updateData,
      {
        new: true,
        runValidators: true,
        lean: true
      }
    );

    if (!updatedPlan) {
      return {
        success: false,
        message: 'Failed to update plan',
        status: 500
      };
    }

    // Fetch all workspace plans in one query
    const workspacePlans = await WorkspacePlan.find({
      partnerPlanId: planId
    }).lean();

    // Batch update workspace plans
    if (workspacePlans.length > 0) {

      const bulkOps = workspacePlans.map(workspace => {
        const updatedPlanUsage = calculateUpdatedPlanUsage(
          isExist,
          updatedPlan,
          workspace.planUsage
        );

        return {
          updateOne: {
            filter: { _id: workspace._id },
            update: {
              $set: {
                planUsage: updatedPlanUsage,
                partnerPlanId: planId
              }
            }
          }
        };
      });

      // Execute all updates in a single batch operation
      await WorkspacePlan.bulkWrite(bulkOps);
    }

    return {
      success: true,
      message: 'Plan Updated Successfully.',
      status: 200,
    };

  } catch (error) {
    throw {
      status: error.status || 500,
      message: 'Failed to update whitelabel partner plan',
      details: error.message
    };
  }
}

/**
 * Calculate updated plan usage based on old and new plan values
 */
function calculateUpdatedPlanUsage(oldPlan, newPlan, currentUsage) {
  const updatedUsage = {};

  for (const field of fieldsToCheck.planUsages) {
    const oldCredit = oldPlan[field] || 0;
    const newCredit = newPlan[field] || 0;
    const usedCredit = oldCredit - (currentUsage[field] || 0);

    if (field === 'buyerIntendDataTopiscs') {
      updatedUsage[field] = newCredit;
    } else if (usedCredit > 0) {
      updatedUsage[field] = Math.max(newCredit - usedCredit, 0);
    } else {
      updatedUsage[field] = newCredit;
    }
  }

  return updatedUsage;
}

export async function deletePlan(planId) {
  try {
    const isPlanAssignToAnyOne = await WorkspacePlan.findOne({ partnerPlanId: planId });
    if (isPlanAssignToAnyOne) {
      return {
        success: false,
        message: 'Plan is assigned to a partner. Deletion is not allowed.',
        status: 400,
      };
    }
    await PartnerPlans.findByIdAndDelete(
      new mongoose.Types.ObjectId(planId)
    );

    return {
      success: true,
      message: "Plan Deleted Successfully.",
      status: 204,
    };
  } catch (error) {
    throw { status: error.status || 500, message: 'Failed to Delete plan', details: error.message };
  }
}

export async function assignPlantoPartner(partnerId, planId) {
  try {
    let partnerWorkspace;
    let isSmallerPlan = false;

    // Fetch plan and user data concurrently
    const [planDetailsResult, partnerResult] = await Promise.allSettled([
      PartnerPlans.findById(planId)
        .select(PARTNER_PLAN_LIST_FIELDS)
        .lean(),
      User.findById(partnerId)
        .select('_id currentWorkspace createdAt partnerAccountId')
        .lean()
    ]);

    const planDetails = planDetailsResult.status === 'fulfilled' ? planDetailsResult.value : null;
    const partner = partnerResult.status === 'fulfilled' ? partnerResult.value : null;

    // Validate existence of user, plan, and workspace usage
    if (!partner) {
      return { success: false, message: "Partner Not Found.", status: 404 };
    }
    if (!planDetails) {
      return { success: false, message: "Plan Not Found.", status: 404 };
    }

    partnerWorkspace = await WorkspacePlan.findOne({ workspace: partner.currentWorkspace }).lean();
    if (!partnerWorkspace) {
      // create new WorkspacePlan entry at database for partner's user
      partnerWorkspace = await upsertWorkspacePlan(partner, partner.currentWorkspace);
    }

    // Prepare updated data for workspace plan
    const updatedCredits = {
      planUsage: Object.fromEntries(
        fieldsToCheck.planUsages.map((field) => [field, planDetails[field]])
      )
    };

    // Update whitelabel partner plan
    await WorkspacePlan.updateOne(
      { workspace: partner.currentWorkspace },
      {
        $set: {
          planUsage: updatedCredits.planUsage,
          partnerPlanId: planId
        }
      },
    );

    return { success: true, message: "Plan assigned successfully", status: 200 };
  } catch (error) {
    return { success: false, message: error.message, status: 500 };
  }
}

export async function removePlantoPartner(partnerId) {
  try {
    const partnerUser = await User.findById(partnerId).select("currentWorkspace");
    if (!partnerUser) {
      return {
        success: false,
        message: "User not found",
        status: 404,
      };
    }

    await WorkspacePlan.findOneAndUpdate(
      { user: partnerId, workspace: partnerUser.currentWorkspace },
      {
        $set: {
          partnerPlanId: null,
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
            dataEnrichmentCredits: 100
          }
        }
      }
    )

    return {
      success: true,
      message: "Plan removed successfully",
      status: 200,
    };
  } catch (error) {
    return { success: false, message: error.message, status: 500 };
  }
}

export async function buyAddons(addOnsObject) {
  try {
    const workspaceId = addOnsObject.selectedWorkspace;
    const fixedPlanId = "price_partnersCustomBuyOns";

    if (!workspaceId || typeof workspaceId !== 'string') {
      throw new Error("Invalid workspaceId: must be a non-empty string");
    }

    const userPlan = await WorkspacePlan.findOne({ workspace: workspaceId }).lean();
    if (!userPlan) {
      throw new Error("Workspace plan not found for add-ons");
    }

    const addOnsData = Object.fromEntries(
      Object.entries(addOnsObject)
        .filter(([key, value]) => {
          if (key === "selectedWorkspace") return false;
          const numValue = Number(value);
          return !isNaN(numValue) && numValue >= 0;
        })
        .map(([key, value]) => [key, Number(value)])
    );

    if (Object.keys(addOnsData).length === 0) {
      throw new Error("No valid add-ons with quantity > 0 found.");
    }

    const addonUpdate = Object.entries(addOnsData)
      .map(([key, value]) => ({
        planId: fixedPlanId,
        name: key,
        quantity: value
      }));

    for (const addon of addonUpdate) {
      const { planId, name, quantity } = addon;

      // Build full addon object for monthly
      const addOrUpdateAddons = {
        planId,
        name,
        quantity,
        expiresAt: moment().add(1, 'month').toDate(),
        resetDate: moment().add(30, 'days').toDate(),
        planType: "month",
        lastProratedAt: new Date()
      };

      // Remove all existing matching addons to [ planId, name ]
      await WorkspacePlan.updateOne(
        { workspace: workspaceId },
        {
          $pull: {
            addons: { planId, name }
          }
        }
      );

      if (addOrUpdateAddons.quantity > 0) {
        // Try to update existing addon
        await WorkspacePlan.updateOne(
          { workspace: workspaceId },
          {
            $push: {
              addons: addOrUpdateAddons
            }
          }
        );
      }
    }

    const availableAddOns = (userPlan?.addons || [])
      .filter(item => item.planId === "price_partnersCustomBuyOns" && item.name && typeof item.quantity === "number")
      .reduce((acc, item) => {
        acc[item.name] = item.quantity;
        return acc;
      }, {});

    const adjustedQuantity = {};

    for (const [key, newQty] of Object.entries(addOnsData)) {
      const oldQty = availableAddOns[key] || 0;
      const diff = newQty - oldQty;

      if (diff !== 0) {
        adjustedQuantity[`planUsage.${key}`] = diff;
      }
    }

    if (Object.keys(adjustedQuantity).length > 0) {
      await WorkspacePlan.findOneAndUpdate(
        { workspace: workspaceId },
        { $inc: adjustedQuantity },
        { new: true }
      );
    }

    return { success: true, message: "AddOns plan assigned successfully." };
  } catch (error) {
    rollbar.error('buyAddons', error);
    return { errorMsg: `Failed to process the add-on purchase: ${error.message}` };
  }
}

export async function getPartnerAddOnsData(id) {
  try {
    const workspace = await WorkSpace.findById(id).select('_id').lean();
    const addons = await WorkspacePlan.findOne({ workspace: workspace?._id })
      .select('addons')
      .lean();
    return addons;
  } catch (error) {
    throw error;
  }
}

const findDuplicatePlan = async (planName, createdBy, planId = null) => {
  if (!planName || !createdBy) {
    throw new Error('Invalid plan details provided');
  }

  const query = {
    $expr: {
      $eq: [
        { $toLower: { $trim: { input: "$planName" } } },
        planName.trim().toLowerCase()
      ]
    },
    createdBy: createdBy
  };

  if (planId) {
    query._id = { $ne: planId };
  }

  return await PartnerPlans.findOne(query).lean();
};
