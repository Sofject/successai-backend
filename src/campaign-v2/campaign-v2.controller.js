import moment from "moment-timezone";
import * as campaignsService from "./campaign-v2.service.js";
import * as legacyCampaignsService from "../campaigns/campaign.service.js";
import CampaignStatus from "../campaigns/enum/campaign-status.enum.js";
import SortBy from "../campaigns/enum/sort-by.enum.js";
import HttpErrors from "http-errors";
import * as billingService from "../billing/billing.service.js";
import * as uniboxService from "../unibox/unibox.service.js";
import * as utils from "../common/utils/utils.js";
import mongoose from "mongoose";
import Campaign from "../campaigns/models/campaign.model.js";
import LeadCampaignSaved from "../leads/models/leads.saved.campaign.model.js";
import rollbar from "../common/utils/rollbar.js";
import CampaignEmail from "../campaigns/models/campaign-email.model.js";
import WorkspacePlan from "../billing/models/workspace-plan.model.js";
import { updateOnboardingAttributes } from "../common/utils/intercom.js";
import { LEAD_SOURCE } from "../campaigns/enum/lead-source.enum.js";
import  LeadStatus  from "../leads/enum/lead-status.enum.js";
import {
  enqueueInboundEvent,
  InboundEventSource,
  InboundEventType,
} from "./inbound-event.service.js";
import { enqueueCampaignScheduleForWorkspace } from "../workers/campaignQueue.js";
import Account from "../account/models/account.model.js";
import {
  getCampaignDeliverabilityReadinessForCampaign,
  buildCampaignLaunchReadinessSummary,
  shouldBlockCampaignLaunchFromDeliverability,
} from "./campaign-deliverability-readiness.service.js";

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
  const { leadIds, profileData, userId, leadCount, CampaignId, WorkSpaceId } = req.body;

  if (!WorkSpaceId || !Array.isArray(leadIds) || leadIds.length === 0) {
    return res.status(400).json({ message: 'Campaign ID and lead IDs are required.' });
  }
  try {
    const workspacePlan = await WorkspacePlan.findOne({ workspace: WorkSpaceId });
    const planUsage = workspacePlan.planUsage;

    if (!planUsage) {
      return res.status(404).json({ message: 'Plan usage not found for the given workspace ID.' });
    }

    const calculatedLeadCount = leadIds.length;
    const totalLeadCount = leadCount || calculatedLeadCount;


    if (planUsage.leadsCredits < totalLeadCount) {
      return res.status(400).json({ message: 'Insufficient lead credits to save leads to the campaign.' });
    }

    const newLeadCampaign = new LeadCampaignSaved({
      data: profileData,
      campaign: CampaignId,
      leadIds: leadIds,
      status: 'pending',
      user: userId,
      workspaceId: WorkSpaceId
    });

    const savedCampaign = await newLeadCampaign.save();
    
    (async () => {
      try {
        const isPartnerUser = req.user?.isPartner || req.user?.partnerAccountId
        await updateOnboardingAttributes(req.user?.email, 'campaign_reviewed', true, isPartnerUser);
      } catch (error) {
        // console.error('Error updating onboarding attributes:', error);
      }
    })();

    if (savedCampaign) {
      planUsage.leadsCredits -= totalLeadCount;
      await planUsage.save();
    }

    return res.status(201).json(savedCampaign);

  } catch (error) {

    if (error instanceof mongoose.Error.ValidationError) {
      return res.status(400).json({ message: 'Validation error', errors: error.errors });
    }

    return res.status(500).json({ message: 'Server error', error: error.message });
  }
};

