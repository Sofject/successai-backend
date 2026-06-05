import CustomPlan from './model.js';
import { upsertWorkspacePlan } from '../partners/sub-users/service.js';
import WorkspacePlan from "../../billing/models/workspace-plan.model.js"
import mongoose from 'mongoose';
import User from '../../user/models/user.model.js';
import HttpErrors from "http-errors";
import Sentry, { setTag, logger } from '../../common/utils/sentry.js';

// Create a mapping object from planSettingFormFields
export const creditTypeToLabel = {
  'activeLeads': 'Saved Profiles',
  'monthlyEmails': 'Emails Per Month',
  'aiWriterCredits': 'AI Writer Credits',
  'leadsCredits': 'Contact Credits',
  'linkedinCredits': 'Linkedin Credits',
  'dailyLeadLimit': 'Daily Export',
  'emailAccountsLimit': 'Connected Mailboxes',
  'bounceCredit': 'Email Verification Credits',
  'savedContacts': 'Saved Contacts',
  'dataEnrichmentCredits': 'Data Enrichment Credits',
  'dealPipeline': 'Deal Pipeline',
  'buyerIntendDataTopiscs': 'Intend Data Topics'
};

const CREDIT_TYPES = [
  'activeLeads',
  'monthlyEmails', 
  'aiWriterCredits',
  'leadsCredits',
  'linkedinCredits',
  'dailyLeadLimit',
  'emailAccountsLimit',
  'bounceCredit',
  'savedContacts',
  'dealPipeline',
  'dataEnrichmentCredits'
];

const CREDIT_TYPES_WITH_INTENT = [...CREDIT_TYPES, 'buyerIntendDataTopiscs'];

const BOOLEAN_FEATURES = [
  'buyerIntendData',
  'advancedFilters',
  'abTesting',
  'aiFilters',
  'mailboxConnection',
  'customDomainTracking',
  'globalBlocklist',
  'emailWarmup',
  'multiChannelLinkedinOutreach',
  'unibox',
  'aiAutoReplies',
  'zapierIntegration',
  'hubspotIntegration',
  'salesforceIntegration',
  'pipedriveIntegration',
  'webhookIntegration',
  'advancedApis'
];

// Fields needed from CustomPlan for this operation
const CUSTOM_PLAN_FIELDS = CREDIT_TYPES_WITH_INTENT.join(' ');

// Fields needed from WorkspacePlan for this operation  
const WORKSPACE_PLAN_FIELDS = '_id planUsage customPlanId';


const extraFieldsToBeRemovedInSelectQuery = " -createdAt -updatedAt -__v -abTesting -advancedApis -advancedFilters -aiAutoReplies -aiFilters -buyerIntendData -customDomainTracking -emailWarmup -globalBlocklist -hubspotIntegration -mailboxConnection -multiChannelLinkedinOutreach -pipedriveIntegration -salesforceIntegration -unibox -webhookIntegration -zapierIntegration -createdBy -perDayApiLimit -perHourApiLimit -perMinApiLimit"

export async function getPlanDetailsByPartnerId(PartnerId, isAdmin) {
  try {
    if (isAdmin) {
      return await CustomPlan.find({ createdBy: new mongoose.Types.ObjectId(PartnerId) }).select('planName').lean();
    } else {
      return await CustomPlan.find({ createdBy: new mongoose.Types.ObjectId(PartnerId) }).select(extraFieldsToBeRemovedInSelectQuery).lean();
    }
  } catch (error) {
    throw error;
  }
}

export async function getPlanDetailsById(id) {
  try {
    return await CustomPlan.findById(id)
      .select(extraFieldsToBeRemovedInSelectQuery)
      .lean();
  } catch (error) {
    throw error;
  }
}

export async function createCustomPlan(planDetails, workspaceId) {
  try {
    const [isDuplicatePlan, userResult, workspaceUsageResult] = await Promise.allSettled([
      findDuplicatePlan(planDetails.planName, planDetails.createdBy),
      User.findById(planDetails.createdBy).lean(),
      WorkspacePlan.findOne({ workspace: workspaceId }).lean()
    ]);

    const isDuplicate = isDuplicatePlan.status === 'fulfilled' ? isDuplicatePlan.value : null;

    if (isDuplicate) {
      return {
        success: false,
        message: `The Plan name "${planDetails.planName}" is already taken!`,
        status: 400,
      };
    }

    let availableCredits;
    const user = userResult.status === 'fulfilled' ? userResult.value : null;
    availableCredits = workspaceUsageResult.status === 'fulfilled' ? workspaceUsageResult.value : null;

    if (!availableCredits) {
      availableCredits = await upsertWorkspacePlan(user, workspaceId);
    }

    const result = checkAvailableCredits(availableCredits, planDetails)
    if (result) return result

    if (planDetails?.['buyerIntendDataTopiscs'] > availableCredits?.planUsage?.['buyerIntendDataTopiscs']) {
      return {
        success: false,
        message: `You can set the Intend Data Topiscs value up to a maximum of ${availableCredits.planUsage['buyerIntendDataTopiscs']}.`,
        status: 400,
      };
    }

    const customPlan = await CustomPlan.create(planDetails);
    return {
      success: true,
      message: 'Custom Plan Created Successfully.',
      status: 201,
      data: customPlan
    };
  } catch (error) {
    throw { status: error.status || 500, message: 'Failed to create custom plan', details: error.message };
  }
}

