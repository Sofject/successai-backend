import moment from "moment-timezone";
import * as campaignsService from "./campaign.service.js";
import CampaignStatus from "./enum/campaign-status.enum.js";
import SortBy from "./enum/sort-by.enum.js";
import HttpErrors from "http-errors";
import * as billingService from "../billing/billing.service.js";
import * as uniboxService from "../unibox/unibox.service.js";
import * as utils from "../common/utils/utils.js";
import mongoose from "mongoose";
import * as warmupsService from "../warmup/warmup.service.js";
import Campaign from "./models/campaign.model.js";
import LeadCampaignSaved from "../leads/models/leads.saved.campaign.model.js";
import CampaignEmail from "./models/campaign-email.model.js";
import WorkspacePlan from "../billing/models/workspace-plan.model.js";
import { updateOnboardingAttributes } from "../common/utils/intercom.js";
import { LEAD_SOURCE } from "./enum/lead-source.enum.js";
import  LeadStatus  from "../leads/enum/lead-status.enum.js";
import Sentry, { setTag, logger } from "../common/utils/sentry.js";
import { enqueueCampaignScheduleForWorkspace } from "../workers/campaignQueue.js";
import Account from "../account/models/account.model.js";
import {
  getCampaignDeliverabilityReadinessForCampaign,
  buildCampaignLaunchReadinessSummary,
  shouldBlockCampaignLaunchFromDeliverability,
} from "../campaign-v2/campaign-deliverability-readiness.service.js";

const TRACKING_PIXEL_GIF = Buffer.from(
  "R0lGODlhAQABAPAAAAAAAAAAACH5BAEAAAAALAAAAAABAAEAAAICRAEAOw==",
  "base64"
);

function sendTrackingPixel(res) {
  return res
    .status(200)
    .set({
      "Content-Type": "image/gif",
      "Content-Length": String(TRACKING_PIXEL_GIF.length),
      "Cache-Control": "no-store, no-cache, must-revalidate, proxy-revalidate, max-age=0",
      Pragma: "no-cache",
      Expires: "0",
      "Surrogate-Control": "no-store",
    })
    .send(TRACKING_PIXEL_GIF);
}

async function triggerCampaignIntakeWakeup(workspaceId, context = {}) {
  if (!workspaceId) return;
  try {
    await enqueueCampaignScheduleForWorkspace(workspaceId, context);
  } catch (error) {
    rollbar.warning("Failed to enqueue campaign intake wakeup", {
      workspaceId: String(workspaceId),
      ...context,
      error: error?.message || error,
    });
  }
}

export const saveLeadsToCampaign = async (req, res) => {
  return Sentry.startSpan(
    {
      op: "campaign.controller.saveLeadsToCampaign",
      name: "Save Leads To Campaign",
      attributes: {
        campaignId: req.body?.CampaignId,
        workspaceId: req.body?.WorkSpaceId,
      },
    },
    async (span) => {
      setTag("module", "campaign");
      setTag("action", "save-leads");
      span.setAttribute("userId", req.user?._id || req.user?.id);
      span.setAttribute("workspaceId", req.body?.WorkSpaceId);

      const { leadIds, profileData, userId, leadCount, CampaignId, WorkSpaceId } = req.body;

      if (!WorkSpaceId || !Array.isArray(leadIds) || leadIds.length === 0) {
        throw new HttpErrors.BadRequest("Campaign ID and lead IDs are required.");
      }

      const workspacePlan = await WorkspacePlan.findOne({ workspace: WorkSpaceId });
      const planUsage = workspacePlan.planUsage;

      if (!planUsage) {
        throw new HttpErrors.NotFound("Plan usage not found for the given workspace ID.");
      }

      const calculatedLeadCount = leadIds.length;
      const totalLeadCount = leadCount || calculatedLeadCount;
      span.setAttribute("leadCount", totalLeadCount);

      if (planUsage.leadsCredits < totalLeadCount) {
        throw new HttpErrors.BadRequest("Insufficient lead credits to save leads to the campaign.");
      }

      const newLeadCampaign = new LeadCampaignSaved({
        data: profileData,
        campaign: CampaignId,
        leadIds: leadIds,
        status: "pending",
        user: userId,
        workspaceId: WorkSpaceId,
      });

      const savedCampaign = await newLeadCampaign.save();

      (async () => {
        try {
          const isPartnerUser = req.user?.isPartner || req.user?.partnerAccountId;
          await updateOnboardingAttributes(req.user?.email, "campaign_reviewed", true, isPartnerUser);
        } catch (error) {
          logger.error("Error updating onboarding attributes", {
            message: error?.message,
            stack: error?.stack,
            userId: req.user?._id?.toString?.() || req.user?.id,
          });
        }
      })();

      if (savedCampaign) {
        planUsage.leadsCredits -= totalLeadCount;
        await planUsage.save();
      }

      logger.info("Leads saved to campaign successfully", {
        campaignId: CampaignId,
        workspaceId: WorkSpaceId,
        leadCount: totalLeadCount,
      });

      return res.status(201).json(savedCampaign);
    },
  );
};

export const checkForDuplicates = async (req, res) => {
  return Sentry.startSpan(
    {
      op: "campaign.controller.checkForDuplicates",
      name: "Check For Duplicates",
    },
    async (span) => {
      setTag("module", "campaign");
      setTag("action", "check-duplicates");
      span.setAttribute("userId", req.user?._id || req.user?.id);

      const { leadIds } = req.body;
      const uniqueLeadIds = [...new Set(leadIds)];
      span.setAttribute("leadCount", uniqueLeadIds.length);

      const existingLeads = await LeadCampaignSaved.find({
        $or: [
          { leadIds: { $in: uniqueLeadIds } },
          { "data.id": { $in: uniqueLeadIds } },
        ],
      }).lean();
      const existingLeadIds = existingLeads.flatMap((lead) => lead.leadIds);
      const existingDataIds = existingLeads.flatMap((lead) => lead.data.map((item) => item.id));
      const allExistingIds = [...new Set([...existingLeadIds, ...existingDataIds])];
      const duplicateLeadIds = allExistingIds.filter((id) => uniqueLeadIds.includes(id));
      if (duplicateLeadIds.length === uniqueLeadIds.length) {
        throw new HttpErrors.BadRequest("All entries are duplicates");
      }

      const nonDuplicateLeadIds = uniqueLeadIds.filter((id) => !duplicateLeadIds.includes(id));
      if (nonDuplicateLeadIds.length > 0) {
        logger.info("Non-duplicate leads found", { count: nonDuplicateLeadIds.length });
        return res.status(200).json({
          message: "Non-duplicate entries found",
          nonDuplicateLeadIds,
        });
      } else {
        throw new HttpErrors.BadRequest("No non-duplicate entries available to save");
      }
    },
  );
};

export async function createCampaign(req, res) {
  return Sentry.startSpan(
    {
      op: "campaign.controller.createCampaign",
      name: "Create Campaign",
      attributes: {
        userId: req.user?._id?.toString(),
        workspaceId: req.body?.workspaceId,
      },
    },
    async (span) => {
      setTag("module", "campaign");
      setTag("action", "create");
      span.setAttribute("userId", req.user?._id || req.user?.id);
      span.setAttribute("workspaceId", req.body?.workspaceId);

      const campaign = await campaignsService.createCampaign(
        req.body.name,
        req.user,
        req.body.tz,
        req.body.tzFormat,
        req?.body?.workspaceId,
      );

      const message = campaign === true ? "Campaign with same name already exists" : "Campaign created";

      if (campaign !== true) {
        await campaignsService.createCampaignLog({
          campaignId: campaign.id,
          logMessage: `${message} with name "${campaign.name}"`,
        });
      }

      logger.info("Campaign created successfully", {
        userId: req.user?._id,
        workspaceId: req.body?.workspaceId,
        campaignId: campaign === true ? undefined : campaign?.id,
      });

      return res.send({ message, campaign });
    },
  );
}