export const checkForDuplicates = async (req, res) => {
  const { leadIds } = req.body;
  const uniqueLeadIds = [...new Set(leadIds)];
  try {
    const existingLeads = await LeadCampaignSaved.find({
      $or: [
        { 'leadIds': { $in: uniqueLeadIds } },
        { 'data.id': { $in: uniqueLeadIds } }
      ]
    }).lean();
    const existingLeadIds = existingLeads.flatMap(lead => lead.leadIds);
    const existingDataIds = existingLeads.flatMap(lead => lead.data.map(item => item.id));
    const allExistingIds = [...new Set([...existingLeadIds, ...existingDataIds])];
    const duplicateLeadIds = allExistingIds.filter(id => uniqueLeadIds.includes(id));
    if (duplicateLeadIds.length === uniqueLeadIds.length) {
      return res.status(400).json({
        message: 'All entries are duplicates',
        duplicateLeadIds
      });
    }

    const nonDuplicateLeadIds = uniqueLeadIds.filter(id => !duplicateLeadIds.includes(id));
    if (nonDuplicateLeadIds.length > 0) {
      return res.status(200).json({
        message: 'Non-duplicate entries found',
        nonDuplicateLeadIds
      });
    } else {
      return res.status(400).json({
        message: 'No non-duplicate entries available to save',
        duplicateLeadIds
      });
    }

  } catch (error) {
    return res.status(500).json({ message: 'Server error', error: error.message });
  }
};

export async function createCampaign(req, res) {
  const campaign = await campaignsService.createCampaign(
    req.body.name,
    req.user,
    req.body.tz,
    req.body.tzFormat,
    req?.body?.workspaceId
  );

  const message = campaign === true 
    ? "Campaign with same name already exists" 
    : "Campaign created";

  if (campaign !== true) {
    await campaignsService.createCampaignLog({
      campaignId: campaign.id,
      logMessage: `${message} with name "${campaign.name}"`
    });
  }
  res.send({message, campaign})
}

export async function duplicateCampaign(req, res) {
  try {
    const { newName, keepSchedule, includeLeads, campaignId } = req.body;
    const campaign = await campaignsService.duplicateCampaign(
      newName,
      keepSchedule,
      includeLeads,
      campaignId,
      req?.workspace?._id
    );

    await campaignsService.createCampaignLog({
      campaignId: campaign.id,
      logMessage: `Campaign duplicated with name "${campaign.name}"`
    });

    res.send({ message: 'Campaign duplicated', campaign });
  } catch (error) {
    res.status(400).send({ message: error.message });
  }
}

export async function getCampaign(req, res) {
  const campaign = await campaignsService.getCampaignById(req.params.id, req?.workspace);
  if (!campaign) throw new HttpErrors.NotFound("Campaign not found");
  res.send(campaign);
}

export async function getCampaigns(req, res) {
  const {
    search,
    filter,
    sortBy = SortBy.Date,
    offset = 0,
    limit = 15,
    unibox = false,
    zone,
    option = false,
    workspaceId
  } = req.query;

  const query = {
    name: new RegExp(search?.replace(/[^a-zA-Z0-9]/g, "\\$&"), "i"),
    workspaceId: workspaceId
  };

  const queryForCount = {
    workspaceId: workspaceId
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
    start = moment().tz(zone).subtract(7, 'days').valueOf();
    end = moment().tz(zone).valueOf();
  }

  const campaigns = await campaignsService.getCampaignsPaginated(
    query,
    options
  );

  if (unibox && option) {
    const campaigns = await campaignsService.getAllCampaign(query, options);
    return res.send({ updatedEmail: campaigns });
  }

  if (unibox) {
    try {
      const allCampaigns = await campaignsService.getCampaignsPaginated(query, options);

      const campaignsWithUnreadCount = await Promise.all(
        allCampaigns.docs.map(async (campaign) => {
          const actualUnreadCount = await CampaignEmail.countDocuments({
            campaign_id: campaign._id,
            portal_email_opened: false,
            email_replied: true,
            isDeleted: { $ne: true }
          });
          return {
            ...campaign._doc,
            actualUnreadCount
          };
        })
      );

      return res.send({ docs: campaignsWithUnreadCount, total: allCampaigns.totalDocs });
    } catch (error) {
      rollbar.error("Error fetching campaigns:", error);
      return res.status(500).send({ error: "Internal Server Error" });
    }
  }
  await Promise.all(
    campaigns.docs.map(async (campaign) => {
      const allData = true;
      campaign.analytics = await campaignsService.getCampaignAnalyticsGraphData(
        campaign._id,
        start,
        end,
        zone,
        allData
      );
      campaign.schedules = await campaignsService.getSchedule({ campaign: campaign._id, });
    })
  );

  res.send(campaigns);
}

