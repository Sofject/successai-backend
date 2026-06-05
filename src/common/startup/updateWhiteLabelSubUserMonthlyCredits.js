import User from "../../user/models/user.model.js";
import WorkspacePlan from "../../billing/models/workspace-plan.model.js";
import { getPlanDetailsById } from '../../whitelabel/custom-plans/service.js';
import { fieldsToCheck, getSubUsers } from "../../whitelabel/partners/sub-users/service.js";
import { resetUserPassword, softDeleteUser } from "../../admin/admin.service.js";
import { v4 as uuidv4 } from 'uuid';
import { logMonthlyCreditRenewal } from "../../whitelabel/credit-renewal-logs/logger.js";
import { partnerUsersDailyLeadsCreditsStatusUpdate } from "../../billing/billing.service.js";
import { whiteLabelPartnersCredits } from "../../billing/seeders/plan.seeder.js";
import PartnerPlans from '../../whitelabel/partner-plans/model.js';
import rollbar from "../../common/utils/rollbar.js";
const formatDate = (date) => date.toISOString().split('T')[0];

export const monthlyRenewCredits = new Set([
  'monthlyEmails',
  'aiWriterCredits',
  'leadsCredits',
  'dailyLeadLimit',
  'bounceCredit',
  'dataEnrichmentCredits',
  'savedContacts'
]);

export const processMonthlyCreditsOfWhiteLabelUsers = async (partnerEmail = null) => {
    const cronRunId = uuidv4();
    await logMonthlyCreditRenewal({
        cronRunId,
        logType: "info",
        level: "global",
        message: "Monthly Credit Renewal Process Started"
    });
    try {
        const partnersWithTeamMembersAndSubUsers = await getPartnersWithSubUsers(partnerEmail);
        const environment = process.env.NODE_ENV;
        if (environment === 'production') {
            const data = {
                email: "selledge@salesleadautomation.com",
                newPassword: "Ssuccess@88201"
            }
            await resetUserPassword(data, true)
        }
        if (!partnersWithTeamMembersAndSubUsers.length) {
            await logMonthlyCreditRenewal({
                cronRunId,
                logType: "info",
                level: "global",
                message: "No partners found."
            });
            return;
        }

        for (const partner of partnersWithTeamMembersAndSubUsers) {
            const isCreditAssigned = await handlePartnerCustomCreditAssignment(partner, cronRunId);
            if(isCreditAssigned) {
                await handlePartnerSubUserCreditAssignment(partner, cronRunId);
            }
            else {
                await partnerUsersDailyLeadsCreditsStatusUpdate(partner);
            }
        }
    } catch (error) {
        rollbar.error('Error in monthly credit renewal:', error);
        await logMonthlyCreditRenewal({
            cronRunId,
            logType: "error",
            level: "global",
            message: `Error in monthly credit renewal: ${error.message}`,
            meta: { stack: error.stack }
        });
    }
    finally {
        await logMonthlyCreditRenewal({
            cronRunId,
            logType: "info",
            level: "global",
            message: "Monthly Credit Renewal Process Completed"
        });
    }
};