export async function duplicateCampaign(req, res) {
  return Sentry.startSpan(
    {
      op: "campaign.controller.duplicateCampaign",
      name: "Duplicate Campaign",
      attributes: {
        campaignId: req.body?.campaignId,
        workspaceId: req?.workspace?._id?.toString(),
      },
    },
    async (span) => {
      setTag("module", "campaign");
      setTag("action", "duplicate");
      span.setAttribute("userId", req.user?._id || req.user?.id);
      span.setAttribute("workspaceId", req?.workspace?._id);

      const { newName, keepSchedule, includeLeads, campaignId } = req.body;

      try {
        // Production-level error handling for campaign duplication
        const campaign = await campaignsService.duplicateCampaign(
          newName,
          keepSchedule,
          includeLeads,
          campaignId,
          req?.workspace?._id,
        );

        await campaignsService.createCampaignLog({
          campaignId: campaign.id,
          logMessage: `Campaign duplicated with name "${campaign.name}"`,
        });

        logger.info("Campaign duplicated successfully", {
          originalId: campaignId,
          newCampaignId: campaign.id,
          newCampaignName: newName,
          keepSchedule,
          includeLeads,
          workspaceId: req?.workspace?._id?.toString(),
          userId: req.user?._id?.toString() || req.user?.id,
        });

        return res.send({ message: "Campaign duplicated", campaign });
      } catch (error) {
        // Enhanced error logging for debugging
        logger.error("Failed to duplicate campaign", {
          error: error.message,
          stack: error.stack,
          campaignId,
          newName,
          keepSchedule,
          includeLeads,
          workspaceId: req?.workspace?._id?.toString(),
          userId: req.user?._id?.toString() || req.user?.id,
        });

        // Provide user-friendly error messages
        if (error.message.includes("same name already exists")) {
          throw new HttpErrors.Conflict("A campaign with this name already exists. Please choose a different name.");
        } else if (error.message.includes("not found")) {
          throw new HttpErrors.NotFound("The original campaign could not be found.");
        } else if (error.message.includes("start date") || error.message.includes("startDate")) {
          throw new HttpErrors.BadRequest("Failed to set valid dates for the duplicated campaign. Please contact support.");
        } else {
          // Re-throw the original error for other cases
          throw error;
        }
      }
    },
  );
}

export async function getCampaign(req, res) {
  return Sentry.startSpan(
    {
      op: "campaign.controller.getCampaign",
      name: "Get Campaign",
      attributes: { campaignId: req.params.id },
    },
    async (span) => {
      setTag("module", "campaign");
      setTag("action", "get-one");
      const userId = req.user?._id || req.user?.id;
      const workspaceId = req?.workspace?._id;
      span.setAttribute("userId", userId);
      span.setAttribute("workspaceId", workspaceId);

      const campaign = await campaignsService.getCampaignById(req.params.id, req?.workspace);
      span.setAttribute("campaignFound", !!campaign);
      if (!campaign) {
        logger.warn("Campaign not found", {
          campaignId: req.params.id,
          userId: userId?.toString?.() || userId,
          workspaceId: workspaceId?.toString?.() || workspaceId,
        });
        throw new HttpErrors.NotFound("Campaign not found");
      }

      logger.info("Campaign fetched successfully", {
        campaignId: req.params.id,
        userId: userId?.toString?.() || userId,
        workspaceId: workspaceId?.toString?.() || workspaceId,
        status: campaign?.status,
      });
      return res.send(campaign);
    },
  );
}

export async function getCampaigns(req, res) {
  return Sentry.startSpan(
    {
      op: "campaign.controller.getCampaigns",
      name: "Get Campaigns",
      attributes: {
        workspaceId: req.query?.workspaceId,
        userId: req.user?._id?.toString(),
      },
    },
    async (span) => {
      setTag("module", "campaign");
      setTag("action", "get-all");
      span.setAttribute("userId", req.user?._id || req.user?.id);
      span.setAttribute("workspaceId", req.query?.workspaceId);

      const {
        search,
        filter,
        sortBy = SortBy.Date,
        offset = 0,
        limit = 15,
        unibox = false,
        zone,
        option = false,
        workspaceId,
      } = req.query;

      const query = {
        name: new RegExp(search?.replace(/[^a-zA-Z0-9]/g, "\\$&"), "i"),
        workspaceId: workspaceId,
      };

      const queryForCount = {
        workspaceId: workspaceId,
      };

      if (filter) query.status = filter;

      const options = {
        offset,
        limit,
        sort: sortBy,
        collation: { locale: "en", strength: 2 },
      };
      let start;
      let end;
      if (!unibox) {
        start = moment().tz(zone).subtract(7, "days").valueOf();
        end = moment().tz(zone).valueOf();
      }

      const campaigns = await campaignsService.getCampaignsPaginated(query, options);

      if (unibox && option) {
        const campaigns = await campaignsService.getAllCampaign(query, options);
        return res.send({ updatedEmail: campaigns });
      }

      if (unibox) {
        const allCampaigns = await campaignsService.getCampaignsPaginated(query, options);

        const campaignIds = allCampaigns.docs.map((c) => c._id);
        const unreadCounts = await CampaignEmail.aggregate([
          {
            $match: {
              campaign_id: { $in: campaignIds },
              portal_email_opened: false,
              email_replied: true,
              isDeleted: { $ne: true },
            },
          },
          { $group: { _id: "$campaign_id", count: { $sum: 1 } } },
        ]);
        const countMap = Object.fromEntries(unreadCounts.map((u) => [u._id.toString(), u.count]));
        const campaignsWithUnreadCount = allCampaigns.docs.map((campaign) => ({
          ...campaign._doc,
          actualUnreadCount: countMap[campaign._id.toString()] || 0,
        }));

        span.setAttribute("count", campaignsWithUnreadCount.length);

        logger.info("Campaigns with unread count fetched", {
          workspaceId,
          count: campaignsWithUnreadCount.length,
        });

        return res.send({ docs: campaignsWithUnreadCount, total: allCampaigns.totalDocs });
      }

      await Promise.all(
        campaigns.docs.map(async (campaign) => {
          const allData = true;
          campaign.analytics = await campaignsService.getCampaignAnalyticsGraphData(
            campaign._id,
            start,
            end,
            zone,
            allData,
          );
          campaign.schedules = await campaignsService.getSchedule({ campaign: campaign._id });
        }),
      );

      span.setAttribute("count", campaigns.docs?.length);

      logger.info("Campaigns fetched successfully", {
        workspaceId,
        count: campaigns.docs?.length,
        total: campaigns.totalDocs,
      });

      return res.send(campaigns);
    },
  );
}

export async function getCampaignNames(req, res) {
  return Sentry.startSpan(
    {
      op: "campaign.controller.getCampaignNames",
      name: "Get Campaign Names",
      attributes: { workspaceId: req?.workspace?._id?.toString() },
    },
    async (span) => {
      setTag("module", "campaign");
      setTag("action", "get-names");
      span.setAttribute("userId", req.user?._id || req.user?.id);
      span.setAttribute("workspaceId", req?.workspace?._id);

      const campaigns = await campaignsService.getCampaignNames(req.workspace);
      logger.info("Campaign names fetched", { workspaceId: req?.workspace?._id, count: campaigns?.length });
      return res.send(campaigns);
    },
  );
}