export async function getCampaignNames(req, res) {
  const campaigns = await campaignsService.getCampaignNames(req.workspace);
  res.send(campaigns);
}

export async function getAccountAnalytics(req, res) {
  const { start, end, filter, workspaceId } = req.query;
  const data = await campaignsService.getAccountAnalytics(
    start,
    end,
    filter,
    workspaceId
  );
  res.send(data);
}

export async function getCampaignAnalyticsGraphData(req, res) {
  const { start, end, userTimezone } = req.query;
  const data = await campaignsService.getCampaignAnalyticsGraphData(
    req.params.id,
    start,
    end,
    userTimezone
  );
  res.send(data);
}

export async function getSingleCampaign(req, res) {
  const id = req.params.id;
  const campaign = await campaignsService.getSingleCampaign(id)
  res.send(campaign);
}

export async function updateCampaign(req, res) {
  const updatedCampaign = await campaignsService.updateCampaign(
    req.params.id,
    req.body
  );
  res.send({ message: "Campaign updated", campaign: updatedCampaign });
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
  const { monthlyEmails } = await billingService.findUserPlanUsage(req.workspace);
  if (monthlyEmails < 1)
    throw new HttpErrors.BadRequest(
      "Insufficient balance left for montly emails"
    );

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
}

export async function deleteCampaign(req, res) {
  const campaign = await campaignsService.deleteCampaign(req.params.id);
  const message = "Campaign deleted";
  await campaignsService.createCampaignLog({
    campaignId: campaign.id,
    logMessage: message
  });
  res.send({ message, campaign });
}

export async function createLeads(req, res) {
  const { source, checkDuplicates } = req.body;
  const createdLeads = await campaignsService.createLeads(
    req.body,
    req.params.id,
    req.user
  );
  const {
    leadsResponse,
    blockLeadsCount,
    bouncedLeadsCount,
    globalBlockedLeadsCount,
    leadWorker,
    verifyLeads = false,
  } = createdLeads;

  const sourceMessage = source && LEAD_SOURCE[source.toUpperCase()] ? `from ${LEAD_SOURCE[source.toUpperCase()]}` : '';
  const duplicateStatus = `Duplicate check ${checkDuplicates ? "enabled" : "disabled"}`;
  const logMessage = `${leadsResponse.length} Leads Added ${sourceMessage}, ${duplicateStatus}, Verify check: ${verifyLeads}, Blocked: ${blockLeadsCount}, Bounced: ${bouncedLeadsCount}, Global blocked: ${globalBlockedLeadsCount}`;

  await campaignsService.createCampaignLog({
    campaignId: req.params.id,
    logMessage
  });
  await triggerCampaignIntakeWakeup(req?.workspace?._id, {
    source: "campaign_leads_added",
    campaignId: String(req.params.id),
    leadCount: leadsResponse.length,
  });

  res.send({
    message: `Leads Added: ${leadsResponse.length}`,
    createdLeads: leadsResponse,
    blockLeadsCount,
    globalBlockedLeadsCount,
    leadWorker
  });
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
  const logMessage = `Duplicate check completed. Overall duplicate: ${emailCampaignCount}, Within upload duplicate: ${duplicateEmailsCount}, Invalid emails: ${invalidEmailCount}, Uploaded: ${uploadedCount}, Leads count: ${leads.length}`;
  await campaignsService.createCampaignLog({
    campaignId: req.params.id,
    logMessage,
  });  
  res.send({ createdLeads });
}

