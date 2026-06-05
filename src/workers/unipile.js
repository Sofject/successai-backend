import mongoose from "mongoose";
import cron from "node-cron";
import LeadsCampaign from "../leads/models/leads-campaign.model.js";
import LeadStatus from "../leads/enum/lead-status.enum.js";
import MultiChannel from "../multiChannel/models/multichannel.model.js";
import {
  recordLinkedinAcceptanceSync,
  recordLinkedinLifecycle,
} from "../linkedin/linkedin-ops-metrics.service.js";

const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const wrapper = async () => {
  const unipile = await import("unipile-node-sdk");
  return unipile;
};

const token = process.env.UNIPILE_ACCESS_TOKEN;
const url = process.env.UNIPILE_DSN;

class UnipileConnector {
  client;

  constructor() {
    this.client = null;
  }

  async connect() {
    if (!this.client) {
      const { UnipileClient } = await wrapper();
      this.client = new UnipileClient(url, token);
    }
    return this.client;
  }

  /**
   * OPTIMIZED: Fetch all leads with related data in ONE aggregation query
   * BEFORE: 1 query for leads + N queries for users + N queries for campaigns + M queries for MultiChannel
   * AFTER: 1 aggregation query that joins everything
   */
  async fetchLeadsWithRelatedData(searchAfter, limitForLeads) {
    const sixHoursAgo = new Date(Date.now() - 6 * 60 * 60 * 1000);

    const pipeline = [
      {
        $match: {
          ...(searchAfter ? { _id: { $gt: searchAfter } } : {}),
          $and: [
            { linkedinStatus: { $elemMatch: { 0: LeadStatus.linkedinInvitationSent } } },
            { linkedinStatus: { $not: { $elemMatch: { 0: LeadStatus.linkedinInvitationAccepted } } } },
            { linkedinStatus: { $not: { $elemMatch: { 0: LeadStatus.linkedinInvitationRejected } } } },
            {
              $or: [
                { lastLinkedInRequestCheck: null },
                { lastLinkedInRequestCheck: { $exists: false } },
                { lastLinkedInRequestCheck: { $lte: sixHoursAgo } },
              ],
            },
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
          pipeline: [
            { $project: { _id: 1, isDeleted: 1 } }
          ],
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
            { $project: { _id: 1, "options.linkedinAccounts": 1 } },
          ],
          as: "campaignDoc",
        },
      },
      { $unwind: { path: "$campaignDoc", preserveNullAndEmptyArrays: true } },
      {
        $project: {
          _id: 1,
          campaign: 1,
          createdBy: 1,
          linkedInUrl: 1,
          linkedinStatus: 1,
          userDoc: 1,
          campaignDoc: 1,
          linkedinAccounts: "$campaignDoc.options.linkedinAccounts",
        },
      },
    ];

    const leads = await LeadsCampaign.aggregate(pipeline).exec();
    
    const allEmails = new Set();
    leads.forEach(lead => {
      const linkedinAccounts = lead.linkedinAccounts || [];
      linkedinAccounts.forEach(emailRaw => {
        const email = emailRaw.split(" ")[0].trim().toLowerCase();
        allEmails.add(email);
      });
    });

    const multiChannelAccounts = allEmails.size > 0
      ? await MultiChannel.find(
          { "account_obj.email": { $in: Array.from(allEmails) } },
          { account_id: 1, "account_obj.email": 1 }
        ).lean()
      : [];
    
    const multiChannelMap = new Map(
      multiChannelAccounts.map(mc => [
        mc.account_obj?.email?.toLowerCase(),
        mc
      ])
    );

    return { leads, multiChannelMap };
  }