export async function getAccountAnalytics(req, res) {
  return Sentry.startSpan(
    {
      op: "campaign.controller.getAccountAnalytics",
      name: "Get Account Analytics",
      attributes: { workspaceId: req.query?.workspaceId },
    },
    async (span) => {
      setTag("module", "campaign");
      setTag("action", "analytics-account");
      span.setAttribute("userId", req.user?._id || req.user?.id);
      span.setAttribute("workspaceId", req.query?.workspaceId);

      const { start, end, filter, workspaceId } = req.query;
      const data = await campaignsService.getAccountAnalytics(start, end, filter, workspaceId);
      logger.info("Account analytics fetched", { workspaceId });
      return res.send(data);
    },
  );
}

export async function getCampaignAnalyticsGraphData(req, res) {
  return Sentry.startSpan(
    {
      op: "campaign.controller.getCampaignAnalyticsGraphData",
      name: "Get Campaign Analytics Graph Data",
      attributes: { campaignId: req.params.id },
    },
    async (span) => {
      setTag("module", "campaign");
      setTag("action", "analytics-graph");
      span.setAttribute("userId", req.user?._id || req.user?.id);
      span.setAttribute("workspaceId", req?.workspace?._id);
      span.setAttribute("campaignId", req.params.id);

      const { start, end, userTimezone } = req.query;
      const data = await campaignsService.getCampaignAnalyticsGraphData(req.params.id, start, end, userTimezone);
      logger.info("Campaign analytics graph data fetched", { campaignId: req.params.id });
      return res.send(data);
    },
  );
}

export async function getSingleCampaign(req, res) {
  return Sentry.startSpan(
    {
      op: "campaign.controller.getSingleCampaign",
      name: "Get Single Campaign",
      attributes: { campaignId: req.params.id },
    },
    async (span) => {
      setTag("module", "campaign");
      setTag("action", "get-single");
      span.setAttribute("userId", req.user?._id || req.user?.id);
      span.setAttribute("campaignId", req.params.id);

      const id = req.params.id;
      const campaign = await campaignsService.getSingleCampaign(id);
      logger.info("Single campaign fetched", { campaignId: id });
      return res.send(campaign);
    },
  );
}

export async function updateCampaign(req, res) {
  return Sentry.startSpan(
    {
      op: "campaign.controller.updateCampaign",
      name: "Update Campaign",
      attributes: { campaignId: req.params.id },
    },
    async (span) => {
      setTag("module", "campaign");
      setTag("action", "update");
      span.setAttribute("userId", req.user?._id || req.user?.id);
      span.setAttribute("workspaceId", req?.workspace?._id);
      span.setAttribute("campaignId", req.params.id);

      const updatedCampaign = await campaignsService.updateCampaign(req.params.id, req.body);
      logger.info("Campaign updated", { campaignId: req.params.id });
      return res.send({ message: "Campaign updated", campaign: updatedCampaign });
    },
  );
}

export async function pauseCampaign(req, res) {
  const updatedCampaign = await campaignsService.updateCampaign(req.params.id, {
    status: CampaignStatus.Paused,
  });
  const message = "Campaign paused";
  await campaignsService.createCampaignLog({
    campaignId: updatedCampaign.id,
    logMessage: message
  });
  await campaignsService.createCampaignMailboxActivityLogs({
    campaignId: updatedCampaign.id,
    logMessage: `Campaign "${updatedCampaign?.name || updatedCampaign?.id}" paused`,
    fallbackCreatedBy: req.user?._id || req.user?.id,
  });
  res.send({ message, campaign: updatedCampaign });
}

export async function resumeCampaign(req, res) {
  return Sentry.startSpan(
    {
      op: "campaign.controller.resumeCampaign",
      name: "Resume Campaign",
      attributes: { campaignId: req.params.id },
    },
    async (span) => {
      setTag("module", "campaign");
      setTag("action", "resume");
      span.setAttribute("userId", req.user?._id || req.user?.id);
      span.setAttribute("workspaceId", req?.workspace?._id);
      span.setAttribute("campaignId", req.params.id);

  const campaign = await campaignsService.getCampaign({ _id: new mongoose.Types.ObjectId(req.params.id), status: CampaignStatus.Error });

  if (campaign) throw new HttpErrors.BadRequest("Account issue detected. Fix it to auto-activate your campaign.");

  const campaignDoc = await Campaign.findById(req.params.id).select("_id workspaceId options.emailAccounts").lean();
  const emailAccounts = campaignDoc?.options?.emailAccounts || [];
  if (emailAccounts.length > 0) {
    const dnsBlockedCount = await Account.countDocuments({
      email: { $in: emailAccounts },
      accountError: /DNS check failed/,
    });
    if (dnsBlockedCount > 0) {
      throw new HttpErrors.BadRequest(
        'Cannot resume campaign. One or more sending accounts have DNS configuration errors. Fix the DNS records at your domain registrar and run "Test Domain Setup" to clear the error.'
      );
    }
  }

  const deliverabilityReadiness = await getCampaignDeliverabilityReadinessForCampaign(campaignDoc);
  const launchReadiness = buildCampaignLaunchReadinessSummary(deliverabilityReadiness);

  if (shouldBlockCampaignLaunchFromDeliverability(deliverabilityReadiness)) {
    return res.status(400).send({
      message: launchReadiness?.message || "Campaign resume blocked by deliverability readiness checks",
      launch: null,
      launchReadiness,
      deliverabilityReadiness,
    });
  }

  const updatedCampaign = await campaignsService.updateCampaign(req.params.id, {
    status: CampaignStatus.Active,
    errorMsg: "",
    isLaunched: true,
  });
  const message = "Campaign resumed";
  await campaignsService.createCampaignLog({
    campaignId: updatedCampaign.id,
    logMessage: message
  });
  await campaignsService.createCampaignMailboxActivityLogs({
    campaignId: updatedCampaign.id,
    logMessage: `Campaign "${updatedCampaign?.name || updatedCampaign?.id}" resumed`,
    fallbackCreatedBy: req.user?._id || req.user?.id,
  });
  await triggerCampaignIntakeWakeup(req?.workspace?._id || updatedCampaign?.workspaceId, {
    source: "campaign_resume",
    campaignId: String(updatedCampaign?._id || updatedCampaign?.id || req.params.id),
  });
  res.send({ message, campaign: updatedCampaign });
      return { message, campaign: updatedCampaign };
    }
  );
}

export async function deleteCampaign(req, res) {
  return Sentry.startSpan(
    {
      op: "campaign.controller.deleteCampaign",
      name: "Delete Campaign",
      attributes: { campaignId: req.params.id },
    },
    async (span) => {
      setTag("module", "campaign");
      setTag("action", "delete");
      span.setAttribute("userId", req.user?._id || req.user?.id);
      span.setAttribute("workspaceId", req?.workspace?._id);
      span.setAttribute("campaignId", req.params.id);

      const campaign = await campaignsService.deleteCampaign(req.params.id);
      const message = "Campaign deleted";
      await campaignsService.createCampaignLog({
        campaignId: campaign.id,
        logMessage: message,
      });
      logger.info("Campaign deleted", { campaignId: campaign.id });
      return res.send({ message, campaign });
    },
  );
}