export async function getLeads(req, res) {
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
  [LeadStatus.linkedinMessageNotSent]: LeadStatus.linkedinMessageNotSent
};


  if (filter) {
    if (filter === 'open') {
      query.open = true;
      query.status = { $nin: ['bounced', 'not contacted'] };
    }
    else if (statusFilters[filter]) {
      query.$expr = {
        $eq: [
          { $arrayElemAt: [{ $arrayElemAt: ["$linkedinStatus", -1] }, 0] }, // last inner array, first element
          statusFilters[filter]
        ]
      };
    }
    else {
      query.status = filter;
    }
  }
  const options = { offset, limit };

  const leads = await campaignsService.getLeadsPaginated(query, options, selection);

  res.send(leads);
}

export async function createSequence(req, res) {
  const sequence = await campaignsService.createSequence(
    req.body,
    req.params.id,
    req.user._id,
    req.user
  );
  if (sequence.success !== false) {
    const message = `Step ${sequence.step} has been successfully created.`;
    await campaignsService.createCampaignLog({
      campaignId: sequence.campaign,
      logMessage: message
    });
    res.send({ message, sequence });
  } else {
    res.send({ message: sequence.message, sequence: null });
  }
}

export async function createVariant(req, res) {
  //? Logging added in service
  const sequence = await campaignsService.createVariant(
    req.body,
    req.params.id,
  );
  res.send({ message: "Variant created", sequence });
}

export async function copySequence(req, res) {
  const sequence = await campaignsService.copySequence(req.params.id);
  res.send({ message: "Sequence copied", sequence });
}

export async function copyVariant(req, res) {
  const sequence = await campaignsService.copyVariant(req.params.id);
  res.send(sequence);
}

export async function updateSequence(req, res) {
  //? Logging added in service
  const sequence = await campaignsService.updateSequence(
    req.params.id,
    req.body
  );
  res.send({ message: "Sequence updated", sequence });
}

export async function updateVariant(req, res) {
  //? Logging added in service
  const sequence = await campaignsService.updateVariant(
    req.params.id,
    req.body
  );
  res.send({ message: "Variant updated", sequence });
}

export async function updateSequenceOrder(req, res) {
  const sequence = await campaignsService.updateSequenceOrder(req.params.id, req.body);
    const {fromStep, toStep} = req.body;
    const message = `Sequence order updated from step ${fromStep} to step ${toStep}`;
    await campaignsService.createCampaignLog({
      campaignId: sequence.campaign,
      logMessage: message
    });
  res.send({ message });
}

export async function deleteSequence(req, res) {
  const {sequence,warningMSG} = await campaignsService.deleteSequence(req.params.id);
  let message
  if (warningMSG) {
    message = `Step ${sequence.step} sequence deleted and ${warningMSG}`;
  } else {
    message = `Step ${sequence.step} sequence deleted.`;
  }
  await campaignsService.createCampaignLog({
    campaignId: sequence.campaign,
    logMessage: message
  });
  res.send({ message, sequence });
}

export async function deleteVariant(req, res) {
  //? logging added in service
  const sequence = await campaignsService.deleteVariant(req.params.id);
  res.send({ message: "Variant deleted", sequence });
}

export async function createSchedule(req, res) {
  const schedule = await campaignsService.createSchedule(
    req.body,
    req.params.id,
    req.user._id,
    req.user
  );
  const message = "new schedule created";
  await campaignsService.createCampaignLog({
    campaignId: schedule.campaign,
    logMessage: message
  });
  res.send({ message, schedule });
}

export async function updateSchedule(req, res) {
  //? logging added in service
  const schedule = await campaignsService.updateSchedule(
    req.params.id,
    req.body,
    req.user
  );
  res.send({ message: "Schedule updated", schedule });
}