export async function updateCustomPlan(planId, updateData, workspaceId, userId) {
  try {
    const [
      isDuplicatePlan,
      currentCustomPlanQuery,
      partnerWorkspacePlanQuery,
      eligibleSubUsersQuery
    ] = await Promise.allSettled([
      findDuplicatePlan(updateData.planName, userId, planId),
      
      CustomPlan.findById(planId)
        .select(CUSTOM_PLAN_FIELDS)
        .lean(),
      
      WorkspacePlan.findOne({ workspace: workspaceId })
        .select('_id planUsage')
        .lean(),
      
      WorkspacePlan.find({ customPlanId: planId })
        .select(WORKSPACE_PLAN_FIELDS)
        .lean()
    ]);

    // Handle duplicate check
    const isDuplicate = isDuplicatePlan.status === 'fulfilled' 
      ? isDuplicatePlan.value 
      : null;

    if (isDuplicate) {
      return {
        success: false,
        message: `The Plan name "${updateData.planName}" is already taken!`,
        status: 400,
      };
    }

    // Validate current custom plan exists
    const currentCustomPlan = currentCustomPlanQuery.status === 'fulfilled' 
      ? currentCustomPlanQuery.value 
      : null;
      
    if (!currentCustomPlan) {
      return {
        success: false,
        message: 'Custom plan not found',
        status: 404,
      };
    }

    // Validate partner workspace plan exists
    const partnerWorkspacePlan = partnerWorkspacePlanQuery.status === 'fulfilled' 
      ? partnerWorkspacePlanQuery.value 
      : null;
      
    if (!partnerWorkspacePlan) {
      return {
        success: false,
        message: 'Partner workspace plan not found',
        status: 404,
      };
    }

    // Check buyer intent data topics limit
    if (updateData?.buyerIntendDataTopiscs > partnerWorkspacePlan?.planUsage?.buyerIntendDataTopiscs) {
      return {
        success: false,
        message: `You can set the Intent Data Topics value up to a maximum of ${partnerWorkspacePlan.planUsage.buyerIntendDataTopiscs}.`,
        status: 400,
      };
    }

    const eligibleSubUsers = eligibleSubUsersQuery.status === 'fulfilled' 
      ? eligibleSubUsersQuery.value 
      : [];

    const planUpdateEligibleSubusers = eligibleSubUsers.length > 0 
      ? eligibleSubUsers.length 
      : 1;

    // Calculate total credit differences needed
    const totalCreditsNeeded = {};
    
    CREDIT_TYPES.forEach(creditType => {
      if (updateData[creditType] !== undefined) {
        const currentPlanCredit = currentCustomPlan[creditType] || 0;
        const newPlanCredit = updateData[creditType] || 0;
        const difference = newPlanCredit - currentPlanCredit;
        totalCreditsNeeded[creditType] = difference * planUpdateEligibleSubusers;
      }
    });

    // Check for insufficient credits
    const insufficientCredits = [];
    
    Object.keys(totalCreditsNeeded).forEach(creditType => {
      const availableCredits = partnerWorkspacePlan.planUsage[creditType] || 0;
      const additionalCreditsNeeded = totalCreditsNeeded[creditType];
      const newPlanCredit = updateData[creditType] || 0;

      if (additionalCreditsNeeded > availableCredits) {
        insufficientCredits.push({
          type: creditType,
          label: getCreditLabel(creditType),
          needed: additionalCreditsNeeded,
          available: availableCredits,
          deficit: additionalCreditsNeeded - availableCredits
        });
      } else if (newPlanCredit > availableCredits && availableCredits > 0) {
        insufficientCredits.push({
          type: creditType,
          label: getCreditLabel(creditType),
          needed: newPlanCredit - availableCredits,
          available: availableCredits,
          deficit: newPlanCredit - availableCredits
        });
      }
    });

    if (insufficientCredits.length > 0) {
      const errorMessage = insufficientCredits
        .map(credit => 
          `${credit.label}: need additional ${credit.needed}, have ${credit.available} (deficit: ${credit.deficit})`
        )
        .join(', ');

      return {
        success: false,
        message: `${eligibleSubUsers.length > 0 
          ? `Insufficient additional credits for ${eligibleSubUsers.length} sub-users. ` 
          : ''}${errorMessage}`,
        status: 400,
      };
    }

    let totalCreditsAddedToPartner = {};
    const bulkOperations = [];

    eligibleSubUsers.forEach(subUser => {
      const updatedPlanUsage = { ...subUser.planUsage };

      // Update credits using constant array
      CREDIT_TYPES_WITH_INTENT.forEach(creditType => {
        if (updateData[creditType] !== undefined) {
          const userCurrentCredits = updatedPlanUsage[creditType] || 0;
          const currentPlanCredit = currentCustomPlan[creditType] || 0;
          const newPlanCredit = updateData[creditType] || 0;
          const usedCredit = currentPlanCredit - userCurrentCredits;
          const remainingCredits = currentPlanCredit - usedCredit;

          if (creditType === 'buyerIntendDataTopiscs') {
            updatedPlanUsage[creditType] = updateData[creditType];
          } else {
            updatedPlanUsage[creditType] = Math.max(newPlanCredit - usedCredit, 0);
            totalCreditsAddedToPartner[creditType] = 
              (totalCreditsAddedToPartner[creditType] || 0) + remainingCredits - newPlanCredit;
          }
        }
      });

      // Update boolean features
      BOOLEAN_FEATURES.forEach(feature => {
        if (updateData[feature] !== undefined) {
          updatedPlanUsage[feature] = updateData[feature];
        }
      });

      // Add to bulk operations array
      bulkOperations.push({
        updateOne: {
          filter: { _id: subUser._id },
          update: { $set: { planUsage: updatedPlanUsage } }
        }
      });
    });

    if (bulkOperations.length > 0) {
      await WorkspacePlan.bulkWrite(bulkOperations, { ordered: false });
    }

    // Update partner's workspace plan credits
    const partnerPlanUpdateFields = {};
    
    Object.keys(totalCreditsAddedToPartner).forEach(creditType => {
      if (creditType !== 'buyerIntendDataTopiscs') {
        const currentCredits = partnerWorkspacePlan.planUsage[creditType] || 0;
        const additionalCreditsToDeduct = totalCreditsAddedToPartner[creditType];
        partnerPlanUpdateFields[`planUsage.${creditType}`] = 
          Math.max(currentCredits + additionalCreditsToDeduct, 0);
      }
    });

    const updatePromises = [];
    
    if (Object.keys(partnerPlanUpdateFields).length > 0) {
      updatePromises.push(
        WorkspacePlan.findByIdAndUpdate(
          partnerWorkspacePlan._id,
          { $set: partnerPlanUpdateFields },
          { new: true }
        )
      );
    }

    // Update the custom plan
    updatePromises.push(
      CustomPlan.findByIdAndUpdate(
        planId,
        updateData,
        { new: true, runValidators: true }
      )
    );

    const [partnerResult, updatedPlan] = await Promise.all(updatePromises);

    // Handle case where custom plan update returns the plan directly
    const finalUpdatedPlan = updatedPlan || partnerResult;

    if (!finalUpdatedPlan) {
      return {
        success: false,
        message: 'Custom plan not found',
        status: 404,
      };
    }

    return {
      success: true,
      message: `Custom Plan Updated Successfully. ${eligibleSubUsers.length} sub-users updated.`,
      status: 200,
      data: {
        affectedSubUsers: eligibleSubUsers.length,
        creditDifferences: totalCreditsNeeded
      }
    };

  } catch (error) {
    throw {
      status: error.status || 500,
      message: 'Failed to update custom plan',
      details: error.message
    };
  }
}