export async function createLeads(req, res) {
  return Sentry.startSpan(
    {
      op: "campaign.controller.createLeads",
      name: "Create Leads",
      attributes: {
        campaignId: req.params.id,
        source: req.body?.source,
        checkDuplicates: req.body?.checkDuplicates,
      },
    },
    async (span) => {
      setTag("module", "campaign");
      setTag("action", "create-leads");
      span.setAttribute("userId", req.user?._id || req.user?.id);
      span.setAttribute("workspaceId", req?.workspace?._id);
      span.setAttribute("campaignId", req.params.id);

      const { source, checkDuplicates } = req.body;
      const createdLeads = await campaignsService.createLeads(req.body, req.params.id, req.user);
      const {
        leadsResponse,
        blockLeadsCount,
        bouncedLeadsCount,
        globalBlockedLeadsCount,
        leadWorker,
        verifyLeads = false,
      } = createdLeads;

      const sourceMessage = source && LEAD_SOURCE[source.toUpperCase()] ? `from ${LEAD_SOURCE[source.toUpperCase()]}` : "";
      const duplicateStatus = `Duplicate check ${checkDuplicates ? "enabled" : "disabled"}`;
      const addedCount = leadsResponse?.length || 0;
      const headline =
        addedCount > 0
          ? `📥 Added ${addedCount} leads ${sourceMessage}.`
          : `📥 Upload attempted but 0 leads were added ${sourceMessage}.`;

      if (leadsResponse.length > 0) {
        const logMessage = `Upload Summary:
  ${headline}
  📝 Duplicate emails detected: ${duplicateStatus}.
  ✔️ Verified leads: ${verifyLeads}.
  ⛔ Blocked leads: ${blockLeadsCount}.
  📬 Bounced emails: ${bouncedLeadsCount}.
  🌐 Globally blocked leads: ${globalBlockedLeadsCount}.`;

        await campaignsService.createCampaignLog({
          campaignId: req.params.id,
          logMessage,
        });
        await triggerCampaignIntakeWakeup(req?.workspace?._id, {
          source: "campaign_leads_added",
          campaignId: String(req.params.id),
          leadCount: leadsResponse.length,
        });

        span.setAttribute("leadCount", leadsResponse?.length);
        logger.info("Leads created for campaign", {
          campaignId: req.params.id,
          count: leadsResponse?.length,
        });
      }

      return res.send({
        message: `Leads Added: ${leadsResponse.length}`,
        createdLeads: leadsResponse,
        blockLeadsCount,
        globalBlockedLeadsCount,
        leadWorker,
      });
    },
  );
}

export async function duplicateCheck(req, res) {
  const createdLeads = await campaignsService.duplicateCheck(
    req.body,
    req.params.id,
    req.user._id
  );
  const {
    emailCampaignCount,
    duplicateEmailsCount,
    invalidEmailCount,
    uploadedCount,
    leads,
  } = createdLeads;
  if (uploadedCount > 0) {
    const logMessage = `📤 Upload Summary:
  ✅ ${uploadedCount} leads uploaded successfully,
  ⚠️ ${emailCampaignCount} duplicate emails already existed,
  🔄 ${duplicateEmailsCount} duplicates found within this upload,
  ❌ ${invalidEmailCount} invalid email addresses were skipped,
  📊 Total leads processed: ${leads.length}`;

    await campaignsService.createCampaignLog({
      campaignId: req.params.id,
      logMessage,
    });
  }
  res.send({ createdLeads });
}

export async function getLeads(req, res) {
  return Sentry.startSpan(
    {
      op: "campaign.controller.getLeads",
      name: "Get Leads",
      attributes: {
        campaignId: req.params.id,
        filter: req.query?.filter,
        selection: req.query?.selection,
      },
    },
    async (span) => {
      setTag("module", "campaign");
      setTag("action", "get-leads");
      span.setAttribute("userId", req.user?._id || req.user?.id);
      span.setAttribute("workspaceId", req?.workspace?._id);
      span.setAttribute("campaignId", req.params.id);

      const { search, filter, offset = 0, limit = 15, selection = false } = req.query;

      const query = {
        $or: [
          { firstName: new RegExp(search?.replace(/[^a-zA-Z0-9]/g, "\\$&"), "i") },
          { lastName: new RegExp(search?.replace(/[^a-zA-Z0-9]/g, "\\$&"), "i") },
          { email: new RegExp(search?.replace(/[^a-zA-Z0-9]/g, "\\$&"), "i") },
        ],
        campaign: req.params.id,
      };

      const statusFilters = {
        [LeadStatus.linkedinInvitationSent]: LeadStatus.linkedinInvitationSent,
        [LeadStatus.linkedinInvitationAccepted]: LeadStatus.linkedinInvitationAccepted,
        [LeadStatus.linkedinInvitationNotSent]: LeadStatus.linkedinInvitationNotSent,
        [LeadStatus.linkedinMessageSent]: LeadStatus.linkedinMessageSent,
        [LeadStatus.linkedinInMailSent]: LeadStatus.linkedinInMailSent,
        [LeadStatus.linkedinMessageNotSent]: LeadStatus.linkedinMessageNotSent,
      };

      if (filter) {
        if (filter === "open") {
          query.open = true;
          query.status = { $nin: ["bounced", "not contacted"] };
        } else if (statusFilters[filter]) {
          query.$expr = {
            $eq: [
              { $arrayElemAt: [{ $arrayElemAt: ["$linkedinStatus", -1] }, 0] },
              statusFilters[filter],
            ],
          };
        } else {
          query.status = filter;
        }
      }
      const options = { offset, limit };

      const leads = await campaignsService.getLeadsPaginated(query, options, selection);
      logger.info("Campaign leads fetched", { campaignId: req.params.id });
      return res.send(leads);
    },
  );
}

export async function createSequence(req, res) {
  return Sentry.startSpan(
    {
      op: "campaign.controller.createSequence",
      name: "Create Sequence",
      attributes: { campaignId: req.params.id },
    },
    async (span) => {
      setTag("module", "campaign");
      setTag("action", "create-sequence");
      span.setAttribute("userId", req.user?._id || req.user?.id);
      span.setAttribute("workspaceId", req?.workspace?._id);
      span.setAttribute("campaignId", req.params.id);

      const sequence = await campaignsService.createSequence(req.body, req.params.id, req.user._id, req.user);
      if (sequence.success !== false) {
        const message = `Step ${sequence.step} has been successfully created.`;
        await campaignsService.createCampaignLog({
          campaignId: sequence.campaign,
          logMessage: message,
        });
        logger.info("Sequence created", { campaignId: sequence.campaign, step: sequence.step });
        return res.send({ message, sequence });
      } else {
        return res.send({ message: sequence.message, sequence: null });
      }
    },
  );
}

export async function createVariant(req, res) {
  return Sentry.startSpan(
    {
      op: "campaign.controller.createVariant",
      name: "Create Variant",
      attributes: { sequenceId: req.params.id },
    },
    async (span) => {
      setTag("module", "campaign");
      setTag("action", "create-variant");
      span.setAttribute("userId", req.user?._id || req.user?.id);
      span.setAttribute("workspaceId", req?.workspace?._id);

      //? Logging added in service
      const sequence = await campaignsService.createVariant(req.body, req.params.id);
      logger.info("Variant created", { sequenceId: req.params.id });
      return res.send({ message: "Variant created", sequence });
    },
  );
}

export async function copySequence(req, res) {
  return Sentry.startSpan(
    {
      op: "campaign.controller.copySequence",
      name: "Copy Sequence",
      attributes: { sequenceId: req.params.id },
    },
    async (span) => {
      setTag("module", "campaign");
      setTag("action", "copy-sequence");
      span.setAttribute("userId", req.user?._id || req.user?.id);
      span.setAttribute("workspaceId", req?.workspace?._id);

      const sequence = await campaignsService.copySequence(req.params.id);
      logger.info("Sequence copied", { sequenceId: req.params.id });
      return res.send({ message: "Sequence copied", sequence });
    },
  );
}