export async function deleteSchedule(req, res) {
  const result = await campaignsService.deleteSchedule(req.params.id);
  if (result?.message) {
    return res.send({ message: result?.message });
  }
  const message = "Schedule deleted";
  await campaignsService.createCampaignLog({
    campaignId: result.campaign,
    logMessage: `"${result.name}" ${message}`,
  });

  res.send({ message, schedule: result });
}

export async function getTemplates(req, res) {
  const templates = await campaignsService.getTemplates();
  res.send(templates);
}

export async function createTemplates(req, res) {
  const templates = await campaignsService.createTemplates(req.body, req.user);
  res.send({
    message: "Template Created",
    templates,
  });
}

export async function setOptions(req, res) {
  const { campaignID, options } = req.body;
  const optionsUpdate = await campaignsService.setOptions(campaignID, options);
  res.send({
    message: "Configuration updated",
  });
}

export async function setTestOptions(req, res) {
  const { campaignID, test } = req.body;
  const optionsUpdate = await campaignsService.setTestptions(campaignID, test);
  res.send({
    message: "Email Sent",
  });
}

export async function getEmailBody(req, res) {
  const { prompt } = req.body;
  const body = await campaignsService.getEmailBody(prompt, req?.workspace);
  res.send({
    body,
  });
}

export async function optimizeEmailBody(req, res) {
  const { email } = req.body;
  const result = await campaignsService.optimizeEmailBody(email, req?.workspace);
  res.send({
    ...result,
  });
}

export async function checkEmailBody(req, res) {
  const { subject, body } = req.body;
  const validation = await campaignsService.checkEmailBody({ subject, body });
  res.send(validation);
}

export async function getVariables(req, res) {
  const variables = await campaignsService.getVariables(req.params.id);
  res.send({
    variables,
  });
}

export async function launchCampaign(req, res) {
  const { monthlyEmails } = await billingService.findUserPlanUsage(req?.workspace);
  if (monthlyEmails < 1)
    throw new HttpErrors.BadRequest(
      "Insufficient balance left for montly emails"
    );
  const optionsUpdate = await campaignsService.setOptions(req.params.id, req.body.options);
  const launchResult = await campaignsService.launchCampaign(
    req.params.id,
    req.body.step,
    req.body.reciepient,
    req.body.data,
    req.user
  );

  if (launchResult?.blocked === true) {
    return res.status(400).send({
      message: launchResult?.launchReadiness?.message || "Campaign launch blocked by deliverability readiness checks",
      launch: null,
      launchReadiness: launchResult?.launchReadiness || null,
      deliverabilityReadiness: launchResult?.deliverabilityReadiness || null,
    });
  }

  await triggerCampaignIntakeWakeup(req?.workspace?._id, {
    source: "campaign_launch",
    campaignId: String(req.params.id),
  });
  return res.send({
    message: "Campaign launched successfully",
    launch: launchResult?.launch || null,
    launchReadiness: launchResult?.launchReadiness || null,
    deliverabilityReadiness: launchResult?.deliverabilityReadiness || null,
  });
}

export async function getOpenTrack(req, res) {
  try {
    // Route V2 tracking pixels through the shared filtered open-tracking path.
    await legacyCampaignsService.getOpenTrack(req.params.id, req);
    return sendTrackingPixel(res);
  } catch (err) {
    return sendTrackingPixel(res);
  }
}

export async function getUnsubTrack(req, res) {
  try {
    const url = await campaignsService.getUnsubTrack(req.params.id);
    res.redirect(url);
  } catch (err) {
    res.redirect(url);
  }
}

export async function getClickTrack(req, res) {
  const clickTrackResult = await campaignsService.getClickTrack(
    req.params.id,
    req.params.mongoDBId
  );

  if (clickTrackResult && clickTrackResult.redirectLink) {
    const url = await utils.ensureHttpsUrl(clickTrackResult.redirectLink)
    return res.redirect(url);
  } else {

  }
}

