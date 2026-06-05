import * as billingService from "../../billing/billing.service.js";
import WorkSpace from "../../workSpaces/models/workSpace.model.js";
import LeadsUsage from "../models/lead-usage.model.js";

export async function deductLeadCreditAdvance(workspaceId, deductLeadCreditPhone) {
  return billingService.updateUsage(workspaceId, {
    $inc: {
      ["planUsage.dailyLeadLimit"]: -deductLeadCreditPhone,
    },
  });
}

export async function deductLeadCredit(user, workspaceId, leadsCount) {
  const currentUsage = await billingService.getUsage(workspaceId);
  const currentCredit = currentUsage?.planUsage?.leadsCredits || 0;

  if (currentCredit <= 0) {
    return { modified: false, message: "No lead credits to deduct" };
  }

  const deduction = Math.min(currentCredit, leadsCount);

  const updateFields = {
    $inc: {
      ["planUsage.leadsCredits"]: -deduction,
    },
  };

  await LeadsUsage.create({
    user: user._id,
    amount: leadsCount.toString(),
    workspaceId,
    type: 'Credit used',
  });

  return billingService.updateUsage(workspaceId, updateFields);
}

export async function deductSavedContactsCredit(user, workspaceId, leadsCount) {
  return billingService.updateUsage(workspaceId, {
    $inc: {
      ["planUsage.savedContacts"]: -leadsCount,
    },
  });
}

export async function deductLinkedinCredit(workspaceId, leadsCount) {
  return billingService.updateUsage(workspaceId, {
    $inc: {
      ["planUsage.linkedinCredits"]: -leadsCount,
    }
  })
}

export async function getLinkedinCredit(workspaceId) {
  const workspace = await WorkSpace.findById({ _id: workspaceId });
  const usage = await billingService.findUserPlanUsage(workspace);
  return usage?.linkedinCredits;
}

export async function deductVerifiedLeadCredit(user, workspaceId, count) {
  const currentUsage = await billingService.getUsage(workspaceId);
  const currentCredit = currentUsage?.planUsage?.bounceCredit || 0;
  if (currentCredit <= 0) {
    return { modified: false, message: "No credits to deduct" };
  }
  const deduction = Math.min(currentCredit, count);
  const updateFields = {
    $inc: {
      ["planUsage.bounceCredit"]: -deduction,
    },
  };

  await LeadsUsage.create({
    user: user._id,
    amount: count.toString(),
    workspaceId,
    type: 'Validation Credit used',
  });

  return billingService.updateUsage(workspaceId, updateFields);
}

export async function checkIfUserHasEnoughLeadCredits(workspaceId, requiredCredits) {
  const currentUsage = await billingService.getUsage(workspaceId);
  const currentCredit = currentUsage?.planUsage?.leadsCredits || 0;

  return currentCredit >= requiredCredits;
}