export async function copyVariant(req, res) {
  return Sentry.startSpan(
    {
      op: "campaign.controller.copyVariant",
      name: "Copy Variant",
      attributes: { variantId: req.params.id },
    },
    async (span) => {
      setTag("module", "campaign");
      setTag("action", "copy-variant");
      span.setAttribute("userId", req.user?._id || req.user?.id);
      span.setAttribute("workspaceId", req?.workspace?._id);

      const sequence = await campaignsService.copyVariant(req.params.id);
      logger.info("Variant copied", { variantId: req.params.id });
      return res.send(sequence);
    },
  );
}

export async function updateSequence(req, res) {
  return Sentry.startSpan(
    {
      op: "campaign.controller.updateSequence",
      name: "Update Sequence",
      attributes: { sequenceId: req.params.id },
    },
    async (span) => {
      setTag("module", "campaign");
      setTag("action", "update-sequence");
      span.setAttribute("userId", req.user?._id || req.user?.id);
      span.setAttribute("workspaceId", req?.workspace?._id);

      //? Logging added in service
      const sequence = await campaignsService.updateSequence(req.params.id, req.body);
      logger.info("Sequence updated", { sequenceId: req.params.id });
      return res.send({ message: "Sequence updated", sequence });
    },
  );
}

export async function updateVariant(req, res) {
  return Sentry.startSpan(
    {
      op: "campaign.controller.updateVariant",
      name: "Update Variant",
      attributes: { variantId: req.params.id },
    },
    async (span) => {
      setTag("module", "campaign");
      setTag("action", "update-variant");
      span.setAttribute("userId", req.user?._id || req.user?.id);
      span.setAttribute("workspaceId", req?.workspace?._id);

      //? Logging added in service
      const sequence = await campaignsService.updateVariant(req.params.id, req.body);
      logger.info("Variant updated", { variantId: req.params.id });
      return res.send({ message: "Variant updated", sequence });
    },
  );
}

export async function updateSequenceOrder(req, res) {
  return Sentry.startSpan(
    {
      op: "campaign.controller.updateSequenceOrder",
      name: "Update Sequence Order",
      attributes: { sequenceId: req.params.id },
    },
    async (span) => {
      setTag("module", "campaign");
      setTag("action", "update-sequence-order");
      span.setAttribute("userId", req.user?._id || req.user?.id);
      span.setAttribute("workspaceId", req?.workspace?._id);

      const sequence = await campaignsService.updateSequenceOrder(req.params.id, req.body);
        const {fromStep, toStep} = req.body;
        const message = `Sequence order updated from step ${fromStep} to step ${toStep}`;
        await campaignsService.createCampaignLog({
          campaignId: sequence.campaign,
          logMessage: message,
        });
      logger.info("Sequence order updated", { sequenceId: req.params.id, fromStep, toStep });
      return res.send({ message });
    },
  );
}

export async function deleteSequence(req, res) {
  return Sentry.startSpan(
    {
      op: "campaign.controller.deleteSequence",
      name: "Delete Sequence",
      attributes: { sequenceId: req.params.id },
    },
    async (span) => {
      setTag("module", "campaign");
      setTag("action", "delete-sequence");
      span.setAttribute("userId", req.user?._id || req.user?.id);
      span.setAttribute("workspaceId", req?.workspace?._id);

      const { sequence, warningMSG } = await campaignsService.deleteSequence(req.params.id);
      let message;
      if (warningMSG) {
        message = `Step ${sequence.step} sequence deleted and ${warningMSG}`;
      } else {
        message = `Step ${sequence.step} sequence deleted.`;
      }
      await campaignsService.createCampaignLog({
        campaignId: sequence.campaign,
        logMessage: message,
      });
      logger.info("Sequence deleted", { campaignId: sequence.campaign, step: sequence.step });
      return res.send({ message, sequence });
    },
  );
}

export async function deleteVariant(req, res) {
  return Sentry.startSpan(
    {
      op: "campaign.controller.deleteVariant",
      name: "Delete Variant",
      attributes: { variantId: req.params.id },
    },
    async (span) => {
      setTag("module", "campaign");
      setTag("action", "delete-variant");
      span.setAttribute("userId", req.user?._id || req.user?.id);
      span.setAttribute("workspaceId", req?.workspace?._id);

      //? logging added in service
      const sequence = await campaignsService.deleteVariant(req.params.id);
      logger.info("Variant deleted", { variantId: req.params.id });
      return res.send({ message: "Variant deleted", sequence });
    },
  );
}

export async function createSchedule(req, res) {
  return Sentry.startSpan(
    {
      op: "campaign.controller.createSchedule",
      name: "Create Schedule",
      attributes: { campaignId: req.params.id },
    },
    async (span) => {
      setTag("module", "campaign");
      setTag("action", "create-schedule");
      span.setAttribute("userId", req.user?._id || req.user?.id);
      span.setAttribute("workspaceId", req?.workspace?._id);
      span.setAttribute("campaignId", req.params.id);

      const schedule = await campaignsService.createSchedule(req.body, req.params.id, req.user._id, req.user);
      const message = "new schedule created";
      await campaignsService.createCampaignLog({
        campaignId: schedule.campaign,
        logMessage: message,
      });
      logger.info("Schedule created", { campaignId: schedule.campaign });
      return res.send({ message, schedule });
    },
  );
}

export async function updateSchedule(req, res) {
  return Sentry.startSpan(
    {
      op: "campaign.controller.updateSchedule",
      name: "Update Schedule",
      attributes: { scheduleId: req.params.id },
    },
    async (span) => {
      setTag("module", "campaign");
      setTag("action", "update-schedule");
      span.setAttribute("userId", req.user?._id || req.user?.id);
      span.setAttribute("workspaceId", req?.workspace?._id);

      //? logging added in service
      const schedule = await campaignsService.updateSchedule(req.params.id, req.body, req.user);
      logger.info("Schedule updated", { scheduleId: req.params.id });
      return res.send({ message: "Schedule updated", schedule });
    },
  );
}

export async function deleteSchedule(req, res) {
  return Sentry.startSpan(
    {
      op: "campaign.controller.deleteSchedule",
      name: "Delete Schedule",
      attributes: { scheduleId: req.params.id },
    },
    async (span) => {
      setTag("module", "campaign");
      setTag("action", "delete-schedule");
      span.setAttribute("userId", req.user?._id || req.user?.id);
      span.setAttribute("workspaceId", req?.workspace?._id);

      const result = await campaignsService.deleteSchedule(req.params.id);
      if (result?.message) {
        return res.send({ message: result?.message });
      }
      const message = "Schedule deleted";
      await campaignsService.createCampaignLog({
        campaignId: result.campaign,
        logMessage: `"${result.name}" ${message}`,
      });

      logger.info("Schedule deleted", { scheduleId: req.params.id });
      return res.send({ message, schedule: result });
    },
  );
}

export async function getTemplates(req, res) {
  return Sentry.startSpan(
    {
      op: "campaign.controller.getTemplates",
      name: "Get Templates",
    },
    async (span) => {
      setTag("module", "campaign");
      setTag("action", "get-templates");
      span.setAttribute("userId", req.user?._id || req.user?.id);
      span.setAttribute("workspaceId", req?.workspace?._id);

      const templates = await campaignsService.getTemplates();
      logger.info("Templates fetched", { count: templates?.length });
      return res.send(templates);
    },
  );
}

