import mongoose from "mongoose";
import cron from "node-cron";
import LeadsCampaign from "../leads/models/leads-campaign.model.js";
import LeadStatus from "../leads/enum/lead-status.enum.js";
import {getSequenceStepsByCampaign ,getDynamicSequence,getCampaignLinkedinAccountsDetails,isLinkedinAccountWithinLimit,checkCampaignsToSendEmail,getLinkedinUserProviderId} from "../campaigns/campaign.service.js";
import { SequencesType } from "../campaigns/enum/campaign-sequences-type.enum.js";
import { v4 as uuidv4 } from "uuid";
import moment from "moment-timezone";
import {
  recordLinkedinAccountCapacity,
  recordLinkedinLifecycle,
} from "../linkedin/linkedin-ops-metrics.service.js";

import { cleanImageUrlsInBody } from "../common/utils/uploadImg.js";

let isProcessing = false;

const startMessageService = async () => {
  try {
    await mongoose.connect(process.env.DB_URL, {
      useNewUrlParser: true,
      useUnifiedTopology: true,
    });

    console.log("MongoDB connected, starting LinkedIn message service...");

    cron.schedule("*/5 * * * *", async () => {
      if (isProcessing) return;

      isProcessing = true;
      try {
        await processAcceptedInvitations();
      } catch (err) {
        throw err;
      } finally {
        isProcessing = false;
      }
    });

    if (!isProcessing) {
      isProcessing = true;
      await processAcceptedInvitations();
      isProcessing = false;
    }
  } catch (err) {
    console.error("Error starting message service:", err);
  }
};

/**
 * OPTIMIZED: Fetch leads with all related data in ONE aggregation query
 * Eliminates separate queries for users, campaigns, and campaign emails
 */
async function fetchLeadsWithRelatedData(searchAfter, limitForLeads) {
  const pipeline = [
    {
      $match: {
        ...(searchAfter ? { _id: { $gt: searchAfter } } : {}),
        $and: [
          { linkedinStatus: { $elemMatch: { 0: LeadStatus.linkedinInvitationAccepted } } },
          { linkedinStatus: { $not: { $elemMatch: { 0: LeadStatus.linkedinMessageSent } } } },
        ],
      },
    },
    { $sort: { _id: 1 } },
    { $limit: limitForLeads },
    {
      $lookup: {
        from: "users",
        localField: "createdBy",
        foreignField: "_id",
        pipeline: [{ $project: { _id: 1, isDeleted: 1 } }],
        as: "userDoc",
      },
    },
    { $unwind: { path: "$userDoc", preserveNullAndEmptyArrays: true } },
    {
      $lookup: {
        from: "campaigns",
        let: { campaignId: "$campaign" },
        pipeline: [
          {
            $match: {
              $expr: { $eq: ["$_id", "$$campaignId"] },
              isLaunched: true,
              status: "active",
            },
          },
          { $project: { _id: 1, options: 1 } },
        ],
        as: "campaignDoc",
      },
    },
    { $unwind: { path: "$campaignDoc", preserveNullAndEmptyArrays: true } },
    {
      $lookup: {
        from: "campaign_emails",
        let: { leadId: "$_id", campaignId: "$campaign" },
        pipeline: [
          {
            $match: {
              $expr: {
                $and: [
                  { $eq: ["$lead_id", "$$leadId"] },
                  { $eq: ["$campaign_id", "$$campaignId"] },
                  { $eq: ["$fromType", "Multichannel"] },
                  { $eq: ["$sequence_type", SequencesType.LINKEDIN_CONNECT] },
                ],
              },
            },
          },
          { $sort: { createdAt: -1 } },
          { $limit: 1 },
          { $project: { from: 1, sequence_step: 1, createdAt: 1 } },
        ],
        as: "lastLinkedinInvite",
      },
    },
    {
      $project: {
        _id: 1,
        campaign: 1,
        createdBy: 1,
        email: 1,
        linkedInUrl: 1,
        linkedinStatus: 1,
        accountToUse: 1,
        userDoc: 1,
        campaignDoc: 1,
        lastLinkedinInvite: { $arrayElemAt: ["$lastLinkedinInvite", 0] },
      },
    },
  ];

  return await LeadsCampaign.aggregate(pipeline).exec();
}

/**
 * OPTIMIZED: Batch fetch sequence steps for all campaigns at once
 * BEFORE: getSequenceStepsByCampaign() called N times (once per lead)
 * AFTER: Single query fetching all sequences for all campaign IDs
 */