export async function deleteCustomPlan(planId) {
  try {

    const isPlanAssignToAnyOne = await WorkspacePlan.findOne({ customPlanId: planId }).select('_id').lean();
    if (isPlanAssignToAnyOne) {
      return {
        success: false,
        message: 'Plan is already assigned to a user.',
        status: 400,
      };
    }
    await CustomPlan.findByIdAndDelete(
      new mongoose.Types.ObjectId(planId)
    );

    return {
      success: true,
      message: "Custom Plan Deleted Successfully.",
      status: 204,
    };
  } catch (error) {
    throw { status: error.status || 500, message: 'Failed to Delete custom plan', details: error.message };
  }
}

export async function fixMissingFields(secretKey) {
  try {
    if (!secretKey || secretKey !== process.env.SECRET_KEY) {
      throw new HttpErrors.Unauthorized("Unauthorized: Invalid Secret Key");
    }

    const customPlans = await CustomPlan.find()
    .select('-createdBy -perDayApiLimit -perHourApiLimit -perMinApiLimit -createdAt -updatedAt -__v')
    .lean();
    const defaultValues = getDefaultValues();
    let bulkOps = [];

    customPlans.forEach((plan) => {
      let updateFields = {};
      Object.keys(defaultValues).forEach((key) => {
        if (plan[key] === undefined) {
          updateFields[key] = defaultValues[key];
        }
      });

      if (Object.keys(updateFields).length > 0) {
        bulkOps.push({
          updateOne: {
            filter: { _id: plan._id },
            update: { $set: updateFields },
          },
        });
      }
    });

    if (bulkOps.length > 0) {
      await CustomPlan.bulkWrite(bulkOps);
    }

    return {
      success: true,
      message: `Updated ${bulkOps.length} custom plans with missing fields.`,
      updatedCount: bulkOps.length,
      status: 200,
    };
  } catch (error) {
    throw {
      status: error.status || 500,
      message: error.message || 'Failed to update custom plans',
    };
  }
}