export async function createTemplates(req, res) {
  return Sentry.startSpan(
    {
      op: "campaign.controller.createTemplates",
      name: "Create Templates",
    },
    async (span) => {
      setTag("module", "campaign");
      setTag("action", "create-templates");
      span.setAttribute("userId", req.user?._id || req.user?.id);
      span.setAttribute("workspaceId", req?.workspace?._id);

      const templates = await campaignsService.createTemplates(req.body, req.user);
      logger.info("Template created", { userId: req.user?._id });
      return res.send({
        message: "Template Created",
        templates,
      });
    },
  );
}

export async function setOptions(req, res) {
  return Sentry.startSpan(
    {
      op: "campaign.controller.setOptions",
      name: "Set Options",
      attributes: { campaignId: req.body?.campaignID },
    },
    async (span) => {
      setTag("module", "campaign");
      setTag("action", "set-options");
      span.setAttribute("userId", req.user?._id || req.user?.id);
      span.setAttribute("workspaceId", req?.workspace?._id);
      span.setAttribute("campaignId", req.body?.campaignID);

      const { campaignID, options } = req.body;
      const optionsUpdate = await campaignsService.setOptions(campaignID, options);
      logger.info("Campaign options updated", { campaignId: campaignID });
      return res.send({ message: "Configuration updated" });
    },
  );
}

export async function setTestOptions(req, res) {
  return Sentry.startSpan(
    {
      op: "campaign.controller.setTestOptions",
      name: "Set Test Options",
      attributes: { campaignId: req.body?.campaignID },
    },
    async (span) => {
      setTag("module", "campaign");
      setTag("action", "set-test-options");
      span.setAttribute("userId", req.user?._id || req.user?.id);
      span.setAttribute("workspaceId", req?.workspace?._id);
      span.setAttribute("campaignId", req.body?.campaignID);

      const { campaignID, test } = req.body;
      const optionsUpdate = await campaignsService.setTestptions(campaignID, test);
      logger.info("Campaign test options sent", { campaignId: campaignID });
      return res.send({ message: "Email Sent" });
    },
  );
}

export async function getEmailBody(req, res) {
  return Sentry.startSpan(
    {
      op: "campaign.controller.getEmailBody",
      name: "Get Email Body",
    },
    async (span) => {
      setTag("module", "campaign");
      setTag("action", "get-email-body");
      span.setAttribute("userId", req.user?._id || req.user?.id);
      span.setAttribute("workspaceId", req?.workspace?._id);

      const { prompt } = req.body;
      const body = await campaignsService.getEmailBody(prompt, req?.workspace);
      logger.info("Email body generated", { workspaceId: req?.workspace?._id });
      return res.send({ body });
    },
  );
}

export async function optimizeEmailBody(req, res) {
  const { email } = req.body;
  const result = await campaignsService.optimizeEmailBody(email, req?.workspace);
  res.send({ ...result });
}

export async function checkEmailBody(req, res) {
  const { subject, body } = req.body;
  const validation = await campaignsService.checkEmailBody({ subject, body });
  res.send(validation);
}

export async function getVariables(req, res) {
  return Sentry.startSpan(
    {
      op: "campaign.controller.getVariables",
      name: "Get Variables",
      attributes: { campaignId: req.params.id },
    },
    async (span) => {
      setTag("module", "campaign");
      setTag("action", "get-variables");
      span.setAttribute("userId", req.user?._id || req.user?.id);
      span.setAttribute("workspaceId", req?.workspace?._id);
      span.setAttribute("campaignId", req.params.id);

      const variables = await campaignsService.getVariables(req.params.id);
      logger.info("Variables fetched", { campaignId: req.params.id });
      return res.send({ variables });
    },
  );
}

export async function launchCampaign(req, res) {
  const { monthlyEmails } = await billingService.findUserPlanUsage(req?.workspace);
  if (monthlyEmails < 1)
    throw new HttpErrors.BadRequest(
      "Insufficient balance left for montly emails"
    );
  const optionsUpdate = await campaignsService.setOptions(req.params.id, req.body.options);
  const launch = await campaignsService.launchCampaign(req.params.id, req.body.step, req.body.reciepient, req.body.data, req.user);
  await triggerCampaignIntakeWakeup(req?.workspace?._id, {
    source: "campaign_launch",
    campaignId: String(req.params.id),
  });
  return res.send({ message: "Campaign launched successfully", launch });
}

export async function getOpenTrack(req, res) {
  try {
    await campaignsService.getOpenTrack(req.params.id, req);
    return sendTrackingPixel(res);
  } catch (err) {
    return sendTrackingPixel(res);
  }
}

export async function getUnsubTrack(req, res) {
  return Sentry.startSpan(
    {
      op: "campaign.controller.getUnsubTrack",
      name: "Get Unsub Track",
      attributes: { id: req.params.id },
    },
    async (span) => {
      setTag("module", "campaign");
      setTag("action", "tracking-unsub");
      span.setAttribute("id", req.params.id);

      const url = await campaignsService.getUnsubTrack(req.params.id);
      const fallbackUrl = process.env.TRACKING_LINK || "https://success.ai";
      return res.redirect(url || fallbackUrl);
    },
  );
}

export async function getClickTrack(req, res) {
  return Sentry.startSpan(
    {
      op: "campaign.controller.getClickTrack",
      name: "Get Click Track",
      attributes: { id: req.params.id, mongoDBId: req.params.mongoDBId },
    },
    async (span) => {
      setTag("module", "campaign");
      setTag("action", "tracking-click");
      span.setAttribute("id", req.params.id);
      span.setAttribute("mongoDBId", req.params.mongoDBId);

      const clickTrackResult = await campaignsService.getClickTrack(req.params.id, req.params.mongoDBId);

      const fallbackUrl = process.env.CLIENT_APP_URL || "https://success.ai";

      if (clickTrackResult && clickTrackResult.redirectLink) {
        const url = await utils.ensureHttpsUrl(clickTrackResult.redirectLink);
        return res.redirect(url);
      } else {
        return res.redirect(fallbackUrl);
      }
    },
  );
}

// export async function generateDynamicContent(req, res) {
//   const dynamicContent = await campaignsService.findBounceMail();
//   res.send({ dynamicContent });
// }

export async function getCampaignAnalytics(req, res) {
  return Sentry.startSpan(
    {
      op: "campaign.controller.getCampaignAnalytics",
      name: "Get Campaign Analytics",
      attributes: { campaignId: req.params.id },
    },
    async (span) => {
      setTag("module", "campaign");
      setTag("action", "analytics");
      span.setAttribute("userId", req.user?._id || req.user?.id);
      span.setAttribute("workspaceId", req?.workspace?._id);
      span.setAttribute("campaignId", req.params.id);

      const { filters, limit = 10, offset = 0, search, start, end, userTimezone, type } = req.query;
      const campaign = await Campaign.findById({ _id: req.params.id })
        .select("isCampaignTimezone workspaceId")
        .lean();

      if (!campaign) {
        throw new HttpErrors.NotFound("Campaign not found");
      }

      const campaignTimeZone = await campaignsService.resolveCampaignTimezone(campaign, { repair: true });
      let startDate = utils.convertTimestampToTimezone(start, campaignTimeZone);
      let endDate = utils.convertTimestampToTimezone(end, campaignTimeZone);
      startDate = startDate.startOf("day").toDate();
      endDate = endDate.endOf("day").toDate();
      const [stepsAnalytics, campaignActivity] = await Promise.all([
        campaignsService.getCampaignStepsAnalytics(req.params.id, startDate, endDate, campaignTimeZone),
        campaignsService.getCampaignActivity(req.params.id, {
          filters,
          limit,
          offset,
          search,
          startDate,
          endDate,
          type,
        }),
      ]);
      // const stepsAnalytics = await campaignsService.getCampaignStepsAnalytics(
      //   req.params.id
      // );
      // const campaignActivity = await campaignsService.getCampaignActivity(
      //   req.params.id,
      //   {
      //     filters,
      //     limit,
      //     offset,
      //     search,
      //   }
      // );
      logger.info("Campaign analytics fetched", { campaignId: req.params.id });
      return res.send({ message: "Campaign Analytics", stepsAnalytics, campaignActivity });
    },
  );
}