export async function batchFetchSequenceSteps(campaignIds) {
  if (!campaignIds || !campaignIds.length) {
    return new Map();
  }

  const sequences = await mongoose.model("CampaignSequence").aggregate([
    {
      $match: {
        campaign: { $in: campaignIds }
      }
    },
    {
      $lookup: {
        from: "sequence_variants",
        localField: "_id",
        foreignField: "sequenceId",
        as: "variants"
      }
    },
    {
      $sort: { step: 1 }
    },
    {
      $project: {
        _id: 1,
        campaign: 1,
        step: 1,
        waitDays: 1,
        createdBy: 1,
        createdAt: 1,
        updatedAt: 1,
        variants: 1
      }
    }
  ]);

  sequences.forEach(sequence => {
    if (Array.isArray(sequence.variants)) {
      sequence.variants.forEach(variant => {
        if (variant.body) {
          variant.body = cleanImageUrlsInBody(variant.body);
        }
      });
    }
  });

  const sequencesMap = new Map();

  sequences.forEach(seq => {
    const campaignId = seq.campaign.toString();
    if (!sequencesMap.has(campaignId)) {
      sequencesMap.set(campaignId, []);
    }
    sequencesMap.get(campaignId).push(seq);
  });

  return sequencesMap;
}

/**
 * OPTIMIZED: Batch fetch LinkedIn account details for all campaigns at once
 * BEFORE: getCampaignLinkedinAccountsDetails() called N times (once per lead)
 * AFTER: Single aggregation fetching all account details
 */
async function batchFetchLinkedinAccountDetails(campaigns, startOfDayInCampaignTZ) {
  const allLinkedinEmails = new Set();
  campaigns.forEach(campaign => {
    const linkedinAccounts = campaign.options?.linkedinAccounts || [];
    linkedinAccounts.forEach(account => {
      const email = account.split(" ")[0].trim().toLowerCase();
      allLinkedinEmails.add(email);
    });
  });

  if (!allLinkedinEmails.size) return new Map();

  const accountDetails = await mongoose.model('multichannel').aggregate([
    {
      $match: {
        "account_obj.email": { $in: Array.from(allLinkedinEmails) },
      },
    },
    {
      $lookup: {
        from: "campaignemails",
        let: { accountId: "$_id" },
        pipeline: [
          {
            $match: {
              $expr: {
                $and: [
                  { $eq: ["$from", "$$accountId"] },
                  { $gte: ["$createdAt", new Date(startOfDayInCampaignTZ)] },
                ],
              },
            },
          },
          { $group: { _id: null, count: { $sum: 1 } } },
        ],
        as: "emailsSentToday",
      },
    },
    {
      $addFields: {
        emailsSentToday: {
          $ifNull: [{ $arrayElemAt: ["$emailsSentToday.count", 0] }, 0],
        },
      },
    }
  ]).exec();

  const accountsMap = new Map();
  accountDetails.forEach(account => {
    const email = account.account_obj?.email?.toLowerCase();
    if (email) {
      accountsMap.set(email, {
        accountToUse: account,
        status: account.emailsSentToday < (account.dailyLimit || 100),
      });
    }
  });

  return accountsMap;
}