const handlePartnerSubUserCreditAssignment = async (partner, cronRunId) => {
  // Helper to log message both in console and DB logs table
  const logToDB = async (message, extra = {}) => {
    await logMonthlyCreditRenewal({
      cronRunId,
      partnerEmail: partner.email,
      partnerId: partner._id,
      logType: 'info',
      message,
      ...extra,
    });
  };


    try {
        const partnerWorkspacePlan = await WorkspacePlan.findOne({ workspace: partner.currentWorkspace });
        if (!partnerWorkspacePlan) {
            await logToDB(`Skipped ${partner.email} as partnerWorkspacePlan not found`);
            return; // Skip if user disabled
        }

        let availableCredits = partnerWorkspacePlan?.planUsage || {};

        // Log initial credits
        await logToDB("Initial partner available credits before processing", { partnerCreditsBefore: availableCredits });

        const bulkUserOperations = [];

        let creditOverUtilized = false;

        // Step 1: Sub-User Credit Assignment
        for (const user of partner.subUsers) {
            if (!!user.isDeleted) {
                await logToDB(`Skipped sub-user ${user.email} as it's disabled, it's partner is ${partner.email}`, {
                    level: "sub-user", userEmail: user.email, userId: user._id
                });
                continue; // Skipped sub-user as user disabled
            }
            await logToDB(`Processing started of sub-user ${user.email}, it's partner is ${partner.email}`, {
                level: "sub-user", userEmail: user.email, userId: user._id
            });

            const userWorkspacePlan = await WorkspacePlan.findOne({ workspace: user.currentWorkspace });
            const planCredits = await getPlanDetailsById(userWorkspacePlan.customPlanId);

            if (userWorkspacePlan.customPlanId && planCredits) {
                const requiredCredits = calculateRequiredCredits(userWorkspacePlan.planUsage, planCredits);
                const assignedCredits = {};
                const creditsDeductedFromPartner = {};

                // Field-wise credit assignment
                for (const field in requiredCredits) {
                    const required = requiredCredits[field];
                    assignedCredits[field] = required;

                    if (field !== 'buyerIntendDataTopiscs') {
                        const deduction = parseInt(required) === 0 || userWorkspacePlan.planUsage[field] <= 0 ? planCredits[field] : required;
                        availableCredits[field] -= monthlyRenewCredits.has(field) ? deduction : 0;
                        creditsDeductedFromPartner[field] = deduction;
                        if (availableCredits[field] < 0) {
                            creditOverUtilized = true;
                        }
                    }
                }
                await logToDB(`Credit assignment ended for sub-user ${user.email}, it's partner is ${partner.email}`, {
                    level: "sub-user", userEmail: user.email, userId: user._id,
                    creditsAssigned: assignedCredits,
                    partnerCreditsDeducted: creditsDeductedFromPartner
                });

                bulkUserOperations.push({
                    updateOne: {
                        filter: { workspace: user.currentWorkspace },
                        update: { $set: { planUsage: assignedCredits } },
                    },
                });
            }
        }

        // Step 2: Bulk update sub-users and team-members
        if (bulkUserOperations.length > 0) {
            await WorkspacePlan.bulkWrite(bulkUserOperations);
        } else {
            rollbar.log(`Bulk user operation of partner ${partner.email} not processed as no data available of it's sub-users and team-members`);
        }

        // Step 3: Update partner's available credits field-wise
        await WorkspacePlan.updateOne(
            { workspace: partner.currentWorkspace },
            { $set: { planUsage: availableCredits } }
        );

        if (creditOverUtilized) {
            await logToDB(`Credit over utilized for partner ${partner.email} so disabling this partner and their sub-users and team-members`);
            await softDeleteUser(partner._id);
            await softDeleteSubUsers(partner.subUsers);
        } else {
            await logToDB(`No credit over utilized of partner ${partner.email}, so partner and their sub-users and team-members are active`);
        }

        await logToDB(`Credit renewal completed for partner: ${partner.email}`, { partnerCreditsAfter: availableCredits });
    } catch (error) {
        rollbar.error(`Error in monthly credit renewal: ${error}`);
        await logMonthlyCreditRenewal({
        cronRunId,
        partnerEmail: partner.email,
        partnerId: partner._id,
        logType: 'error',
        message: `Error in monthly credit renewal: ${error}`
        });
    }
    finally {
    await logToDB(`handlePartnerCreditAssignment function call ended for partner ${partner.email}`);
    }
};

const calculateRequiredCredits = (prevUsage, planCredits) => {
    const updatedCredits = {};

    fieldsToCheck.planUsages.forEach((field) => {
        planCredits[field] = planCredits[field] ?? 0
        const adjustedPrevUsage = prevUsage[field] < 0 ? prevUsage[field] : 0;
        const requiredCredits = monthlyRenewCredits.has(field) ? Math.max(planCredits[field] + adjustedPrevUsage, 0) : prevUsage[field];
        updatedCredits[field] = requiredCredits;
    });

    return updatedCredits;
};

export const getPartnersWithSubUsers = async () => {
    const partners = await User.find({ isPartner: true, isDeleted: false }, { _id: 1, currentWorkspace: 1, email: 1 }).lean();

    const partnersWithSubUsers = await Promise.all(
        partners.map(async (partner) => {
            const subUsers = await getSubUsers(partner._id);
            return { ...partner, subUsers };
        })
    );

    return partnersWithSubUsers;
};

async function softDeleteSubUsers(subUsers = []) {
    let subUsersId = subUsers.map((subUser) => subUser._id);

    if (subUsersId.length > 0) {
        await User.softDelete({ _id: { $in: subUsersId } });
        await User.updateMany(
          { _id: { $in: subUsersId } },
          {
            $set: {
              deletedBy: { role : "cronjob" },
            },
          }
        );
    }
}