// export async function generateDynamicContent(req, res) {
//   const dynamicContent = await campaignsService.findBounceMail();
//   res.send({ dynamicContent });
// }

export async function getCampaignAnalytics(req, res) {
  const { filters, limit = 10, offset = 0, search, start, end, userTimezone, type } = req.query;
  const campaign = await Campaign.findById({ _id: req.params.id });
  const campaignTimeZone = await campaignsService.resolveCampaignTimezone(campaign, { repair: true });
  let startDate = utils.convertTimestampToTimezone(start, campaignTimeZone);
  let endDate = utils.convertTimestampToTimezone(end, campaignTimeZone);
  startDate = startDate.startOf("day").toDate();
  endDate = endDate.endOf("day").toDate();
  const [stepsAnalytics, campaignActivity] = await Promise.all([
    campaignsService.getCampaignStepsAnalytics(
      req.params.id,
      startDate,
      endDate,
      campaignTimeZone
    ),
    campaignsService.getCampaignActivity(
      req.params.id,
      {
        filters,
        limit,
        offset,
        search,
        startDate,
        endDate,
        type
      }
    ),
  ])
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
  res.send({ message: "Campaign Analytics", stepsAnalytics, campaignActivity });
}

export async function getAnalytics(req, res) {
  const { filter, workspaceId } = req.query;
  const [campaignAnalytics, accountAnalytics] = await Promise.all([
    campaignsService.fetchAnalyticsByCampaign(
      filter,
      workspaceId
    ),
    campaignsService.fetchAnalyticsByAccount(
      workspaceId
    ),
  ])
  // const campaignAnalytics = await campaignsService.fetchAnalyticsByCampaign(
  //   req.user,
  //   filter
  // );
  // const accountAnalytics = await campaignsService.fetchAnalyticsByAccount(
  //   req.user
  // );

  res.send({ campaignAnalytics, accountAnalytics });
}

export async function createLabel(req, res) {
  const label = await campaignsService.createLabel(req.body, req.user, req.workspace);
  res.send({ message: "Label created" });
}

export async function getLabels(req, res) {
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
    workspaceId: req.workspace?._id
  });

  if (!emailList) throw new HttpErrors.NotFound("emails not found");

  const updatedLabels = labels.map((label) => {
    const filteredEmails = emailList.filter(
      (email) => email?.label?.toString() === label?._id.toString()
    );
    let unreadCount = 0;
    return {
      ...label._doc,
      details: filteredEmails,
      unread_count: unreadCount,
    };
  });

  labels = updatedLabels;
  res.send({ labels });
}

export async function getEstimatedEmailSending(req, res) {
  const id = req.params.id;
  const campaignData = await campaignsService.getStatsOfCampaign(id)
  res.send(campaignData);
}

export async function updateCampaignEmail(req, res) {
  const updatelabel = await campaignsService.updateCampaignEmail(
    req.params.campaignEmailId,
    req.params.labelId,
    req?.user?._id,
    req?.user?.email
  );
  res.send({ message: "Label updated" });
}

export async function findBounceMail_webhook(req, res) {
  await campaignsService.findBounceMail(req?.body?.data)
  res.status(200).send('Received')
}

export async function emailSending_webhook(req, res) {
  try {
    await enqueueInboundEvent({
      source: InboundEventSource.EmailEngine,
      eventType: InboundEventType.SendingStatus,
      rawPayload: req?.body,
      headers: req?.headers,
      query: req?.query,
    });
    res.status(200).send('Sent');
  } catch (error) {
    rollbar.error('Error in emailSending_webhook:', error);
    res.status(200).send('Sent');
  }
}