export async function getAnalytics(req, res) {
  return Sentry.startSpan(
    {
      op: "campaign.controller.getAnalytics",
      name: "Get Analytics",
      attributes: { workspaceId: req.query?.workspaceId },
    },
    async (span) => {
      setTag("module", "campaign");
      setTag("action", "analytics-summary");
      span.setAttribute("userId", req.user?._id || req.user?.id);
      span.setAttribute("workspaceId", req.query?.workspaceId);

      const { filter, workspaceId } = req.query;
      const [campaignAnalytics, accountAnalytics] = await Promise.all([
        campaignsService.fetchAnalyticsByCampaign(filter, workspaceId),
        campaignsService.fetchAnalyticsByAccount(workspaceId),
      ]);
      // const campaignAnalytics = await campaignsService.fetchAnalyticsByCampaign(
      //   req.user,
      //   filter
      // );
      // const accountAnalytics = await campaignsService.fetchAnalyticsByAccount(
      //   req.user
      // );

      logger.info("Analytics fetched", { workspaceId });
      return res.send({ campaignAnalytics, accountAnalytics });
    },
  );
}

export async function createLabel(req, res) {
  return Sentry.startSpan(
    {
      op: "campaign.controller.createLabel",
      name: "Create Label",
      attributes: { workspaceId: req?.workspace?._id?.toString() },
    },
    async (span) => {
      setTag("module", "campaign");
      setTag("action", "create-label");
      span.setAttribute("userId", req.user?._id || req.user?.id);
      span.setAttribute("workspaceId", req?.workspace?._id);

      const label = await campaignsService.createLabel(req.body, req.user, req.workspace);
      logger.info("Label created", { workspaceId: req?.workspace?._id });
      return res.send({ message: "Label created" });
    },
  );
}

export async function deleteLabel(req, res) {
  return Sentry.startSpan(
    {
      op: "campaign.controller.deleteLabel",
      name: "Delete Label",
      attributes: { workspaceId: req?.workspace?._id?.toString() },
    },
    async (span) => {
      setTag("module", "campaign");
      setTag("action", "delete-label");

      span.setAttribute("userId", req.user?._id || req.user?.id);
      span.setAttribute("workspaceId", req?.workspace?._id);

      const { id } = req.params;

      await campaignsService.deleteLabel(id, req.workspace);

      logger.info("Label deleted", { workspaceId: req?.workspace?._id });

      return res.send({
        message: "Label deleted successfully",
      });
    }
  );
}

export async function getLabels(req, res) {
  return Sentry.startSpan(
    {
      op: "campaign.controller.getLabels",
      name: "Get Labels",
      attributes: { workspaceId: req?.workspace?._id?.toString() },
    },
    async (span) => {
      setTag("module", "campaign");
      setTag("action", "get-labels");
      span.setAttribute("userId", req.user?._id || req.user?.id);
      span.setAttribute("workspaceId", req?.workspace?._id);

      let labels = await campaignsService.getLables(req.workspace);
      const labeldata = labels.map((label) => label._id);
      const labelIds = labeldata;
      const filters = {};
      let { perPage = 20, page = 1, label } = req.query;
      perPage = Number(perPage);
      page = Number(page);
      if (label) filters.label = new mongoose.Types.ObjectId(labelIds);
      // uniboxService.updateEmailReplies({ filters });
      const { emailList, totalEmailCount } = await uniboxService.getInboxEmails({
        filters,
        perPage,
        page,
        workspaceId: req.workspace?._id,
      });

      if (!emailList) throw new HttpErrors.NotFound("emails not found");

      const updatedLabels = labels.map((label) => {
        const filteredEmails = emailList.filter((email) => email?.label?.toString() === label?._id.toString());
        let unreadCount = 0;
        return {
          ...label._doc,
          details: filteredEmails,
          unread_count: unreadCount,
        };
      });

      labels = updatedLabels;
      logger.info("Labels fetched", { workspaceId: req.workspace?._id, count: labels?.length });
      return res.send({ labels });
    },
  );
}

export async function getEmailsByLabel(req, res) {
  return Sentry.startSpan(
    {
      op: "campaign.controller.getEmailsByLabel",
      name: "Get Emails By Label",
      attributes: { labelId: req.params.id },
    },
    async (span) => {
      setTag("module", "campaign");
      setTag("action", "get-emails-by-label");
      span.setAttribute("userId", req.user?._id || req.user?.id);

      const { id } = req.params;

      try {
        const result = await campaignsService.getEmailsByLabelId(id, req.workspace);
        return res.send(result);
      } catch (error) {
        rollbar.error(error);
        return res.status(500).send({ error: error.message || "Failed to fetch emails by label" });
      }
    }
  );
}

export async function deleteLabelWithReassign(req, res) {
  return Sentry.startSpan(
    {
      op: "campaign.controller.deleteLabelWithReassign",
      name: "Delete Label With Reassign",
      attributes: {
        labelId: req.params.id,
        newLabelId: req.params.newLabelId,
      },
    },
    async (span) => {
      setTag("module", "campaign");
      setTag("action", "delete-label-reassign");
      span.setAttribute("userId", req.user?._id || req.user?.id);
      span.setAttribute("workspaceId", req?.workspace?._id);

      const { id, newLabelId } = req.params;

      try {
        const result = await campaignsService.deleteLabelWithReassign(
          id,
          newLabelId,
          req.workspace,
          req.user?._id,
          req.user?.email
        );

        logger.info("Label deleted with reassignment", {
          oldLabelId: id,
          newLabelId,
          reassignedCount: result.reassignedCount,
        });

        return res.send({
          message: `Label deleted. ${result.reassignedCount} email(s) moved to new label.`,
          reassignedCount: result.reassignedCount,
        });
      } catch (error) {
        rollbar.error(error);
        return res.status(400).send({ error: error.message || "Failed to delete label" });
      }
    }
  );
}

export async function getEstimatedEmailSending(req, res) {
  return Sentry.startSpan(
    {
      op: "campaign.controller.getEstimatedEmailSending",
      name: "Get Estimated Email Sending",
      attributes: { campaignId: req.params.id },
    },
    async (span) => {
      setTag("module", "campaign");
      setTag("action", "estimate-email-sending");
      span.setAttribute("userId", req.user?._id || req.user?.id);
      span.setAttribute("workspaceId", req?.workspace?._id);
      span.setAttribute("campaignId", req.params.id);

      const id = req.params.id;
      const campaignData = await campaignsService.getStatsOfCampaign(id);
      logger.info("Estimated email sending fetched", { campaignId: id });
      return res.send(campaignData);
    },
  );
}