function getDefaultValues() {
  return {
    activeLeads: 0,
    monthlyEmails: 0,
    aiWriterCredits: 0,
    leadsCredits: 0,
    linkedinCredits: 0,
    dailyLeadLimit: 0,
    emailAccountsLimit: 0,
    bounceCredit: 0,
    dealPipeline: 0,
    dataEnrichmentCredits: 0,
    buyerIntendDataTopiscs: 0,
    savedContacts: 0,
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
}

// Helper function to get label from credit type
const getCreditLabel = (creditType) => {
  return creditTypeToLabel[creditType] || creditType;
};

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

  return await CustomPlan.findOne(query).collation({ locale: 'en', strength: 2 }).select('_id').lean();

};

export const checkAvailableCredits = (availableCredits, requiredCredits) => {
  const insufficientCredits = [];

  CREDIT_TYPES.forEach((field) => {
    let isInsufficient = false;
    if (availableCredits.planUsage[field] < 0) {
      isInsufficient = true;
    } else if (availableCredits.planUsage[field] < requiredCredits[field]) {
      isInsufficient = true;
    }

    if (isInsufficient) {
      insufficientCredits.push({
        field: field,
        available: availableCredits.planUsage[field],
        label: getCreditLabel(field),
        required: requiredCredits[field],
        deficit: requiredCredits[field] - availableCredits.planUsage[field]
      });
    }
  });

  if (insufficientCredits.length > 0) {
    const errorMessage = insufficientCredits
      .map(credit => `${credit.label}: need additional ${credit.deficit}, have ${credit.available}`)
      .join(', ');

    return {
      success: false,
      message: `Insufficient credits for create a new Plan. ${errorMessage}`,
      status: 400,
    };
  }

  const insufficientAccess = BOOLEAN_FEATURES.some(
    (field) => !availableCredits?.[field] && requiredCredits[field]
  );

  if (insufficientAccess) {
    return {
      success: false,
      message: 'Insufficient Access, Your plan does not include the requested features!',
      status: 400,
    };
  }

  return null;
};

export async function getCustomPlanDetailsBySubUser(userId, partnerId) {
  return Sentry.startSpan(
    { op: 'whitelabel.service.getCustomPlanDetailsBySubUser', name: 'Get Custom Plan Details By Sub User' },
    async (span) => {
      setTag('module', 'whitelabel-custom-plans');
      setTag('action', 'get-by-sub-user');
      span.setAttribute('subUserId', userId);

      const user = await User.findById(userId).select('currentWorkspace partnerAccountId').lean();
      if (!user?.currentWorkspace) throw new HttpErrors.NotFound("User Current Workspace Not Found.");
      
      if (!user.partnerAccountId || partnerId.toString() !== user.partnerAccountId.toString()) {
        throw new HttpErrors.Forbidden("Cannot access another user's plan details");
      }

      const workspacePlan = await WorkspacePlan.findOne({ workspace: new mongoose.Types.ObjectId(user.currentWorkspace) })
        .select('customPlanId')
        .lean();

      if (!workspacePlan?.customPlanId) throw new HttpErrors.NotFound("User Assigned Plan Not Found.");

      const customPlan = await CustomPlan.findById(workspacePlan.customPlanId)
        .select('dfyDomains dfyBrandedEmails')
        .lean();

      if (!customPlan) throw new HttpErrors.NotFound("Custom Plan Not Found.");

      logger.info('Custom plan details fetched by sub user successfully', { data: customPlan, subUserId: userId });
      return customPlan;
    },
  );
}