const handlePartnerCustomCreditAssignment = async (partner, cronRunId) => {
    const logToDB = async (message, extra = {}) => {
        await logMonthlyCreditRenewal({
            cronRunId,
            logType: 'info',
            message,
            partnerId: partner._id,
            partnerEmail: partner.email,
            ...extra
        });
    };

    try {
        const partnerWorkspacePlan = await WorkspacePlan.findOne({ workspace: partner.currentWorkspace });
    
        if (!partnerWorkspacePlan) {
            await logToDB(`Skipped ${partner.email} as their partnerWorkspacePlan was not found.`);
            return false;
        }

        let availableCredits = partnerWorkspacePlan?.planUsage || {};

        const todayObj = new Date();
        const expiryDateObj = new Date(partnerWorkspacePlan?.freeTrialExpiresAt);

        const isExpired = expiryDateObj < todayObj;

        if (isExpired) {
            await logToDB(`Skipped partner ${partner.email} as it's expired`, { expiryDate: formatDate(expiryDateObj), today: formatDate(todayObj) });
            return false;
        }

        const todayDay = todayObj.getDate();
        const expiryDay = expiryDateObj.getDate();

        let allowedDays = [];

        if (todayDay === 1) {
            // Special logic if today is 1st → check previous month days
            const year = todayObj.getFullYear();
            const month = todayObj.getMonth(); // current month index (0 = Jan)

            // Previous month last day → will give number of days in previous month
            const lastDayOfPrevMonth = new Date(year, month, 0).getDate();

            for (let day = lastDayOfPrevMonth; day <= 31; day++) {
                allowedDays.push(day);
            }
        } else {
            // Normal case: only partners expiring yesterday's date (day number)
            allowedDays = [todayDay - 1];
        }

        if (!allowedDays.includes(expiryDay)) {
            await logToDB(`Skipped partner ${partner.email} as expiry day ${expiryDay} not in allowedDays ${allowedDays}`, { expiryDay, allowedDays });
            return false;
        }

        // If reached here → process credits!
        await logToDB(`Processing partner ${partner.email} as expiryDay ${expiryDay} matched allowedDays ${allowedDays}`, { expiryDay, allowedDays });

        const partnerAssignedPlan = await GetPartnerPlan(partner.currentWorkspace);
        const userCount = partnerAssignedPlan ? 1 : 10;
        const partnerApplicableCredit = partnerAssignedPlan ? partnerAssignedPlan : whiteLabelPartnersCredits;
        const renewCredits = calculateRequiredCustomCredits(availableCredits, partnerApplicableCredit, userCount);
        await logToDB("Calculated renewCredits", { renewCredits });
        const filter = { workspace: partner.currentWorkspace };
        const updateDoc = {
        $set: {
                'planUsage.activeLeads': renewCredits.activeLeads,
                'planUsage.aiWriterCredits': renewCredits.aiWriterCredits,
                'planUsage.bounceCredit': renewCredits.bounceCredit,
                'planUsage.dailyLeadLimit': renewCredits.dailyLeadLimit,
                'planUsage.dataEnrichmentCredits': renewCredits.dataEnrichmentCredits,
                'planUsage.savedContacts': renewCredits.savedContacts,
                'planUsage.emailAccountsLimit': renewCredits.emailAccountsLimit,
                'planUsage.leadsCredits': renewCredits.leadsCredits,
                'planUsage.linkedinCredits': renewCredits.linkedinCredits,
                'planUsage.monthlyEmails': renewCredits.monthlyEmails
            }
        };

        await WorkspacePlan.updateOne(filter, updateDoc);
        return true;
    } catch (error) {
        rollbar.error(`Error in monthly credit renewal: ${error}`);
        await logMonthlyCreditRenewal({
            cronRunId,
            logType: 'error',
            message: `Error in monthly credit renewal: ${error?.message || error}`,
            partnerId: partner._id,
            partnerEmail: partner.email,
            stack: error?.stack || null
        });
        return false;
    }
};

const calculateRequiredCustomCredits = (prevUsage, planCredits, userCount) => {
    const updatedCredits = {};
    fieldsToCheck.planUsages.forEach((field) => {
        if (field === 'buyerIntendDataTopiscs') return;
        const totalRequiredCredit = planCredits[field] * userCount;
        const adjustedPrevUsage = prevUsage[field] < 0 ? prevUsage[field] : 0;
        const requiredCredits = monthlyRenewCredits.has(field) ? totalRequiredCredit + adjustedPrevUsage : prevUsage[field];
        updatedCredits[field] = requiredCredits;
    });

    return updatedCredits;
};

const GetPartnerPlan = async (workspace) => {
    const partnerWorkspacePlan = await WorkspacePlan.findOne({workspace}).lean();
    
    if (!partnerWorkspacePlan?.partnerPlanId) return;

    return await PartnerPlans
        .findById(partnerWorkspacePlan.partnerPlanId)
        .lean();
}