  /**
   * OPTIMIZED: Process lead with all data already embedded
   * No database queries needed inside this function
   */
  async processLead(lead, multiChannelMap) {
    if (lead.userDoc?.isDeleted) {
      recordLinkedinAcceptanceSync({ action: "skipped", reason: "user_deleted" });
      return [];
    }
    if (!lead.campaignDoc) {
      recordLinkedinAcceptanceSync({ action: "skipped", reason: "campaign_inactive_or_missing" });
      return [];
    }

    const leadPublicIdentifier = lead.linkedInUrl?.split("/").filter(Boolean).pop();
    if (!leadPublicIdentifier) {
      recordLinkedinAcceptanceSync({ action: "skipped", reason: "no_linkedin_url" });
      return [];
    }

    const linkedinAccounts = lead.linkedinAccounts || [];
    if (!linkedinAccounts.length) {
      recordLinkedinAcceptanceSync({ action: "skipped", reason: "no_linkedin_accounts_configured" });
      return [];
    }

    const batchUpdateQuery = [];

    for (const emailRaw of linkedinAccounts) {
      const email = emailRaw.split(" ")[0].trim().toLowerCase();
      
      const MultiChannelData = multiChannelMap.get(email);
      if (!MultiChannelData?.account_id) {
        recordLinkedinAcceptanceSync({ action: "skipped", reason: "account_removed" });
        continue;
      }

      let profile = null;

      try {
        recordLinkedinAcceptanceSync({ action: "checked", reason: "profile_lookup" });
        profile = await this.client.users.getProfile({
          account_id: MultiChannelData.account_id,
          identifier: leadPublicIdentifier,
        });
      } catch (err) {
        if (err.body?.status === 429) {
          recordLinkedinAcceptanceSync({ action: "failed", reason: "rate_limited" });
          console.warn(`429 Rate limit hit for ${email}. Pausing all requests for 20 minutes.`);
          await delay(20 * 60 * 1000);
          break;
        } else if (err.body?.status === 404) {
          recordLinkedinAcceptanceSync({ action: "skipped", reason: "profile_not_found" });
          break;
        } else {
          recordLinkedinAcceptanceSync({ action: "failed", reason: err?.body?.status || err?.name || "lookup_error" });
          throw err;
        }
      }

      const flatStatuses = (lead.linkedinStatus || []).map((s) => s[0]);

      // ACCEPTED
      if (profile?.is_relationship) {
        const shouldUpdateAccepted =
          flatStatuses.includes(LeadStatus.linkedinInvitationSent) &&
          !flatStatuses.includes(LeadStatus.linkedinInvitationAccepted) &&
          !flatStatuses.includes(LeadStatus.linkedinInvitationRejected);

        if (shouldUpdateAccepted) {
          recordLinkedinAcceptanceSync({ action: "accepted", reason: "relationship_detected" });
          batchUpdateQuery.push({
            updateOne: {
              filter: {
                _id: lead._id,
                "linkedinStatus.0": {
                  $nin: [LeadStatus.linkedinInvitationAccepted, LeadStatus.linkedinInvitationRejected],
                },
              },
              update: {
                $push: {
                  linkedinStatus: [LeadStatus.linkedinInvitationAccepted, new Date()],
                },
                isRead: true,
                status: LeadStatus.Contacted,
              },
            },
          });
        }
      }

      // REJECTED
      else if (["IGNORED", "WITHDRAW"].includes(profile?.invitation?.status)) {
        const shouldUpdateRejected = !flatStatuses.includes(LeadStatus.linkedinInvitationRejected);

        if (shouldUpdateRejected) {
          recordLinkedinAcceptanceSync({ action: "rejected", reason: profile?.invitation?.status || "rejected" });
          batchUpdateQuery.push({
            updateOne: {
              filter: {
                _id: lead._id,
                "linkedinStatus.0": {
                  $nin: [LeadStatus.linkedinInvitationAccepted, LeadStatus.linkedinInvitationRejected],
                },
              },
              update: {
                $push: {
                  linkedinStatus: [LeadStatus.linkedinInvitationRejected, new Date()],
                },
                isRead: true,
              },
            },
          });
        }
      }

      const requestDelay = 2 * 60 * 1000;
      await delay(requestDelay);
    }

    return batchUpdateQuery;
  }

  /**
   * OPTIMIZED: Batch update lastLinkedInRequestCheck for all processed leads
   * BEFORE: 1 update query PER lead (N queries)
   * AFTER: 1 bulk update for ALL leads
   */
  async batchUpdateLastCheckTime(leadIds) {
    if (!leadIds.length) return;

    await LeadsCampaign.updateMany(
      { _id: { $in: leadIds } },
      { $set: { lastLinkedInRequestCheck: new Date() } }
    );
  }

  async processAllLeads() {
    await this.connect();
    recordLinkedinLifecycle({
      stage: "acceptance_sync",
      action: "tick_started",
      reason: "cron",
    });

    const limitForLeads = 100;
    let searchAfter = null;
    let moreData = true;

    while (moreData) {
      try {
        const { leads, multiChannelMap } = await this.fetchLeadsWithRelatedData(
          searchAfter,
          limitForLeads
        );

        if (!leads.length) {
          recordLinkedinLifecycle({
            stage: "acceptance_sync",
            action: "completed",
            reason: "no_due_leads",
          });
          moreData = false;
          break;
        }

        searchAfter = leads[leads.length - 1]._id;

        const allBatchQueries = [];
        const processedLeadIds = [];

        for (const lead of leads) {
          try {
            const batchQueries = await this.processLead(lead, multiChannelMap);
            if (batchQueries.length) allBatchQueries.push(...batchQueries);
            
            processedLeadIds.push(lead._id);

            const leadDelay = 30 * 1000;
            await delay(leadDelay);
          } catch (err) {
            console.error(`Error processing lead ${lead._id}:`, err);
          }
        }

        if (allBatchQueries.length) {
          await LeadsCampaign.bulkWrite(allBatchQueries, { ordered: false });
        }

        await this.batchUpdateLastCheckTime(processedLeadIds);

        const batchDelay = 15 * 60 * 1000;
        await delay(batchDelay);

      } catch (err) {
        recordLinkedinLifecycle({
          stage: "acceptance_sync",
          action: "failed",
          reason: err?.name || "batch_processing_error",
        });
        console.error("Error processing batch:", err);
        moreData = false;
      }
    }
  }
}

let isCronRunning = false;

const mainUnipile = async () => {
  try {
    await mongoose.connect(process.env.DB_URL, {
      useNewUrlParser: true,
      useUnifiedTopology: true,
    });

    console.log("MongoDB connected, starting cron...");

    const unipileConnector = new UnipileConnector();

    cron.schedule("*/30 * * * *", async () => {
      if (isCronRunning) return;

      isCronRunning = true;
      try {
        await unipileConnector.processAllLeads();
      } catch (err) {
        console.error("Error during cron execution:", err);
      } finally {
        isCronRunning = false;
      }
    });

    if (!isCronRunning) {
      isCronRunning = true;
      await unipileConnector.processAllLeads();
      isCronRunning = false;
    }
  } catch (err) {
    console.error("Error in main:", err);
  }
};

export { mainUnipile };