const processAcceptedInvitations = async () => {
  const limitForLeads = 500;
  let searchAfter = null;
  let moreData = true;
  recordLinkedinLifecycle({
    stage: "auto_followup",
    action: "tick_started",
    reason: "cron",
  });

  while (moreData) {
    try {
      const leads = await fetchLeadsWithRelatedData(searchAfter, limitForLeads);
      if (!leads.length) {
        recordLinkedinLifecycle({
          stage: "auto_followup",
          action: "completed",
          reason: "no_due_leads",
        });
        moreData = false;
        break;
      }
      
      searchAfter = leads[leads.length - 1]._id;

      const uniqueCampaignIds = [
        ...new Set(
          leads
          .map(l => l.campaignDoc?._id)
          .filter(Boolean)
          .map(id => id.toString())
        ),
      ];

      const sequencesMap = await batchFetchSequenceSteps(
        uniqueCampaignIds.map(id => new mongoose.Types.ObjectId(id))
      );
      
      const startOfDayInCampaignTZ = moment.tz().startOf("day").utc().format();

      const validCampaigns = leads
      .filter(l => l.campaignDoc)
      .map(l => l.campaignDoc);

      const linkedinAccountsMap = await batchFetchLinkedinAccountDetails(
        validCampaigns,
        startOfDayInCampaignTZ
      );      

      const campaignEmailToBeSent = [];
      const usedLinkedinAccounts = new Set();
      const processedLeads = new Set();

      for (const lead of leads) {
        try {
          if (processedLeads.has(lead._id.toString())) continue;

          if (lead.userDoc?.isDeleted) continue;
          if (!lead.campaignDoc) continue;

          const campaign = lead.campaignDoc;

          if (!campaign.options?.sendMessageImmediately) {
            recordLinkedinLifecycle({
              stage: "auto_followup",
              action: "skipped",
              reason: "send_message_immediately_disabled",
            });
            continue;
          }

          const scheduledTime = campaign.options?.messageScheduleTime;
          if (!scheduledTime) {
            recordLinkedinLifecycle({
              stage: "auto_followup",
              action: "skipped",
              reason: "missing_schedule_time",
            });
            continue;
          }

          const acceptedStatus = lead.linkedinStatus.find(
            s => s[0] === LeadStatus.linkedinInvitationAccepted
          );
          if (!acceptedStatus || !acceptedStatus[1]) {
            recordLinkedinLifecycle({
              stage: "auto_followup",
              action: "skipped",
              reason: "acceptance_not_found",
            });
            continue;
          }

          const acceptanceTime = new Date(acceptedStatus[1]);
          const now = new Date();
          const delayMinutes = Number(scheduledTime);
          const scheduledDate = new Date(
            acceptanceTime.getTime() + delayMinutes * 60 * 1000
          );

          if (now < scheduledDate) {
            recordLinkedinLifecycle({
              stage: "auto_followup",
              action: "skipped",
              reason: "followup_not_due",
            });
            continue;
          }

          const leadPublicIdentifier = lead.linkedInUrl?.split("/").filter(Boolean).pop();
          if (!leadPublicIdentifier) {
            recordLinkedinLifecycle({
              stage: "auto_followup",
              action: "skipped",
              reason: "no_linkedin_url",
            });
            continue;
          }

          const linkedinAccounts = campaign.options?.linkedinAccounts || [];
          if (!linkedinAccounts.length) {
            recordLinkedinAccountCapacity({
              action: "blocked",
              reason: "no_linkedin_accounts_configured",
            });
            continue;
          }

          const campaignSequenceSteps = sequencesMap.get(campaign._id.toString()) || [];

          const messageStep = campaignSequenceSteps.find(step =>
            step.variants?.some(
              v =>
                v.type === SequencesType.LINKEDIN_MESSAGE &&
                v.sendMessageImmediately
            )
          );

          if (!messageStep) {
            recordLinkedinLifecycle({
              stage: "auto_followup",
              action: "skipped",
              reason: "no_immediate_message_step",
            });
            continue;
          }

          const campaignLinkedinAccountEmails = linkedinAccounts.map(
            account => account.split(" ")[0].trim().toLowerCase()
          );

          const validLinkedinAccounts = campaignLinkedinAccountEmails
            .map(email => linkedinAccountsMap.get(email))
            .filter(acc => acc?.status);

          if (!validLinkedinAccounts.length) {
            recordLinkedinAccountCapacity({
              action: "blocked",
              reason: "no_valid_linkedin_accounts",
            });
            continue;
          }

          const validLinkedinAccountsMap = new Map(
            validLinkedinAccounts.map(acc => [
              acc.accountToUse._id.toString(),
              acc,
            ])
          );

          const lastLinkedinInvite = lead.lastLinkedinInvite;

          let lastUsedLinkedinAccount = null;
          let assignedLinkedinAccount = null;

          const isLinkedinMessageOrInmail = messageStep.variants[0]?.type
            ? [SequencesType.LINKEDIN_MESSAGE].includes(
                messageStep.variants[0].type
              )
            : ["LINKEDIN MESSAGE"].includes(messageStep.variants[0].subject);

          if (isLinkedinMessageOrInmail && lastLinkedinInvite) {
            lastUsedLinkedinAccount = validLinkedinAccountsMap.get(
              lastLinkedinInvite.from?.toString()
            );

            if (!lastUsedLinkedinAccount) {
              recordLinkedinAccountCapacity({
                action: "blocked",
                reason: "account_removed",
              });
              await LeadsCampaign.findByIdAndUpdate(lead._id, {
                errorMessage: "No LinkedIn account available (Account Removed)",
              });
              continue;
            }

            await LeadsCampaign.updateOne(
              {
                _id: lead._id,
                errorMessage: "No LinkedIn account available (Account Removed)",
              },
              { $set: { errorMessage: null } }
            );
          }

          if (
            lastUsedLinkedinAccount &&
            !usedLinkedinAccounts.has(
              lastUsedLinkedinAccount.accountToUse._id.toString()
            )
          ) {
            const isWithinLimit = await isLinkedinAccountWithinLimit(
              lastUsedLinkedinAccount,
              messageStep.variants[0]?.type || messageStep.variants[0]?.subject
            );

            if (!isWithinLimit) {
              recordLinkedinAccountCapacity({
                action: "blocked",
                reason: "limits_exceeded",
              });
              console.error(
                "\x1b[1m\x1b[31m%s\x1b[0m",
                "LinkedIn account exhausted, skipping lead."
              );
              continue;
            }

            assignedLinkedinAccount = lastUsedLinkedinAccount;
          }

          if (!assignedLinkedinAccount) {
            recordLinkedinAccountCapacity({
              action: "blocked",
              reason: "no_account_selected",
            });
            continue;
          }

          usedLinkedinAccounts.add(
            assignedLinkedinAccount.accountToUse._id.toString()
          );
          recordLinkedinAccountCapacity({
            action: "reserved",
            reason: "followup_account_selected",
          });
          processedLeads.add(lead._id.toString());

          const uniqueId = uuidv4();
          const emailSchedules = await getDynamicSequence({
            id: uniqueId,
            campaignId: campaign._id,
            leadId: lead._id,
            step: messageStep.step,
            variant: messageStep.variants[0],
            customDomainLink: assignedLinkedinAccount.accountToUse?.customDomain?.name,
            account: assignedLinkedinAccount.accountToUse,
            options: campaign.options,
          });

          const scheduleEmailObject = {
            to: lead.email,
            fromEmail: assignedLinkedinAccount.accountToUse?.account_obj?.email || lead.accountToUse?.email,
            type: emailSchedules?.type,
            name: assignedLinkedinAccount.accountToUse?.account_obj?.name,
            unique_id: uniqueId,
            sequence_type: messageStep.variants[0]?.type,
            subject: emailSchedules?.subject,
            body: emailSchedules?.body,
            from: assignedLinkedinAccount.accountToUse._id,
            campaign_id: campaign._id,
            lead_id: lead._id,
            sequence_id: messageStep._id,
            sequence_step: messageStep.step,
            variant_id: messageStep.variants[0]._id,
            linkedInUrl: lead.linkedInUrl || null,
            replyTo: lead.accountToUse?.replyTo || null,
          };

          campaignEmailToBeSent.push(scheduleEmailObject);
          recordLinkedinLifecycle({
            stage: "auto_followup",
            action: "queued",
            reason: "followup_message_due",
          });
        } catch (err) {
          recordLinkedinLifecycle({
            stage: "auto_followup",
            action: "failed",
            reason: err?.name || "lead_processing_error",
          });
          console.error(
            `Error processing lead ${lead._id}:`,
            err?.message || err
          );
        }
      }

      // Process collected emails
      if (campaignEmailToBeSent.length > 0) {
        recordLinkedinLifecycle({
          stage: "auto_followup",
          action: "completed",
          reason: "queued_followups",
        });
        const resultObject = {};
        campaignEmailToBeSent.forEach(item => {
          const { from, campaign_id } = item;
          if (!resultObject[from]) resultObject[from] = {};
          if (!resultObject[from][campaign_id])
            resultObject[from][campaign_id] = [];
          resultObject[from][campaign_id].push(item);
        });

        for (const accountId in resultObject) {
          const campaigns = resultObject[accountId];
          try {
            const error = await checkCampaignsToSendEmail(campaigns);
            if (error) {
              await LeadsCampaign.findByIdAndUpdate(
                { _id: error.lead_id },
                { isRead: false }
              );
            }
          } catch (err) {
            console.error("Error sending campaign emails:", err);
          }
        }
      }

      const batchDelay = 1000 * 60 * 1; // 1 minute
      await new Promise(resolve => setTimeout(resolve, batchDelay));
    } catch (err) {
      recordLinkedinLifecycle({
        stage: "auto_followup",
        action: "failed",
        reason: err?.name || "batch_processing_error",
      });
      console.error("Error processing batch:", err);
      moreData = false;
    }
  }
};

export { startMessageService };