export async function updateCampaignEmail(req, res) {
  return Sentry.startSpan(
    {
      op: "campaign.controller.updateCampaignEmail",
      name: "Update Campaign Email",
      attributes: {
        campaignEmailId: req.params.campaignEmailId,
        labelId: req.params.labelId,
      },
    },
    async (span) => {
      setTag("module", "campaign");
      setTag("action", "update-campaign-email");
      span.setAttribute("userId", req.user?._id || req.user?.id);
      span.setAttribute("workspaceId", req?.workspace?._id);

      const result = await campaignsService.updateCampaignEmail(
        req.params.campaignEmailId,
        req.params.labelId,
        req?.user?._id,
        req?.user?.email,
      );

      if (result.success) {
        logger.info("Campaign email label updated", {
          campaignEmailId: req.params.campaignEmailId,
          labelId: req.params.labelId,
        });
        return res.status(200).send({ message: "Label updated" });
      }

      throw new HttpErrors.BadRequest(result.error || "Unable to update label");
    },
  );
}

export async function findBounceMail_webhook(req, res) {
  return Sentry.startSpan(
    {
      op: "campaign.controller.findBounceMail_webhook",
      name: "Find Bounce Mail Webhook",
    },
    async (span) => {
      setTag("module", "campaign");
      setTag("action", "webhook-bounce-mail");

      await campaignsService.findBounceMail(req?.body?.data);
      logger.info("findBounceMail_webhook received");
      return res.status(200).send("Received");
    },
  );
}

export async function emailSending_webhook(req, res) {
  return Sentry.startSpan(
    {
      op: "campaign.controller.emailSending_webhook",
      name: "Email Sending Webhook",
    },
    async (span) => {
      setTag("module", "campaign");
      setTag("action", "webhook-email-sending");

      await warmupsService.emailSending_webhook(req?.body?.data);
      await campaignsService.emailSending_webhook(req?.body?.data);
      logger.info("emailSending_webhook processed");
      return res.status(200).send("Sent");
    },
  );
}

export async function emailRejection_webhook(req, res) {
  return Sentry.startSpan(
    {
      op: "campaign.controller.emailRejection_webhook",
      name: "Email Rejection Webhook",
    },
    async (span) => {
      setTag("module", "campaign");
      setTag("action", "webhook-email-rejection");

      await campaignsService.emailRejection_webhook(req?.body);
      logger.info("emailRejection_webhook received");
      return res.status(200).send("Received");
    },
  );
}

export async function spinTaxEmail(req, res) {
  return Sentry.startSpan(
    {
      op: "campaign.controller.spinTaxEmail",
      name: "SpinTax Email",
    },
    async (span) => {
      setTag("module", "campaign");
      setTag("action", "spintax");
      span.setAttribute("userId", req.user?._id || req.user?.id);
      span.setAttribute("workspaceId", req?.workspace?._id);

      const { prompt } = req.body;
      const body = await campaignsService.spinTaxEmail(prompt, req?.workspace);
      logger.info("SpinTax email generated", { workspaceId: req?.workspace?._id });
      return res.status(200).json({ message: "Data SpinTax Successfully", body: body, error: null });
    },
  );
}

export async function updateLabelData(req, res) {
  return Sentry.startSpan(
    {
      op: "campaign.controller.updateLabelData",
      name: "Update Label Data",
      attributes: { labelId: req.params.labelId },
    },
    async (span) => {
      setTag("module", "campaign");
      setTag("action", "update-label-data");
      span.setAttribute("userId", req.user?._id || req.user?.id);
      span.setAttribute("workspaceId", req?.workspace?._id);
      span.setAttribute("labelId", req.params.labelId);

      await campaignsService.updateLabelData(req.params.labelId, req.body);
      logger.info("Label data updated", { labelId: req.params.labelId });
      return res.send({ message: "Label updated" });
    },
  );
}

export async function getLogs(req, res, next) {
  return Sentry.startSpan(
    {
      op: "campaign.controller.getLogs",
      name: "Get Logs",
      attributes: { campaignId: req.query?.id },
    },
    async (span) => {
      setTag("module", "campaign");
      setTag("action", "get-logs");
      span.setAttribute("userId", req.user?._id || req.user?.id);
      span.setAttribute("workspaceId", req?.workspace?._id);

      const { id, offset = 0, limit = 10 } = req.query;
      const offsetParsed = isNaN(offset) ? 0 : Math.abs(Number(offset));
      const limitParsed = isNaN(limit) ? 10 : Math.abs(Number(limit));
      if (!id) {
        throw new HttpErrors.BadRequest("campaign id not provided");
      }

      const logs = await campaignsService.getCampaignLogs({
        campaignId: id,
        offset: offsetParsed,
        limit: limitParsed,
      });

      logger.info("Campaign logs fetched", { campaignId: id });
      return res.status(200).json(logs);
    },
  );
}

export const getLeadVariables = async (req, res) => {
  return Sentry.startSpan(
    {
      op: "campaign.controller.getLeadVariables",
      name: "Get Lead Variables",
      attributes: { campaignId: req.params?.campaignId },
    },
    async (span) => {
      setTag("module", "campaign");
      setTag("action", "get-lead-variables");
      span.setAttribute("userId", req.user?._id || req.user?.id);
      span.setAttribute("workspaceId", req?.workspace?._id);
      span.setAttribute("campaignId", req.params?.campaignId);

      const { campaignId } = req.params;
      const variables = await campaignsService.getVariablesByCampaign(campaignId);
      logger.info("Lead variables fetched", { campaignId });
      return res.json({ variables });
    },
  );
};

export async function unipileLinkedinMessageWebhook(req, res) {
  return Sentry.startSpan(
    {
      op: "campaign.controller.unipileLinkedinMessageWebhook",
      name: "Unipile Linkedin Message Webhook",
    },
    async (span) => {
      setTag("module", "campaign");
      setTag("action", "webhook-unipile-linkedin-message");

      await campaignsService.linkedinMessageWebhook(req.body);
      logger.info("unipileLinkedinMessageWebhook received");
      return res.status(200).send("Received");
    },
  );
}

export async function createEmailCampaign(req, res) {
  return Sentry.startSpan(
    {
      op: "campaign.controller.createEmailCampaign",
      name: "Create Email Campaign",
      attributes: { campaignId: req.body?.campaignId, emailId: req.body?.emailId },
    },
    async (span) => {
      setTag("module", "campaign");
      setTag("action", "create-email-campaign");
      span.setAttribute("userId", req.user?._id || req.user?.id);
      span.setAttribute("workspaceId", req?.workspace?._id);

      const { campaignId, emailId } = req.body;
      const campaign = await Campaign.findById(campaignId).lean();
      if (!campaign) {
        throw new HttpErrors.NotFound("Campaign not found");
      }
      const email = await CampaignEmail.findById(emailId).lean();
      if (!email) {
        throw new HttpErrors.NotFound("Email not found");
      }
      const campaignEmail = await campaignsService.createEmailCampaign(campaignId, emailId);
      logger.info("Email campaign created", { campaignId, emailId });
      return res.status(201).json(campaignEmail);
    },
  );
}

export async function addDealValue(req, res) {
  return Sentry.startSpan(
    {
      op: "campaign.controller.addDealValue",
      name: "Add Deal Value",
      attributes: { campaignEmailId: req.params?.campaignEmailId },
    },
    async (span) => {
      setTag("module", "campaign");
      setTag("action", "add-deal-value");
      span.setAttribute("userId", req.user?._id || req.user?.id);
      span.setAttribute("workspaceId", req?.workspace?._id);
      span.setAttribute("campaignEmailId", req.params?.campaignEmailId);

      const { campaignEmailId: lead_id } = req.params;
      const { dealValue, labelId } = req.body;
      await campaignsService.addDealValue(lead_id, dealValue, labelId);
      logger.info("Deal value added", { lead_id, labelId });
      return res.send({ message: "Deal value added" });
    },
  );
}