export async function emailRejection_webhook(req, res) {
  await enqueueInboundEvent({
    source: InboundEventSource.EmailEngine,
    eventType: InboundEventType.Rejection,
    rawPayload: req?.body,
    headers: req?.headers,
    query: req?.query,
  });
  res.status(200).send('Received')
}

export async function pubsubEmailReply_webhook(req, res) {
  // Send OK response immediately to acknowledge receipt
  res.status(200).send('OK');
  
  // Process the webhook asynchronously
  try {
    await enqueueInboundEvent({
      source: InboundEventSource.GooglePubSub,
      eventType: InboundEventType.Reply,
      rawPayload: req?.body,
      headers: req?.headers,
      query: req?.query,
    });
  } catch (error) {
    rollbar.error('Error in pubsubEmailReply_webhook:', error);
    // Don't throw error since we already sent OK response
  }
}

export async function outlookGraph_webhook(req, res) {
  // Microsoft Graph validation handshake
  if (req.query.validationToken) {
    return res.status(200).send(req.query.validationToken);
  }
  // Acknowledge notifications immediately
  res.status(202).send();
  try {
    await enqueueInboundEvent({
      source: InboundEventSource.OutlookGraph,
      eventType: InboundEventType.Reply,
      rawPayload: req?.body,
      headers: req?.headers,
      query: req?.query,
    });
  } catch (error) {
    rollbar.error('Error in outlookGraph_webhook:', error);
    // intentionally no throw after 202 ack
  }
}
export async function spinTaxEmail(req, res) {
  const { prompt } = req.body;
  try {
    const body = await campaignsService.spinTaxEmail(prompt, req?.workspace);
    res.status(200).json({ message: "Data SpinTax Successfully", body: body, error: null });
  } catch (error) {
    throw error;
  }
}

export async function updateLabelData(req, res) {
  await campaignsService.updateLabelData(req.params.labelId, req.body);
  res.send({ message: "Label updated" });
}

export async function getLogs(req, res, next) {
	try {
		const { id, offset = 0, limit = 10 } = req.query
		const offsetParsed = isNaN(offset) ? 0 : Math.abs(Number(offset))
		const limitParsed = isNaN(limit) ? 10 : Math.abs(Number(limit))
		if (!id) {
			throw new HttpErrors.BadRequest('campaign id not provided')
		}

		const logs = await campaignsService.getCampaignLogs({
			campaignId: id,
			offset: offsetParsed,
			limit: limitParsed,
		})

		res.status(200).json(logs)
	} catch (error) {
		next(error)
	}
}

export const getLeadVariables = async (req, res) => {
  try {
    const { campaignId } = req.params;
    const variables = await campaignsService.getVariablesByCampaign(campaignId);
    return res.json({ variables });
  } catch (err) {
    console.error('[getLeadVariables]', err);
    res.status(500).json({ message: 'Internal server error' });
  }
};

export async function unipileLinkedinMessageWebhook(req, res) {
  try {
    await campaignsService.linkedinMessageWebhook(req.body);
    res.status(200).send('Received');
  } catch (error) {
    rollbar.error('Error in unipileLinkedinMessageWebhook:', error);
    throw error;
  }
}

export async function createEmailCampaign(req, res, next) {
  try {
    const { campaignId, emailId } = req.body;
    const campaign = await Campaign.findById(campaignId);
    if (!campaign) {
      throw new HttpErrors.NotFound('Campaign not found');
    }
    const email = await CampaignEmail.findById(emailId);
    if (!email) {
      throw new HttpErrors.NotFound('Email not found');
    }
    const campaignEmail = await campaignsService.createEmailCampaign(campaignId, emailId);
    res.status(201).json(campaignEmail);
  } catch (error) {
    next(error);
  }
}

export async function addDealValue(req, res) {
  const { campaignEmailId: lead_id } = req.params;
  const { dealValue, labelId } = req.body;
  await campaignsService.addDealValue(lead_id, dealValue, labelId);
  res.send({ message: "Deal value added" });
}
