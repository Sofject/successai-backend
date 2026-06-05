import CampaignSchedule from "./models/campaign-schedule.model.js";
import CampaignSequence from "./models/campaign-sequence.model.js";
import CampaignActivity from "./models/campaign-activity.model.js";
import LinkedinUserCache from "../multiChannel/models/linkedinUserCache.model.js"
import Campaign from "./models/campaign.model.js";
import Template from "./models/templates.models.js";
import HttpErrors from "http-errors";
import * as billingService from "../billing/billing.service.js";
import * as openaiService from "../common/services/openai.service.js";
import * as leadsService from "../leads/leads.service.js";
import Variables from "./enum/campaign-variables.js";
import LeadsCampaign from "../leads/models/leads-campaign.model.js";
import * as utils from "../common/utils/utils.js";
import CampaignStatus from "./enum/campaign-status.enum.js";
import CampaignActivityType from "./enum/campaign-activity-type.enum.js";
import CampaignEmail from "./models/campaign-email.model.js";
import moment from "moment-timezone";
import Linkedin from "../common/services/unipile/linkedin.js";
import LinkTrack from "./models/campaign-link-track.models.js";
import * as accountService from "../account/account.service.js";
import { v4 as uuidv4 } from "uuid";
import {
  sendCampaignEmail,
  checkEmailConfig,
  sendTestEmail,
} from "../common/services/smtp.service.js";
import {
  inlineQuillClassesToStyles,
  replacePTags,
  convertToPlainText,
} from "../mailer/provider-router/payload-builder.service.js";
import jsdom from "jsdom";
import { ImapFlow } from "imapflow";
import mailparser from "mailparser";
import LeadStatus from "../leads/enum/lead-status.enum.js";
import { resetLeadForFreshCampaignInsert } from "../leads/services/campaign-lead-reset.service.js";
import logger from "../common/utils/logger.js";
import mongoose from "mongoose";
import Account from "../account/models/account.model.js";
import * as warmupService from "../warmup/warmup.service.js";
import * as uniboxService from "../unibox/unibox.service.js";
import * as mailerService from "../mailer/mailer.service.js";
import _ from "lodash";
import CampaignEmailLabel from "./models/campaign-email-label.model.js";
import User from "../user/models/user.model.js";
import { addOrUpdateEmailAnalytics } from "../monitor/monitor.service.js";
import WarmupEmail from "../warmup/models/warmup-email.model.js";
import QueueCampaign from "./models/queue-campagin.model.js";
import ErrorLog from "./models/email-error-logs.model.js";
import QueuedWarmup from "../warmup/models/queued-warmup-email.model.js";
import { Mutex } from "async-mutex";
import * as crypto from "crypto";
import { pingSite24x7 } from "../common/utils/cronMonitorSite24x7.js";
import Constants from "../common/utils/constants.js";
import rollbar from "../common/utils/rollbar.js";
// import Constants from "../common/utils/constants.js";
// import { generateIntercomEvent } from "../common/utils/intercom.js";
import handleIncomingWebhook from "../common/utils/handleIncomingWebhook.js";
import EventOptions from "../integration/enum/webhook-inegration.enum.js";
import Event from "../integration/models/Intergration-webhook.model.js";
import * as workspaceService from "../workSpaces/workSpace.service.js";
import handleWebhook from "../integration/integrationEvents.js";
const { JSDOM } = jsdom;
import { PromisePool } from "@supercharge/promise-pool";
import { createLog } from "../account/account.controller.js";
import WorkSpace from "../workSpaces/models/workSpace.model.js";
import AccountStatus from "../account/enum/account-status.enum.js";
import eEngineStatus from "../account/enum/eEngine-Status.js";
import { addToCampaignVerificationLookupQueue } from "../workers/leadQueues.js";
import MultiChannel from "../multiChannel/models/multichannel.model.js";
import { updateOnboardingAttributes } from "../common/utils/intercom.js";
import WorkspacePlan from "../billing/models/workspace-plan.model.js";
import SequenceVariant from "./models/sequence-variant.model.js";
import HubspotSettings from "../integration/models/hubspotSetting.model.js";
import { autoDealCreateAtHubspot } from '../integration/hubspot/controller.js';
import { updateContactLabelAtHubspotSide } from '../integration/hubspot/service.js';
import { deleteImagesFromS3, duplicateImageAndReplaceUrl, uploadImage, cleanImageUrlsInBody } from "../common/utils/uploadImg.js";
import CampaignLog from "./models/campaign-logs.model.js";
import { getChangeSummary } from "../common/utils/log-helper.js";
import LinkedinLimits from "../multiChannel/models/linkedinLimits.model.js";
import { getEmailErrorDetails } from "../common/utils/emailErrorCodes.js";
import { SequencesType } from "./enum/campaign-sequences-type.enum.js";
import { syncLeadStateFromCampaignHistory } from "../campaign-v2/campaign-lead-state.service.js";
import blocklistImportType from "../warmup/enum/blocklist-import-type.enum.js";
import WarmupBlocklist from "../warmup/models/warmup-blocklist.model.js";
import GlobalBlocklist from "../warmup/models/global-blocklist.model.js";
import sanitizeHtml from "sanitize-html";
import CampaignErrorLog from "./models/campaign-error-log.models.js";
import Integrations from "../integration/models/Integration.model.js";
import ActivityLog from "./models/activity-logs.model.js";
import { campaignQueue } from "../workers/campaign.worker.js"
import { getAccountArchitectureHealthSnapshot } from "../account/account-architecture-health.service.js";
import Provider from "../account/enum/provider.enum.js";
import * as azureService from "../common/services/azure.service.js";
import {
  acquireMailboxCooldownSlot,
  createMailboxCooldownToken,
  finalizeMailboxCooldownSlot,
  getMailboxCooldownLockTtlMs,
  getMailboxCooldownMsForAccount,
  releaseMailboxCooldownSlot,
} from "../campaign-v2/mailbox-cooldown.service.js";

const linkedinService = new Linkedin();
const SCHEDULE_WEEKDAY_NAMES = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const MAILBOX_ASSIGNMENT_SOURCE = Object.freeze({
  INITIAL_SEND: "initial_send",
  FOLLOWUP_CONTINUATION: "followup_continuation",
});
const DISPATCH_BLOCK_REASON = Object.freeze({
  MAILBOX_REMOVED: "blocked_mailbox_removed",
});

const workspaceMutexes = new Map();

// V1 only processes campaigns NOT owned by V2 users.
// Uses $nin with the small V2 list (not $in with the large V1 list) for performance.
async function getV1CampaignCreatedByFilter() {
  const v2UserIds = await User.find({ v2CampaignAccess: true }).distinct("_id");
  if (v2UserIds.length === 0) return {}; // no V2 users — V1 processes everything, no filter needed
  return { createdBy: { $nin: v2UserIds } };
}

function getWorkspaceMutex(workspaceId) {
  if (!workspaceMutexes.has(workspaceId)) {
    workspaceMutexes.set(workspaceId, new Mutex());
  }
  return workspaceMutexes.get(workspaceId);
}

async function resolveInterestedLabelIdForWorkspace(workspaceId) {
  const interestedLabel = await CampaignEmailLabel.findOne({
    name: { $regex: /^\s*Interested\s*$/i },
    $or: workspaceId
      ? [{ workspaceId }, { workspaceId: { $exists: false } }, { workspaceId: null }]
      : [{ workspaceId: { $exists: false } }, { workspaceId: null }],
  })
    .select("_id")
    .lean();

  return interestedLabel?._id || null;
}

function buildCampaignScheduleWindow({ campaign, scheduleList, currentDate, endDate }) {
  const scheduleTimezone = scheduleList?.timezone?.split(" ")[0] || "UTC";
  const nowInScheduleTimezone = moment.tz(currentDate, scheduleTimezone).startOf("day");
  const startDateInScheduleTimezone = campaign?.startDate
    ? moment.tz(campaign.startDate, scheduleTimezone).startOf("day")
    : null;
  const baseDate = startDateInScheduleTimezone?.isAfter(nowInScheduleTimezone)
    ? startDateInScheduleTimezone.clone()
    : nowInScheduleTimezone.clone();

  const endDateInScheduleTimezone = endDate
    ? moment.tz(endDate, scheduleTimezone).endOf("day")
    : null;
  const daysDifference = endDateInScheduleTimezone
    ? Math.min(7, Math.max(0, endDateInScheduleTimezone.diff(baseDate, "days") + 1))
    : 7;

  return {
    baseDate,
    daysDifference,
  };
}

export async function createCampaign(name, user, tz, tzFormat, workspaceId) {
  const lowercaseName = name.toLowerCase();
  const userCampaigns = await Campaign.find({
    createdBy: user._id,
    workspaceId: workspaceId,
  });

  const checkDuplicateCampaign = userCampaigns.find(
    (campaign) => campaign.name.toLowerCase() === lowercaseName
  );
  if (checkDuplicateCampaign) {
    throw new HttpErrors.Conflict("Campaign with same name already exists")
  }
  const options = {
    emailAccounts: [],
    dailyMaxLimit: "20",
    stopOnReply: true,
    stopOnAutoReply: true,
    trackOpen: true,
    trackClickedLink: false,
    textOnly: false,
  };

  // Default: Start now and run until complete (no end date)
  const startDate = moment.tz(new Date(), tz).startOf("day").toDate();
  const campaign = await Campaign.create({
    name,
    options,
    createdBy: user,
    startDate,
    startImmediately: true,
    endDate: null,
    workspaceId,
    isCampaignTimezone: true,
    // By default campaigns start now and run until complete with no end date.
    // Users can customize this on the schedule screen.
    runUntilComplete: true,
  });
  await createSchedule(
    {
      name: "Default",
      isDefault: true,
      from: "9:00 AM",
      to: "6:00 PM",
      timezone: tzFormat,
    },
    campaign,
    user,
  );
  await populateCampaignSchedule(campaign);
  return campaign;
}

export async function duplicateCampaign(name, keepSchedule, includeLeads, campaignId, workspaceId) {
  const lowercaseName = name.toLowerCase().trim();

  const userCampaigns = await Campaign.find({
    workspaceId: workspaceId,
  });

  const existingCampaign = userCampaigns.find(
    (campaign) => campaign?.name.toLowerCase() === lowercaseName
  );

  if (existingCampaign) {
    throw new Error("Campaign with the same name already exists");
  }

  const originalCampaign = await Campaign.findById(campaignId)
    .populate("schedules")
    .populate({ path: "sequences", populate: { path: "variants" } });

  if (!originalCampaign) {
    throw new Error("Original campaign not found");
  }

  // Get timezone from the original campaign's default schedule, fallback to America/New_York
  let tz = "America/New_York";
  let tzFormat = "America/New_York (GMT-05:00)";

  if (originalCampaign.schedules && originalCampaign.schedules.length > 0) {
    const defaultSchedule = originalCampaign.schedules.find(s => s.isDefault) || originalCampaign.schedules[0];
    if (defaultSchedule?.timezone) {
      tzFormat = defaultSchedule.timezone;
      tz = defaultSchedule.timezone.split(" ")[0];
    }
  }

  const options =
    originalCampaign.options || {
      emailAccounts: [],
      dailyMaxLimit: "20",
      stopOnReply: true,
      stopOnAutoReply: true,
      trackOpen: true,
      trackClickedLink: false,
      textOnly: false,
    };

  // Production-level date handling with comprehensive validation
  let startDate;
  let endDate;
  const now = moment.tz(new Date(), tz);

  if (!keepSchedule) {
    // User chose NOT to keep schedule - use fresh dates starting today
    startDate = now.startOf("day").toDate();
    endDate = moment.tz(new Date(), tz).add(1, "days").endOf("day").toDate();

    logger.info("Duplicating campaign with new schedule", {
      originalCampaignId: campaignId,
      newCampaignName: name,
      startDate,
      endDate,
    });
  } else {
    // User chose to KEEP schedule - validate and sanitize original dates

    // Validate and sanitize startDate
    if (!originalCampaign.startDate || originalCampaign.startDate === null || originalCampaign.startDate === undefined) {
      // Original has no start date - use today as fallback
      startDate = now.startOf("day").toDate();
      logger.warn("Original campaign has null/undefined startDate, using current date for duplicate", {
        originalCampaignId: campaignId,
        originalCampaignName: originalCampaign.name,
        newStartDate: startDate,
      });
    } else if (moment(originalCampaign.startDate).isBefore(now, "day")) {
      // Original start date is in the past - reset to today
      startDate = now.startOf("day").toDate();
      logger.warn("Original campaign startDate is in the past, resetting to current date for duplicate", {
        originalCampaignId: campaignId,
        originalCampaignName: originalCampaign.name,
        originalStartDate: originalCampaign.startDate,
        newStartDate: startDate,
      });
    } else {
      // Original start date is valid and in the future
      startDate = originalCampaign.startDate;
    }

    // Handle endDate - can be null for runUntilComplete campaigns
    if (originalCampaign.runUntilComplete) {
      // For runUntilComplete campaigns, endDate can legitimately be null
      endDate = originalCampaign.endDate || null;
      logger.info("Duplicating runUntilComplete campaign", {
        originalCampaignId: campaignId,
        newCampaignName: name,
        startDate,
        endDate: endDate || "null (runs until complete)",
      });
    } else {
      // For regular campaigns, validate and sanitize endDate
      if (!originalCampaign.endDate || originalCampaign.endDate === null || originalCampaign.endDate === undefined) {
        // Original has no end date but is not runUntilComplete - set a default
        endDate = moment(startDate).add(30, "days").endOf("day").toDate();
        logger.warn("Original campaign has null/undefined endDate and is not runUntilComplete, using 30 days from start", {
          originalCampaignId: campaignId,
          originalCampaignName: originalCampaign.name,
          newEndDate: endDate,
        });
      } else if (moment(originalCampaign.endDate).isBefore(startDate)) {
        // End date is before start date - fix it
        endDate = moment(startDate).add(1, "days").endOf("day").toDate();
        logger.warn("Original campaign endDate is before startDate, adjusting for duplicate", {
          originalCampaignId: campaignId,
          originalEndDate: originalCampaign.endDate,
          newEndDate: endDate,
        });
      } else {
        // Original end date is valid
        endDate = originalCampaign.endDate;
      }
    }
  }

  // Final validation: startDate must never be null
  if (!startDate || startDate === null || startDate === undefined) {
    const error = new Error("Failed to set valid startDate for duplicated campaign");
    logger.error("Critical error in duplicateCampaign: startDate is null after all validation", {
      originalCampaignId: campaignId,
      keepSchedule,
      originalStartDate: originalCampaign?.startDate,
    });
    rollbar.error(error, {
      originalCampaignId: campaignId,
      originalCampaignName: originalCampaign?.name,
      keepSchedule,
    });
    throw error;
  }

  const newCampaign = await Campaign.create({
    name,
    options,
    createdBy: originalCampaign?.createdBy,
    workspaceId: originalCampaign?.workspaceId,
    startDate,
    endDate,
    runUntilComplete: originalCampaign?.runUntilComplete || false,
    startImmediately: originalCampaign?.startImmediately ?? true,
    isCampaignTimezone: originalCampaign?.isCampaignTimezone || false,
  });

  logger.info("Duplicated campaign created successfully", {
    originalCampaignId: campaignId,
    newCampaignId: newCampaign._id,
    newCampaignName: name,
    startDate: newCampaign.startDate,
    endDate: newCampaign.endDate,
    runUntilComplete: newCampaign.runUntilComplete,
  });

  if (keepSchedule) {
    await createSchedules(originalCampaign?.schedules || [], newCampaign);
  } else {
    await createSchedule(
      {
        name: "Default",
        isDefault: true,
        from: "9:00 AM",
        to: "6:00 PM",
        timezone: tzFormat,
      },
      newCampaign,
      newCampaign?.createdBy
    );
  }

  await populateCampaignSchedule(newCampaign);

  if (includeLeads) {
    await duplicateLeads(originalCampaign?._id, newCampaign?._id);
  }

  await createSequences(originalCampaign.sequences || [], newCampaign);

  return newCampaign;
}

export async function createSequences(originalSequences, newCampaign) {
  const sequencePromises = originalSequences.map(async (origSequence) => {
    const newSequenceData = {
      step: origSequence?.step,
      waitDays: origSequence?.waitDays,
      accountId: origSequence?.accountId,
      campaign: newCampaign?._id,
      createdBy: origSequence?.createdBy,
    };

    const newSequence = await CampaignSequence.create(newSequenceData);

    let variants = [];
    if (origSequence?.variants && origSequence?.variants.length > 0) {
      variants = origSequence.variants;
    } else {
      variants = await SequenceVariant.find({ sequenceId: origSequence?._id });
    }

    const variantPromises = variants.map((variant) => {
      const newVariantData = {
        name: variant?.name,
        subject: variant?.subject,
        body: variant?.body,
        type: variant?.type,
        isActive: variant?.isActive,
        sendMessageImmediately: variant?.sendMessageImmediately || false,
        sequenceId: newSequence?._id,
        accountId: variant?.accountId,
      };
      return SequenceVariant.create(newVariantData);
    });
    await Promise.all(variantPromises);
  });

  await Promise.all(sequencePromises);
}

export async function createSchedules(schedules, newCampaign) {
  const schedulePromises = schedules.map((schedule) => {
    return createSchedule(
      {
        name: schedule.name,
        isDefault: schedule.isDefault,
        from: schedule.from,
        to: schedule.to,
        timezone: schedule.timezone,
        sun: schedule.sun,
        mon: schedule.mon,
        tue: schedule.tue,
        wed: schedule.wed,
        thu: schedule.thu,
        fri: schedule.fri,
        sat: schedule.sat,
      },
      newCampaign,
      newCampaign?.createdBy
    );
  });
  await Promise.all(schedulePromises);
}

export async function duplicateLeads(originalCampaignId, newCampaignId) {
  const leads = await LeadsCampaign.find({ campaign: originalCampaignId }).lean();

  if (!leads?.length) {
    return;
  }

  const leadsData = leads.map((lead) =>
    resetLeadForFreshCampaignInsert(lead, {
      campaign: newCampaignId,
    })
  );

  await LeadsCampaign.insertMany(leadsData);
}

// export async function getCampaignById(id,workspace) {
//   return Campaign.findById({ _id : id, workspaceId : workspace._id }).populate("schedules").populate("sequences");
// }
export async function getCampaignById(id, workspace) {
  return Campaign.findOne({ _id: id, workspaceId: workspace._id })
    .populate("schedules")
    .populate({
      path: "sequences",
      populate: {
        path: "variants",
      },
    });
}

export function getCampaign(filter) {
  return Campaign.findOne(filter);
}

export function getCampaignNames(workspace) {
  return Campaign.find({ workspaceId: workspace }).select("name").sort({ createdAt: -1 });
}

export function getAllCampaign(query, options) {
  return Campaign.find(query).sort({ createdAt: -1 });
}

export function getAllCampaignById(query, email) {
  return Campaign.find({
    ...query,
    "options.emailAccounts": email,
  }).sort({ createdAt: -1 });
}

export async function getAccountAnalytics(start, end, filter, workspaceId) {
  const workspace = await WorkSpace.findById(workspaceId);
  const timezone = workspace?.timezone?.split(" ")[0];

  const startDate = moment
    .tz(parseInt(start), timezone)
    .startOf("day")
    .toDate();
  const endDate = moment.tz(parseInt(end), timezone).endOf("day").toDate();
  const query = {};

  query.workspaceId = workspaceId;

  switch (filter) {
    case CampaignStatus.Paused:
      query.status = CampaignStatus.Paused;
      break;

    case CampaignStatus.Completed:
      query.status = CampaignStatus.Completed;
      break;

    case CampaignStatus.Active:
      query.status = CampaignStatus.Active;
      break;
  }

  const campaigns = await Campaign.find(query).select("_id");
  const campaginIds = campaigns.map((campaign) => campaign?._id)
  const totalInterestedCount = await uniboxService.getInterestedReplyCount(startDate, endDate, campaginIds);
  const totalEngagedCount = await uniboxService.getEngagedReplyCount(startDate, endDate, campaginIds);

  // const graph = await CampaignActivity.aggregate([
  //   {
  //     $match: {
  //       campaign_id: { $in: campaigns.map((campaign) => campaign._id) },
  //       createdAt: { $gte: startDate, $lte: endDate },
  //     },
  //   },
  //   {
  //     $group: {
  //       _id: {
  //         $dateToString: {
  //           format: "%Y-%m-%d",
  //           date: "$createdAt",
  //           timezone: timezone,
  //         },
  //       },
  //       sent: {
  //         $sum: { $cond: { if: { $eq: ["$type", "sent"] }, then: 1, else: 0 } },
  //       },
  //       open: {
  //         $sum: { $cond: { if: { $eq: ["$type", "open"] }, then: 1, else: 0 } },
  //       },
  //       uniqueOpen: {
  //         $sum: {
  //           $cond: { if: { $eq: ["$type", "unique_open"] }, then: 1, else: 0 },
  //         },
  //       },
  //       reply: {
  //         $sum: {
  //           $cond: { if: { $eq: ["$type", "reply"] }, then: 1, else: 0 },
  //         },
  //       },
  //       click: {
  //         $sum: {
  //           $cond: { if: { $eq: ["$type", "click"] }, then: 1, else: 0 },
  //         },
  //       },
  //       uniqueClick: {
  //         $sum: {
  //           $cond: { if: { $eq: ["$type", "unique_click"] }, then: 1, else: 0 },
  //         },
  //       },
  //     },
  //   },
  // ]);

  const graph = await CampaignActivity.aggregate([
    {
      $match: {
        campaign_id: { $in: campaigns.map((c) => c._id) },
        createdAt: { $gte: startDate, $lte: endDate },
      },
    },
    {
      $facet: {
        allStats: [
          {
            $group: {
              _id: {
                $dateToString: {
                  format: "%Y-%m-%d",
                  date: "$createdAt",
                  timezone: timezone,
                },
              },
              sent: {
                $sum: { $cond: [{ $eq: ["$type", "sent"] }, 1, 0] },
              },
              open: {
                $sum: { $cond: [{ $eq: ["$type", "open"] }, 1, 0] },
              },
              reply: {
                $sum: { $cond: [{ $eq: ["$type", "reply"] }, 1, 0] },
              },
              click: {
                $sum: { $cond: [{ $eq: ["$type", "click"] }, 1, 0] },
              },
              uniqueClick: {
                $sum: { $cond: [{ $eq: ["$type", "unique_click"] }, 1, 0] },
              },
            },
          },
        ],
        uniqueOpen: [
          { $match: { type: "open" } },
          {
            $addFields: {
              openDate: {
                $dateToString: {
                  format: "%Y-%m-%d",
                  date: "$createdAt",
                  timezone: timezone,
                },
              },
            },
          },
          { $sort: { createdAt: 1 } },
          {
            $group: {
              _id: "$lead_id",
              firstOpenDate: { $first: "$openDate" },
            },
          },
          {
            $group: {
              _id: "$firstOpenDate",
              uniqueOpen: { $sum: 1 },
            },
          },
        ],
      },
    },
    {
      $project: {
        merged: {
          $map: {
            input: "$allStats",
            as: "stat",
            in: {
              $mergeObjects: [
                "$$stat",
                {
                  uniqueOpen: {
                    $let: {
                      vars: {
                        match: {
                          $arrayElemAt: [
                            {
                              $filter: {
                                input: "$uniqueOpen",
                                as: "uo",
                                cond: { $eq: ["$$uo._id", "$$stat._id"] },
                              },
                            },
                            0,
                          ],
                        },
                      },
                      in: { $ifNull: ["$$match.uniqueOpen", 0] },
                    },
                  },
                },
              ],
            },
          },
        },
      },
    },
    { $unwind: "$merged" },
    { $replaceRoot: { newRoot: "$merged" } },
    { $sort: { _id: 1 } },
  ]);  

  const total = await CampaignActivity.aggregate([
    {
      $match: {
        campaign_id: { $in: campaigns.map((campaign) => campaign._id) },
        createdAt: { $gte: startDate, $lte: endDate },
      },
    },
    {
      $group: {
        _id: null,
        sent: {
          $sum: { $cond: { if: { $eq: ["$type", "sent"] }, then: 1, else: 0 } },
        },
        open: {
          $sum: { $cond: { if: { $eq: ["$type", "open"] }, then: 1, else: 0 } },
        },
        reply: {
          $sum: {
            $cond: { if: { $eq: ["$type", "reply"] }, then: 1, else: 0 },
          },
        },
        click: {
          $sum: {
            $cond: { if: { $eq: ["$type", "click"] }, then: 1, else: 0 },
          },
        },
        opportunities: {
          $addToSet: {
            $cond: {
              if: { $eq: ["$type", "reply"] },
              then: "$lead_id",
              else: "$$REMOVE",
            },
          },
        },
      },
    },
    {
      $addFields: {
        opportunities: totalInterestedCount,
        engaged: totalEngagedCount,
      },
    },
  ]);

  return { graph, total: total[0] };
}

export async function getCampaignAnalyticsGraphData(
  id,
  start,
  end,
  userTimezone,
  allData = false
) {
  const contactedCount = await LeadsCampaign.countDocuments({
    campaign: id,
    status: { $in: ["contacted", "completed"] },
  });
  const campaign = await Campaign.findById({ _id: id });
  const campaignTimeZone = await resolveCampaignTimezone(campaign, { allData, repair: true });
  let startDate = utils.convertTimestampToTimezone(start, campaignTimeZone);
  let endDate = utils.convertTimestampToTimezone(end, campaignTimeZone);
  startDate = startDate.startOf("day").toDate();
  endDate = endDate.endOf("day").toDate();
  const totalInterestedCount = await uniboxService.getInterestedReplyCount(startDate, endDate, id);
  // const graph = await CampaignActivity.aggregate([
  //   {
  //     $match: {
  //       campaign_id: new mongoose.Types.ObjectId(id),
  //       createdAt: { $gte: startDate, $lte: endDate },
  //     },
  //   },
  //   {
  //     $group: {
  //       _id: {
  //         $dateToString: {
  //           format: "%Y-%m-%d",
  //           date: "$createdAt",
  //           timezone: campaignTimeZone,
  //         },
  //       },
  //       sent: {
  //         $sum: { $cond: { if: { $eq: ["$type", "sent"] }, then: 1, else: 0 } },
  //       },
  //       bounce: {
  //         $sum: {
  //           $cond: { if: { $eq: ["$type", "bounce"] }, then: 1, else: 0 },
  //         },
  //       },
  //       open: {
  //         $sum: { $cond: { if: { $eq: ["$type", "open"] }, then: 1, else: 0 } },
  //       },
  //       uniqueOpen: {
  //         $sum: {
  //           $cond: { if: { $eq: ["$type", "unique_open"] }, then: 1, else: 0 },
  //         },
  //       },
  //       reply: {
  //         $sum: {
  //           $cond: { if: { $eq: ["$type", "reply"] }, then: 1, else: 0 },
  //         },
  //       },
  //       click: {
  //         $sum: {
  //           $cond: { if: { $eq: ["$type", "click"] }, then: 1, else: 0 },
  //         },
  //       },
  //       uniqueClick: {
  //         $sum: {
  //           $cond: { if: { $eq: ["$type", "unique_click"] }, then: 1, else: 0 },
  //         },
  //       },
  //       linkedinInviteSent: {
  //         $sum: {
  //           $cond: {
  //             if: { $eq: ["$type", "Linkedin Invite Sent"] },
  //             then: 1,
  //             else: 0,
  //           }
  //         }
  //       },
  //       linkedinMessageSent: {
  //         $sum: {
  //           $cond: {
  //             if: { $eq: ["$type", "Linkedin Message Sent"] },
  //             then: 1,
  //             else: 0,
  //           }
  //         }
  //       },
  //     },
  //   },
  // ]);

  const graph = await CampaignActivity.aggregate([
    {
      $match: {
        campaign_id: new mongoose.Types.ObjectId(id),
        createdAt: { $gte: startDate, $lte: endDate },
      },
    },
    {
      $facet: {
        allStats: [
          {
            $group: {
              _id: {
                $dateToString: {
                  format: "%Y-%m-%d",
                  date: "$createdAt",
                  timezone: campaignTimeZone,
                },
              },
              sent: {
                $sum: { $cond: [{ $eq: ["$type", "sent"] }, 1, 0] },
              },
              bounce: {
                $sum: { $cond: [{ $eq: ["$type", "bounce"] }, 1, 0] },
              },
              open: {
                $sum: { $cond: [{ $eq: ["$type", "open"] }, 1, 0] },
              },
              reply: {
                $sum: { $cond: [{ $eq: ["$type", "reply"] }, 1, 0] },
              },
              click: {
                $sum: { $cond: [{ $eq: ["$type", "click"] }, 1, 0] },
              },
              uniqueClick: {
                $sum: { $cond: [{ $eq: ["$type", "unique_click"] }, 1, 0] },
              },
              linkedinInviteSent: {
                $sum: { $cond: [{ $eq: ["$type", "Linkedin Invite Sent"] }, 1, 0] },
              },
              linkedinMessageSent: {
                $sum: { $cond: [{ $eq: ["$type", "Linkedin Message Sent"] }, 1, 0] },
              },
              linkedinInMailSent: {
                $sum: { $cond: [{ $eq: ["$type", "Linkedin InMail Sent"] }, 1, 0] },
              },
            },
          },
        ],
        uniqueOpen: [
          { $match: { type: "open" } },
          {
            $addFields: {
              openDate: {
                $dateToString: {
                  format: "%Y-%m-%d",
                  date: "$createdAt",
                  timezone: campaignTimeZone,
                },
              },
            },
          },
          {
            $sort: { createdAt: 1 },
          },
          {
            $group: {
              _id: "$lead_id",
              firstOpenDate: { $first: "$openDate" },
            },
          },
          {
            $group: {
              _id: "$firstOpenDate",
              uniqueOpen: { $sum: 1 },
            },
          }
        ]
      },
    },
    {
      $project: {
        merged: {
          $map: {
            input: "$allStats",
            as: "stat",
            in: {
              $mergeObjects: [
                "$$stat",
                {
                  uniqueOpen: {
                    $let: {
                      vars: {
                        match: {
                          $arrayElemAt: [
                            {
                              $filter: {
                                input: "$uniqueOpen",
                                as: "uo",
                                cond: { $eq: ["$$uo._id", "$$stat._id"] },
                              },
                            },
                            0,
                          ],
                        },
                      },
                      in: { $ifNull: ["$$match.uniqueOpen", 0] },
                    },
                  },
                },
              ],
            },
          },
        },
      },
    },
    { $unwind: "$merged" },
    { $replaceRoot: { newRoot: "$merged" } },
    { $sort: { _id: 1 } }
  ]);
  const total = await CampaignActivity.aggregate([
    {
      $match: {
        campaign_id: new mongoose.Types.ObjectId(id),
        createdAt: { $gte: startDate, $lte: endDate },
      },
    },
    {
      $group: {
        _id: null,
        sent: {
          $sum: { $cond: { if: { $eq: ["$type", "sent"] }, then: 1, else: 0 } },
        },
        bouncedLeadIds: {
          $addToSet: {
            $cond: {
              if: { $eq: ["$type", "bounce"] },
              then: "$lead_id",
              else: "$$REMOVE",
            },
          },
        },
        open: {
          $sum: { $cond: { if: { $eq: ["$type", "open"] }, then: 1, else: 0 } },
        },
        reply: {
          $sum: {
            $cond: { if: { $eq: ["$type", "reply"] }, then: 1, else: 0 },
          },
        },
        click: {
          $sum: {
            $cond: { if: { $eq: ["$type", "click"] }, then: 1, else: 0 },
          },
        },
        opportunities: {
          $addToSet: {
            $cond: {
              if: { $eq: ["$type", "reply"] },
              then: "$lead_id",
              else: "$$REMOVE",
            },
          },
        },
        linkedinInviteSent: {
          $sum: {
            $cond: {
              if: { $eq: ["$type", "Linkedin Invite Sent"] },
              then: 1,
              else: 0,
            }
          }
        },
        linkedinMessageSent: {
          $sum: {
            $cond: {
              if: { $eq: ["$type", "Linkedin Message Sent"] },
              then: 1,
              else: 0,
            }
          }
        },
        linkedinInMailSent: {
          $sum: {
            $cond: {
              if: { $eq: ["$type", "Linkedin InMail Sent"] },
              then: 1,
              else: 0,
            }
          }
        }
      },
    },
    {
      $addFields: {
        bounce: { $size: "$bouncedLeadIds" },
        opportunities: totalInterestedCount,
      },
    },
  ]);

  return {
    start,
    end,
    graph,
    total: total[0],
    contactedCount,
    campaignTimeZone,
  };
}

export function getCampaignsPaginated(query, options) {
  return Campaign.paginate(query, options);
}

export async function getCampaignStats(campaign) {
  let sent = 0;
  let open = 0;
  let replied = 0;
  const campaignEmail = await CampaignEmail.find({
    campaign,
  });

  if (campaignEmail.length <= 0)
    return {
      sent,
      open,
      replied,
    };

  sent = campaignEmail.length;
  const totalOpen = campaignEmail.filter((item) => item.email_opened === true);
  //const totalReply = campaignEmail.filter(item => item.replies.length > 1)

  return {
    sent,
    open: totalOpen.length,
    replied: replied,
  };
}

export async function updateCampaign(id, update, runCampaign = true) {
  //console.log("updating campaign", update);
  const beforeUpdateCampaign = await Campaign.findById(id)
  // if (update?.startDate)
  //   update.startDate = moment
  //     .tz(update?.startDate, update?.tz.split(" ")[0])
  //     .startOf("day")
  //     .toDate();

  // if (update?.endDate)
  //   update.endDate = moment
  //     .tz(update?.endDate, update?.tz.split(" ")[0])
  //     .endOf("day")
  //     .toDate();
  // console.log("Start Date:", update.startDate);
  // console.log("End Date:", update.endDate);
  // console.log("updating campaign..........", id);
  const campaign = await Campaign.findByIdAndUpdate(id, update, { new: true });
  if (campaign.status != CampaignStatus.Error) {
    campaign.campainErrorEmailSent = false;
    campaign.save();
  }
  if (!campaign) throw new HttpErrors.NotFound("Campaign not found");
  if (!runCampaign) {
    await populateCampaignSchedule(campaign);
  }

  const message = getChangeSummary({
    old: beforeUpdateCampaign,
    updated: campaign,
    fieldsToMatch: [
      'name',
      'startDate',
      'endDate',
      'runUntilComplete',
      'isLaunched',
      'status',
      'options.emailAccounts',
      'options.stopOnReply',
      'options.stopOnAutoReply',
      'options.trackOpen',
      'options.trackClickedLink',
      'options.dailyMaxLimit',
      'options.emailDelay',
      'options.randomDelay',
      'options.textOnly',
      'options.prioritizeLeads',
      'options.winningMetric',
      'options.skipStep',
      'options.dailyConnectionLimit',
      'options.dailyMessageLimit',
      'options.dailyInMailLimit',
      'options.sendMessageImmediately',
      'options.messageScheduleTime',
      'options.stopOnMultichannelReply',
    ],
  })


  await createCampaignLog({
    campaignId: id,
    logMessage: `"${campaign.name}" campaign updated. ${message}`
  });

  return campaign;
}

export async function updateCampaignForAccounts(id, update) {
  try {
    // console.log("updating campaign for accounts..........", id);
    await Campaign.findByIdAndUpdate(id, update, { new: true });
  } catch (err) {
    throw err;
  }
}
export async function updateCampaignforStatus(id, update) {
  // console.log("updating campaign..........", id);
  const campaign = await Campaign.findByIdAndUpdate(id, update, { new: true });
  if (!campaign) throw new HttpErrors.NotFound("Campaign not found");
  return campaign;
}

export async function updateTest(id, update) {
  const testEmailAccounts = update?.testOptions?.testEmailAccounts;

  if (testEmailAccounts !== undefined) {
    // console.log("updates test campaign..........", id);
    const campaign = await Campaign.findByIdAndUpdate(
      id,
      { $set: { "test.testEmailAccounts": testEmailAccounts } },
      { new: true }
    );

    if (!campaign) throw new HttpErrors.NotFound("Campaign not found");
    return campaign;
  } else {
    throw new HttpErrors.BadRequest(
      "testEmailAccounts field is required for update"
    );
  }
}

export async function deleteCampaign(id) {
  const campaign = await Campaign.findByIdAndDelete(id);
  if (!campaign) throw new HttpErrors.NotFound("Campaign not found");
  await CampaignSchedule.deleteMany({ campaign });
  await CampaignSequence.deleteMany({ campaign });
  await LeadsCampaign.deleteMany({ campaign });
  await CampaignActivity.deleteMany({ campaign_id: campaign });
  return campaign;
}

export async function createLeads(data, campaign, user) {
  let { leads, workspaceId, verifyLeads, checkDuplicates, bounceCheck } = data
  const value = data.value;
  let blockedLeads = 0;
  let bounceLeads = 0;
  let globalBlockedleads = 0;
  let leadWorker = false;
  const campaignData = await Campaign.findById(campaign);
  const campaignSchedule =
    campaignData.activeSchedule[campaignData?.activeSchedule.length - 1];
  const currentDate = moment().toDate();
  if (
    currentDate <= campaignSchedule?.To &&
    campaignData?.status === "completed"
  ) {
    try {
      await updateCampaign(campaignData?._id, {
        status: CampaignStatus?.Active,
      });
    } catch (error) {
      // console.log("Error while updating campaign status", error);
    }
  }

  const uniqueEmailMap = new Map();
  leads.forEach((lead) => {
    const email = lead?.email?.toLowerCase();
    if (email) uniqueEmailMap.set(email, lead);
  });
  const uniqueLeads = Array.from(uniqueEmailMap.values());
  const uniqueEmails = uniqueLeads.map((l) => l?.email);

  const existingLeads = await LeadsCampaign.find({
    email: { $in: uniqueEmails },
    campaign,
  }).select("email");

  const existingEmailsSet = new Set(existingLeads.map((l) => l?.email));
  const originalDomains = uniqueEmails?.map((data) => data?.email?.split("@")[1]);

  const results = await Promise.allSettled([
    warmupService.getBlockedEmails(workspaceId, uniqueEmails),
    warmupService.getBlockedGlobalEmails(uniqueEmails),
    warmupService.getBlockedDomains(workspaceId, originalDomains),
    warmupService.getBlockedGlobalDomains(originalDomains),
  ]);

  const [blockedEmailsResult, globalBlockedEmailsResult, blockedDomainsResult, globalBlockedDomainsResult] = results;
  const blockedEmailSet = blockedEmailsResult?.status === 'fulfilled' ? new Set(blockedEmailsResult?.value) : new Set();
  const globalBlockedEmailSet = globalBlockedEmailsResult?.status === 'fulfilled' ? new Set(globalBlockedEmailsResult?.value) : new Set();
  const blockedDomainSet = blockedDomainsResult?.status === 'fulfilled' ? new Set(blockedDomainsResult?.value) : new Set();
  const globalBlockedDomainSet = globalBlockedDomainsResult?.status === 'fulfilled' ? new Set(globalBlockedDomainsResult?.value) : new Set();

  const filterLeads = _.compact(
    uniqueLeads.map((data) => {
      const leadEmail = data?.email;
      const leadEmailDomain = leadEmail?.split("@")[1];

      if (blockedDomainSet?.has(leadEmailDomain)) {
        blockedLeads++;
        return null;
      }

      if (blockedEmailSet?.has(leadEmail)) {
        blockedLeads++;
        return null;
      }

      if (bounceCheck) {
        if (globalBlockedDomainSet?.has(leadEmailDomain)) {
          globalBlockedleads++;
          return null;
        }

        if (globalBlockedEmailSet?.has(leadEmail)) {
          globalBlockedleads++;
          return null;
        }
      }

      if (existingEmailsSet.has(leadEmail)) {
        return null;
      }

      const leadData = {
        ...data,
        campaign,
        createdBy: user,
        workspaceId: workspaceId,
      };

      if (value === true) {
        leadData.test = true;
      }

      if (data?.remainingData) {
        const remainingDataVariables = data?.remainingData.map(
          ({ variableTitle, variableValue, type, textType, textValue }) => ({
            variableTitle,
            variableValue,
            type,
            textType,
            textValue,
          })
        );

        leadData.variables = leadData?.variables
          ? leadData.variables.concat(remainingDataVariables)
          : remainingDataVariables;
      }

      return leadData;
    })
  );

  const totalLeadsToAdded = filterLeads.length;
  const workspace = await WorkSpace.findOne({ _id: user?.currentWorkspace });
  await checkActiveLeadsCount(user, totalLeadsToAdded, workspace);
  let leadsResponse;

  (async () => {
    try {
      const isPartnerUser = user?.isPartner || user?.partnerAccountId
      await updateOnboardingAttributes(user?.email, 'contacts_added', true, isPartnerUser);
    } catch (error) {
      // console.error('Error updating onboarding attributes:', error);
    }
  })();

  if (!verifyLeads) {
    leadsResponse = await LeadsCampaign.insertMany(
      filterLeads.map((lead) => resetLeadForFreshCampaignInsert(lead))
    );
  } else {
    const fetchedUser = await User.findById({ _id: user?._id }); 
    const userObj = fetchedUser.toObject();
    const jobsData = filterLeads.map((filterLead) => ({
      name: "apolloLookUpJob",
      data: {
        filterLead: filterLead,
        checkDuplicates,
        workspaceId: null,
        id: null,
        verifyLeads: null,
         user: { ...userObj },
      },
      opts: {
        attempts: 1,
        removeOnComplete: {
          age: 3600,
          count: 10,
        },
        removeOnFail: {
          age: 24 * 3600,
        },
      },
    }));
    leadWorker = true;
    await addToCampaignVerificationLookupQueue.addBulk(jobsData, {
      attempts: 1,
    });
    return {
      leadsResponse: filterLeads,
      blockLeadsCount: blockedLeads,
      bouncedLeadsCount: bounceLeads,
      globalBlockedLeadsCount: globalBlockedleads,
      leadWorker: leadWorker,
      verifyLeads
    };
  }
  return {
    leadsResponse,
    blockLeadsCount: blockedLeads,
    bouncedLeadsCount: bounceLeads,
    globalBlockedLeadsCount: globalBlockedleads,
    leadWorker: leadWorker,
    verifyLeads
  };
}

export async function duplicateCheck(data, campaign, user) {
  const { leads: leadsData, checkDuplicates, stats, workspaceId } = data;
  const emails = leadsData.map((lead) => lead.email);

  let filteredLeads;
  let invalidEmailCount = 0;
  if (checkDuplicates) {
    const campaigns = await Campaign.find({ workspaceId: workspaceId });
    const campaignIds = campaigns.map((campaign) => campaign._id);
    const existingLeads = await LeadsCampaign.find({
      email: { $in: emails },
      campaign: { $in: campaignIds },
      createdBy: user,
      workspaceId: workspaceId,
    }).select("email");

    filteredLeads = leadsData.filter(
      (lead) =>
        !existingLeads.some((existingLead) => existingLead.email === lead.email)
    );
  } else {
    const existingLeads = await LeadsCampaign.find({
      email: { $in: emails },
      campaign,
    }).select("email");

    filteredLeads = leadsData.filter(
      (lead) =>
        !existingLeads.some((existingLead) => existingLead.email === lead.email)
    );
  }
  //To calculate unique emails accross all campaigns
  const uniqueEmails1 = new Set(filteredLeads.map((obj) => obj.email));
  const emailsNotInSecondArray = emails.filter(
    (email) => !uniqueEmails1.has(email)
  );
  const emailCampaignCount = new Set(emailsNotInSecondArray).size;

  // Create a Set to store unique emails
  const duplicateEmailsCount = Object.values(
    emails.reduce((counts, email) => {
      counts[email] = (counts[email] || 0) + 1;
      return counts;
    }, {})
  ).reduce((total, count) => {
    if (count > 1) {
      total += count - 1;
    }
    return total;
  }, 0);

  const emailRegex = /^(([^<>()[\]\\.,;:\s@"]+(\.[^<>()[\]\\.,;:\s@"]+)*)|(".+"))@((\[[0-9]{1,3}\.[0-9]{1,3}\.[0-9]{1,3}\.[0-9]{1,3}\])|(([a-zA-Z\-0-9]+\.)+[a-zA-Z]{2,}))$/;
  let leads = _.compact(
    filteredLeads.map((data) => {
      if (data?.email) {
        if (emailRegex.test(data?.email)) {
          return {
            ...data,
            campaign,
            createdBy: user,
            workspaceId: workspaceId,
          };
        } else {
          invalidEmailCount++;
          return null;
        }
      }
      return null;
    })
  );

  leads = Array.from(new Map(leads.map((lead) => [lead.email, lead])).values());
  const uploadedCount = leads.length;
  return { emailCampaignCount, duplicateEmailsCount, invalidEmailCount, uploadedCount, leads };
}

export async function checkActiveLeadsCount(user, addedLeads, workspace) {
  const { activeLeads } = await billingService.findUserPlanUsage(workspace);
  const usedActiveLeads = await uniboxService.getUserLeadsCount({ workspace });
  const totalLeads = usedActiveLeads + addedLeads;
  if (totalLeads > activeLeads) {
    throw new HttpErrors.BadRequest("Insufficient active leads credit balance");
  }
}

export async function getLeadsPaginated(query, options, selection) {
  const paginatedLeads = await LeadsCampaign.paginate(query, { ...options, lean: true });
  const leads = paginatedLeads?.docs;
  const leadIds = leads?.map((lead) => lead?._id);

  if (!leadIds?.length) {
    return {
      docs: [],
      total: paginatedLeads?.total,
      limit: options.limit,
      offset: options.offset,
      filteredLeads: paginatedLeads?.total,
    };
  }

  if (selection) {
    return {
      docs: paginatedLeads?.docs,
      total: paginatedLeads?.total,
      limit: options.limit,
      offset: options.offset,
      filteredLeads: paginatedLeads?.total,
    };
  }

  // Fetch all campaign emails for all leads in one query
  const allCampaignEmails = await CampaignEmail.find({
    campaign_id: query.campaign,
    lead_id: { $in: leadIds },
  })
    .select(["lead_id", "sequence_id", "sequence_step", "from", "variant_id", "subject", "createdAt", "sequence_type"])
    .sort({ createdAt: -1 })
    .lean();

  // Separate emails by type and organize by lead_id
  const emailMap = new Map();
  const leadEmailsMap = new Map();
  
  allCampaignEmails.forEach(email => {
    const leadId = email.lead_id.toString();
    
    // For the merged data at the end
    if (!emailMap.has(leadId)) {
      emailMap.set(leadId, email);
    }
    
    // Group all emails by lead
    if (!leadEmailsMap.has(leadId)) {
      leadEmailsMap.set(leadId, { regular: [], linkedin: [] });
    }
    
    const leadEmails = leadEmailsMap.get(leadId);
    if ([SequencesType.LINKEDIN_CONNECT, SequencesType.LINKEDIN_MESSAGE, SequencesType.LINKEDIN_INMAIL].includes(email.sequence_type)) {
      leadEmails.linkedin.push(email);
    } else {
      leadEmails.regular.push(email);
    }
  });

  // Get all unique from IDs and variant IDs across all leads
  const allFromIds = new Set();
  const allVariantIds = new Set();
  const allLinkedInFromIds = new Set();
  const allLinkedInVariantIds = new Set();

  leadEmailsMap.forEach((emails) => {
    emails.regular.forEach(email => {
      if (email.from) allFromIds.add(email.from.toString());
      if (email.variant_id) allVariantIds.add(email.variant_id.toString());
    });
    emails.linkedin.forEach(email => {
      if (email.from) allLinkedInFromIds.add(email.from.toString());
      if (email.variant_id) allLinkedInVariantIds.add(email.variant_id.toString());
    });
  });

  // Fetch all related data in parallel
  const [accounts, variants, linkedInAccounts, linkedInVariants] = await Promise.all([
    allFromIds.size > 0 ? Account.find({ _id: { $in: Array.from(allFromIds) } }).select("email").lean() : [],
    allVariantIds.size > 0 ? SequenceVariant.find({ _id: { $in: Array.from(allVariantIds) } }).lean() : [],
    allLinkedInFromIds.size > 0 ? MultiChannel.find({ _id: { $in: Array.from(allLinkedInFromIds) } }).select("account_obj.email").lean() : [],
    allLinkedInVariantIds.size > 0 ? SequenceVariant.find({ _id: { $in: Array.from(allLinkedInVariantIds) } }).lean() : []
  ]);

  // Create lookup maps
  const accountMap = new Map(accounts.map(acc => [acc._id.toString(), acc]));
  const variantMap = new Map(variants.map(v => [v._id.toString(), v]));
  const linkedInAccountMap = new Map(linkedInAccounts.map(acc => [acc._id.toString(), acc]));
  const linkedInVariantMap = new Map(linkedInVariants.map(v => [v._id.toString(), v]));

  // Process each lead
  leads.forEach(lead => {
    const leadId = lead._id.toString();
    const leadEmails = leadEmailsMap.get(leadId) || { regular: [], linkedin: [] };
    
    const leadData = {
      sendFrom: [],
      variantStepDetails: []
    };

    // Process regular emails
    if (leadEmails.regular.length > 0) {
      const regularAccounts = Array.from(
        new Set(leadEmails.regular.map(email => email.from?.toString()).filter(Boolean))
      ).map(fromId => accountMap.get(fromId)).filter(Boolean);

      const variantStepDetails = leadEmails.regular
        .filter(email => email.variant_id)
        .map(email => ({
          step: email.sequence_step,
          variant: variantMap.get(email.variant_id?.toString()) || null,
          sentAt: email.createdAt
        }));

      // Remove duplicates
      const uniqueVariantSteps = Array.from(
        new Map(
          variantStepDetails.map(v => [`${v.step}-${v.variant?._id}`, v])
        ).values()
      );

      leadData.sendFrom.push(...regularAccounts);
      leadData.variantStepDetails.push(...uniqueVariantSteps);
    }

    // Process LinkedIn emails
    if (leadEmails.linkedin.length > 0) {
      const linkedInAccounts = Array.from(
        new Set(leadEmails.linkedin.map(email => email.from?.toString()).filter(Boolean))
      ).map(fromId => ({
        _id: fromId,
        email: linkedInAccountMap.get(fromId)?.account_obj?.email || null
      })).filter(acc => acc.email);

      const variantStepDetails = leadEmails.linkedin
        .filter(email => email.variant_id)
        .map(email => ({
          step: email.sequence_step,
          variant: linkedInVariantMap.get(email.variant_id?.toString()) || null,
          sentAt: email.createdAt
        }));

      // Remove duplicates
      const uniqueVariantSteps = Array.from(
        new Map(
          variantStepDetails.map(v => [`${v.step}-${v.variant?._id}`, v])
        ).values()
      );

      leadData.sendFrom.push(...linkedInAccounts);
      leadData.variantStepDetails.push(...uniqueVariantSteps);
    }

    // Remove duplicate sendFrom accounts
    leadData.sendFrom = Array.from(
      new Map(leadData.sendFrom.map(acc => [acc._id?.toString() || acc.email, acc])).values()
    );

    Object.assign(lead, leadData);
  });

  // Create merged data for response
  const mergedData = leads.map((lead) => {
    const email = emailMap.get(lead._id.toString());
    if (email) {
      return {
        ...lead,
        sequence_id: email.sequence_id,
        sequence_step: email.sequence_step,
        emailCreatedAt: email.createdAt,
      };
    }
    return lead;
  });

  return {
    docs: mergedData,
    total: paginatedLeads?.total,
    limit: options.limit,
    offset: options.offset,
    filteredLeads: paginatedLeads?.total,
  };
}

export async function createSequence(data, campaign, user, authUser) {

  const step = (await CampaignSequence.countDocuments({ campaign })) + 1;

    const sequenceIds = await CampaignSequence.find({ campaign }, { _id: 1 }).lean();
    const ids = sequenceIds.map(doc => doc._id);

  // Check if a LinkedIn Connect step already exists in the campaign
  if (data.type === SequencesType.LINKEDIN_CONNECT || data.subject === "LINKEDIN INVITE" ) {
    const existingVariant = await SequenceVariant.findOne({
      sequenceId: { $in: ids },
      $or: [
        { type: SequencesType.LINKEDIN_CONNECT },
        { subject: "LINKEDIN INVITE" }
      ]
    }).lean();

    if (existingVariant) {
      return {
        success: false,
        message: "A LinkedIn Invitation connection step has already been added to this campaign.",
      };
    }
  }else if (data.type === SequencesType.LINKEDIN_MESSAGE || data.subject === "LINKEDIN MESSAGE") {
    const campaginData = await Campaign.findById(campaign).select('options');
    if (campaginData?.options?.sendMessageImmediately) {
      const existingVariant = await SequenceVariant.findOne({
      sequenceId: { $in: ids },
      $or: [
        { type: SequencesType.LINKEDIN_MESSAGE },
        { subject: "LINKEDIN MESSAGE" }
      ]
    }).lean();
    if (!existingVariant) {
        data.sendMessageImmediately = true;
    }
    }
  }
 
  const base64ImageRegex = /data:image\/\w+;base64,([A-Za-z0-9+/=]+)/g;

  (async () => {
    try {
      const isPartnerUser = authUser?.isPartner || authUser?.partnerAccountId
      await updateOnboardingAttributes(authUser?.email, 'sequences_created', true, isPartnerUser);
    } catch (error) {
      // console.error('Error updating onboarding attributes:', error);
    }
  })();

  const sequence = await CampaignSequence.create({ step, campaign, createdBy: user });
  if (sequence) {
    const name = 'A';
    const matches = [...data?.body.matchAll(base64ImageRegex)];
    if (matches.length > 0) {
      const updatedBody = await uploadImage(matches, data?.body);
      data.body = updatedBody;
    }
    await SequenceVariant.create({ ...data, sequenceId: sequence, name });
  }
   return { success: true, message: "Sequence created successfully.", step, sequence, campaign };
}

export async function createVariant(data, sequenceId) {
  const base64ImageRegex = /data:image\/\w+;base64,([A-Za-z0-9+/=]+)/g;
  const alphabetLabels = [...Array(26)].map((_, i) => String.fromCharCode(65 + i));

  const sequence = await CampaignSequence.findById({ _id: sequenceId });
  if (!sequence) {
    throw new Error(`Sequence with ID ${sequenceId} not found.`);
  }

  const matches = [...data?.body.matchAll(base64ImageRegex)];
  if (matches.length > 0) {
    const updatedBody = await uploadImage(matches, data?.body);
    data.body = updatedBody;
  }

  const existingVariantsCount = await SequenceVariant.countDocuments({ sequenceId });
  const variantLabel = alphabetLabels[existingVariantsCount % 26];
  await SequenceVariant.create({
    ...data,
    sequenceId,
    name: variantLabel,
  });

  await createCampaignLog({
    campaignId: sequence.campaign,
    logMessage: `Step ${sequence.step} sequence, variant ${variantLabel} added.`
  });
  return sequence;
}

export async function copySequence(id) {
  const sequence = await CampaignSequence.findById(id);
  if (!sequence) throw new HttpErrors.NotFound("Sequence not found");

  const copy = await CampaignSequence.create({
    step: sequence.step + 1,
    subject: sequence.subject,
    body: sequence.body,
    waitDays: sequence.waitDays,
    campaign: sequence.campaign,
    createdBy: sequence.createdBy,
  });

  // update steps
  await CampaignSequence.updateMany(
    {
      _id: { $ne: copy._id },
      step: { $gte: copy.step },
      campaign: copy.campaign,
    },
    {
      $inc: { step: 1 },
    }
  );

  return copy;
}

export async function copyVariant(id) {
  const variant = await SequenceVariant.findById(id);
  let sequence = null;
  if (!variant) throw new HttpErrors.NotFound("variant not found");

  const variantCount = await SequenceVariant.countDocuments({ sequenceId: variant.sequenceId });
  if (variantCount >= 26) {
    const message = "You've hit the limits of AZ testing because those are all the letters in the English alphabet. ¯\\_(ツ)_/¯"
    return { message, sequence }
  }

  const alphabetLabels = [...Array(26)].map((_, i) => String.fromCharCode(65 + i));
  const nextLabel = alphabetLabels[variantCount];


  const base64ImageRegex = /<img src="([^"]+)"[^>]*>/g;
  const matches = [...variant?.body.matchAll(base64ImageRegex)];

  if (matches.length > 0) {
    const updatedBody = await duplicateImageAndReplaceUrl(matches, variant.body);
    variant.body = updatedBody;
  }



  await SequenceVariant.create({
    subject: variant.subject,
    body: variant.body,
    sequenceId: variant.sequenceId,
    name: nextLabel
  });

  sequence = await CampaignSequence.findById({ _id: variant?.sequenceId });
  return { message: "Variant copied", sequence };
}

export function getSequence(filter) {
  return CampaignSequence.findOne(filter);
}

export function getLastSequence(filter) {
  return CampaignSequence.findOne(filter, { step: 1 }).sort({ step: -1 });
}

export async function updateSequence(id, update) {
  const oldSequence = await CampaignSequence.findById(id);
  if (!oldSequence) {
    throw new HttpErrors.NotFound("Sequence not found");
  }

  const newSequence = await CampaignSequence.findByIdAndUpdate(id, update, {
    new: true,
  });

  let logMessage = `Step ${newSequence.step} sequence updated.`;
  if (oldSequence.waitDays !== newSequence.waitDays) {
    logMessage += ` waitDays changed from ${oldSequence.waitDays} to ${newSequence.waitDays}.`;
  }

  await createCampaignLog({
    campaignId: oldSequence.campaign,
    logMessage,
  });
  return newSequence;
}

export async function updateVariant(id, update) {
  if (update?.body) {
    const base64ImageRegex = /data:image\/\w+;base64,([A-Za-z0-9+/=]+)/g;
    const matches = [...update?.body?.matchAll(base64ImageRegex)];
    const { body: previousBody } = await SequenceVariant.findById(id);

    const imagesToBeDeleted = compareBodies(previousBody, update?.body);

    if (imagesToBeDeleted.length > 0) {
      await deleteImagesFromS3(imagesToBeDeleted);
    }

    if (matches.length > 0) {
      const updatedBody = await uploadImage(matches, update?.body);
      update.body = updatedBody;
    }
  }

  const variant = await SequenceVariant.findByIdAndUpdate(id, update, {
    new: true,
  });
  if (!variant) throw new HttpErrors.NotFound("variant not found");
  const sequence = await CampaignSequence.findById({ _id: variant?.sequenceId });

  const { isActive } = update;
  const statusMessage = isActive === undefined ? 'updated' : isActive ? 'enabled' : 'disabled';
  const logMessage = `Step ${sequence.step}: Sequence variant "${variant.name}" ${statusMessage}.`;
  await createCampaignLog({
    campaignId: sequence.campaign,
    logMessage,
  });
  return sequence;
}

export async function updateSequenceOrder(campaign, { fromStep, toStep }) {
  if (fromStep === toStep) {
    throw new HttpErrors.BadRequest("From and to step must be different");
  }

  const sequenceCount = await CampaignSequence.countDocuments({ campaign });
  if (fromStep > sequenceCount || toStep > sequenceCount) {
    throw new HttpErrors.BadRequest("Invalid from and to step");
  }

  const sequence = await CampaignSequence.findOne({ step: fromStep, campaign });
  if (!sequence) throw new HttpErrors.NotFound("Sequence not found");

  const campaignData = await Campaign.findById(campaign);

  if (campaignData.status === CampaignStatus.Active)
    throw new HttpErrors.BadRequest(
      "Unable to update order for Active campaigns"
    );

  if (fromStep < toStep) {
    await CampaignSequence.updateMany(
      {
        step: { $gt: fromStep, $lte: toStep },
        campaign,
      },
      {
        $inc: { step: -1 },
      }
    );
  }

  if (fromStep > toStep) {
    await CampaignSequence.updateMany(
      {
        step: { $gte: toStep, $lt: fromStep },
        campaign,
      },
      {
        $inc: { step: 1 },
      }
    );
  }

  sequence.step = toStep;
  return await sequence.save();
}

export async function deleteSequence(id) {
  const sequence = await CampaignSequence.findByIdAndDelete(id);
  if (!sequence) throw new HttpErrors.NotFound("Sequence not found");
  const sequenceVariants = await SequenceVariant.find({ sequenceId: id });
  const bodies = sequenceVariants.map(variant => variant.body);
  const imgSrcs = extractImageSrcsFromMultipleBodies(bodies);
  await deleteImagesFromS3(imgSrcs);

  await SequenceVariant.deleteMany({ sequenceId: id });

  await CampaignSequence.updateMany(
    {
      step: { $gt: sequence.step },
      campaign: sequence.campaign,
    },
    {
      $inc: { step: -1 },
    }
  );

// Fetch updated campaign steps
  const campaignSteps = await getSequenceStepsByCampaign(sequence.campaign);

  // Check if deleted sequence was a LinkedIn message step
  const deletedMessageVariant = sequenceVariants.find(
    (v) => v.type === SequencesType.LINKEDIN_MESSAGE
  );

  if (deletedMessageVariant && deletedMessageVariant.sendMessageImmediately) {
    // Find next message step (sorted by createdAt)
    const messageVariants = campaignSteps
      .flatMap((step) =>
        step.variants.filter(
          (v) =>
            v.type === SequencesType.LINKEDIN_MESSAGE ||
            ["LINKEDIN MESSAGE"].includes(v.subject)
        )
      )
      .sort((a, b) => new Date(a.createdAt) - new Date(b.createdAt));

    if (messageVariants.length > 0) {
      // First one in the sorted list is now the "next" message
      const nextMessage = messageVariants[0];

      await SequenceVariant.updateOne(
        { _id: new mongoose.Types.ObjectId(nextMessage._id)},
        { $set: { sendMessageImmediately: true } }
      );
    }else {
      // No message step exists anymore -> set campaign flag to false
      await Campaign.updateOne(
        { _id: new mongoose.Types.ObjectId(sequence.campaign) },
        { $set: { "options.sendMessageImmediately": false } }
      );

      var warningMSG = "No LinkedIn message steps left. 'Send Message Immediately' option disabled for this campaign.";
    }
  }

  return {sequence , warningMSG: warningMSG ?? "" };
}

export async function deleteVariant(id) {
  const { body: bodyWithImages, name: variantName } = await SequenceVariant.findById({ _id: id });
  const imagesToBeDeleted = extractImageSrcs(bodyWithImages);
  await deleteImagesFromS3(imagesToBeDeleted);

  const variant = await SequenceVariant.findByIdAndDelete({ _id: id });
  if (!variant) throw new HttpErrors.NotFound("Variant not found");



  const { sequenceId } = variant;
  const variants = await SequenceVariant.find({ sequenceId }).sort({ name: 1 });
  const alphabetLabels = [...Array(26)].map((_, i) => String.fromCharCode(65 + i));

  const updatePromises = variants.map((v, i) =>
    SequenceVariant.updateOne({ _id: v?._id }, { name: alphabetLabels[i] })
  );
  await Promise.all(updatePromises);

  const sequence = await CampaignSequence.findById({ _id: variant?.sequenceId });

  await createCampaignLog({
    campaignId: sequence.campaign,
    logMessage: `Step ${sequence.step} sequence, variant ${variantName} deleted.`,
  });
  return sequence;
}

export async function createSchedule(data, campaign, user, authUser) {

  (async () => {
    try {
      const isPartnerUser = (authUser?.isPartner || authUser?.partnerAccountId) || (user?.isPartner || user?.partnerAccountId)
      await updateOnboardingAttributes(authUser?.email ?? user?.email, 'sending_schedule_created', true, isPartnerUser);
    } catch (error) {
      // console.error('Error updating onboarding attributes:', error);
    }
  })();

  const createdSchedule = await CampaignSchedule.create({
    ...data,
    campaign,
    createdBy: user,
  });

  if (createdSchedule?.isDefault) {
    await CampaignSchedule.updateMany(
      {
        _id: { $ne: createdSchedule._id },
        campaign: createdSchedule.campaign,
        isDefault: true,
      },
      { isDefault: false },
      { new: true }
    );

    await Campaign.findByIdAndUpdate(createdSchedule.campaign, {
      $set: { isCampaignTimezone: true },
    });
  }

  return createdSchedule;
}

export function getSchedule(filter) {
  return CampaignSchedule.findOne(filter);
}

function isUsableCampaignSchedule(schedule) {
  return Boolean(schedule?.timezone);
}

async function getCanonicalDefaultCampaignSchedule(campaignId, { repair = false } = {}) {
  if (!campaignId) return null;

  const defaultSchedules = await CampaignSchedule.find({
    campaign: campaignId,
    isDefault: true,
  }).sort({ updatedAt: -1, createdAt: -1 });

  let canonicalSchedule =
    defaultSchedules.find(isUsableCampaignSchedule) ||
    defaultSchedules[0] ||
    null;

  if (!canonicalSchedule) {
    canonicalSchedule = await CampaignSchedule.findOne({
      campaign: campaignId,
    }).sort({ isDefault: -1, updatedAt: -1, createdAt: -1 });
  }

  if (repair && canonicalSchedule?._id && defaultSchedules.length > 1) {
    await CampaignSchedule.updateMany(
      {
        campaign: campaignId,
        isDefault: true,
        _id: { $ne: canonicalSchedule._id },
      },
      { $set: { isDefault: false } }
    );
  }

  return canonicalSchedule;
}

export async function resolveCampaignTimezone(campaignOrId, { allData = false, repair = false } = {}) {
  const campaign =
    typeof campaignOrId === "object" && campaignOrId !== null
      ? campaignOrId
      : await Campaign.findById({ _id: campaignOrId }).select("workspaceId").lean();

  if (!campaign) {
    return "UTC";
  }

  if (!allData) {
    const schedule = await getCanonicalDefaultCampaignSchedule(campaign._id, { repair });
    const scheduleTimezone = schedule?.timezone?.split(" ")[0];
    if (scheduleTimezone) {
      return scheduleTimezone;
    }
  }

  const workspace = await WorkSpace.findById({ _id: campaign.workspaceId })
    .select("timezone")
    .lean();

  return workspace?.timezone?.split(" ")[0] || "UTC";
}

export async function updateSchedule(id, update, user) {
  const schedule = await CampaignSchedule.findById(id);
  if (!schedule) throw new HttpErrors.NotFound("Schedule not found");

  const updatedSchedule = await CampaignSchedule.findByIdAndUpdate(id, update, {
    new: true,
  });

  (async () => {
    try {
      const isPartnerUser = user.isPartner || user.partnerAccountId
      await updateOnboardingAttributes(user.email, 'sending_schedule_created', true, isPartnerUser);
    } catch (error) {
      // console.error('Error updating onboarding attributes:', error);
    }
  })();

  await CampaignSchedule.updateMany(
    {
      _id: { $ne: updatedSchedule._id },
      campaign: updatedSchedule.campaign,
      isDefault: true,
    },
    { isDefault: false },
    { new: true }
  );

  if (updatedSchedule?.isDefault) {
    await Campaign.findByIdAndUpdate(updatedSchedule.campaign, {
      $set: { isCampaignTimezone: true },
    });
  }

  const campaign = await Campaign.findById({ _id: updatedSchedule?.campaign });
  await populateCampaignSchedule(campaign);

  const message = getChangeSummary({
    old: schedule,
    updated: updatedSchedule,
    fieldsToMatch: ["isDefault", "name", "from", "to", "timezone", "sun", "mon", "tue", "wed", "thu", "fri", "sat"]
  });

  await createCampaignLog({
    campaignId: updatedSchedule.campaign,
    logMessage: `"${updatedSchedule.name}" schedule updated. ${message}`
  });

  return updatedSchedule;
}

export async function deleteSchedule(id) {
  const isActive = await CampaignSchedule.findById(id);

  if (!isActive?.isDefault) {
    const schedule = await CampaignSchedule.findByIdAndDelete(id);
    if (!schedule) throw new HttpErrors.NotFound("Schedule not found");

    const campaign = await Campaign.findById({ _id: schedule?.campaign });
    await populateCampaignSchedule(campaign);
    return schedule;
  } else {
    return { message: "Cannot delete an active schedule" };
  }
}

export async function getTemplates() {
  const template = await Template.find();
  return template;
}

export async function setOptions(campaignID, options) {
  const campaignSteps = await getSequenceStepsByCampaign(campaignID);

  if (options) {
    const messageVariants = campaignSteps.flatMap(step =>
      step.variants.filter(v =>
        v.type === SequencesType.LINKEDIN_MESSAGE ||
        ['LINKEDIN MESSAGE'].includes(v.subject)
      )
    ).sort((a, b) => new Date(a.createdAt) - new Date(b.createdAt));

    if (messageVariants.length !== 0) {
      await SequenceVariant.updateOne(
        {
          _id: new mongoose.Types.ObjectId(messageVariants[0]._id),
          $or: [
            { type: SequencesType.LINKEDIN_MESSAGE },
            { subject: 'LINKEDIN MESSAGE' }
          ]
        },
        { sendMessageImmediately: options.sendMessageImmediately || false }
      );
    } else if (options.sendMessageImmediately) {
      throw new HttpErrors.BadRequest("This Campaign has no LinkedIn message steps. The 'Send Message Immediately' option cannot be applied.");
    }
  }

  const noAccountErrors = [
    "Selected email account(s) has error(s)",
    "No LinkedIn account(s) selected",
    "Please connect an email account to run this campaign",
    "Please connect a LinkedIn account to run this campaign",
    "Please connect an email account and a LinkedIn account to run this campaign",
  ];

  const campaign = await Campaign.findById(campaignID).select("status errorMsg isLaunched");
  if (
    campaign?.isLaunched &&
    campaign?.status === CampaignStatus.Error &&
    noAccountErrors.includes(campaign?.errorMsg)
  ) {
    const needsEmail = !hasAllLinkedinSequenceSteps({ sequences: campaignSteps });
    const needsLinkedin = hasLinkedinSubject({ sequences: campaignSteps });
    const emailOk = !needsEmail || (options?.emailAccounts?.length > 0);
    const linkedinOk = !needsLinkedin || (options?.linkedinAccounts?.length > 0);
    if (emailOk && linkedinOk) {
      await Campaign.findByIdAndUpdate(campaignID, {
        $set: { status: CampaignStatus.Active, errorMsg: "" },
      });
    }
  }

  return updateCampaign(campaignID, {
    options,
  });
}

export async function setOptionsForAccounts(campaignID, options) {
  return updateCampaignForAccounts(campaignID, {
    options,
  });
}

export async function setTestptions(campaignID, testOptions) {
  return updateTest(campaignID, {
    testOptions,
  });
}

export async function getSequenceStepsByCampaign(campaignId) {
  try {
    const sequences = await CampaignSequence.aggregate([
      {
        $match: { campaign: new mongoose.Types.ObjectId(campaignId) }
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
          step: 1,
          waitDays: 1,
          createdBy: 1,
          createdAt: 1,
          updatedAt: 1,
          variants: 1
        }
      }
    ]).exec() // This ensures Mongoose returns a resolved Promise with results
    
    // Clean up any malformed image URLs in variant bodies
    sequences.forEach(sequence => {
      if (sequence.variants && Array.isArray(sequence.variants)) {
        sequence.variants.forEach(variant => {
          if (variant.body) {
            variant.body = cleanImageUrlsInBody(variant.body);
          }
        });
      }
    });
    
    return sequences
  } catch (error) {
    throw error;
  }
}


export async function getSingleCampaign(id) {
  try {
    const campaign = await Campaign.findOne({ _id: id });
    return campaign;
  } catch (error) {
    throw error;
  }
}

export async function getStatsOfCampaign(id) {
  try {
    const campaign = await Campaign.findOne({ _id: id }).populate(
      "sequences schedules"
    );
    if (!campaign) throw new Error("Campaign not found");
    const currentDate = moment().toDate();
    const endDate = campaign?.endDate;

    const isExpired = endDate ? moment(currentDate).isAfter(moment(endDate), 'day') : false;
    if (isExpired) return;

    const { options, schedules, sequences } = campaign;
    const { emailAccounts, emailDelay, randomDelay, dailyMaxLimit } = options;

    const accounts = await Account.find(
      { email: { $in: emailAccounts } },
      { "campaign.dailyLimit": 1 }
    );

    const totalDailyLimitAccounts = accounts.reduce((total, account) => {
      return total + (account?.campaign?.dailyLimit || 0);
    }, 0);

    const scheduleList = schedules.find((schedule) => schedule?.isDefault);
    if (!scheduleList) {
      return {
        campaign,
        totalRequiredDays: 0,
        totalForWeekdays: 0,
        oneDayTotalEmails: 0,
        dailyEmailCount: new Array(7).fill(0),
        dayLabels: SCHEDULE_WEEKDAY_NAMES,
        message: "",
        schedules,
      };
    }
    const rangeStartTime = moment(scheduleList?.from, "hh:mm A");
    const rangeEndTime = moment(scheduleList?.to, "hh:mm A");
    const numberOfHours = rangeEndTime.diff(rangeStartTime, "hours");
    const effectiveDelay = emailDelay + randomDelay;
    const totalRunInOneHour = 60 / effectiveDelay;
    const campaginDailyLimit = parseInt(dailyMaxLimit);
    const totalSequenceSteps = sequences?.length;

    const leads = await LeadsCampaign.find({
      campaign: campaign?._id,
      status: { $ne: LeadStatus.Completed },
    }, { _id: 1 });

    const remainingStepsResult = await CampaignEmail.aggregate([
      {
        $match: {
          campaign_id: new mongoose.Types.ObjectId(campaign?._id),
          lead_id: { $in: leads.map(l => l._id) }
        }
      },
      {
        $group: {
          _id: "$lead_id",
          sentCount: { $sum: 1 }
        }
      }
    ]);

    const sentCountsMap = new Map(remainingStepsResult.map(r => [r._id.toString(), r.sentCount]));
    
    const totalRemainingSteps = leads.reduce((sum, lead) => {
      const sentStepsCount = sentCountsMap.get(lead._id.toString()) || 0;
      return sum + Math.max(0, totalSequenceSteps - sentStepsCount);
    }, 0);

    let oneDayTotalEmails = Math.min(
      totalDailyLimitAccounts,
      campaginDailyLimit,
      leads?.length
    );
    oneDayTotalEmails = Math.min(
      oneDayTotalEmails,
      totalRunInOneHour * numberOfHours * emailAccounts.length
    );

    let totalRequiredDays = totalRemainingSteps / oneDayTotalEmails;

    if (sequences?.length > 1) {
      for (const sequence of sequences) {
        totalRequiredDays += sequence?.waitDays || 0;
      }
    }

    totalRequiredDays = Math.ceil(totalRequiredDays);
    let totalForWeekdays = 0;
    if (!scheduleList.sun && !scheduleList.sat) {
      totalForWeekdays = totalRequiredDays;
      const totalWeeks = Math.ceil(totalRequiredDays / 7);
      totalForWeekdays += totalWeeks * 2;
    }

    const { baseDate, daysDifference } = buildCampaignScheduleWindow({
      campaign,
      scheduleList,
      currentDate,
      endDate,
    });
    const scheduleDays = [];
    const dayLabels = [];
    let currentDay = baseDate.clone();

    for (let i = 0; i < daysDifference; i++) {
      const dayName = currentDay.format("ddd").toLowerCase();
      scheduleDays.push(dayName);
      dayLabels.push(currentDay.format("dddd"));
      currentDay.add(1, "day");
    }

    const dailyEmailCount = new Array(daysDifference).fill(0);
    let remainingLeads = totalRemainingSteps;

    for (let i = 0; i < daysDifference; i++) {
      const dayName = scheduleDays[i];
      if (scheduleList[dayName]) {
        const emailCount = Math.min(oneDayTotalEmails, remainingLeads);
        dailyEmailCount[i] = emailCount;
        remainingLeads -= emailCount;
      } else {
        dailyEmailCount[i] = 0;
      }
    }
    const isScheduleIncomplete = Object.keys(scheduleList).some(
      (day) =>
        !scheduleList[day] &&
        ["sun", "mon", "tue", "wed", "thu", "fri", "sat"].includes(day)
    );
    const message =
      dailyEmailCount.length < totalRequiredDays ||
        (dailyEmailCount.length < totalForWeekdays && !isScheduleIncomplete)
        ? "Your defined schedule may not contact all leads"
        : "";

    return {
      campaign,
      totalRequiredDays,
      totalForWeekdays,
      oneDayTotalEmails,
      dailyEmailCount,
      dayLabels,
      message,
      schedules,
    };
  } catch (error) {
    console.error("Error in getSingleCampaign:", error);
    rollbar.error("Error in getSingleCampaign:", error);
    throw error;
  }
}

export async function getEmailBody(prompt, workspace) {
  const imgTags = [];
  const sanitizedPrompt = prompt.replace(/<img[^>]*>/g, (match, index) => {
    imgTags.push({ tag: match, isStart: index });
    return '';
  });

  let body = await openaiService.generateEmail(sanitizedPrompt);

  imgTags.forEach(({ tag, isStart }) => {
    body = isStart < 1000 ? `${tag}${body}` : `${body}${tag}`;
  });

  return body;
}

export async function optimizeEmailBody(email, workspace) {
  const imgTags = [];
  const sanitizedEmail = email.replace(/<img[^>]*>/g, (match, index) => {
    imgTags.push({ tag: match, isStart: index });
    return '';
  });

  let body = await openaiService.optimizeEmail(sanitizedEmail);

  imgTags.forEach(({ tag, isStart }) => {
    body = isStart < 1000 ? `${tag}${body}` : `${body}${tag}`;
  });

  return {
    body,
    validation: openaiService.validateEmailContent("", body),
  };
}

export async function checkEmailBody({ subject = "", body = "" } = {}) {
  return openaiService.validateEmailContent(subject, body);
}

export async function getVariables(id) {
  const leads = await leadsService.getLeads(id);
  // add customfield in campaign variable
  const customVariablesSet = new Set();

  leads.forEach((item) => {
    (item.variables || []).forEach((vari) => {
      customVariablesSet.add(vari.variableTitle);
    });
  });

  const uniqueCustomVariables = Array.from(customVariablesSet);

  uniqueCustomVariables.forEach((variable, index) => {
    const isLast = index === uniqueCustomVariables.length - 1;
  });

  const mergedVariables = [...Variables, ...uniqueCustomVariables];
  const dependentVariables = checkKeysNotNullAndNotEmptyArray(
    leads,
    mergedVariables
  );
  const conditionallyIncludedVariables = [];

  if (leads.length === 0) {
    conditionallyIncludedVariables.push(
      { key: "Signature", value: "{{signature}}" },
      { key: "Sender Name", value: "{{senderName}}" },
      { key: "Date", value: "{{date}}" },
      { key: "Day of week", value: "{{dayOfWeek}}" }
    );
  }

  if (leads.length === 0) {
    return conditionallyIncludedVariables;
  } else {
    return dependentVariables;
  }
}

function checkKeysNotNullAndNotEmptyArray(dataArray, keysToCheck) {
  const uniqueKeys = [];
  const variables = [];

  for (const data of dataArray) {
    for (let key in keysToCheck) {
      const keyValue = data[keysToCheck[key]];
      if (
        keyValue !== null &&
        keyValue !== "" &&
        !uniqueKeys.includes(keysToCheck[key])
      ) {
        uniqueKeys.push(keysToCheck[key]);
      }
    }
    if (
      uniqueKeys.every((value) => keysToCheck.includes(value)) &&
      uniqueKeys.length === keysToCheck.length
    )
      break;
  }
  uniqueKeys.forEach((elemnent) => {
    const formattedKey = utils.changeStringToUpperCaseAndBreak(elemnent);
    variables.push({ key: formattedKey, value: "{{" + elemnent + "}}" });
  });

  return variables;
}

export async function createBlocklistRecordFromLead(lead) {
  const blocklistRecord = await WarmupBlocklist.create({
    email: lead?.email,
    type: blocklistImportType?.Manual,
    listType: 'email',
    createdBy: lead?.createdBy,
    workspaceId: lead?.workspaceId,
  });

  return blocklistRecord;
}

export async function getOpenTrack(id, req = {}) {
  // Import the filtering service with absolute path
  let filterOpenEvent, shouldMarkAsOpened, CampaignOpenTracking;

  try {
    const filterModule = await import(new URL('./services/open-tracking-filter.service.js', import.meta.url).href);
    filterOpenEvent = filterModule.filterOpenEvent;
    shouldMarkAsOpened = filterModule.shouldMarkAsOpened;

    const trackingModule = await import(new URL('./models/campaign-open-tracking.model.js', import.meta.url).href);
    CampaignOpenTracking = trackingModule.default;
  } catch (importError) {
    // Fallback: If filtering service fails to load, use legacy behavior
    logger.error('[OpenTracking] Failed to load filter service, using legacy tracking', { error: importError.message });

    // Legacy behavior (old code)
    const emailData = await CampaignEmail.findOneAndUpdate(
      {
        unique_id: id,
        email_opened: false,
        email_bounced: false,
      },
      {
        email_opened: true,
        email_opened_on: moment().toDate(),
      }
    );

    if (emailData) {
      await LeadsCampaign.findOneAndUpdate({ _id: emailData.lead_id }, { open: true });

      const activity = await CampaignActivity.findOneAndUpdate(
        {
          campaign_id: emailData.campaign_id,
          sequence_id: emailData.sequence_id,
          lead_id: emailData.lead_id,
          type: CampaignActivityType.Opened,
          sequence_step: emailData.sequence_step,
        },
        {
          $setOnInsert: {
            account_id: emailData.from,
            campaign_email_id: emailData._id,
            variant_id: emailData.variant_id
          },
          $set: {
            campaign_id: emailData.campaign_id,
            sequence_id: emailData.sequence_id,
            lead_id: emailData.lead_id,
            type: CampaignActivityType.Opened,
            sequence_step: emailData.sequence_step,
          },
        },
        { upsert: true, new: true }
      );

      const campaignEventObj = await getCampaignEvent(emailData.campaign_id, EventOptions?.Opened);
      if (campaignEventObj?.event && campaignEventObj?.campaign) {
        const openedEvent = await CampaignEmail.findOne({ unique_id: id });
        await handleIncomingWebhook(campaignEventObj.campaign, campaignEventObj.event, openedEvent);
      }

      return activity;
    }
    return null;
  }

  // Find the email
  const campaignEmail = await CampaignEmail.findOne({
    unique_id: id,
    email_bounced: false,
  }).lean();

  if (!campaignEmail) {
    logger.warn('[OpenTracking] Email not found', { unique_id: id });
    return null;
  }

  const { campaign_id, sequence_id, lead_id, from, sequence_step, _id, variant_id, sent_on } = campaignEmail;

  // Wrap filtering logic in try-catch for safety
  try {
    // Extract request metadata
    const userAgent = req.headers?.['user-agent'] || req.get?.('user-agent') || '';
    const ip = req.ip || req.headers?.['x-forwarded-for']?.split(',')[0]?.trim() ||
               req.headers?.['x-real-ip'] || req.connection?.remoteAddress || '';
    const referer = req.headers?.referer || req.get?.('referer') || '';

    // Count previous opens for this email
    const previousOpenCount = await CampaignOpenTracking.countDocuments({
      campaign_email_id: _id,
    }).catch(() => 0); // Fallback to 0 if collection doesn't exist yet

    // Get last open time
    const lastOpen = await CampaignOpenTracking.findOne({
      campaign_email_id: _id,
    }).sort({ opened_at: -1 }).lean().catch(() => null);

    // Apply filtering logic
    const filterResult = filterOpenEvent({
      sentAt: sent_on,
      userAgent,
      ip,
      previousOpenCount,
      lastOpenAt: lastOpen?.opened_at,
    });

  const now = moment().toDate();

  // Always record the open attempt (for analysis)
  const openTracking = await CampaignOpenTracking.create({
    unique_id: id,
    campaign_email_id: _id,
    campaign_id,
    lead_id,
    sequence_id,
    sequence_step,
    ip_address: ip,
    user_agent: userAgent,
    referer,
    sent_at: sent_on,
    opened_at: now,
    time_to_open_ms: filterResult.metadata?.timeSinceSendMs,
    is_real_open: filterResult.isRealOpen,
    filter_reason: filterResult.reason,
    filter_confidence: filterResult.confidence,
    metadata: filterResult.metadata,
    counted_as_open: false,
    open_sequence_number: previousOpenCount + 1,
  });

  // Decide if we should mark as opened
  const shouldMark = shouldMarkAsOpened({ filterResult, previousOpenCount });

  let activity = null;

  if (shouldMark) {
    // Mark this tracking record as counted
    openTracking.counted_as_open = true;
    await openTracking.save();

    // Update CampaignEmail (only if not already opened)
    if (!campaignEmail.email_opened) {
      await CampaignEmail.findOneAndUpdate(
        {
          unique_id: id,
          email_opened: false,
        },
        {
          email_opened: true,
          email_opened_on: now,
        }
      );

      logger.info('[OpenTracking] Email marked as opened', {
        unique_id: id,
        lead_id,
        campaign_id,
        reason: filterResult.reason,
        confidence: filterResult.confidence,
      });
    }

    // Update LeadsCampaign
    await LeadsCampaign.findOneAndUpdate({ _id: lead_id }, { open: true });

    // Create/update activity
    activity = await CampaignActivity.findOneAndUpdate(
      {
        campaign_id,
        sequence_id,
        lead_id,
        type: CampaignActivityType.Opened,
        sequence_step,
      },
      {
        $setOnInsert: {
          account_id: from,
          campaign_email_id: _id,
          variant_id,
        },
        $set: {
          campaign_id,
          sequence_id,
          lead_id,
          type: CampaignActivityType.Opened,
          sequence_step,
        },
      },
      { upsert: true, new: true }
    );

    // Trigger webhook
    const campaignEventObj = await getCampaignEvent(campaign_id, EventOptions?.Opened);
    if (campaignEventObj?.event && campaignEventObj?.campaign) {
      const openedEvent = await CampaignEmail.findOne({ unique_id: id });
      await handleIncomingWebhook(campaignEventObj.campaign, campaignEventObj.event, openedEvent);
    }
  } else {
    logger.debug('[OpenTracking] Open filtered', {
      unique_id: id,
      lead_id,
      campaign_id,
      reason: filterResult.reason,
      confidence: filterResult.confidence,
      previousOpenCount,
    });
  }

    return activity;
  } catch (filterError) {
    // Fallback: If filtering fails, use legacy tracking (no filter)
    logger.error('[OpenTracking] Filter failed, using legacy tracking', {
      error: filterError.message,
      stack: filterError.stack,
      unique_id: id,
    });

    // Simple legacy tracking - mark as opened immediately
    const updated = await CampaignEmail.findOneAndUpdate(
      {
        unique_id: id,
        email_opened: false,
        email_bounced: false,
      },
      {
        email_opened: true,
        email_opened_on: moment().toDate(),
      }
    );

    if (updated) {
      await LeadsCampaign.findOneAndUpdate({ _id: updated.lead_id }, { open: true });

      const activity = await CampaignActivity.findOneAndUpdate(
        {
          campaign_id: updated.campaign_id,
          sequence_id: updated.sequence_id,
          lead_id: updated.lead_id,
          type: CampaignActivityType.Opened,
          sequence_step: updated.sequence_step,
        },
        {
          $setOnInsert: {
            account_id: updated.from,
            campaign_email_id: updated._id,
            variant_id: updated.variant_id
          },
          $set: {
            campaign_id: updated.campaign_id,
            sequence_id: updated.sequence_id,
            lead_id: updated.lead_id,
            type: CampaignActivityType.Opened,
            sequence_step: updated.sequence_step,
          },
        },
        { upsert: true, new: true }
      );

      return activity;
    }

    return null;
  }
}

export async function getUnsubTrack(id) {
  const data = await CampaignEmail.findOneAndUpdate(
    { unique_id: id, email_unsub: false },
    {
      email_unsub: true,
      email_unsub_on: moment().toDate(),
    }
  );

  if (!data) {
    return process.env.CLIENT_APP_UNSUBS_URL;
  }

  const { campaign_id, sequence_id, lead_id, from, sequence_step, _id, variant_id } = data;

  const lead = await leadsService.updateLead(lead_id, {
    status: LeadStatus.Unsubscribe,
  });

  await createBlocklistRecordFromLead(lead);

  await createActivity({
    campaign_id,
    sequence_id,
    variant_id,
    lead_id,
    type: CampaignActivityType.Unsubscribe,
    account_id: from,
    sequence_step,
    campaign_email_id: _id,
  });

  const unsubscribeEvent = await CampaignEmail.findOne({ unique_id: id });

  const campaignEventObj = await getCampaignEvent(unsubscribeEvent?.campaign_id,EventOptions?.Unsubscribe);
  if (campaignEventObj?.event && campaignEventObj?.campaign) {
    try {
      await handleIncomingWebhook(campaignEventObj.campaign, campaignEventObj.event, unsubscribeEvent);
    } catch (webhookError) {
      console.error('Webhook failed:', webhookError.message);
    }

  }

  return process.env.CLIENT_APP_UNSUBS_URL;
}

export async function getClickTrack(id, mongoDbId) {
  const data = await CampaignEmail.findOneAndUpdate(
    {
      unique_id: id,
      email_clicked: false,
    },
    {
      email_clicked: true,
      email_clicked_on: moment().toDate(),
    }
  );

  const isValidLinkTrackId =
    mongoDbId &&
    mongoose.Types.ObjectId.isValid(mongoDbId) &&
    String(mongoDbId).length === 24;

  if (!data) {
    if (isValidLinkTrackId) {
      return LinkTrack.findByIdAndUpdate(mongoDbId, {
        isRedirect: true,
      });
    }
    return null;
  }

  const { campaign_id, sequence_id, lead_id, from, sequence_step, _id, variant_id } = data;

  await LeadsCampaign.findOneAndUpdate({ _id: lead_id }, { clicked: true });

  await createActivity({
    campaign_id,
    sequence_id,
    variant_id,
    lead_id,
    type: CampaignActivityType.Click,
    account_id: from,
    sequence_step,
    campaign_email_id: _id,
  });

  const clickedEvent = await CampaignEmail.findOne({ unique_id: id });

  const campaignEventObj = await getCampaignEvent(clickedEvent?.campaign_id, EventOptions.Click);
  if (campaignEventObj?.event && campaignEventObj?.campaign) {
    try {
      await handleIncomingWebhook(campaignEventObj.campaign, campaignEventObj.event, clickedEvent);
    } catch (webhookError) {
      console.error('Webhook failed:', webhookError.message);
    }
  }

  if (isValidLinkTrackId) {
    return LinkTrack.findByIdAndUpdate(mongoDbId, {
      isRedirect: true,
    });
  }
  return null;
}

export async function getDynamicSequence(data) {
  const {
    id,
    campaignId,
    leadId,
    step,
    variant,
    customDomainLink = null,
    account,
    options
  } = data;
  const { subject, body } = variant;
  let dynamicSubject = "";
  if (subject === "" && step > 1) {
    const campaignEmailSent = await CampaignEmail.findOne({
      campaign_id: campaignId,
      lead_id: leadId,
    })
      .sort({ createdAt: -1 })
      .limit(1);

    if (campaignEmailSent) {
      dynamicSubject = campaignEmailSent?.subject;
    }
  } else {
    dynamicSubject = subject;
  }

  const lead = await leadsService.getLead(leadId);
  let senderName;
  
  if (variant.type && variant.type !== SequencesType.EMAIL_SCRATCH) {
    if (account?.account_obj?.name) {
      senderName = account?.account_obj?.name;
    }else{
      const LinkedInName = await linkedinService.getOwnProfile({ accountId: account?.account_id });
      senderName = LinkedInName?.first_name + " " + LinkedInName?.last_name;
    }
  }else{
    senderName = account?.name?.first + " " + account?.name?.last;
  }
  const signature = account?.signature;
  const senderData = { senderName: senderName, signature: signature };

  let subjectConverted = await utils.replaceVariables(
    dynamicSubject,
    lead,
    senderData
  );

  subjectConverted = utils.stripHtmlTags(subjectConverted);
  let bodyConverted = await utils.replaceVariables(body, lead, senderData);
  bodyConverted = normalizeEmailBodySpacing(bodyConverted);

  let trackingLink = process.env.TRACKING_LINK;
  if (customDomainLink) {
    trackingLink = await utils.ensureHttpsUrl(customDomainLink);
  }

  const unsubLink = `${trackingLink}/api/campaigns/track/unsubscribe/${id}`;
  bodyConverted = await replaceLinks(
    id,
    bodyConverted,
    options?.trackClickedLink,
    trackingLink,
    unsubLink
  );

  if (options?.trackOpen && !options?.textOnly) {
    bodyConverted += `<img src="${trackingLink}/api/campaigns/track/${id}" width="1" height="1" border="0" alt="" />`;
  }

  return {
    subject: subjectConverted,
    body: bodyConverted,
    type: options?.textOnly ? "text" : "html",
  };
}

export async function replaceLinks(
  id,
  inputString,
  trackClick,
  trackingLink,
  unsubLink = ""
) {
  const dom = new JSDOM(inputString);
  const doc = dom.window.document;
  const anchorTags = doc.querySelectorAll("a");
  if (anchorTags.length === 0) return inputString;

  const skipTrackingDomains = [
    "calendly.com",
    "calendar.google.com",
    "cal.com",
    "tidycal.com",
    "savvycal.com",
    "oncehub.com",
    "bookafy.com",
    "acuityscheduling.com",
    "squareup.com/appointments",
    "office365.com/calendar",
    "outlook.office.com/calendar",
  ];

  for (const anchor of anchorTags) {
    if (anchor.getAttribute("href") === "UNSUBSCRIBE") {
      anchor.setAttribute("href", unsubLink);
      continue;
    }

    const originalHref = anchor.getAttribute("href");
    if (!originalHref) continue;

    // Normalize the URL to remove spaces and ensure proper formatting
    const normalizedUrl = utils.normalizeUrl(originalHref);

    const isCalendarLink = skipTrackingDomains.some((domain) =>
      normalizedUrl.toLowerCase().includes(domain),
    );

    if (trackClick && normalizedUrl && !isCalendarLink) {
      const { _id } = await LinkTrack.create({
        redirectLink: normalizedUrl,
      });

      const link =
        trackingLink + "/api/campaigns/track/clicked/" + id + "/" + _id;
      anchor.setAttribute("href", link);
    } else if (normalizedUrl && (normalizedUrl !== originalHref || isCalendarLink)) {
      anchor.setAttribute("href", normalizedUrl);
    }
  }

  // Extract only the body content to avoid returning full HTML document structure
  // JSDOM wraps fragments in <html><head></head><body>...</body></html>
  return doc.body ? doc.body.innerHTML : inputString;
}

function normalizeEmailBodySpacing(html = "") {
  return (html || "")
    .replace(
      /<(p|div)[^>]*>\s*(<br\s*\/?>|&nbsp;|\u00a0)?\s*<\/(p|div)>/gi,
      "<br>"
    )
    .replace(/(?:<br\s*\/?>\s*){3,}/gi, "<br><br>");
}

async function addToWarmupBounceBlocklist(email, reason) {
  if (!email) return;
  
  const existingBlock = await GlobalBlocklist.findOne({
    email,
    listType: 'warmup_bounce'
  });
  
  if (!existingBlock) {
    await GlobalBlocklist.create({
      email,
      listType: 'warmup_bounce',
      type: blocklistImportType.Manual,
      reason
    });
  }
}

export async function findBounceMail(bouncedMail) {
  try {
    if (!bouncedMail || !bouncedMail.messageId) {
      throw new Error(
        "Invalid input: bouncedMail must contain a valid messageId"
      );
    }
    const normalizedMessageId = String(bouncedMail.messageId || "").trim().replace(/^<|>$/g, "");
    const emailExist = await CampaignEmail.findOne({
      message_id: {
        $in: [
          normalizedMessageId,
          `<${normalizedMessageId}>`,
        ],
      },
      email_bounced: false,
    });

    const leadData = await LeadsCampaign.findById(emailExist?.lead_id).lean();
    const message = bouncedMail?.response?.message || bouncedMail?.message;
    const status = bouncedMail?.response?.status || bouncedMail?.status;
    const errorDetails = getEmailErrorDetails(status);
    const { bounceType, origin } = errorDetails;
    
    const isHardBounce = bounceType === 'Hard Bounce';
    const isSoftBounce = bounceType === 'Soft Bounce';
    const isRecipientIssue = origin === 'recipient';
    const isSenderIssue = origin === 'sender';

    // Add lead to global blocklist if hard bounce recipient issue
    if (leadData && isHardBounce && isRecipientIssue) {
      await warmupService.createGlobalBlocklist(leadData?.email);
    }
    
    if (emailExist) {
      const { campaign_id, sequence_id, lead_id, from, sequence_step, _id, variant_id } =
        await CampaignEmail.findOneAndUpdate(
          {
            message_id: {
              $in: [
                normalizedMessageId,
                `<${normalizedMessageId}>`,
              ],
            },
          },
          {
            email_bounced: true,
            email_bounced_on: moment().toDate(),
            email_opened: false,
            email_bounce_checked: true,
          }
        );

      await LeadsCampaign.findByIdAndUpdate(lead_id, {
        $set: {
          status: LeadStatus.Bounced,
          bounced: true,
          isRead: false,
          errorMessage: message || null,
        },
      });

      await createActivity({
        campaign_id,
        sequence_id,
        variant_id,
        lead_id,
        type: CampaignActivityType.Bounce,
        account_id: from,
        sequence_step,
        campaign_email_id: _id,
      });

      const [sender, recipient] = await Promise.all([
        Account.findById(from).select('email').lean(),
        LeadsCampaign.findById(lead_id).select('email').lean(),
      ]);

      await ErrorLog.create({
        from: sender?.email,
        to: recipient?.email,
        errorMessage: message,
        errorMeta: errorDetails,
        emailAccount: from,
        messageId: bouncedMail?.messageId,
        type: "Bounce",
        emailType: "campaign",
      });

      const bouncedCampaign = await CampaignEmail.findOne({
        message_id: bouncedMail.messageId,
      });

      const campaignEventObj = await getCampaignEvent(campaign_id, EventOptions.Bounce);
      if (campaignEventObj?.event && campaignEventObj?.campaign) {
        try {
          await handleIncomingWebhook(campaignEventObj.campaign, campaignEventObj.event, bouncedCampaign);
        } catch (webhookError) {
          console.error('Webhook failed:', webhookError.message);
        }
      }
    } else {
      // Handle warmup email bounces
      const warmupExist = await WarmupEmail.findOne({
        messageId: bouncedMail?.messageId,
        bounceCheck: false,
      });

      if (!warmupExist) return;

      // ✅ HARD BOUNCE - RECIPIENT (Invalid/disabled recipient email)
      if (isHardBounce && isRecipientIssue) {
        const recipientAccount = await Account.findById(warmupExist.to)
          .select('email createdBy warmup.warmupBounceCount')
          .lean();

        if (recipientAccount) {
          if (recipientAccount.email) {
            await addToWarmupBounceBlocklist(
              recipientAccount.email,
              `Hard bounce - ${errorDetails.error}`
            );
          }

          const currentBounceCount = recipientAccount.warmup?.warmupBounceCount || 0;
          const newBounceCount = currentBounceCount + 1;
          const shouldDisableRecipient = newBounceCount >= 3;

          await Account.findOneAndUpdate(
            { _id: warmupExist.to },
            {
              $inc: { "warmup.warmupBounceCount": 1 },
              $set: {
                ...(shouldDisableRecipient && {
                  "warmup.warmupDisable": true,
                  "warmup.status": "paused",
                  "warmup.error": `Warmup disabled: ${newBounceCount} hard bounces detected (${errorDetails.error})`
                }),
              },
            }
          );

          if (shouldDisableRecipient) {
            await ActivityLog.create({
              createdBy: recipientAccount.createdBy,
              accountId: recipientAccount._id,
              logMessage: `Warmup disabled for ${recipientAccount.email} due to ${newBounceCount} hard bounces (${errorDetails.error})`,
              timestamp: new Date()
            });
          } else if (newBounceCount >= 2) {
            await ActivityLog.create({
              createdBy: recipientAccount.createdBy,
              accountId: recipientAccount._id,
              logMessage: `Warning: ${recipientAccount.email} has received ${newBounceCount} hard bounces. Will be disabled at 3 bounces.`,
              timestamp: new Date()
            });
          }
        }
      } 
      // ✅ HARD BOUNCE - SENDER (DNS/SPF/DKIM/auth issues)
      else if (isHardBounce && isSenderIssue) {
        const senderAccount = await Account.findById(warmupExist.from)
          .select('email createdBy warmup.warmupBounceCount warmup.status')
          .lean();

        if (senderAccount) {
          const currentBounceCount = senderAccount.warmup?.warmupBounceCount || 0;
          const newBounceCount = currentBounceCount + 1;
          
          let newStatus = senderAccount.warmup?.status || "active";
          let shouldDisableSender = false;
          let disableReason = "";

          if (newBounceCount === 1) {
            newStatus = "first_warmup_bounce";
            shouldDisableSender = false;
            
            await ActivityLog.create({
              createdBy: senderAccount.createdBy,
              accountId: senderAccount._id,
              logMessage: `First warmup bounce detected for ${senderAccount.email}. Sender-related issue: ${errorDetails.error}`,
              timestamp: new Date()
            });
            
          } else if (newBounceCount >= 2) {
            newStatus = "paused";
            shouldDisableSender = true;
            disableReason = `Warmup paused: ${newBounceCount} sender bounces detected (${errorDetails.error})`;
            
            if (senderAccount.email) {
              await addToWarmupBounceBlocklist(senderAccount.email, disableReason);
            }
          }

          await Account.findOneAndUpdate(
            { _id: warmupExist.from },
            {
              $inc: { "warmup.warmupBounceCount": 1 },
              $set: {
                "warmup.status": newStatus,
                "warmup.warmupDisable": shouldDisableSender,
                ...(shouldDisableSender && {
                  "warmup.error": disableReason
                })
              },
            }
          );

          if (shouldDisableSender) {
            await ActivityLog.create({
              createdBy: senderAccount.createdBy,
              accountId: senderAccount._id,
              logMessage: `Warmup disabled for ${senderAccount.email} due to ${newBounceCount} sender bounce issues (${errorDetails.error})`,
              timestamp: new Date()
            });
          }
        }
      }
      // ✅ SOFT BOUNCE - RECIPIENT (Mailbox full, server temp unavailable)
      else if (isSoftBounce && isRecipientIssue) {
        const recipientAccount = await Account.findById(warmupExist.to)
          .select('email createdBy warmup.softBounceCount')
          .lean();

        if (recipientAccount) {
          const currentSoftBounces = (recipientAccount.warmup?.softBounceCount || 0) + 1;
          const shouldDisableForSoftBounces = currentSoftBounces >= 3;

          await Account.findOneAndUpdate(
            { _id: warmupExist.to },
            {
              $inc: { "warmup.softBounceCount": 1 },
              $set: {
                ...(shouldDisableForSoftBounces && {
                  "warmup.warmupDisable": true,
                  "warmup.status": "paused",
                  "warmup.error": `Warmup disabled: ${currentSoftBounces} soft bounces detected (${errorDetails.error})`
                }),
              },
            }
          );
          
          if (shouldDisableForSoftBounces) {
            await addToWarmupBounceBlocklist(
              recipientAccount.email,
              `${currentSoftBounces} soft bounces detected`
            );

            await ActivityLog.create({
              createdBy: recipientAccount.createdBy,
              accountId: recipientAccount._id,
              logMessage: `Warmup disabled for ${recipientAccount.email} due to ${currentSoftBounces} soft bounces (${errorDetails.error})`,
              timestamp: new Date()
            });
          } else if (currentSoftBounces >= 1) {
            await ActivityLog.create({
              createdBy: recipientAccount.createdBy,
              accountId: recipientAccount._id,
              logMessage: `Warning: ${recipientAccount.email} has ${currentSoftBounces} soft bounce(s). Will be disabled at 3.`,
              timestamp: new Date()
            });
          }
        }
      }
      // ✅ SOFT BOUNCE - SENDER (Connection/timeout issues on sender side)
      else if (isSoftBounce && isSenderIssue) {
        const senderAccount = await Account.findById(warmupExist.from)
          .select('email createdBy warmup.softBounceCount')
          .lean();

        if (senderAccount) {
          const currentSoftBounces = (senderAccount.warmup?.softBounceCount || 0) + 1;
          const shouldDisableForSoftBounces = currentSoftBounces >= 3;

          await Account.findOneAndUpdate(
            { _id: warmupExist.from },
            {
              $inc: { "warmup.softBounceCount": 1 },
              $set: {
                ...(shouldDisableForSoftBounces && {
                  "warmup.warmupDisable": true,
                  "warmup.status": "paused",
                  "warmup.error": `Warmup disabled: ${currentSoftBounces} soft bounces detected (${errorDetails.error})`
                }),
              },
            }
          );
          
          if (shouldDisableForSoftBounces) {
            await addToWarmupBounceBlocklist(
              recipientAccount.email,
              `${currentSoftBounces} soft bounces detected`
            );

            await ActivityLog.create({
              createdBy: senderAccount.createdBy,
              accountId: senderAccount._id,
              logMessage: `Warmup disabled for ${senderAccount.email} due to ${currentSoftBounces} soft bounces (${errorDetails.error})`,
              timestamp: new Date()
            });
          } else if (currentSoftBounces >= 1) {
            await ActivityLog.create({
              createdBy: senderAccount.createdBy,
              accountId: senderAccount._id,
              logMessage: `Warning: ${senderAccount.email} has ${currentSoftBounces} soft bounce(s) (sender issues). Will be disabled at 3.`,
              timestamp: new Date()
            });
          }
        }
      }

      // Log error for all bounce types
      const [sender, recipient] = await Promise.all([
        Account.findById(warmupExist.from).select('email').lean(),
        Account.findById(warmupExist.to).select('email').lean(),
      ]);

      await ErrorLog.create({
        from: sender?.email,
        to: recipient?.email,
        errorMessage: message,
        errorMeta: errorDetails,
        emailAccount: isRecipientIssue ? warmupExist.to : warmupExist.from,
        messageId: bouncedMail?.messageId,
        type: bounceType || "Bounce",
        emailType: "warmup",
        timestamp: new Date()
      });

      await WarmupEmail.updateOne(
        { messageId: bouncedMail?.messageId, bounceCheck: false },
        { $set: { bounceCheck: true } }
      );
    }
  } catch (error) {
    console.error("Error finding bounce mail:", error);
    rollbar.error("Error finding bounce mail:", error);
    throw error;
  }
}

export async function leadCampaignStatus(campaign_id) {
  // const sequenceCount = await CampaignSequence.countDocuments({
  //   campaign: campaign_id,
  // });

  let stats = {
    total: 0,
    completed: 0,
    bounced: 0,
    unsubscribe: 0,
    contacted: 0,
  };
  // console.log(new Date())
  const leads = await leadsService.getLeadsStatus(campaign_id);
  // console.log(new Date())
  const total = leads.length;

  if (leads.length > 0) {
    // leads.forEach(async (lead) => {
    //   const leadMailSend = await CampaignEmail.countDocuments({
    //     campaign: campaign_id,
    //     lead_id: lead._id,
    //   });
    //   const { email_clicked, email_opened, email_replied } =
    //     await CampaignEmail.find({
    //       lead_id: lead._id,
    //     })
    //       .skip(leadMailSend - 1)
    //       .limit(1)
    //       .toArray();

    //   lead.email_opened = email_opened;
    //   lead.email_clicked = email_clicked;
    //   lead.email_replied = email_replied;
    // });

    // const completed = leads.filter(
    //   (item) => item.status === LeadStatus.Completed
    // );
    // const bounced = leads.filter((item) => item.status === LeadStatus.Bounced);
    // const contacted = leads.filter(
    //   (item) => item.status === LeadStatus.Contacted
    // );
    // const unsubscribe = leads.filter(
    //   (item) => item.status === LeadStatus.Unsubscribe
    // );
    let completed = [];
    let bounced = [];
    let contacted = [];
    let unsubscribe = [];
    for (const item of leads) {
      if (item.status === LeadStatus.Completed) {
        completed.push(item);
      }
      if (item.status === LeadStatus.Bounced) {
        bounced.push(item);
      }
      if (item.status === LeadStatus.Contacted) {
        contacted.push(item);
      }
      if (item.status === LeadStatus.Unsubscribe) {
        unsubscribe.push(item);
      }
    }

    stats = {
      total,
      completed: completed.length,
      bounced: bounced.length,
      unsubscribe: unsubscribe.length,
      contacted: contacted.length,
    };
  }
  return {
    // leads,
    stats,
  };
}

export async function createTemplates(data, user) { }

// export async function launchCampaign(id, step, reciepient) {
//   const schedule = await CampaignSchedule.findOne({
//     campaign: id,
//     isDefault: true,
//   });
//   if (!schedule) throw new HttpErrors.NotFound("Save your schedule first");

//   const sequences = await CampaignSequence.find({ campaign: id });
//   if (!sequences.length)
//     throw new HttpErrors.NotFound("Save your sequences first");

//   const leads = await leadsService.getLeads(id);
//   if (!leads.length) throw new HttpErrors.NotFound("Add your leads first");

//   const campaign = await Campaign.findById(id);

//   if (campaign.startDate === "" || campaign.endDate === "")
//     throw new HttpErrors.NotFound("Add start end date first");

//     const leadsData = await leadsService.getLeads(id);
//     const hasTestLead = leadsData.some(lead => lead.test === true && lead.status === 'not contacted');
//     if (!hasTestLead) {
//     if (campaign.options.emailAccounts <= 0)
//     throw new HttpErrors.NotFound("Select at least one email to use");
//     }

//    let launch;
//    if (!hasTestLead) {
//     console.log("updatez campaign........", id);
//      launch = await Campaign.findByIdAndUpdate(id, {
//        status: CampaignStatus.Active,
//        errorMsg: "",
//        isLaunched: true,
//      });
//    }
//    await Promise.all(leadsData.map(async (lead) => {
//     if(lead.test === true && lead.status === 'not contacted'){
//       launch = await processCampaignMail(campaign, step);
//       return;
//     }
//   }));
//   if (!hasTestLead) {
//     await populateCampaignSchedule(campaign)
//   }
//   return launch;
// }

export async function launchCampaign(id, step, reciepient, data, authUser) {
  const schedule = await CampaignSchedule.findOne({
    campaign: id,
    isDefault: true,
  });
  if (!schedule) throw new HttpErrors.NotFound("Save your schedule first");

  const sequences = await CampaignSequence.find({ campaign: id });
  if (!sequences.length)
    throw new HttpErrors.NotFound("Save your sequences first");
  if (!reciepient) {
    const leads = await leadsService.getLeads(id);
    if (!leads.length) throw new HttpErrors.NotFound("Add your leads first");
  }
  const campaign = await Campaign.findById(id);

  // Production-level date validation
  // Check for null, undefined, empty string, or invalid dates
  if (!campaign.startDate || campaign.startDate === "" || !(campaign.startDate instanceof Date) || isNaN(campaign.startDate.getTime())) {
    logger.error("Campaign launch failed: invalid or missing startDate", {
      campaignId: id,
      campaignName: campaign?.name,
      startDate: campaign?.startDate,
      startDateType: typeof campaign?.startDate,
    });
    throw new HttpErrors.BadRequest("Campaign start date is invalid or missing. Please set a valid start date before launching.");
  }

  // For endDate: it can be null ONLY if runUntilComplete is true
  if (!campaign.runUntilComplete) {
    if (!campaign.endDate || campaign.endDate === "" || !(campaign.endDate instanceof Date) || isNaN(campaign.endDate.getTime())) {
      logger.error("Campaign launch failed: invalid or missing endDate for non-runUntilComplete campaign", {
        campaignId: id,
        campaignName: campaign?.name,
        endDate: campaign?.endDate,
        endDateType: typeof campaign?.endDate,
        runUntilComplete: campaign.runUntilComplete,
      });
      throw new HttpErrors.BadRequest("Campaign end date is invalid or missing. Please set a valid end date or enable 'Run Until Complete'.");
    }

    // Validate that endDate is after startDate
    if (moment(campaign.endDate).isBefore(moment(campaign.startDate))) {
      logger.error("Campaign launch failed: endDate is before startDate", {
        campaignId: id,
        campaignName: campaign?.name,
        startDate: campaign.startDate,
        endDate: campaign.endDate,
      });
      throw new HttpErrors.BadRequest("Campaign end date must be after the start date.");
    }
  } else {
    // For runUntilComplete campaigns, log if endDate exists
    if (campaign.endDate) {
      logger.info("Launching runUntilComplete campaign with endDate set", {
        campaignId: id,
        campaignName: campaign?.name,
        startDate: campaign.startDate,
        endDate: campaign.endDate,
      });
    }
  }

  const sequenceSteps = await getSequenceStepsByCampaign(id);
  if (!reciepient) {
    if (campaign.options.emailAccounts <= 0 && !hasAllLinkedinSequenceSteps({ sequences: sequenceSteps }))
      throw new HttpErrors.BadRequest("Select at least one email to use");
  }

  let launch;
  if (!reciepient) {
    // console.log("updatez campaign........", id);
    launch = await Campaign.findByIdAndUpdate(id, {
      status: CampaignStatus.Active,
      errorMsg: "",
      isLaunched: true,
    });
  }
  if (reciepient) {
    const sequence = await CampaignSequence.findOne({
      campaign: id,
      step: step,
    });
    launch = await testEmail(campaign, reciepient, data);
  }
  if (!reciepient) {
    await populateCampaignSchedule(campaign);
    await createCampaignMailboxActivityLogs({
      campaignId: id,
      logMessage: `Campaign "${campaign?.name || id}" launched`,
      fallbackCreatedBy: authUser?._id || authUser?.id || campaign?.createdBy,
    });
  }

  (async () => {
    try {
      const isPartnerUser = authUser?.isPartner || authUser?.partnerAccountId
      await updateOnboardingAttributes(authUser?.email, 'campaign_launched', true, isPartnerUser);
    } catch (error) {
      // console.error('Error updating onboarding attributes:', error);
    }
  })();

  return launch;
}

export async function testEmail(campaign, to, testData = null) {
  try {
    // let subject;
    // if (sequence?.step !== 1 && sequence?.subject === '') {
    //   const lastSequence = await CampaignSequence.find({
    //     campaign: sequence?.campaign,
    //     subject: { $ne: '' },
    //     step: { $lt: sequence?.step }
    //   }).sort({ step: -1 }).limit(1);

    //   if (lastSequence && lastSequence.length > 0) {
    //     subject = lastSequence[0].subject;
    //   }
    // } else {
    //   subject = sequence?.subject;
    // }
    const from = campaign?.test?.testEmailAccounts;
    if (!from) throw new Error("Test email accounts not provided in campaign.");

    const account = await Account.findOne({ email: from[0] });
    if (!account) throw new Error(`Account not found for email: ${from[0]}`);

    const lead = createLead(to);
    const body = await utils.replaceSpintax(testData?.body);
    const subject = await utils.replaceSpintax(testData?.subject);
    const dynamicEmail = await testDynamicData(
      campaign,
      account,
      lead,
      body,
      subject
    );

    // Microsoft OAuth accounts must use Graph API — SMTP auth fails for M365
    if (account.provider === Provider.Microsoft_OAuth) {
      const formattedBody = replacePTags(inlineQuillClassesToStyles(dynamicEmail.body));
      const result = await azureService.sendMailViaGraphAPI(account, {
        to,
        subject: dynamicEmail.subject,
        html: formattedBody,
        text: convertToPlainText(formattedBody),
      });
      return result ? `Email Sent` : `Failed`;
    }

    const smtpConfig = await accountService.getAccountSmtpSettingsForTest({
      email: from[0],
    });
    if (!smtpConfig || smtpConfig.error) {
      return `SMTP config not found for ${from[0]}: ${smtpConfig?.error || ''}`;
    }

    const emailData = {
      from,
      to,
      senderName: account?.name,
      text: campaign?.options?.textOnly,
      subject: dynamicEmail.subject,
      body: dynamicEmail.body,
    };

    const data = await sendTestEmail({ smtpConfig, emailData });

    if (data?.accepted?.length)
        return `Email Sent`;

    if (data?.rejected?.length)
        return `Email not sent | ${data?.response}`;

    return `Failed | ${data?.response}`;
  } catch (error) {
    console.error("Error in testEmail:", error);
    return error.message;
  }
}

export async function testDynamicData(campaign, account, lead, body, subject) {
  try {
    const senderName = `${account?.name?.first} ${account?.name?.last}`;
    const signature = account?.signature;
    const senderData = { senderName, signature };
    const id = uuidv4();
    const { options } = campaign;
    const subjectConverted = await utils.replaceVariables(
      subject,
      lead,
      senderData
    );
    let bodyConverted = await utils.replaceVariables(body, lead, senderData);
    bodyConverted = normalizeEmailBodySpacing(bodyConverted);
    const customDomainLink = account?.customDomain?.name;
    const trackingLink = customDomainLink
      ? await utils.ensureHttpsUrl(customDomainLink)
      : process.env.TRACKING_LINK;

    const unsubLink = `${trackingLink}/api/campaigns/track/unsubscribe/${id}`;
    bodyConverted = await replaceLinks(
      id,
      bodyConverted,
      options.trackClickedLink,
      trackingLink,
      unsubLink
    );

    return { subject: subjectConverted, body: bodyConverted };
  } catch (error) {
    console.error("Error in testDynamicData:", error);
    throw error;
  }
}

export function createLead(to) {
  const capitalize = (str) => str[0].toUpperCase() + str.slice(1);
  let name = to.split("@")[0];
  const lead = { email: to };

  if (name?.includes(".")) {
    const [firstName, lastName] = name.split(".").map(capitalize);
    lead.firstName = firstName;
    lead.lastName = lastName;
  } else {
    lead.firstName = capitalize(name);
    lead.lastName = "";
  }

  return lead;
}

export async function emailSending_webhook(outLookData) {
  try {
    if (!outLookData) return;

    let queueCampaign;
    const messageIdToSearch =
      outLookData?.originalMessageId || outLookData.messageId;
    queueCampaign = await QueueCampaign.findOne({
      message_id: messageIdToSearch,
    });

    const existingCampaignEmail = await CampaignEmail.findOne({
      message_id: outLookData?.messageId,
    });
    if (existingCampaignEmail) {
      return;
    }

    if (queueCampaign) {
      await Account.findOneAndUpdate(
        { _id: queueCampaign?.from },
        {
          status: AccountStatus.Connected,
          eEngineStatus: eEngineStatus.Connected,
        }
      );
      const campaignEmail = await CampaignEmail.create({
        unique_id: queueCampaign?.unique_id,
        subject: queueCampaign?.subject,
        body: queueCampaign?.body,
        from: queueCampaign?.from,
        fromType: "Account",
        campaign_id: queueCampaign?.campaign_id,
        lead_id: queueCampaign?.lead_id,
        sequence_id: queueCampaign?.sequence_id,
        label: queueCampaign?.label,
        sequence_step: queueCampaign?.sequence_step,
        variant_id: queueCampaign?.variant_id,
        message_id: outLookData?.messageId,
      });

      await syncLeadStateFromCampaignHistory({
        campaignId: campaignEmail.campaign_id,
        leadId: campaignEmail.lead_id,
        fallbackSequenceStep: campaignEmail.sequence_step,
        fallbackSentAt: campaignEmail.sent_on || campaignEmail.createdAt || new Date(),
      });

      await createActivity({
        campaign_id: campaignEmail.campaign_id,
        sequence_id: campaignEmail.sequence_id,
        lead_id: campaignEmail.lead_id,
        type: CampaignActivityType.Sent,
        account_id: campaignEmail.from,
        sequence_step: campaignEmail.sequence_step,
        campaign_email_id: campaignEmail._id,
        variant_id: campaignEmail?.variant_id,
      });
      await QueueCampaign.deleteOne({ _id: queueCampaign?._id });

      const campaignEventObj = await getCampaignEvent(campaignEmail?.campaign_id, EventOptions.Sent);

      if (campaignEventObj?.campaign && campaignEventObj?.event) {
        try {
          await handleIncomingWebhook(
            campaignEventObj.campaign,
            campaignEventObj.event,
            queueCampaign
          );
        } catch (webhookError) {
          console.error('Webhook failed:', webhookError.message);
        }
      }
    }
  } catch (error) {
    console.error("Error updating email in webhook:", error);
    rollbar.error("Error updating email in webhook:", error);
    throw error;
  }
}

export async function getCampaignEvent(campaignId, eventType) {
  const campaign = await Campaign.findById(campaignId, 'workspaceId name createdBy').lean();
  if (!campaign) {
    return null;
  }

  const campaignIdString = campaignId.toString();
  
  const event = await Event.findOne({
    campaignId: { $in: [campaignIdString, "all"] },
    eventType,
    workspaceId: campaign.workspaceId,
  }).lean();
  
  if (!event) {
    return null;
  }

  return { campaign, event };
}

export async function emailRejection_webhook(rejectedEmail) {
  try {
    if (!rejectedEmail) return;

    const account = await Account.findOne({
      emailEngineAccountId: rejectedEmail.account,
    });
    if (!account) return;

    let recipient;
    let sender;
    let type;
    let campaignEmail;
    const messageId = rejectedEmail.data?.messageId;

    const existingErrorLog = await ErrorLog.findOne({ messageId: messageId });
    if (existingErrorLog) {
      return;
    }

    const warmupEmail = await QueuedWarmup.findOne({ messageId: messageId });
    if (warmupEmail) {
      sender = await Account.findOne({ _id: warmupEmail.from });
      recipient = await Account.findOne({ _id: warmupEmail.to });
      type = "Warmup";
    } else {
      campaignEmail = await QueueCampaign.findOne({ message_id: messageId });
      if (campaignEmail) {
        await createStatsForRejectedEmail(campaignEmail);
        sender = await Account.findOne({ _id: campaignEmail.from });
        recipient = await LeadsCampaign.findOne({ _id: campaignEmail.lead_id });
        type = "Campaign";
      }
    }

    let error = rejectedEmail.data?.error;
    if (error.includes("Visit")) {
      error = error ? error.split(" Visit")[0].trim() : "Unknown Error";
    }
    if (sender && recipient) {
      await ErrorLog.create({
        from: sender.email,
        to: recipient.email,
        timestamp: rejectedEmail.date,
        errorMessage: error,
        emailAccount: sender,
        messageId: messageId,
        type: type,
      });
    }
    if (type === "Warmup") {
      await QueuedWarmup.deleteOne({ _id: warmupEmail?._id });
    } else {
      await QueueCampaign.deleteOne({ _id: campaignEmail?._id });
    }
  } catch (error) {
    console.error("Error handling rejected email:", error);
    rollbar.error("Error handling rejected email:", error);
  }
}

// export async function getCampaignAccountDetails(
//   campaignAccounts,
//   counter,
//   emailSentByAccount = 0
// ) {

//   let message = null;
//   let accountExhousted = false;
//   let accountToUse = null;
//   for (let i = counter; i < campaignAccounts.length; i++) {
//     accountExhousted = false;
//     accountToUse = await accountService.findOne({
//       email: campaignAccounts[i],
//     });
//     if (!accountToUse) continue;
//     if (accountToUse.status === 'paused') {
//       message = `Account is paused: ${campaignAccounts[i]}`;
//        continue;
//     }
//     const emailSentCount = await CampaignEmail.countDocuments({
//       from: accountToUse._id,
//       createdAt: { $gte: moment().startOf("day") },
//     });

//     if (
//       emailSentCount + emailSentByAccount >=
//       accountToUse.campaign.dailyLimit
//     ) {
//       message = `Account max email send from ${campaignAccounts[i]}`;
//       accountExhousted = true;
//       emailSentByAccount = 0
//       continue;
//     }

//     if (!accountToUse) {
//       message = `Account details not found for ${campaignAccounts[i]}`;
//       continue;
//     }

//     if (accountToUse.campaign.dailyLimit <= 0) {
//       message = `Daily limit is less than or equal to 0 for ${campaignAccounts[i]}`;
//       continue;
//     }

//     const smtpConfig = await accountService.getAccountSmtpSettings({
//       email: campaignAccounts[i],
//     });
//     if (!smtpConfig) {
//       message = `SMTP config not found for ${campaignAccounts[i]}`;
//       continue;
//     }
//     const isConfigValid = await checkEmailConfig(smtpConfig);
//     if (isConfigValid === false) {
//       message = `SMTP config not valid for ${campaignAccounts[i]}`;
//       continue;
//     }
//     return {
//       accountToUse,
//       smtpConfig,
//       counter: i,
//       status: true,
//       emailSentCount,
//       accountExhousted,
//     };
//   }
//   return { status: false, message, accountExhousted, accountToUse };
// }

export async function getCampaignAccountDetails(email, emailSentByAccount = 0) {
  let message = null;
  let accountExhausted = false;

  const accountToUse = await accountService.findOne({ email });

  if (!accountToUse) {
    message = `Account details not found for ${email}`;
    return { status: false, message, accountExhausted, accountToUse: null };
  }

  if (accountToUse.status === "paused") {
    message = `Account is paused: ${email}`;
    return { status: false, message, accountExhausted, accountToUse };
  }

  const emailSentCount = await CampaignEmail.countDocuments({
    from: accountToUse._id,
    createdAt: { $gte: moment().startOf("day") },
  });

  if (emailSentCount + emailSentByAccount >= accountToUse.campaign.dailyLimit) {
    message = `Account max email send from ${email}`;
    accountExhausted = true;
    return { status: false, message, accountExhausted, accountToUse };
  }

  if (accountToUse.campaign.dailyLimit <= 0) {
    message = `Daily limit is less than or equal to 0 for ${email}`;
    return { status: false, message, accountExhausted, accountToUse };
  }

  return {
    accountToUse,
    status: true,
    emailSentCount,
    accountExhausted,
  };
}

export async function getCampaignAccountsDetails(emails, startOfDayInCampaignTZ) {
  const results = [];
  const accountsToUse = await Account.find({ email: { $in: emails } });

  for (const email of emails) {
    let message = null;
    let accountExhausted = false;
    let isPaused = false;
    let isEmailEngineLimitExhausted = false;
    
    const accountToUse = accountsToUse.find(account => account.email === email);

    if (!accountToUse) {
      message = `Account details not found for ${email}`;
      results.push({ email, status: false, message, accountExhausted, isPaused, accountToUse: null });
      continue;
    }

    const health = getAccountArchitectureHealthSnapshot(accountToUse);

    if (accountToUse.status === "paused" || health.connectionHealth === "paused") {
      message = `Account is paused: ${email}`;
      isPaused = true;
      results.push({ email, status: false, message, accountExhausted, isPaused, isEmailEngineLimitExhausted, accountToUse, health });
      continue;
    }

    if (!health.isOperationalForCampaigns) {
      if (health.hasDailyLimitWarning) {
        isEmailEngineLimitExhausted = true;
        accountExhausted = true;
      }
      message = `Account requires attention: ${email} (${health.reconnectReason || health.connectionHealth})`;
      results.push({ email, status: false, message, accountExhausted, isPaused, isEmailEngineLimitExhausted, accountToUse, health });
      continue;
    }

    const emailSentCount = await CampaignEmail.countDocuments({
      from: accountToUse._id,
      createdAt: { $gte: startOfDayInCampaignTZ },
    });

    if (emailSentCount >= accountToUse.campaign.dailyLimit) {
      message = `Account max email send from ${email}`;
      accountExhausted = true;
      results.push({ email, status: false, message, accountExhausted, isPaused, isEmailEngineLimitExhausted, accountToUse, health });
      continue;
    }

    if (accountToUse.campaign.dailyLimit <= 0) {
      message = `Daily limit is less than or equal to 0 for ${email}`;
      results.push({ email, status: false, message, accountExhausted, isPaused, isEmailEngineLimitExhausted, accountToUse, health });
      continue;
    }

    results.push({
      email,
      status: true,
      emailSentCount,
      accountExhausted,
      isPaused,
      isEmailEngineLimitExhausted,
      accountToUse,
      health,
    });
  }
  return results;
}

export async function getCampaignLinkedinAccountsDetails(emails, startOfDayInCampaignTZ) {
  const results = [];
  const accountsToUse = await MultiChannel.find({ 'account_obj.email': { $in: emails } });
  for (const email of emails) {
    let message = null;
    let accountExhausted = false;

    const accountToUse = accountsToUse.find(account => account.account_obj.email === email);

    if (!accountToUse) {
      message = `Account details not found for ${email}`;
      results.push({ email, status: false, message, accountExhausted, accountToUse: null });
      continue;
    }

    if (accountToUse.account_status !== "OK") {
      message = `Account is Inactive: ${email}`;
      results.push({ email, status: false, message, accountExhausted, accountToUse });
      continue;
    }

    const emailSentCount = await CampaignEmail.countDocuments({
      from: accountToUse._id,
      createdAt: { $gte: startOfDayInCampaignTZ },
    });

    results.push({
      email,
      status: true,
      emailSentCount,
      accountToUse,
    });
  }
  return results;
}

const accountMutex = new Mutex();

export async function getAccountLastSentTime(email) {
  return accountMutex.runExclusive(async () => {
    let waitLimitExhausted = false;
    const account = await Account.findOne({ email });
    const waitTime = account?.campaign?.waitTime;
    const wait = waitTime * 60 * 1000;
    const epsilon = 10000;

    if (account?.lastCampaignEmailSentAt) {
      const lastEmailSentTime = new Date(
        account?.lastCampaignEmailSentAt
      ).getTime();
      const currentTime = Date.now();
      const timeDifference = currentTime - lastEmailSentTime;

      if (
        timeDifference < 0 ||
        (timeDifference < wait && wait - timeDifference > epsilon)
      ) {
        waitLimitExhausted = true;
        return waitLimitExhausted;
      } else {
        await Account.findOneAndUpdate(
          { email },
          { $set: { lastCampaignEmailSentAt: new Date() } }
        );
      }
    } else {
      await Account.findOneAndUpdate(
        { email },
        { $set: { lastCampaignEmailSentAt: new Date() } }
      );
    }

    return waitLimitExhausted;
  });
}

export async function leadReplyCount(leadId) {
  const automaticReplyCount = await CampaignEmail.countDocuments({
    lead_id: leadId,
    automatic_reply: true,
  });
  const emailRepliedCount = await CampaignEmail.countDocuments({
    lead_id: leadId,
    email_replied: true,
  });
    const LinkedInRepliedCount = await CampaignEmail.countDocuments({
    lead_id: leadId,
    multichannel_replied: true,
  });
  return { automaticReplyCount, emailRepliedCount, LinkedInRepliedCount };
}

export async function populateAllCampaignSchedules() {
  logger.log(`start campaign cron function Start, ${new Date()}`);
  const filter = {
    isLaunched: true,
    status: "active",
  };
  const campaignList = await Campaign.find(filter);
  for (let campaign of campaignList) {
    await populateCampaignSchedule(campaign);
  }
}

const enumerateDaysBetweenDates = function (startDate, endDate, tz) {
  let dates = [];
  let currDate = moment.tz(startDate, tz).startOf("day");
  let lastDate = moment.tz(endDate, tz).startOf("day").add(1, "days");

  while (currDate.diff(lastDate) < 0) {
    dates.push(currDate.clone().toDate());
    currDate.add(1, "days");
  }
  return dates;
};
export async function populateCampaignSchedule(campaign) {
  // Production-level validation: Ensure campaign has required data
  if (!campaign || !campaign._id) {
    const error = new Error("populateCampaignSchedule called with invalid campaign object");
    logger.error("populateCampaignSchedule validation failed", {
      error: error.message,
      campaign: campaign,
    });
    rollbar.error(error, { campaign });
    throw error;
  }

  const campaignSchedule = await CampaignSchedule.findOne({
    isDefault: true,
    campaign: campaign,
  });

  if (!campaignSchedule) {
    const error = new Error(`No default schedule found for campaign ${campaign._id}`);
    logger.error("populateCampaignSchedule failed: no default schedule", {
      campaignId: campaign._id,
      campaignName: campaign.name,
    });
    rollbar.error(error, {
      campaignId: campaign._id?.toString(),
      campaignName: campaign.name,
    });
    throw error;
  }

  if (!campaignSchedule.timezone) {
    const error = new Error(`Campaign schedule has no timezone set for campaign ${campaign._id}`);
    logger.error("populateCampaignSchedule failed: no timezone", {
      campaignId: campaign._id,
      campaignName: campaign.name,
      scheduleId: campaignSchedule._id,
    });
    rollbar.error(error, {
      campaignId: campaign._id?.toString(),
      scheduleId: campaignSchedule._id?.toString(),
    });
    throw error;
  }

  // Critical validation: startDate must never be null/undefined
  if (!campaign.startDate || campaign.startDate === null || campaign.startDate === undefined) {
    const error = new Error(`Campaign ${campaign._id} has no start date set. Cannot populate schedule.`);
    logger.error("populateCampaignSchedule failed: startDate is null/undefined", {
      campaignId: campaign._id,
      campaignName: campaign.name,
      startDate: campaign.startDate,
      endDate: campaign.endDate,
      runUntilComplete: campaign.runUntilComplete,
    });
    rollbar.error(error, {
      campaignId: campaign._id?.toString(),
      campaignName: campaign.name,
      startDate: campaign.startDate,
      runUntilComplete: campaign.runUntilComplete,
    });
    throw error;
  }

  // Validate startDate is a valid Date object
  if (!(campaign.startDate instanceof Date) || isNaN(campaign.startDate.getTime())) {
    const error = new Error(`Campaign ${campaign._id} has invalid start date. Cannot populate schedule.`);
    logger.error("populateCampaignSchedule failed: startDate is invalid Date", {
      campaignId: campaign._id,
      campaignName: campaign.name,
      startDate: campaign.startDate,
      startDateType: typeof campaign.startDate,
    });
    rollbar.error(error, {
      campaignId: campaign._id?.toString(),
      campaignName: campaign.name,
      startDate: campaign.startDate,
    });
    throw error;
  }

  let activeScheduleObjArr = [];
  const timeZoneStr = campaignSchedule.timezone.split(" ")[0];

  // For campaigns configured to "run until complete" we may not have an
  // explicit endDate (it can be null). In that case we still need to build
  // an activeSchedule window so the cron can pick the campaign up. Use a
  // long-running synthetic end date (e.g. +3 years from start) purely for
  // schedule calculation while keeping the stored endDate nullable.
  let endDateForSchedule = campaign.endDate;
  if (!endDateForSchedule && campaign.runUntilComplete) {
    endDateForSchedule = moment(campaign.startDate).add(3, "years").endOf("day").toDate();
    logger.info("Using synthetic end date for runUntilComplete campaign", {
      campaignId: campaign._id,
      campaignName: campaign.name,
      startDate: campaign.startDate,
      syntheticEndDate: endDateForSchedule,
    });
  } else if (!endDateForSchedule) {
    // Campaign has no endDate and is not runUntilComplete - this is an error state
    const error = new Error(`Campaign ${campaign._id} has no end date and runUntilComplete is false`);
    logger.error("populateCampaignSchedule failed: no endDate and not runUntilComplete", {
      campaignId: campaign._id,
      campaignName: campaign.name,
      startDate: campaign.startDate,
      endDate: campaign.endDate,
      runUntilComplete: campaign.runUntilComplete,
    });
    rollbar.error(error, {
      campaignId: campaign._id?.toString(),
      campaignName: campaign.name,
    });
    throw error;
  }

  // Validate endDateForSchedule is valid
  if (!(endDateForSchedule instanceof Date) || isNaN(endDateForSchedule.getTime())) {
    const error = new Error(`Campaign ${campaign._id} has invalid end date for schedule calculation`);
    logger.error("populateCampaignSchedule failed: endDateForSchedule is invalid", {
      campaignId: campaign._id,
      campaignName: campaign.name,
      endDateForSchedule: endDateForSchedule,
      endDateType: typeof endDateForSchedule,
    });
    rollbar.error(error, {
      campaignId: campaign._id?.toString(),
      endDateForSchedule: endDateForSchedule,
    });
    throw error;
  }

  const dates = enumerateDaysBetweenDates(
    campaign.startDate,
    endDateForSchedule,
    timeZoneStr
  );

  for (let currDate of dates) {
    let from = campaignSchedule.from;
    let to = campaignSchedule.to;
    let fromTime = moment(moment(from, "HH:mm A").format());
    let toTime = moment(moment(to, "HH:mm A").format());

    let newFromTime = moment(currDate).toDate();
    newFromTime.setHours(fromTime.hours());
    newFromTime.setMinutes(fromTime.minutes());
    newFromTime = moment(newFromTime).tz(timeZoneStr, true);

    let newToTime = moment(currDate).toDate();
    newToTime.setHours(toTime.hours());
    newToTime.setMinutes(toTime.minutes());
    newToTime = moment(newToTime).tz(timeZoneStr, true);

    // let toTime = moment(moment(to, 'HH:mm A').format()).tz(timeZoneStr, true);
    activeScheduleObjArr.push({
      From: newFromTime,
      To: newToTime,
    });
  }

  // Production-level validation: Ensure we generated at least one schedule window
  if (activeScheduleObjArr.length === 0) {
    const error = new Error(`Failed to generate active schedule windows for campaign ${campaign._id}`);
    logger.error("populateCampaignSchedule failed: no schedule windows generated", {
      campaignId: campaign._id,
      campaignName: campaign.name,
      startDate: campaign.startDate,
      endDateForSchedule: endDateForSchedule,
      dateCount: dates.length,
      timeZoneStr: timeZoneStr,
    });
    rollbar.error(error, {
      campaignId: campaign._id?.toString(),
      campaignName: campaign.name,
      startDate: campaign.startDate,
      endDateForSchedule: endDateForSchedule,
    });
    throw error;
  }

  await Campaign.findOneAndUpdate(
    { _id: campaign?._id },
    { activeSchedule: activeScheduleObjArr },
    { new: true, useFindAndModify: false }
  );

  logger.info("Campaign schedule populated successfully", {
    campaignId: campaign._id,
    campaignName: campaign.name,
    scheduleWindowCount: activeScheduleObjArr.length,
    startDate: campaign.startDate,
    endDate: campaign.endDate,
    runUntilComplete: campaign.runUntilComplete,
  });
}

export async function getAccountsWithAppSumoRefund() {
  try {
    const users = await User.find({
      isAppSumoRefund: true,
    }).lean();

    const userIds = users.map((user) => user._id);
    // console.log('Total userIds have isAppSumoRefund = true',userIds.length)
    const accounts = await Account.find({
      createdBy: { $in: userIds },
    }).lean();

    const updatedAccounts = [];

    for (const account of accounts) {
      let updated = false;

      if (account.status === "connected") {
        account.status = "paused";
        updated = true;
      }

      if (account.warmup && account.warmup.status === "enabled") {
        account.warmup.status = "paused";
        updated = true;
      }

      if (updated) {
        updatedAccounts.push(account);
      }
    }
    if (updatedAccounts.length > 0) {
      await Promise.all(
        updatedAccounts.map(async (account) => {
          await Account.updateOne(
            { _id: account._id },
            {
              $set: {
                status: account.status,
                "warmup.status": account.warmup.status,
              },
            }
          );
        })
      );
    }

    // console.log("Accounts from Users with AppSumo Refund:", updatedAccounts.length);

    return updatedAccounts;
  } catch (error) {
    console.error(
      "Error retrieving accounts from users with AppSumo refund:",
      error
    );
    rollbar.error(
      "Error retrieving accounts from users with AppSumo refund:",
      error
    );
    throw error;
  }
}

export async function getAccountsWithAppSumoRefundDisable() {
  try {
    const users = await User.find({
      isAppSumoRefund: true,
    }).lean();

    const updatedAccounts = [];

    for (const user of users) {
      const userId = user._id;
      const accounts = await Account.find({
        createdBy: userId,
      }).lean();

      const accountsLength = accounts.length;

      for (let i = 0; i < accountsLength; i++) {
        const account = accounts[i];
        let updated = false;

        if (account.status === "connected") {
          account.status = "paused";
          updated = true;
        }

        if (account.warmup && account.warmup.status === "enabled") {
          account.warmup.status = "paused";
          updated = true;
        }

        if (accountsLength > 2) {
          if (i < 2) {
            account.freeUserOtherAccounts = false;
          } else {
            account.freeUserOtherAccounts = true;
          }
          updated = true;
        }

        if (updated) {
          updatedAccounts.push(account);
        }
      }
    }

    if (updatedAccounts.length > 0) {
      await Promise.all(
        updatedAccounts.map(async (account) => {
          await Account.updateOne(
            { _id: account._id },
            {
              $set: {
                status: account.status,
                "warmup.status": account.warmup.status,
                freeUserOtherAccounts: account.freeUserOtherAccounts,
              },
            }
          );
        })
      );
    }

    // console.log("Accounts from Users with AppSumo Refund:", updatedAccounts.length);

    return updatedAccounts;
  } catch (error) {
    console.error(
      "Error retrieving accounts from users with AppSumo refund:",
      error
    );
    rollbar.error(
      "Error retrieving accounts from users with AppSumo refund:",
      error
    );
    throw error;
  }
}

export async function getAccountsWithFreeTrialUsers() {
  try {
    const users = await User.find();

    const updatedAccounts = [];

    for (const user of users) {
      const userId = user._id;

      const plan = await WorkspacePlan.findOne({
        workspace: user?.currentWorkspace,
      });

      const isAppSumoUser =
        users &&
        users?.assignedPlan &&
        users.assignedPlan.length > 0 &&
        !users.isAppSumoRefund;
      const isEarlyBirdAccessUser =
        users && users.isEarlyBirdAccessUser && !users.isEarlyBirdDealRefund;

      if (isAppSumoUser || isEarlyBirdAccessUser) {
        continue;
      }

      if (
        plan?.subscription?.sendingWarmup === null &&
        plan?.subscription?.leads === null
      ) {
        const accounts = await Account.find({ createdBy: userId });

        for (const account of accounts) {
          let updated = false;

          if (accounts.length > 2) {
            if (updatedAccounts.length < 2) {
              account.status === "connected";
              if (account.warmup && account.warmup.status === "paused") {
                account.warmup.status = "enabled";
                updated = true;
              }
              account.freeUserOtherAccounts = false;
            } else {
              account.freeUserOtherAccounts = true;
              account.status = "paused";
              account.warmup.status = "paused";
              updated = true;
            }
            updated = true;
          }

          if (updated) {
            updatedAccounts.push(account);
          }
        }
      }
    }

    if (updatedAccounts.length > 0) {
      await Promise.all(
        updatedAccounts.map(async (account) => {
          await Account.updateOne(
            { _id: account._id },
            {
              $set: {
                status: account.status,
                "warmup.status": account.warmup.status,
                freeUserOtherAccounts: account.freeUserOtherAccounts,
              },
            }
          );
        })
      );
    }

    // console.log("Accounts from Users with Free Trial:", updatedAccounts.length);

    return updatedAccounts;
  } catch (error) {
    console.error(
      "Error retrieving accounts from users with AppSumo refund:",
      error
    );
    rollbar.error(
      "Error retrieving accounts from users with AppSumo refund:",
      error
    );
    throw error;
  }
}

export async function getRandomTime(min, max) {
  return crypto.randomInt(min, max);
}

let cronRunning = false;

const ENQUEUE_BATCH_SIZE = parseInt(process.env.ENQUEUE_BATCH_SIZE || "200", 10);

export async function processCampaignSchedule() {
  if (cronRunning) return;
  cronRunning = true;

  const today = new Date();
  let totalEnqueued = 0;
  let cursor = null;

  try {
    logger.log(`[Cron] Start ${today.toISOString()}`);

    // Only process campaigns owned by V1 users (v2CampaignAccess: false/unset)
    const v1Filter = await getV1CampaignCreatedByFilter();

    cursor = Campaign.aggregate([
      {
        $match: {
          isLaunched: true,
          status: "active",
          ...v1Filter,
          activeSchedule: {
            $elemMatch: {
              From: { $lte: today },
              To: { $gte: today },
            },
          },
          $or: [
            { runUntilComplete: true },
            {
              runUntilComplete: { $ne: true },
              startDate: { $lte: today },
              endDate: { $gte: today },
            },
          ],
        },
      },
      {
        $addFields: {
          delayMs: {
            $multiply: [
              {
                $add: [
                  { $ifNull: ["$options.emailDelay", 0] },
                  { $ifNull: ["$options.randomDelay", 0] },
                ],
              },
              60 * 1000,
            ],
          },
          lastEmailSentTime: { $toLong: "$lastEmailSent" },
          nowTime: { $toLong: today },
        },
      },
      {
        $match: {
          $expr: {
            $or: [
              { $not: ["$lastEmailSent"] },
              { $eq: ["$lastEmailSent", null] },
              {
                $gte: [
                  { $subtract: ["$nowTime", "$lastEmailSentTime"] },
                  "$delayMs",
                ],
              },
            ],
          },
        },
      },
      { $sort: { lastEmailSent: 1 } },
      { $project: { _id: 1, "options.prioritizeLeads": 1 } },
    ])
      .cursor({ batchSize: 200 }) // 🔥 streaming from Mongo


    let batch = [];

    for await (const doc of cursor) {
      batch.push(doc);

      if (batch.length >= ENQUEUE_BATCH_SIZE) {
        await enqueueBatch(batch);
        totalEnqueued += batch.length;
        batch = [];
      }
    }

    // enqueue remaining
    if (batch.length) {
      await enqueueBatch(batch);
      totalEnqueued += batch.length;
    }

    logger.log(`[Cron] Enqueued ${totalEnqueued}`);
  } catch (err) {
    logger.error("[Cron] Error", err);
    rollbar.error("[Cron] Error", err);
  } finally {
    if (cursor) {
      try {
        await cursor.close();
      } catch (closeErr) {
        logger.warn("[Cron] Cursor close failed", closeErr);
      }
    }
    cronRunning = false;
    await pingSite24x7("processCampaignSchedule", Constants.CRON_END);
  }
}

// 🔥 isolated batch function
async function enqueueBatch(batch) {
  await campaignQueue.addBulk(
    batch.map((c) => ({
      name: "campaign-processing",
      data: {
        campaignId: c._id.toString(),
        prioritizeLeads: c.options?.prioritizeLeads,
      },
      opts: {
        jobId: `campaign-${c._id}`, // dedupe by campaign ID
        removeOnComplete: true,
        removeOnFail: true,
      },
    }))
  );
}

export async function processErrorEmail() {
  // logger.log(`start sendingError cron function Start, ${new Date()}`);

  const filter = {
    isLaunched: true,
    status: "error",
    campainErrorEmailSent: false,
  };

  const campaignList = await Campaign.find(filter);

  const campaignsByUser = {};
  for (let campaign of campaignList) {
    const userId = campaign.createdBy;

    if (!campaignsByUser[userId]) {
      campaignsByUser[userId] = [];
    }

    campaignsByUser[userId].push(campaign);
  }

  for (let userId in campaignsByUser) {
    if (campaignsByUser.hasOwnProperty(userId)) {
      const user = await User.findById(userId);
      if (!user) continue;
      const plan = await WorkspacePlan.findOne({
        workspace: user?.currentWorkspace,
      });
      if (!plan) continue;
      const haveFreeTrial =
        new Date(plan.freeTrialExpiresAt).getTime() > Date.now();
      const expiresSubscription =
        plan?.subscription?.sendingWarmup?.expiresAt ||
        plan?.subscription?.leads?.expiresAt;
      const haveSubscription =
        new Date(expiresSubscription).getTime() > Date.now();
      if (haveSubscription || haveFreeTrial) {
        const userCampaigns = campaignsByUser[userId];
        if (user != null) {
          let body = "<ol>";
          for (let campaign of userCampaigns) {
            body += `<li>${campaign.name} - ${campaign.errorMsg}</li>`;
          }
          body += "</ol>";
          await mailerService.sendErrorsCampaignStatsMail(
            user,
            body,
            userCampaigns
          );
        }
      }
    }
  }
}

export async function increaseLinkedinUsageLimit(account_id, value, field) {
  try {
    if (!["linkedinMessage", "linkedinInvitation", "linkedinInMail"].includes(field)) {
      throw new Error("Invalid field. Choose from linkedinMessage, linkedinInvitation, linkedinInMail.");
    }

    const update = {
      $inc: {
        [`usage.${field}.dailyLimit`]: value,
        [`usage.${field}.weeklyLimit`]: value,
        [`usage.${field}.monthlyLimit`]: value,
      },
    };

    const result = await MultiChannel.findOneAndUpdate(
      { account_id },
      update,
      { new: true }
    );

    return result;
  } catch (error) {
    throw error;
  }
}

export const resetLinkedinAccountLimit = async (field) => {
  await MultiChannel.updateMany({}, {
    $set: {
      [`usage.linkedinInvitation.${field}`]: 0,
      [`usage.linkedinMessage.${field}`]: 0,
      [`usage.linkedinInMail.${field}`]: 0,
    },
  });
}

const processLinkedinInvitation = async (leadData, account) => {
  try {
    const { linkedInUrl } = leadData;
    // Get both providerId and the cached userProfile from the helper function.
    const { providerId, userProfile: cachedUserProfile } = await getLinkedinUserProviderId(linkedInUrl, account.account_id);

    // Reuse the userProfile if available, otherwise fetch it.
    let userProfile = cachedUserProfile;
    if (!userProfile) {
      userProfile = await linkedinService.getUserProfile({ accountId: account.account_id, identifier: providerId });
    }

    if (userProfile.detail) {
      throw new Error(`UserProfile Error: ${userProfile.detail}`);
    }

    if (userProfile.object === 'UserProfile') {
      const { is_relationship } = userProfile;
      // If the user is already in connection, just return a uniqueId (invitation not needed)
      if (is_relationship) {
        const uniqueId = uuidv4();

        increaseLinkedinUsageLimit(account.account_id, 1, 'linkedinInvitation');
        await createLinkedinStat({
          eventId: uniqueId,
          accountId: account.account_id,
          leadData
        })

        await LeadsCampaign.updateOne(
          {
            _id: leadData?._id,
            errorMessage: "User already invited"
          },
          { $set: { errorMessage: null } }
        );

        // Generate a uniqueId to mimic an invitation ID for consistency.
        return { messageId: uniqueId };
      }
    }

    // Retrieve all pending invitations.
    const allSentInvitations = await linkedinService.getAllInvitationsSent({ accountId: account.account_id });
    const { object: invitationListObj, items: invitationListItems, detail: invitationListDetail } = allSentInvitations;
    if (invitationListDetail) {
      throw new Error(`Invitations list Error: ${invitationListDetail}`);
    }

    // Check if the user is already invited.
    if (invitationListObj === 'InvitationList') {
      const userFound = invitationListItems.find(item => item.invited_user_id === providerId);
      if (userFound) {
        await LeadsCampaign.findByIdAndUpdate(lead?._id, { errorMessage: "User already invited" });
        throw new Error('User already invited');
      }
    }

    // Send invitation if not already invited.
    const response = await linkedinService.sendInvitation({ providerId, accountId: account.account_id, message: '' });
    const { object, invitation_id, detail } = response;
    if (detail) {
      throw new Error(detail);
    }

    // If invitation is sent successfully, update lead status and usage limit.
    if (object === 'UserInvitationSent') {
      increaseLinkedinUsageLimit(account.account_id, 1, 'linkedinInvitation');
      await createLinkedinStat({
        eventId: invitation_id,
        accountId: account.account_id,
        leadData
      })
      return { messageId: invitation_id };
    }

    throw new Error(`Unexpected invitation response: ${JSON.stringify(response)}`);
  } catch (error) {
    rollbar.error("Error in sending linkedin invitation:", error);
    throw error;
  }
};


function hasLinkedinStatus(linkedinStatus, status) {
  return linkedinStatus.some(entry => entry.includes(status));
}

// Fallback limits when no linkedinLimits doc exists for an account.
const LINKEDIN_DEFAULT_LIMITS = {
  connectionRequests: { daily: 50, weekly: 350, monthly: 1500 },
  messages: { daily: 50, weekly: 350, monthly: 1500 },
  inMail: { daily: 50, weekly: 350, monthly: 1500 },
};

export async function isLinkedinAccountWithinLimit(account, sequenceType) {
  if (!account || !account?.accountToUse?._id) return false;

  const linkedinLimitDoc = await LinkedinLimits.findOne({ workspace_id: account?.accountToUse?.workspace_id , account_id: account?.accountToUse?.account_id })

  let usageLimits, currentUsage;
  if (sequenceType === SequencesType.LINKEDIN_CONNECT || sequenceType === "LINKEDIN INVITE") {
    usageLimits = linkedinLimitDoc?.connectionRequests || LINKEDIN_DEFAULT_LIMITS.connectionRequests;
    currentUsage = account?.accountToUse?.usage?.linkedinInvitation;
  } else if (sequenceType === SequencesType.LINKEDIN_MESSAGE || sequenceType === "LINKEDIN MESSAGE") {
    usageLimits = linkedinLimitDoc?.messages || LINKEDIN_DEFAULT_LIMITS.messages;
    currentUsage = account?.accountToUse?.usage?.linkedinMessage;
  } else if (sequenceType === SequencesType.LINKEDIN_INMAIL || sequenceType === "LINKEDIN INMAIL") {
    usageLimits = linkedinLimitDoc?.inMail || LINKEDIN_DEFAULT_LIMITS.inMail;
    currentUsage = account?.accountToUse?.usage?.linkedinInMail;
  } else {
    return false;
  }

  // Guard against accounts whose usage sub-document hasn't been initialised yet
  if (!currentUsage) return true;

  // Compare the current usage with the allowed limits
  if (
    currentUsage.dailyLimit < usageLimits.daily &&
    currentUsage.weeklyLimit < usageLimits.weekly &&
    currentUsage.monthlyLimit < usageLimits.monthly
  ) {
    return true; // ✅ Account is within limits
  }
  return false; // ❌ Account has exceeded limits
}

const processLinkedinMessage = async (leadData, account) => {
  try {
    const { linkedInUrl } = leadData;
    const leadCampaign = await LeadsCampaign.findOne({ _id: leadData.lead_id.toString() });

    // Get the campaign ID
    const campaignId = leadCampaign.campaign;

    // Fetch the skipStep field from the Campaign table
    const campaign = await Campaign.findById(campaignId).select('options.skipStep');

    if (!campaign) {
      throw new Error("Campaign not found");
    }

    // Access skipStep
    const skipStep = campaign.options?.skipStep; // true or false

    // const cleanBody = sanitizeHtml(leadData.body, {
    //   allowedTags: ['strong', 'em', 'a', 'ul', 'ol', 'li'],
    //   allowedAttributes: {
    //     'a': ['href']
    //   }
    // });

    function cleanLinkedinMessage(html) {
      // First sanitize to allow minimal safe tags
      let clean = sanitizeHtml(html, {
        allowedTags: ['p', 'br', 'a', 'strong', 'em'],
        allowedAttributes: {
          'a': ['href']
        }
      });

      // Convert <p> and <br> into newlines
      clean = clean.replace(/<\/p>/gi, '\n')
        .replace(/<br\s*\/?>/gi, '\n')
        .replace(/<p[^>]*>/gi, '');

      // Convert links into "text (url)" format
      clean = clean.replace(/<a [^>]*href="([^"]+)"[^>]*>(.*?)<\/a>/gi, '$2 ($1)');

      // Remove any remaining tags (like <strong>, <em>, etc.)
      clean = clean.replace(/<\/?[^>]+(>|$)/g, "");

      // Trim extra whitespace
      return clean.trim();
    }

    // Usage in your code
    const cleanBody = cleanLinkedinMessage(leadData.body);

    const apiCreditMap = {
      classic: 'premium',
      recruiter: 'recruiter',
      sales_navigator: 'sales_navigator'
    };

    if (!hasLinkedinStatus(leadCampaign?.linkedinStatus, LeadStatus.linkedinInvitationSent)) {
      // check sequence type is LINKEDIN_INMAIL if yes then check inmail credits
      if (leadData.sequence_type === SequencesType.LINKEDIN_INMAIL) {
        const credits = await linkedinService.getInMailCredit(account.account_id);
        if (!hasAvailableCredits(credits)) {
          throw new Error('No InMail credits available');
        }
        const { providerId, userProfile: cachedUserProfile } = await getLinkedinUserProviderId(linkedInUrl, account.account_id);
        const apisToTry = ['classic', 'recruiter', 'sales_navigator'];

        for (const api of apisToTry) {
          const creditKey = apiCreditMap[api];
          if (credits[creditKey] && credits[creditKey] > 0) {
            try {
              const response = await linkedinService.startNewChat({
                accountId: account.account_id,
                attendeesIds: [providerId],
                message: cleanBody,
                linkedInSection: { inmail: leadData.sequence_type === SequencesType.LINKEDIN_INMAIL, api },
                subject: leadData.subject,
              });

              if (response?.object === 'ChatStarted') {
                increaseLinkedinUsageLimit(account.account_id, 1, 'linkedinInMail');
                await createLinkedinStat({
                  eventId: response.chat_id,
                  accountId: account.account_id,
                  leadData
                });

                return {messageId: response.message_id};
              } else {
                console.warn(`LinkedIn InMail API ${api} returned unexpected response:`, response );
              }
            } catch (err) {
              console.warn(`LinkedIn InMail send failed with ${api}:`, err.message);
              // Continue to next API if available
            }
          }
        }
      }
      if(leadData.sequence_type !== SequencesType.LINKEDIN_INMAIL ) {
        // If invitation not sent first check is already connected
        const { providerId, userProfile: cachedUserProfile } = await getLinkedinUserProviderId(linkedInUrl, account.account_id);
        let userProfile = cachedUserProfile;
  
        if (!userProfile) {
          userProfile = await linkedinService.getUserProfile({
            accountId: account.account_id,
            identifier: providerId,
          });
        }
        const { object, detail, is_relationship } = userProfile;
        if (detail) {
          throw new Error(`UserProfile Error: ${detail}`);
        }
        if (object === 'UserProfile') {
          if (is_relationship) {
            console.log('User is already connected on LinkedIn, proceeding to send message');
           // Check for existing 1-to-1 chats
            const existingChats = await linkedinService.getAllExistingChats({ attendee_id: providerId, account_id: account.account_id });
            const { object: chatsObject, items: chatItems } = existingChats;

            if (chatsObject === 'ChatList' && chatItems?.length > 0) {
                const chatId = chatItems[0].id;
                const response = await linkedinService.sendMessage({
                  providerId,
                  accountId: account.account_id,
                  message: cleanBody,
                  chatId
                });
                const { object, message_id, detail } = response;
                if (detail) {
                  throw new Error(`Send Message Error: ${detail}`);
                }
                if (object === 'MessageSent') {
                  console.log(`Message sent successfully: ${message_id} to ${linkedInUrl}`);
                  increaseLinkedinUsageLimit(account.account_id, 1, 'linkedinMessage');
                  await createLinkedinStat({
                    eventId: chatId,
                    accountId: account.account_id,
                    leadData
                  })
                  return { messageId: message_id };
                }
                throw new Error(`Unexpected sendMessage response: ${JSON.stringify(response)}`);

            } else if (chatsObject === 'ChatList' && chatItems?.length === 0) {
                const response = await linkedinService.startNewChat({
                  accountId: account.account_id,
                  attendeesIds: [providerId],
                  message: cleanBody,
                  inMail: leadData.sequence_type === SequencesType.LINKEDIN_INMAIL
                });
                const { object, message_id, chat_id } = response;

                if (object === 'ChatStarted') {
                  increaseLinkedinUsageLimit(account.account_id, 1, 'linkedinMessage');
                  await createLinkedinStat({
                    eventId: chat_id,
                    accountId: account.account_id,
                    leadData
                  })
                  return { messageId: message_id };
                }
                throw new Error(`Unexpected response from startNewChat: ${JSON.stringify(response)}`);
            }
          }else{
            // skippable flow write here
            if (skipStep) {
              await createLinkedinStat({
                eventId: null,
                accountId: account.account_id,
                leadData
              }, true)
            } else {
              throw new Error('Invitation not accepted yet');
            }
          } 
        } else {
          throw new Error('Unable to fetch user profile');
        }
      }
    } else {
      let accountUsedForInvitation = leadCampaign.linkedinStatus.find(entry => entry.includes(LeadStatus.linkedinInvitationSent))[1];
      if (accountUsedForInvitation !== account.account_id) {
        const foundAccount = await MultiChannel.findOne({ account_id: accountUsedForInvitation });
        if (foundAccount) {
          const isWithinLimit = await isLinkedinAccountWithinLimit({ accountToUse: foundAccount }, leadData.sequence_type ? leadData.sequence_type: leadData.subject);
          if (!isWithinLimit) {
            throw new Error(`Account ${accountUsedForInvitation} has exceeded LinkedIn message limits`);
          }
        } else {
          account = foundAccount
        }
      }
    }

    const { providerId, userProfile: cachedUserProfile } = await getLinkedinUserProviderId(linkedInUrl, account.account_id);
    let userProfile = cachedUserProfile;

    if (!hasLinkedinStatus(leadCampaign?.linkedinStatus, LeadStatus.linkedinInvitationAccepted)) {
      if (!userProfile) {
        userProfile = await linkedinService.getUserProfile({
          accountId: account.account_id,
          identifier: providerId,
        });
      }
      const { object, detail, is_relationship } = userProfile;
      if (detail) {
        throw new Error(`UserProfile Error: ${detail}`);
      }
      if (object === 'UserProfile') {
        if (is_relationship) {
          await leadsService.updateLeadLinkedinStatus(leadData.lead_id, LeadStatus.linkedinInvitationAccepted, [account.account_id]);
        } else {
          // skippable flow write here
          if (skipStep) {
            await createLinkedinStat({
              eventId: null,
              accountId: account.account_id,
              leadData
            }, true)
          } else {
            throw new Error('Invitation not accepted yet');
          }
        }
      }
    }

    // Check for existing 1-to-1 chats
    const existingChats = await linkedinService.getAllExistingChats({ attendee_id: providerId, account_id: account.account_id });
    const { object: chatsObject, items: chatItems } = existingChats;

    if (chatsObject === 'ChatList' && chatItems?.length > 0) {

      // check sequence type is LINKEDIN_INMAIL if yes then check inmail credits
      if (leadData.sequence_type === SequencesType.LINKEDIN_INMAIL) {
        const credits = await linkedinService.getInMailCredit(account.account_id);
        if (!hasAvailableCredits(credits)) {
          throw new Error('No InMail credits available');
        }
        const { providerId, userProfile: cachedUserProfile } = await getLinkedinUserProviderId(linkedInUrl, account.account_id);
        const apisToTry = ['classic', 'recruiter', 'sales_navigator'];

        for (const api of apisToTry) {
          const creditKey = apiCreditMap[api];
          if (credits[creditKey] && credits[creditKey] > 0) {
            try {
              const response = await linkedinService.startNewChat({
                accountId: account.account_id,
                attendeesIds: [providerId],
                message: cleanBody,
                linkedInSection: { inmail: leadData.sequence_type === SequencesType.LINKEDIN_INMAIL, api },
                subject: leadData.subject,
              });

              if (response?.object === 'ChatStarted') {
                increaseLinkedinUsageLimit(account.account_id, 1, 'linkedinInMail');
                await createLinkedinStat({
                  eventId: response.chat_id,
                  accountId: account.account_id,
                  leadData
                });

                return {messageId: response.message_id};
              } else {
                console.warn(`LinkedIn InMail API ${api} returned unexpected response:`, response );
              }
            } catch (err) {
              console.warn(`LinkedIn InMail send failed with ${api}:`, err.message);
              // Continue to next API if available
            }
          }
        }
      } else {
        const chatId = chatItems[0].id;
        const response = await linkedinService.sendMessage({
          providerId,
          accountId: account.account_id,
          message: cleanBody,
          chatId
        });
        const { object, message_id, detail } = response;
        if (detail) {
          throw new Error(`Send Message Error: ${detail}`);
        }
        if (object === 'MessageSent') {
          console.log(`Message sent successfully: ${message_id} to ${linkedInUrl}`);
          increaseLinkedinUsageLimit(account.account_id, 1, 'linkedinMessage');
          await createLinkedinStat({
            eventId: chatId,
            accountId: account.account_id,
            leadData
          })
          return { messageId: message_id };
        }
        throw new Error(`Unexpected sendMessage response: ${JSON.stringify(response)}`);
      }
    } else if (chatsObject === 'ChatList' && chatItems?.length === 0) {
      // check sequence type is LINKEDIN_INMAIL if yes then check inmail credits
      if (leadData.sequence_type === SequencesType.LINKEDIN_INMAIL) {
        const credits = await linkedinService.getInMailCredit(account.account_id);
        if (!hasAvailableCredits(credits)) {
          throw new Error('No InMail credits available');
        }
        const { providerId, userProfile: cachedUserProfile } = await getLinkedinUserProviderId(linkedInUrl, account.account_id);
        const apisToTry = ['classic', 'recruiter', 'sales_navigator'];

        for (const api of apisToTry) {
          const creditKey = apiCreditMap[api];
          if (credits[creditKey] && credits[creditKey] > 0) {
            try {
              const response = await linkedinService.startNewChat({
                accountId: account.account_id,
                attendeesIds: [providerId],
                message: cleanBody,
                linkedInSection: { inmail: leadData.sequence_type === SequencesType.LINKEDIN_INMAIL, api },
                subject: leadData.subject,
              });

              if (response?.object === 'ChatStarted') {
                increaseLinkedinUsageLimit(account.account_id, 1, 'linkedinInMail');
                await createLinkedinStat({
                  eventId: response.chat_id,
                  accountId: account.account_id,
                  leadData
                });

                return {messageId: response.message_id};
              } else {
                console.warn(`LinkedIn InMail API ${api} returned unexpected response:`, response );
              }
            } catch (err) {
              console.warn(`LinkedIn InMail send failed with ${api}:`, err.message);
              // Continue to next API if available
            }
          }
        }
      } else {
        const response = await linkedinService.startNewChat({
          accountId: account.account_id,
          attendeesIds: [providerId],
          message: cleanBody,
          inMail: leadData.sequence_type === SequencesType.LINKEDIN_INMAIL
        });
        const { object, message_id, chat_id } = response;

        if (object === 'ChatStarted') {
          increaseLinkedinUsageLimit(account.account_id, 1, 'linkedinMessage');
          await createLinkedinStat({
            eventId: chat_id,
            accountId: account.account_id,
            leadData
          })
          return { messageId: message_id };
        }
        throw new Error(`Unexpected response from startNewChat: ${JSON.stringify(response)}`);
      }
    }

    const allSentInvitations = await linkedinService.getAllInvitationsSent({ accountId: account.account_id });
    const { object, items, detail } = allSentInvitations;
    if (detail) {
      throw new Error(`Invitations list Error: ${detail}`);
    }

    if (object === 'InvitationList') {
      const userFound = items.find(item => item.invited_user_id === providerId);
      if (userFound) {
        throw new Error('Invitation not accepted');
      } else {
        if (!userProfile) {
          userProfile = await linkedinService.getUserProfile({
            accountId: account.account_id,
            identifier: providerId,
          });
        }
        if (userProfile.object === 'UserProfile') {
          const { is_relationship } = userProfile;
          if (is_relationship) {
            const response = await linkedinService.startNewChat({
              accountId: account.account_id,
              attendeesIds: [providerId],
              message: cleanBody
            });
            const { object, message_id, detail } = response;
            if (detail) {
              throw new Error(detail);
            }
            if (object === 'ChatCreated') {
              increaseLinkedinUsageLimit(account.account_id, 1, 'linkedinMessage');
              return { messageId: message_id };
            }
            throw new Error(`Unexpected response from startNewChat: ${JSON.stringify(response)}`);
          } else {
            // check inmail credits
            const credits = linkedinService.getInMailCredit(account.account_id);
            if (credits && credits > 0) {
              console.log("🚀 ~ processLinkedinMessage ~ InMail credits available, sending InMail message", credits);
            }
          }
        }
      }
    }

    throw new Error('Unhandled case in processLinkedinMessage: No valid chat or invitation found');
  } catch (error) {
    rollbar.error("Error in sending linkedin message:", error);
    throw error;
  }
};


function hasAvailableCredits(credits){
  if (!credits) return false;
  return (
    (credits.premium && credits.premium > 0) ||
    (credits.recruiter && credits.recruiter > 0) ||
    (credits.sales_navigator && credits.sales_navigator > 0)
  );
}




const sendCampaignLinkedin = async ({ leadData, linkedinAccount }) => {
  try {
    const purpose = leadData?.sequence_type ? leadData?.sequence_type : leadData?.subject;
    if ([SequencesType.LINKEDIN_CONNECT, "LINKEDIN INVITE"].includes(purpose)) {
      const resp = await processLinkedinInvitation(leadData, linkedinAccount);
      return resp;
    } else if ([SequencesType.LINKEDIN_MESSAGE, SequencesType.LINKEDIN_INMAIL, "LINKEDIN MESSAGE", "LINKEDIN INMAIL"].includes(purpose)) {
      const resp = await processLinkedinMessage(leadData, linkedinAccount);
      return resp;
    } else {
      return null;
    }
  } catch (error) {
    await CampaignErrorLog.create({
      campaignId: leadData?.campaign_id,
      leadId: leadData?.lead_id,
      leadData : leadData,
      sequenceType: leadData?.sequence_type,
      to: leadData?.to,
      fromEmail: leadData?.fromEmail,
      errorType: error?.body?.type || error.name || "UnknownError",
      errorMessage: error?.body?.detail || error.message || "Unexpected error",
      errorStack: error.stack || error,
      statusCode: error?.body?.status || error?.response?.status || null,
    });
    rollbar.error("Error sending campaign linkedin:", error);
    throw error;
  }
}

async function compileCampaignEmails(campaignEmailToBeSent) {
  const mutex = new Mutex();
  const release = await mutex.acquire();

  try {
    for (const campaignEmail of campaignEmailToBeSent) {
      let previousMessage = {};
      try {
        if (campaignEmail?.sequence_step > 1) {
          previousMessage = await CampaignEmail.findOne(
            {
              campaign_id: campaignEmail?.campaign_id,
              subject: campaignEmail.subject,
              sequence_step: campaignEmail.sequence_step - 1,
              lead_id: campaignEmail.lead_id,
            },
            { message_id: 1 }
          ) || {};
        }
      } catch (error) {
        rollbar.error("Database query error:", error);
      }

      try {
        const { account, haveLimit } = await checkCampaignLimits(campaignEmail);
        if (!haveLimit) {
          await markLeadAsUnread(campaignEmail.lead_id);
          continue;
        }

        // Fetch campaign to get workspaceId, createdBy, and email delay settings
        const campaign = await Campaign.findById(campaignEmail?.campaign_id, {
          workspaceId: 1,
          createdBy: 1,
          "options.emailDelay": 1,
          "options.randomDelay": 1,
        }).lean();
        const workspaceId = campaign?.workspaceId;
        const userId = campaign?.createdBy;

        // Pre-send credit check for LTD users (Early Bird / AppSumo)
        if (workspaceId) {
          const creditCheck = await billingService.checkEmailCreditsRemaining(workspaceId);
          if (!creditCheck.hasCredits) {
            await markLeadAsUnread(campaignEmail.lead_id);
            await createCampaignLog({
              campaignId: campaignEmail?.campaign_id,
              logMessage: `Monthly email limit reached. Lead ${campaignEmail?.to ?? campaignEmail?.lead_id} marked as unread.`,
            });
            continue;
          }
        }

        await processCampaignEmail(campaignEmail, account, previousMessage, workspaceId, userId, campaign);
      } catch (error) {
        rollbar.error("Error processing campaign email:", error);
      }
    }
  } catch (error) {
    rollbar.error("Error in compileCampaignEmails:", error);
    throw error;
  } finally {
    release();
  }
}

async function checkCampaignLimits(campaignEmail) {
  const LinkedInSubjects = ["LINKEDIN INVITE", "LINKEDIN MESSAGE", "LINKEDIN INMAIL"];
  const isLinkedInCheckByType = [SequencesType.LINKEDIN_CONNECT, SequencesType.LINKEDIN_MESSAGE, SequencesType.LINKEDIN_INMAIL].includes(campaignEmail?.sequence_type);
  const isLinkedInCheckBySubject = LinkedInSubjects.includes(campaignEmail?.subject);

  const isLinkedIn = campaignEmail?.sequence_type ? isLinkedInCheckByType : isLinkedInCheckBySubject;
  const account = isLinkedIn
    ? await MultiChannel.findById(campaignEmail.from)
    : await Account.findById(campaignEmail.from.toString());

  if (!account) throw new Error("Account not found");

  const [campaign, startOfDayInCampaignTZ] = await Promise.all([
    Campaign.findById(campaignEmail?.campaign_id),
    getCampaignTimezone(campaignEmail?.campaign_id)
  ]);

  if (isLinkedIn) {
    const [emailSentCount, campaignEmailCount] = await Promise.all([
      QueueCampaign.aggregate([
        { $match: { from: account._id, createdAt: { $gte: new Date(startOfDayInCampaignTZ) } , campaign_id : campaignEmail?.campaign_id } },
        {
          $group: {
            _id: { $cond: [{ $ifNull: ["$sequence_type", false] }, "$sequence_type", "$subject"] },
            count: { $sum: 1 }
          }
        }
      ]),
      CampaignEmail.aggregate([
        { $match: { from: account._id, createdAt: { $gte: new Date(startOfDayInCampaignTZ)  } , campaign_id : campaignEmail?.campaign_id } },
        {
          $group: {
            _id: { $cond: [{ $ifNull: ["$sequence_type", false] }, "$sequence_type", "$subject"] },
            count: { $sum: 1 }
          }
        }
      ])
    ]);
    const totalCounts = {};
    [emailSentCount, campaignEmailCount].forEach(arr => {
      arr.forEach(({ _id, count }) => {
        totalCounts[_id] = (totalCounts[_id] || 0) + count;
      });
    });

    // LinkedIn connect
    let linkedinConnectCount = (totalCounts[SequencesType.LINKEDIN_CONNECT] || 0) +
      (totalCounts["LINKEDIN INVITE"] || 0);

    // LinkedIn messages 
    let linkedinMessageCount =
      (totalCounts[SequencesType.LINKEDIN_MESSAGE] || 0) +
      (totalCounts["LINKEDIN MESSAGE"] || 0);

    // LinkedIn InMail combined
    let linkedinInMailCount =
      (totalCounts[SequencesType.LINKEDIN_INMAIL] || 0) +
      (totalCounts["LINKEDIN INMAIL"] || 0);


    if (campaignEmail?.sequence_type === SequencesType.LINKEDIN_CONNECT || campaignEmail?.subject === "LINKEDIN INVITE") {
      return { account, haveLimit: linkedinConnectCount < parseInt(campaign?.options?.dailyConnectionLimit ?? "10") };
    }

    if (campaignEmail?.sequence_type === SequencesType.LINKEDIN_MESSAGE || campaignEmail?.subject === "LINKEDIN MESSAGE") {
      return { account, haveLimit: linkedinMessageCount < parseInt(campaign?.options?.dailyMessageLimit ?? "10") };
    }

    if (campaignEmail?.sequence_type === SequencesType.LINKEDIN_INMAIL || campaignEmail?.subject === "LINKEDIN INMAIL") {
      return { account, haveLimit: linkedinInMailCount < parseInt(campaign?.options?.dailyInMailLimit ?? "10") };
    }

    throw new Error("Invalid LinkedIn sequence type or subject");
  }
  // Email logic
  const [queueCount, campaignCount] = await Promise.all([
    QueueCampaign.countDocuments({
      from: account._id,
      campaign_id : campaignEmail?.campaign_id,
      createdAt: { $gte: new Date(startOfDayInCampaignTZ)  }
    }),
    CampaignEmail.countDocuments({
      from: account._id,
      campaign_id : campaignEmail?.campaign_id,
      createdAt: { $gte: new Date(startOfDayInCampaignTZ)  }
    })
  ]);

  const totalSent = (queueCount ?? 0) + (campaignCount ?? 0);
  return { account, haveLimit: totalSent < parseInt(campaign?.options?.dailyMaxLimit ?? "20") };
}

async function processCampaignEmail(campaignEmail, account, previousMessage, workspaceId = null, userId = null, campaign = null) {
  const isLinkedInCheckByType = [SequencesType.LINKEDIN_CONNECT, SequencesType.LINKEDIN_MESSAGE, SequencesType.LINKEDIN_INMAIL].includes(campaignEmail?.sequence_type);
  const isLinkedInCheckBySubject = ["LINKEDIN INVITE", "LINKEDIN MESSAGE", "LINKEDIN INMAIL"].includes(campaignEmail?.subject);
  const isLinkedIn = campaignEmail?.sequence_type ? isLinkedInCheckByType : isLinkedInCheckBySubject;
  const mailboxCooldownMs = isLinkedIn ? 0 : getMailboxCooldownMsForAccount(account, campaign);
  let mailboxCooldownToken = null;

  try {
    if (mailboxCooldownMs > 0) {
      mailboxCooldownToken = createMailboxCooldownToken();
      const cooldownSlot = await acquireMailboxCooldownSlot({
        accountId: account?._id,
        token: mailboxCooldownToken,
        lockTtlMs: getMailboxCooldownLockTtlMs(mailboxCooldownMs),
      });

      if (!cooldownSlot?.acquired) {
        await LeadsCampaign.findByIdAndUpdate(campaignEmail.lead_id, {
          isRead: false,
          nextEmailDate: new Date(Date.now() + (cooldownSlot?.ttlMs || mailboxCooldownMs)),
        });
        logger.info("[Campaign V1] Mailbox cooldown deferred send", {
          campaignId: campaignEmail?.campaign_id,
          leadId: campaignEmail?.lead_id,
          accountId: account?._id,
          fromEmail: campaignEmail?.fromEmail,
          accountWaitTimeMinutes: account?.campaign?.waitTime ?? null,
          campaignEmailDelay: campaign?.options?.emailDelay ?? null,
          campaignRandomDelay: campaign?.options?.randomDelay ?? null,
          retryAfterMs: cooldownSlot?.ttlMs || mailboxCooldownMs,
        });
        return {
          success: false,
          deferred: true,
          reasonCode: "mailbox_cooldown_active",
          retryAfterMs: cooldownSlot?.ttlMs || mailboxCooldownMs,
        };
      }
    }

    const message = isLinkedIn
      ? await sendCampaignLinkedin({ leadData: campaignEmail, linkedinAccount: account })
      : await sendCampaignEmail({
        emailData: campaignEmail,
        emailEngineAccountId: account.emailEngineAccountId,
        messageText: "",
        previousMessage: previousMessage.message_id,
      });
    if (message?.messageId) {
      if (mailboxCooldownToken) {
        await finalizeMailboxCooldownSlot({
          accountId: account?._id,
          token: mailboxCooldownToken,
          cooldownMs: mailboxCooldownMs,
        });
        mailboxCooldownToken = null;
      }
      await leadsService.getLead(campaignEmail.lead_id);

      // Check if this is a native provider send (not Email Engine)
      const isNativeProvider = message?.route &&
                              message.route !== 'email_engine' &&
                              message.route !== 'email_engine_fallback';

      // For native providers: Create CampaignEmail directly (no webhook dependency)
      // For Email Engine: Create QueueCampaign and wait for webhook
      if (isNativeProvider && !isLinkedIn) {
        // Check for existing CampaignEmail to prevent duplicates
        const existingCampaignEmail = await CampaignEmail.findOne({
          message_id: message.messageId
        });

        if (!existingCampaignEmail) {
          // Create CampaignEmail directly
          const createdCampaignEmail = await CampaignEmail.create({
            unique_id: campaignEmail?.unique_id,
            subject: campaignEmail?.subject,
            body: campaignEmail?.body,
            from: campaignEmail?.from,
            fromType: "Account",
            campaign_id: campaignEmail?.campaign_id,
            lead_id: campaignEmail?.lead_id,
            sequence_id: campaignEmail?.sequence_id,
            label: campaignEmail?.label,
            sequence_step: campaignEmail?.sequence_step,
            variant_id: campaignEmail?.variant_id,
            message_id: message.messageId,
          });

          await syncLeadStateFromCampaignHistory({
            campaignId: createdCampaignEmail.campaign_id,
            leadId: createdCampaignEmail.lead_id,
            fallbackSequenceStep: createdCampaignEmail.sequence_step,
            fallbackSentAt: createdCampaignEmail.sent_on || createdCampaignEmail.createdAt || new Date(),
          });

          // Create activity
          await createActivity({
            campaign_id: createdCampaignEmail.campaign_id,
            sequence_id: createdCampaignEmail.sequence_id,
            lead_id: createdCampaignEmail.lead_id,
            type: CampaignActivityType.Sent,
            account_id: createdCampaignEmail.from,
            sequence_step: createdCampaignEmail.sequence_step,
            campaign_email_id: createdCampaignEmail._id,
            variant_id: createdCampaignEmail?.variant_id,
          });

          logger.info(`[Native Provider] CampaignEmail created directly for messageId: ${message.messageId}, route: ${message.route}`);
        }
      } else {
        // Email Engine flow: Create QueueCampaign, webhook will create CampaignEmail
        await QueueCampaign.create({ ...campaignEmail, message_id: message.messageId });
      }

      await Campaign.findByIdAndUpdate(
        { _id: campaignEmail?.campaign_id },
        { $set: { lastEmailSent: new Date() } }
      );

      // Deduct email credit AFTER successful send (only for non-LinkedIn sequences)
      if (!isLinkedIn && workspaceId) {
        const creditResult = await billingService.atomicDeductEmailCredit(workspaceId, 1);
        if (creditResult) {
          // Only log analytics if credit deduction succeeded
          addOrUpdateEmailAnalytics(userId, 1, "Campaign");
        }
      }

      return { success: true, messageId: message.messageId, isLinkedIn };
    } else {
      if (mailboxCooldownToken) {
        await releaseMailboxCooldownSlot({
          accountId: account?._id,
          token: mailboxCooldownToken,
        });
        mailboxCooldownToken = null;
      }
      await markLeadAsUnread(campaignEmail.lead_id);

      // Extract error details from the returned error/response
      const responseData = message?.response?.data;
      const errorDetailRaw =
        responseData?.error
        ?? responseData?.message
        ?? (responseData && typeof responseData === 'object' && Object.keys(responseData).length > 0
            ? JSON.stringify(responseData)
            : null)
        ?? message?.body?.detail
        ?? (message instanceof Error ? message.message : null)
        ?? message?.message;

      const errorDetail =
        errorDetailRaw && errorDetailRaw !== '{}' && errorDetailRaw !== 'undefined'
          ? String(errorDetailRaw)
          : "Unknown error";

      const fromEmail = campaignEmail?.fromEmail ?? "unknown sender";
      const leadIdentifier = campaignEmail?.to ?? (campaignEmail?.lead_id ? String(campaignEmail.lead_id) : "unknown lead");
      const statusCode = message?.response?.status ?? null;
      const statusInfo = statusCode ? ` [HTTP ${statusCode}]` : "";

      const logMessage = `Email sending issue detected — sent from: ${fromEmail} → lead: ${leadIdentifier} marked as unread.${statusInfo} 🔴 Error: ${errorDetail}`;

      await createCampaignLog({
        campaignId: campaignEmail?.campaign_id,
        logMessage,
      });

      await CampaignErrorLog.create({
        campaignId: campaignEmail?.campaign_id,
        leadId: campaignEmail?.lead_id,
        leadData: campaignEmail,
        sequenceType: campaignEmail?.sequence_type,
        to: campaignEmail?.to,
        fromEmail: campaignEmail?.fromEmail,
        errorType: "EmailEngineSubmitError",
        errorMessage: errorDetail,
        errorStack: message instanceof Error ? (message.stack ?? null) : null,
        statusCode: statusCode,
      });

      return { success: false, error: "No messageId returned" };
    }
  } catch (e) {
    if (mailboxCooldownToken) {
      await releaseMailboxCooldownSlot({
        accountId: account?._id,
        token: mailboxCooldownToken,
      });
      mailboxCooldownToken = null;
    }
    const errorDetail = e?.body?.detail || e?.message || "Unexpected error";
     await CampaignErrorLog.create({
      campaignId: campaignEmail?.campaign_id,
      leadId: campaignEmail?.lead_id,
      leadData: campaignEmail,
      sequenceType: campaignEmail?.sequence_type,
      to: campaignEmail?.to,
      fromEmail: campaignEmail?.fromEmail,
      errorType: e?.body?.type || e.name || "UnknownError",
      errorMessage: errorDetail,
      errorStack: e.stack || e,
      statusCode: e?.body?.status || e?.response?.status || null,
    });
    if (e.message && e.message.includes("Invitation not accepted yet")) {
      console.warn(`LinkedIn flow pending: Lead ${campaignEmail?.lead_id} invitation not accepted.`);

      // Mark lead as unread / pending
      await markLeadAsUnread(campaignEmail.lead_id);

      // Add log entry for campaign tracking
      await createCampaignLog({
        campaignId: campaignEmail?.campaign_id,
        logMessage: `Lead ${campaignEmail?.to ?? campaignEmail?.lead_id} has not accepted LinkedIn invitation yet. Flow paused.`,
      });

      // Don't throw again — just return gracefully
      return {
        error: "Invitation not accepted yet",
        fromEmail: campaignEmail?.fromEmail,
        lead_id: campaignEmail?.lead_id,
      };
    }else{
      rollbar.error("Error in processCampaignEmail:", e);
      console.error("Error in processCampaignEmail:", e);
  
      await markLeadAsUnread(campaignEmail.lead_id);

      const catchFromEmail = campaignEmail?.fromEmail ?? "unknown sender";
      const logMessage = `Could not deliver email — sent from: ${catchFromEmail} → lead: ${campaignEmail?.to ?? campaignEmail?.lead_id}. The lead has been marked as unread. 🔴 Error: ${errorDetail}`;
      await createCampaignLog({
        campaignId: campaignEmail?.campaign_id,
        logMessage,
      });
      return {
        error: e.response,
        fromEmail: campaignEmail?.fromEmail,
        lead_id: campaignEmail?.lead_id
      };
    }

  }
}

async function markLeadAsUnread(lead_id) {
  await LeadsCampaign.findByIdAndUpdate(lead_id, { isRead: false });
}

export async function checkCampaignsToSendEmail(campaigns) {
  for (const campaignkey in campaigns) {
    const campaignEmailToBeSent = campaigns[campaignkey];
    const emailAccountWithError = await compileCampaignEmails(
      campaignEmailToBeSent
    );
    return emailAccountWithError;
  }
}

async function getCampaignTimezone(campaginId) {
  const schedule = await CampaignSchedule.findOne({
    isDefault: true,
    campaign: campaginId,
  });
  const campaignTimezone = schedule?.timezone?.split(" ")[0] || "UTC";
  const startOfDayInCampaignTZ = moment
    .tz(campaignTimezone)
    .startOf("day")
    .utc()
    .format();
  return startOfDayInCampaignTZ;
}

export async function createActivity(data) {
  const activity = await CampaignActivity.create({ ...data });

  if (
    data?.type === CampaignActivityType.Sent &&
    data?.campaign_id &&
    data?.lead_id
  ) {
    let shouldSyncLeadState = true;
    if (data?.campaign_email_id) {
      const campaignEmail = await CampaignEmail.findById(data.campaign_email_id)
        .select({ email_bounced: 1, is_skipped: 1 })
        .lean();
      shouldSyncLeadState = !campaignEmail?.email_bounced && !campaignEmail?.is_skipped;
    }

    if (shouldSyncLeadState) {
      await syncLeadStateFromCampaignHistory({
        campaignId: data.campaign_id,
        leadId: data.lead_id,
        fallbackSequenceStep: data.sequence_step,
        fallbackSentAt: activity?.createdAt || new Date(),
      });
    }
  }

  return activity;
}

export async function getCampaignStepsAnalytics(
  campaign_id,
  startDate,
  endDate,
  campaignTimeZone
) {
  try {
    const interestedLabelId =
      (await resolveInterestedLabelIdForWorkspace(
      undefined
      )) || new mongoose.Types.ObjectId();
    
    let query = {
      campaign_id: new mongoose.Types.ObjectId(campaign_id),
    };
    if (startDate && endDate) {
      query.createdAt = { $gte: new Date(startDate), $lte: new Date(endDate) };
    }
    const stepsAnalyticsPipeline = [
      { $match: query },
      {
        $project: {
          email_opened: 1,
          email_clicked: 1,
          email_replied: 1,
          replies: 1,
          lead_id: 1,
          sequence_step: 1,
          createdAt: {
            $dateToString: {
              format: "%m/%d/%Y",
              date: "$createdAt",
              timezone: campaignTimeZone,
            },
          },
          label: 1,
        },
      },
      {
        $group: {
          _id: { sequence_step: "$sequence_step", createdAt: "$createdAt" },
          sent: { $sum: 1 },
          opened: { $sum: { $cond: ["$email_opened", 1, 0] } },
          link_clicked: { $sum: { $cond: ["$email_clicked", 1, 0] } },
          replied: { $sum: { $cond: ["$email_replied", 1, 0] } },
          opportunities: {
            $addToSet: {
              $cond: {
                if: {
                  $and: [
                    { $gt: [{ $size: "$replies" }, 0] },
                    { $eq: ["$label", interestedLabelId] },
                  ],
                },
                then: "$lead_id",
                else: null,
              },
            },
          },
        },
      },
      {
        $group: {
          _id: "$_id.sequence_step",
          sent: { $sum: "$sent" },
          dates: {
            $push: {
              created_at: "$_id.createdAt",
              sent: "$sent",
              opened: "$opened",
              link_clicked: "$link_clicked",
              replied: "$replied",
              opportunities: {
                $size: {
                  $filter: {
                    input: "$opportunities",
                    as: "d",
                    cond: { $ne: ["$$d", null] },
                  },
                },
              },
              opened_percentage: {
                $cond: [
                  { $eq: ["$sent", 0] },
                  0,
                  { $multiply: [{ $divide: ["$opened", "$sent"] }, 100] },
                ],
              },
              replied_percentage: {
                $cond: [
                  { $eq: ["$sent", 0] },
                  0,
                  { $multiply: [{ $divide: ["$replied", "$sent"] }, 100] },
                ],
              },
            },
          },
        },
      },
      {
        $project: {
          _id: 1,
          dates: 1,
          sent: 1,
          opened: 1,
          link_clicked: 1,
          replied: 1,
          opened_percentage: 1,
          replied_percentage: 1,
        },
      },
      {
        $sort: { _id: 1 },
      },
    ];

    const variantsDataPipeline = [
      { $match: query },
      {
        $lookup: {
          from: "sequence_variants",
          localField: "variant_id",
          foreignField: "_id",
          as: "variant_details",
        },
      },
      {
        $unwind: {
          path: "$variant_details",
          preserveNullAndEmptyArrays: true,
        },
      },
      {
        $group: {
          _id: { sequence_step: "$sequence_step", variant_id: "$variant_id" },
          sent: { $sum: 1 },
          opened: { $sum: { $cond: ["$email_opened", 1, 0] } },
          link_clicked: { $sum: { $cond: ["$email_clicked", 1, 0] } },
          replied: { $sum: { $cond: ["$email_replied", 1, 0] } },
          opportunities: {
            $addToSet: {
              $cond: {
                if: {
                  $and: [
                    { $gt: [{ $size: "$replies" }, 0] },
                    { $eq: ["$label", interestedLabelId] },
                  ],
                },
                then: "$lead_id",
                else: null,
              },
            },
          },
          variant_name: { $first: "$variant_details.name" },
          variant_isActive: { $first: "$variant_details.isActive" },
        },
      },
      {
        $group: {
          _id: "$_id.sequence_step",
          variants: {
            $push: {
              id: "$_id.variant_id",
              name: "$variant_name",
              isActive: "$variant_isActive",
              sent: "$sent",
              opened: "$opened",
              link_clicked: "$link_clicked",
              replied: "$replied",
              opportunities: {
                $size: {
                  $filter: {
                    input: "$opportunities",
                    as: "d",
                    cond: { $ne: ["$$d", null] },
                  },
                },
              },
              opened_percentage: {
                $cond: [
                  { $eq: ["$sent", 0] },
                  0,
                  { $multiply: [{ $divide: ["$opened", "$sent"] }, 100] },
                ],
              },
              replied_percentage: {
                $cond: [
                  { $eq: ["$sent", 0] },
                  0,
                  { $multiply: [{ $divide: ["$replied", "$sent"] }, 100] },
                ],
              },
            },
          },
        },
      },
    ];


    const [stepsAnalytics, variantsData] = await Promise.all([
      CampaignEmail.aggregate(stepsAnalyticsPipeline),
      CampaignEmail.aggregate(variantsDataPipeline),
    ]);

    stepsAnalytics.forEach((step) => {
      const variantData = variantsData.find((v) => v?._id === step?._id);
      if (variantData) {
        step.variants = variantData.variants.sort((a, b) => {
          if (!a?.name && b?.name) return 1;
          if (a?.name && !b?.name) return -1;
          if (a?.name < b?.name) return -1;
          if (a?.name > b?.name) return 1;
          return 0;
        });
      } else {
        step.variants = [];
      }
    });

    return stepsAnalytics;
  } catch (e) {
    // logger.log(e);
  }
}

export async function fetchAnalyticsByAccount(workspaceId) {
  try {
    let query = { workspaceId: workspaceId };
    const accounts = await Account.find(query).select("_id");
    const accountAnalytics = await Account.aggregate([
      {
        $match: {
          _id: { $in: accounts.map((account) => account._id) },
        },
      },
      {
        $project: {
          email: 1,
        },
      },
      {
        $lookup: {
          from: "campaign_emails",
          localField: "_id",
          foreignField: "from",
          as: "campaign_emails",
        },
      },
      {
        $unwind: {
          path: "$campaign_emails",
          preserveNullAndEmptyArrays: true,
        },
      },
      {
        $addFields: {
          "campaign_emails.replies": {
            $cond: {
              if: "$campaign_emails.replies",
              then: "$campaign_emails.replies",
              else: [],
            },
          },
          score: {
            $cond: {
              if: { $gt: ["$sent", 0] },
              then: {
                $multiply: [{ $divide: ["$replied", "$sent"] }, 100],
              },
              else: 0,
            },
          },
        },
      },
      {
        $group: {
          _id: "$_id",
          email: { $last: "$email" },
          sent: {
            $sum: {
              $cond: ["$campaign_emails.message_id", 1, 0],
            },
          },
          opened: {
            $sum: {
              $cond: ["$campaign_emails.email_opened", 1, 0],
            },
          },
          link_clicked: {
            $sum: {
              $cond: ["$campaign_emails.email_clicked", 1, 0],
            },
          },
          replied: {
            $sum: {
              $cond: ["$campaign_emails.email_replied", 1, 0],
            },
          },
        },
      },
      {
        $addFields: {
          score: {
            $cond: {
              if: { $gt: ["$sent", 0] },
              then: {
                $round: [
                  {
                    $multiply: [{ $divide: ["$replied", "$sent"] }, 100],
                  },
                  2,
                ],
              },
              else: 0,
            },
          },
        },
      },
      {
        $sort: { createdAt: -1 },
      },
    ]);
    return accountAnalytics;
  } catch (e) {
    // logger.log(e);
  }
}

export async function fetchAnalyticsByCampaign(filter, workspaceId) {
  try {
    let query;
    if (filter) query = { status: filter };
    else query = { status: { $ne: CampaignStatus.Draft } };
    query.workspaceId = workspaceId;
    const campaigns = await Campaign.find(query).select("_id");

    const engagedLabelNames = [
      'Interested',
      'Not interested',
      'Meeting booked',
      'Meeting completed',
      'Unsubscribed',
    ];

    const opportunitiesNames = [
      'Interested',
    ];

    const engagedLabels = await CampaignEmailLabel.find({ name: { $in: engagedLabelNames } }).select('_id').lean();
    const engagedLabelIds = engagedLabels.map(label => label._id);
    const opportunitiesLabels = await CampaignEmailLabel.find({ name: { $in: opportunitiesNames } }).select('_id').lean();
    const opportunitiesLabelIds = opportunitiesLabels.map(label => label._id);

    const campaignAnalytics = await Campaign.aggregate([
      {
        $match: {
          _id: { $in: campaigns.map((campaign) => campaign._id) },
        },
      },
      {
        $lookup: {
          from: "campaign_emails",
          localField: "_id",
          foreignField: "campaign_id",
          as: "campaign_emails",
        },
      },
      {
        $unwind: {
          path: "$campaign_emails",
          preserveNullAndEmptyArrays: true,
        },
      },
      {
        $addFields: {
          "campaign_emails.replies": {
            $ifNull: ["$campaign_emails.replies", []],
          },
        },
      },
      {
        $group: {
          _id: "$_id",
          createdAt: { $last: "$createdAt" },
          campaign_name: { $last: "$name" },
          campaign_status: { $last: "$status" },
          sent: {
            $sum: { $cond: ["$campaign_emails.message_id", 1, 0] },
          },
          opened: {
            $sum: { $cond: ["$campaign_emails.email_opened", 1, 0] },
          },
          link_clicked: {
            $sum: { $cond: ["$campaign_emails.email_clicked", 1, 0] },
          },
          replied: {
            $sum: { $cond: ["$campaign_emails.email_replied", 1, 0] },
          },
          opportunities: {
            $addToSet: {
              $cond: [
                {
                  $and: [
                    { $gt: [{ $size: "$campaign_emails.replies" }, 0] },
                    { $in: ["$campaign_emails.label", opportunitiesLabelIds] },
                  ],
                },
                "$campaign_emails.lead_id",
                null,
              ],
            },
          },
          engaged: {
            $sum: {
              $cond: [
                {
                  $and: [
                    { $eq: ["$campaign_emails.email_replied", true] },
                    { $in: ["$campaign_emails.label", engagedLabelIds] },
                  ],
                },
                1,
                0,
              ],
            },
          },
        },
      },
      {
        $addFields: {
          opportunities: {
            $size: {
              $filter: {
                input: "$opportunities",
                as: "d",
                cond: { $ne: ["$$d", null] },
              },
            },
          },
        },
      },
      {
        $lookup: {
          from: "campaign_activity",
          localField: "_id",
          foreignField: "campaign_id",
          as: "campaign_activities",
        },
      },
      {
        $addFields: {
          linkedinInviteSent: {
            $size: {
              $filter: {
                input: "$campaign_activities",
                as: "activity",
                cond: { $eq: ["$$activity.type", "Linkedin Invite Sent"] },
              },
            },
          },
          linkedinMessageSent: {
            $size: {
              $filter: {
                input: "$campaign_activities",
                as: "activity",
                cond: { $eq: ["$$activity.type", "Linkedin Message Sent"] },
              },
            },
          },
          linkedinInMailSent: {
            $size: {
              $filter: {
                input: "$campaign_activities",
                as: "activity",
                cond: { $eq: ["$$activity.type", "Linkedin InMail Sent"] },
              },
            },
          },
        },
      },
      {
        $project: {
          campaign_activities: 0,
        },
      },
      {
        $sort: { createdAt: -1 },
      },
    ]);

    return campaignAnalytics;
  } catch (e) {
    // logger.log(e);
  }
}

export async function getCampaignActivity(
  campaign_id,
  { filters, limit, offset, search, type, startDate, endDate }
) {
  try {
    offset = parseInt(offset);
    let query = {
      campaign_id: new mongoose.Types.ObjectId(campaign_id),
    };
    if (startDate && endDate) {
      query.createdAt = { $gte: startDate, $lte: endDate };
    }
    limit = parseInt(limit);

    let searchParam = {};
    if (search && search !== "") {
      searchParam = {
        email: {
          $regex: new RegExp(search?.replace(/[^a-zA-Z0-9]/g, "\\$&"), "i"),
        },
      };
    }

    let typeParam = {};
    if (type !== null && type) {
      typeParam = { type: type };
    }

    let activityPipeline = [
      { $match: query },
      {
        $lookup: {
          from: "accounts",
          let: { toId: "$account_id" },
          pipeline: [
            {
              $match: {
                $expr: { $eq: ["$_id", "$$toId"] },
              },
            },
            {
              $project: {
                email: 1,
              },
            },
          ],
          as: "toAccount",
        },
      },
      {
        $lookup: {
          from: "leads_campaign",
          let: { toId: "$lead_id" },
          pipeline: [
            {
              $match: {
                $expr: { $eq: ["$_id", "$$toId"] },
              },
            },
            {
              $project: {
                email: 1,
                firstName: 1,
                lastName: 1,
                status: 1,
              },
            },
          ],
          as: "leads",
        },
      },
      {
        $unwind: { path: "$leads", preserveNullAndEmptyArrays: true },
      },
      {
        $unwind: { path: "$toAccount", preserveNullAndEmptyArrays: true },
      },
      {
        $sort: { createdAt: -1 },
      },
      {
        $addFields: {
          email: "$leads.email",
        },
      },
      {
        $match: {
          $and: [
            searchParam,
            typeParam,
          ],
        },
      },
    ];

    let countPipeline = [...activityPipeline];
    countPipeline.push({ $count: "total" });

    // Add $skip and $limit stages for pagination
    if (offset) {
      activityPipeline.push({ $skip: offset });
    }
    if (limit) {
      activityPipeline.push({ $limit: limit });
    }

    let activity = await CampaignActivity.aggregate(activityPipeline);

    let totalCount = await CampaignActivity.aggregate(countPipeline);

    totalCount = totalCount.length > 0 ? totalCount[0].total : 0;

    return {
      activity,
      total: totalCount,
      offset: activity.length,
      limit,
    };
  } catch (e) {
    // Handle error
  }
}

export async function getCamapaignSendCount(emails, timezone) {
  return CampaignEmail.aggregate([
    {
      $match: {
        from: { $in: emails },
        createdAt: {
          $gte: moment.tz(timezone).startOf("day").toDate(),
        },
      },
    },
    {
      $group: {
        _id: "$from",
        campaignSend: {
          $sum: {
            $cond: ["$message_id", 1, 0],
          },
        },
      },
    },
  ]);
}

export async function getLeadLastSequence(leadId, campaignId) {
  return CampaignEmail.findOne(
    {
      lead_id: leadId,
      campaign_id: campaignId,
    },
    {
      sequence_step: 1,
    }
  ).sort({ sequence_step: -1 });
}

export async function createLabel(data, user, workspace) {
  const { name } = data;
  const trimmedName = name.trim();

  const existingLabel = await CampaignEmailLabel.findOne({
    workspaceId: workspace._id,
    name: trimmedName,
  }).collation({ locale: "en", strength: 2 });

  if (existingLabel) {
    throw new Error("Label with this name already exists in this workspace");
  }

  return CampaignEmailLabel.create({
    ...data,
    name: trimmedName,
    createdBy: user,
    workspaceId: workspace,
  });
}

export async function deleteLabel(labelId, workspace) {
  const label = await CampaignEmailLabel.findOneAndDelete({
    _id: labelId,
    workspaceId: workspace._id,
  });

  if (!label) {
    throw new Error("Label not found");
  }

  return label;
}

/**
 * Get emails associated with a label — returns count and a sample list for preview.
 */
export async function getEmailsByLabelId(labelId, workspace) {
  const mongoose = (await import('mongoose')).default;
  const labelObjectId = new mongoose.Types.ObjectId(labelId);

  // Get campaigns in this workspace
  const campaigns = await Campaign.find({ workspaceId: workspace._id }).select('_id').lean();
  const campaignIds = campaigns.map(c => c._id);

  const query = {
    label: labelObjectId,
    campaign_id: { $in: campaignIds },
    isDeleted: { $ne: true },
  };

  const [count, emails] = await Promise.all([
    CampaignEmail.countDocuments(query),
    CampaignEmail.find(query)
      .select('subject lead_id campaign_id createdAt')
      .populate('lead_id', 'email firstName lastName')
      .sort({ createdAt: -1 })
      .limit(10)
      .lean(),
  ]);

  return {
    count,
    emails: emails.map(e => ({
      _id: e._id,
      subject: e.subject || '(no subject)',
      leadEmail: e.lead_id?.email || '',
      leadName: `${e.lead_id?.firstName || ''} ${e.lead_id?.lastName || ''}`.trim(),
      createdAt: e.createdAt,
    })),
  };
}

/**
 * Delete a label and reassign all associated emails + leads to a new label.
 */
export async function deleteLabelWithReassign(labelId, newLabelId, workspace, userId, userEmail) {
  const mongoose = (await import('mongoose')).default;

  // Validate both labels exist
  const [oldLabel, newLabel] = await Promise.all([
    CampaignEmailLabel.findOne({ _id: labelId, workspaceId: workspace._id }).lean(),
    CampaignEmailLabel.findById(newLabelId).lean(),
  ]);

  if (!oldLabel) throw new Error("Label to delete not found");
  if (!newLabel) throw new Error("Target label not found");
  if (labelId === newLabelId) throw new Error("Cannot reassign to the same label");

  const labelObjectId = new mongoose.Types.ObjectId(labelId);
  const newLabelObjectId = new mongoose.Types.ObjectId(newLabelId);

  // Get campaigns in this workspace
  const campaigns = await Campaign.find({ workspaceId: workspace._id }).select('_id').lean();
  const campaignIds = campaigns.map(c => c._id);

  // Reassign all campaign emails with this label
  const emailResult = await CampaignEmail.updateMany(
    { label: labelObjectId, campaign_id: { $in: campaignIds } },
    { $set: { label: newLabelObjectId } }
  );

  // Reassign leads that have this label
  await LeadsCampaign.updateMany(
    { label: labelObjectId, campaign: { $in: campaignIds } },
    { $set: { label: newLabelObjectId } }
  );

  // Delete the old label
  await CampaignEmailLabel.findOneAndDelete({ _id: labelId, workspaceId: workspace._id });

  return { reassignedCount: emailResult.modifiedCount || 0 };
}

export async function getLables(workSpace) {
  return CampaignEmailLabel.find({
    $or: [{ createdBy: { $exists: false } }, { workspaceId: workSpace }],
  });
}

export async function UpdateMontlyEmailCount(user, workspace) {
  try {
    // Get current usage first
    const currentUsage = await billingService.findUserPlanUsage(workspace);
    
    if (currentUsage.monthlyEmails <= 0) {
      throw new Error("Monthly email limit already exhausted");
    }

    // Use existing updateUserUsage function which works correctly
    const result = await billingService.updateUserUsage(workspace, {
      monthlyEmails: currentUsage.monthlyEmails - 1,
    });

    // Verify the update worked and didn't go negative
    if (result && result.planUsage && result.planUsage.monthlyEmails < 0) {
      // If somehow it went negative, fix it immediately
      await billingService.updateUserUsage(workspace, {
        monthlyEmails: 0,
      });
      throw new Error("Monthly email limit already exhausted");
    }

    // Only add analytics if successful
    addOrUpdateEmailAnalytics(user, 1, "Campaign");
    
    return result;
  } catch (error) {
    console.error("Error updating monthly email count:", error);
    rollbar.error("Error updating monthly email count:", error);
    throw error;
  }
}

export async function updateCampaignEmail(id, label, userId = null, userEmail = null) {
  try {
    const campaign = await CampaignEmail.findByIdAndUpdate(
      id,
      { label },
      { 
        new: true, 
        lean: true,
      }
    );

    if (!campaign) {
      return { success: false, error: "Campaign email not found. Unable to update status." };
    }

    const [hubspotIntegration, labelId, leadUpdateResult] = await Promise.all([
      Integrations.findOne({ userEmail, type: 'hubspot' }).lean(),
      CampaignEmailLabel.findById(label, 'name type').lean(),
      LeadsCampaign.findByIdAndUpdate(campaign.lead_id, { label }, { lean: true })
    ]);

    if (!labelId) {
      return { success: false, error: "Label not found. Unable to update status." };
    }

    if (!leadUpdateResult) {
      return { success: false, error: "Lead not found. Unable to update status." };
    }

    if (hubspotIntegration) {
      try {
        const HubspotSettingsData = await HubspotSettings.findOne(
          { userId }, 
          'dealTriggerPoint dealStageWithPipeline mappings'
        ).lean();
        
        if (HubspotSettingsData?.dealTriggerPoint === label) {
          const [pipelineLabel, stageLabel] = HubspotSettingsData.dealStageWithPipeline.split('|');
          await autoDealCreateAtHubspot(id, pipelineLabel, stageLabel, userEmail, HubspotSettingsData.mappings, label);
        } else if (campaign.hubspotObjectId) {
          await updateContactLabelAtHubspotSide(userEmail, campaign.hubspotObjectId, label);
        }
      } catch (hubspotError) {
        console.error("HubSpot sync error:", hubspotError.message);
      }
    }
    
    try {
      await handleWebhook(labelId, campaign);
    } catch (err) {
      console.error("Webhook error:", err.message);
      return {
        success: false, 
        error: `Status updated but webhook notification failed: ${err.message}` 
      };
    }
    
    return { success: true };
  } catch (error) {
    console.error("Error updating campaign email:", error);
    return { success: false, error: `Failed to update status: ${error.message}` };
  }
}

const fetchLinkedInIdentifier = (linkedInUrl) => {
  // if url has a / at last then remove it otherwise it will not work
  if (linkedInUrl.endsWith("/")) {
    linkedInUrl = linkedInUrl.slice(0, -1);
  }
  const linkedInIdentifier = linkedInUrl.split("/").pop();
  return linkedInIdentifier;
}

export const getLinkedinUserProviderId = async (linkedInUrl, linkedInAccountId) => {
  try {
    const linkedInIdentifier = fetchLinkedInIdentifier(linkedInUrl);
    if (!linkedInIdentifier) {
      throw new Error("Invalid LinkedIn URL");
    }

    const linkedinUserInCache = await LinkedinUserCache.findOne({ publicIdentifier: linkedInIdentifier });
    if (linkedinUserInCache) {
      // In this case, we only have the providerId from the cache.
      // You could decide to call getUserProfile if needed, or simply return null for userProfile.
      return { providerId: linkedinUserInCache.providerId, userProfile: null };
    }

    const linkedInUser = await linkedinService.getUserProfile({
      accountId: linkedInAccountId,
      identifier: linkedInIdentifier,
    });

    if (!linkedInUser || linkedInUser.detail) {
      throw new Error("LinkedIn user not found");
    }


    await LinkedinUserCache.updateOne(
      { publicIdentifier: linkedInUser?.public_identifier },
      {
        $set: {
          providerId: linkedInUser?.provider_id,
          firstName: linkedInUser?.first_name,
          lastName: linkedInUser?.last_name,
        },
      },
      { upsert: true } // 👈 inserts if not found
    );

    return { providerId: linkedInUser.provider_id, userProfile: linkedInUser };
  } catch (error) {
    throw new Error(error.message || "An unexpected error occurred");
  }
};


const handleSearchLinkedInUser = async (linkedInIdentifier, linkedInAccountId) => {
  const options = {
    method: "GET",
    headers: {
      accept: "application/json",
      "X-API-KEY": process.env.UNIPILE_ACCESS_TOKEN,
    },
  };

  const response = await fetch(
    `${process.env.UNIPILE_DSN}/api/v1/users/${linkedInIdentifier}?account_id=${linkedInAccountId}`,
    options
  );
  const data = await response.json();
  return data;
};

const checkIfChatAlreadyExists = async (
  linkedInSearchedUserData,
  linkedInAccountId
) => {
  const options = {
    method: "GET",
    headers: {
      accept: "application/json",
      "X-API-KEY": process.env.UNIPILE_ACCESS_TOKEN,
    },
  };

  const response = await fetch(
    `${process.env.UNIPILE_DSN}/api/v1/chat_attendees/${linkedInSearchedUserData?.provider_id}/chats?account_id=${linkedInAccountId}`,
    options
  );
  const data = await response.json();
  return data
};

const removeHtmlTags = (message) => {
  return message.replace(/<([^>]+)>\s*<\/\1>/g, "").replace(/<\/?[^>]+(>|$)/g, "");
}

const sendLinkedInMessageInChat = async (
  chatId,
  linkedInAccountId,
  message
) => {
  message = removeHtmlTags(message);
  const form = new FormData();
  form.append("text", message);

  const options = {
    method: "POST",
    headers: {
      accept: "application/json",
      "X-API-KEY": process.env.UNIPILE_ACCESS_TOKEN,
    },
  };

  options.body = form;

  const response = await fetch(
    `${process.env.UNIPILE_DSN}/api/v1/chats/${chatId}/messages`,
    options
  );
  const data = await response.json();
  return data
};

const startNewLinkedInChat = async (
  linkedInSearchedUserData,
  linkedInAccountId,
  message
) => {
  const form = new FormData();
  message = removeHtmlTags(message);
  form.append("attendees_ids", [linkedInSearchedUserData?.provider_id]);
  form.append("account_id", linkedInAccountId);
  form.append("text", message);

  const options = {
    method: "POST",
    headers: {
      accept: "application/json",
      "X-API-KEY": process.env.UNIPILE_ACCESS_TOKEN,
    },
  };

  options.body = form;

  const response = await fetch(
    `${process.env.UNIPILE_DSN}/api/v1/chats`,
    options
  );
  const data = await response.json();
  return data;
};
const handleSendInvitationLinkedIn = async (
  linkedInSearchedUserData,
  linkedInAccountId,
  message
) => {
  if (!linkedInSearchedUserData) {
    return;
  }

  const options = {
    method: "POST",
    headers: {
      accept: "application/json",
      "content-type": "application/json",
      "X-API-KEY": process.env.UNIPILE_ACCESS_TOKEN,
    },
    body: JSON.stringify({
      provider_id: linkedInSearchedUserData.provider_id,
      message: message.slice(3, -4),
      account_id: linkedInAccountId,
    }),
  };
  const response = await fetch(
    `${process.env.UNIPILE_DSN}/api/v1/users/invite`,
    options
  );
  const data = await response.json();
  return data;
};

export async function processCampaignMail(
  campaign,
  prioritizeLeads = true,
  errorAccount = []
) {
  const campaignEmailToBeSent = [];
  const campaignLinkedInToBeSent = []; // unused in this function, but kept for future use

  const scheduleFilter = {
    isDefault: true,
    campaign: campaign?._id,
  };
  const sequenceFilter = {
    campaign: campaign?._id,
  };

  const [scheduleList, sequencesList] = await Promise.all([
    CampaignSchedule.findOne(scheduleFilter),
    CampaignSequence.find(sequenceFilter).sort({ step: 1 }),
  ]);

  const campaignTimezone = scheduleList?.timezone?.split(" ")[0] || "UTC";
  const startOfDayInCampaignTZ = moment
    .tz(campaignTimezone)
    .startOf("day")
    .utc()
    .format();

  const [alreadySentToday, alreadyInQueue] = await Promise.all([
    CampaignEmail.countDocuments({ 
      campaign_id: campaign?._id, 
      createdAt: { $gte: new Date(startOfDayInCampaignTZ) },
      $or: [
        { sequence_type: { $nin: [SequencesType.LINKEDIN_CONNECT,SequencesType.LINKEDIN_MESSAGE,SequencesType.LINKEDIN_INMAIL] } },
        { subject: { $nin: ["LINKEDIN INVITE", "LINKEDIN MESSAGE", "LINKEDIN INMAIL"] } }
      ] 
    }),
    QueueCampaign.countDocuments({ 
      campaign_id: campaign?._id, 
      createdAt: { $gte: new Date(startOfDayInCampaignTZ) },
      $or: [
        { sequence_type: { $nin: [SequencesType.LINKEDIN_CONNECT,SequencesType.LINKEDIN_MESSAGE,SequencesType.LINKEDIN_INMAIL] } },
        { subject: { $nin: ["LINKEDIN INVITE", "LINKEDIN MESSAGE", "LINKEDIN INMAIL"] } }
      ] 
    }),
  ]);

  const totalAlreadySentCount = (alreadySentToday ?? 0) + (alreadyInQueue ?? 0);
  // if (totalAlreadySentCount >= parseInt(campaign?.options?.dailyMaxLimit))
  //   return;

  const { stopOnAutoReply, stopOnReply } = campaign?.options;
  const stopOnAutoReplyLinkedin = campaign?.options?.stopOnMultichannelReply;
  const workspace = await WorkSpace.findOne({ _id: campaign?.workspaceId });
  
  // ✅ CHANGE 1: Only check email credits if campaign has email sequences
  const campaignSequenceSteps = await getSequenceStepsByCampaign(campaign?._id);
  const hasEmailSequences = !hasAllLinkedinSequenceSteps({ sequences: campaignSequenceSteps });
  const hasLinkedinSequences = hasLinkedinSubject({ sequences: campaignSequenceSteps });
  
  if (hasEmailSequences) {
    const { monthlyEmails } = await billingService.findUserPlanUsage(workspace);
    if (monthlyEmails < 1) {
      await updateCampaign(
        campaign?._id,
        {
          status: CampaignStatus.Error,
          errorMsg: "Monthly sending limit exhausted",
        }
      );
      return;
    }
  }

  let campaignAccounts = (campaign?.options?.emailAccounts || []).filter(isValidEmail);
  let campaignLinkedinAccounts = campaign?.options?.linkedinAccounts;
  campaignLinkedinAccounts = campaignLinkedinAccounts?.map((account) => account.split(" ")[0]);
  const leadsList = await getLeadsList(campaign, prioritizeLeads);

  if (errorAccount.length > 0) {
    campaignAccounts = campaignAccounts.filter(
      (email) => !errorAccount.includes(email)
    );
  }

  const emailAccountsMissing = hasEmailSequences && campaignAccounts.length === 0;
  const linkedinAccountsMissing = hasLinkedinSequences && (!campaignLinkedinAccounts || campaignLinkedinAccounts.length === 0);

  if (emailAccountsMissing || linkedinAccountsMissing) {
    let noAccountErrorMsg;
    if (emailAccountsMissing && linkedinAccountsMissing) {
      noAccountErrorMsg = "Please connect an email account and a LinkedIn account to run this campaign";
    } else if (emailAccountsMissing) {
      noAccountErrorMsg = "Please connect an email account to run this campaign";
    } else {
      noAccountErrorMsg = "Please connect a LinkedIn account to run this campaign";
    }
    await updateCampaign(
      campaign._id,
      {
        status: CampaignStatus.Error,
        errorMsg: noAccountErrorMsg,
      },
    );
    return;
  }

  if (scheduleList?.from && scheduleList?.to && scheduleList?.timezone) {
    const timezone = scheduleList?.timezone.split(" ")[0];
    const day = moment.tz(timezone).format("ddd");
    const currentTime = moment(moment.tz(timezone).format("h:mm A"), "hh:mm A");
    const rangeStartTime = moment(scheduleList?.from, "hh:mm A");
    const rangeEndTime = moment(scheduleList?.to, "hh:mm A");
    const isWithinRange = currentTime.isBetween(rangeStartTime, rangeEndTime);
    if (!scheduleList[day.toLowerCase()]) return;
    if (!isWithinRange) return;

    // Get account details with error logging
    const accountsDetails = await getCampaignAccountsDetails(campaignAccounts, startOfDayInCampaignTZ);

    // Update error logs with campaign ID
    const exhaustedAccounts = accountsDetails.filter(acc => acc.accountExhausted);
    if (exhaustedAccounts.length > 0) {
      for (const exhaustedAcc of exhaustedAccounts) {
        await CampaignErrorLog.updateMany(
          {
            fromEmail: exhaustedAcc.email,
            campaignId: null,
            createdAt: { $gte: new Date(Date.now() - 60000) } // Last minute
          },
          {
            $set: {
              campaignId: campaign._id,
            }
          }
        );
      }

      // Separate log messages for Email Engine limit and mailbox-side limit
      const emailEngineLimitAccounts = exhaustedAccounts.filter(a => a.isEmailEngineLimitExhausted);
      const mailboxLimit = exhaustedAccounts.filter(a => !a.isEmailEngineLimitExhausted);

      if (emailEngineLimitAccounts.length > 0) {
        await createCampaignLog({
          campaignId: campaign._id,
          logMessage: `${emailEngineLimitAccounts.length} email account(s) have reached Email Engine daily sending limits: ${emailEngineLimitAccounts.map(a => a.email).join(', ')}`
        });
      }
      if (mailboxLimit.length > 0) {
        await createCampaignLog({
          campaignId: campaign._id,
          logMessage: `${mailboxLimit.length} email account(s) have reached mailbox daily sending limits: ${mailboxLimit.map(a => a.email).join(', ')}`
        });
      }
    }

    const linkedinAccountsDetails = await getCampaignLinkedinAccountsDetails(campaignLinkedinAccounts, startOfDayInCampaignTZ);

    const validAccounts = accountsDetails.filter(account => account?.status && !account?.accountExhausted);
    const validLinkedinAccounts = linkedinAccountsDetails.filter(account => account?.status);

    // Check valid accounts for email sequences
    if (hasEmailSequences && !validAccounts.length) {
      const pausedAccounts = accountsDetails.filter(account => account?.isPaused);
      const exhaustedAccounts = accountsDetails.filter(account => account?.accountExhausted);
      const emailEngineLimitAccounts = exhaustedAccounts.filter(a => a.isEmailEngineLimitExhausted);
      const mailboxLimit = exhaustedAccounts.filter(a => !a.isEmailEngineLimitExhausted);
      const hasPausedAccounts = pausedAccounts.length > 0;
      const hasExhaustedAccounts = exhaustedAccounts.length > 0;

      let errorMessage;
      let errorType;
      let statusCode;
      let campaignStatus;
    
      if (hasPausedAccounts && pausedAccounts.length === accountsDetails.length) {
        errorMessage = `All ${pausedAccounts.length} email account(s) are paused. Please unpause at least one account to resume campaign.`;
        errorType = "AllAccountsPaused";
        statusCode = 400;
        campaignStatus = CampaignStatus.Error;
      } else if (hasPausedAccounts) {
        errorMessage = `${pausedAccounts.length} account(s) are paused and ${accountsDetails.length - pausedAccounts.length} account(s) are unavailable. Please check your connected accounts.`;
        errorType = "MixedAccountErrors";
        statusCode = 400;
        campaignStatus = CampaignStatus.Error;
      } else if (hasExhaustedAccounts) {
        if (emailEngineLimitAccounts.length > 0 && mailboxLimit.length > 0) {
          errorMessage = `Daily limit reached for ${exhaustedAccounts.length} email accounts (${emailEngineLimitAccounts.length} via Email Engine; ${mailboxLimit.length} via mailbox limits — sending will automatically resume tomorrow). Need more today? [Add accounts] or [Increase limits]`;
          errorType = "MixedDailyLimitExhausted";
        } else if (emailEngineLimitAccounts.length > 0) {
          errorMessage = `Email Engine daily limit reached for ${emailEngineLimitAccounts.length} account(s). Sending will automatically resume tomorrow.`;
          errorType = "EmailEngineDailyLimitExhausted";
        } else {
          errorMessage = `Daily limit reached for ${mailboxLimit.length} email account(s). Sending resumes tomorrow. Need more today? [Add accounts] or [Increase limits]`;
          errorType = "DailyLimitExhausted";
        }
        statusCode = 429;
        campaignStatus = CampaignStatus.Exhausted;
      } else {
        errorMessage = `No valid email accounts available. Please check your connected accounts and try again.`;
        errorType = "NoValidEmailAccounts";
        statusCode = 400;
        campaignStatus = CampaignStatus.Error;
      }

      await CampaignErrorLog.create({
        campaignId: campaign._id,
        leadId: null,
        to: null,
        fromEmail: pausedAccounts.length > 0 ? pausedAccounts[0].email : null,
        errorType: errorType,
        errorMessage: errorMessage,
        statusCode: statusCode,
      });

      await updateCampaign(
        campaign._id,
        {
          status: campaignStatus,
          errorMsg: errorMessage,
        }
      );
      return;
    }

    // Check valid LinkedIn accounts
    if (!hasEmailSequences && !validLinkedinAccounts.length) {
      const exhaustedAccounts = linkedinAccountsDetails.filter(account => account?.accountExhausted);
      const hasExhaustedAccounts = exhaustedAccounts.length > 0;
      
      let errorMessage;
      if (hasExhaustedAccounts) {
        errorMessage = "Daily limit reached for all LinkedIn accounts. Sending resumes tomorrow. Need more today? [Add accounts] or [Increase limits]";
      } else {
        const accountMessages = linkedinAccountsDetails
          .filter(account => account?.message)
          .map(account => account.message)
          .join(', ');
        errorMessage = accountMessages || `No valid LinkedIn accounts available. Please check your connected accounts and try again.`;
      }

      await CampaignErrorLog.create({
        campaignId: campaign._id,
        leadId: null,
        to: null,
        fromEmail: null,
        errorType: hasExhaustedAccounts ? "LinkedInDailyLimitExhausted" : "NoValidLinkedInAccounts",
        errorMessage: errorMessage,
        statusCode: hasExhaustedAccounts ? 429 : 400,
      });

      await updateCampaign(
        campaign._id,
        {
          status: CampaignStatus.Exhausted,
          errorMsg: errorMessage,
        }
      );
      return;
    }

    const processedLeads = await assignAccountsAndVariants(
      leadsList,
      sequencesList,
      campaign,
      prioritizeLeads,
      validAccounts,
      accountsDetails,
      validLinkedinAccounts,
      totalAlreadySentCount,
      campaign?.options?.dailyMaxLimit,
    );

    if (!processedLeads.length) {
      return;
    }

    // ✅ CHANGE 2: Update maxEmailsToProcess calculation for LinkedIn campaigns
    const maxEmailsToProcess = hasEmailSequences 
      ? Math.min(
          processedLeads.length,
          parseInt(campaign?.options?.dailyMaxLimit) - totalAlreadySentCount,
          (await billingService.findUserPlanUsage(workspace)).monthlyEmails
        )
      : Math.min(
          processedLeads.length,
          parseInt(campaign?.options?.dailyMaxLimit) - totalAlreadySentCount
        );

    if (maxEmailsToProcess <= 0) {
      if (hasEmailSequences) {
        const currentUsage = await billingService.findUserPlanUsage(workspace);
        if (currentUsage.monthlyEmails < 1) {
          await updateCampaign(
            campaign._id,
            {
              status: CampaignStatus.Error,
              errorMsg: "Monthly sending limit exhausted",
            }
          );
        }
      }
      return;
    }

    // Process leads sequentially
    let emailsProcessed = 0;
    for (const lead of processedLeads.slice(0, maxEmailsToProcess)) {
      try {
        // ✅ CHANGE 3: Check if this specific lead is LinkedIn sequence
        const isLinkedInCheckByType = [SequencesType.LINKEDIN_CONNECT, SequencesType.LINKEDIN_MESSAGE, SequencesType.LINKEDIN_INMAIL].includes(lead?.variant?.type);
        const isLinkedInCheckBySubject = ["LINKEDIN INVITE", "LINKEDIN MESSAGE", "LINKEDIN INMAIL"].includes(lead?.variant?.subject);
        const isLinkedInSequence = lead?.variant?.type ? isLinkedInCheckByType : isLinkedInCheckBySubject;
        
        // ✅ CHANGE 4: Only check credits for email sequences during processing
        if (!isLinkedInSequence && hasEmailSequences) {
          const latestUsage = await billingService.findUserPlanUsage(workspace);
          if (latestUsage.monthlyEmails < 1) {
            await updateCampaign(
              campaign._id,
              {
                status: CampaignStatus.Error,
                errorMsg: "Monthly sending limit exhausted during processing",
              }
            );

            break;
          }
        }

        let emailSentByAccount = 0;
        const replyCount = await leadReplyCount(lead?._id);

        const shouldStop =
          ((!isLinkedInSequence &&
            ((replyCount?.automaticReplyCount > 0 && stopOnAutoReply) ||
              (replyCount?.emailRepliedCount > 0 && stopOnReply))) ||
            (isLinkedInSequence &&
              replyCount?.LinkedInRepliedCount > 0 &&
              stopOnAutoReplyLinkedin));

        if (shouldStop) {
          await LeadsCampaign.findByIdAndUpdate(lead?._id, { status: "completed" });
          continue;
        }

        const uniqueId = uuidv4();
        const emailSchedules = await getDynamicSequence({
          id: uniqueId,
          campaignId: campaign._id,
          leadId: lead._id,
          step: lead?.sequenceStep,
          variant: lead?.variant,
          customDomainLink: lead?.accountToUse?.customDomain?.name,
          account: lead?.accountToUse,
          options: campaign?.options
        });

        const scheduleEmailObject = {
          to: lead?.email,
          fromEmail: lead?.accountToUse?.account_obj?.email || lead?.accountToUse?.email,
          type: emailSchedules?.type,
          name: lead?.accountToUse?.name || lead?.accountToUse?.account_obj?.name,
          unique_id: uniqueId,
          sequence_type: lead.variant?.type,
          subject: emailSchedules?.subject,
          body: emailSchedules?.body,
          from: lead?.accountToUse._id,
          campaign_id: campaign?._id,
          lead_id: lead?._id,
          sequence_id: lead?.sequenceId,
          sequence_step: lead?.sequenceStep,
          variant_id: lead?.variant?._id,
          linkedInUrl: lead?.linkedInUrl || null,
          replyTo: lead?.accountToUse?.replyTo || null,
        };

        campaignEmailToBeSent.push(scheduleEmailObject);
        emailSentByAccount++;

        await LeadsCampaign.findByIdAndUpdate(lead?._id, { isRead: true });

        // Credit deduction moved to post-send in processCampaignEmail()
        // Here we only track that the email is being processed
        emailsProcessed++;

      } catch (error) {
        console.error(`Error processing email ${lead?.email}:`, error);
        rollbar.error(`Error processing email ${lead?.email}:`, error);
        await LeadsCampaign.findByIdAndUpdate(lead?._id, { isRead: false });
      }
    }

    // Process the collected emails
    if (campaignEmailToBeSent.length > 0) {
      const resultObject = {};
      campaignEmailToBeSent.forEach((item) => {
        const { from, campaign_id } = item;
        if (!resultObject[from]) {
          resultObject[from] = {};
        }
        if (!resultObject[from][campaign_id]) {
          resultObject[from][campaign_id] = [];
        }
        resultObject[from][campaign_id].push(item);
      });

      for (const element in resultObject) {
        const accountId = element;
        const campaigns = resultObject[accountId];

        const error = await checkCampaignsToSendEmail(campaigns);
        if (error) {
          errorAccount.push(error.fromEmail);
          const query = { email: error.fromEmail };
          const update = { $set: { accountError: error.error } };
          const options = { new: true };

          await Account.findOneAndUpdate(query, update, options);

          const index = campaign.options.emailAccounts.findIndex(
            (email) => email == error.fromEmail
          );
          campaign.options.emailAccounts.splice(index, 1);

          await setOptions(campaign._id, campaign.options);
          await LeadsCampaign.findByIdAndUpdate({ _id: error.lead_id }, { isRead: false });
        }
      }
    }

    // Update campaign last email sent time
    if (emailsProcessed > 0) {
      await Campaign.findByIdAndUpdate(
        { _id: campaign?._id },
        { $set: { 
          lastEmailSent: new Date()
        }}
      );
    }

    console.log(`Processed ${emailsProcessed} emails for campaign ${campaign._id}`);
  }
}

export async function leadsCampaignStatusUpdate() {
  await pingSite24x7("leadsCampaignStatusUpdate", Constants.CRON_START);
  const summary = {
    activeCampaigns: 0,
    statsEvaluated: 0,
    readyToComplete: 0,
    needsLeadCheck: 0,
    completedCampaignIds: [],
  };

  try {
    const campaigns = await Campaign.find({ status: "active" }).select('_id').lean();
    summary.activeCampaigns = campaigns.length;
    logger.info("[CampaignCompletion] fetched active campaigns", {
      activeCampaigns: summary.activeCampaigns,
    });
    if (!campaigns.length) {
      await pingSite24x7("leadsCampaignStatusUpdate", Constants.CRON_END);
      return summary;
    }

    const campaignIds = campaigns.map(c => c._id);

    const allStats = await LeadsCampaign.aggregate([
      { $match: { campaign: { $in: campaignIds } } },
      {
        $group: {
          _id: "$campaign",
          totalLeads: { $sum: 1 },
          completedLeads: {
            $sum: { $cond: [{ $in: ["$status", [LeadStatus.Completed, LeadStatus.Bounced, LeadStatus.Unsubscribe]] }, 1, 0] }
          },
          activeLeadIds: {
            $push: { $cond: [{ $in: ["$status", [LeadStatus.Contacted, LeadStatus.NotContacted]] }, "$_id", "$$REMOVE"] }
          }
        }
      }
    ]);
    summary.statsEvaluated = allStats.length;
    logger.info("[CampaignCompletion] aggregated lead stats", {
      statsEvaluated: summary.statsEvaluated,
    });
    const readyToComplete = [];
    const needsLeadCheck = [];  
    
    for (const stats of allStats) {
      if (stats.activeLeadIds.length === 0 && stats.completedLeads === stats.totalLeads) {
        readyToComplete.push(stats._id);
      } else if (stats.activeLeadIds.length > 0) {
        needsLeadCheck.push(stats);
      }
    }
    summary.readyToComplete = readyToComplete.length;
    summary.needsLeadCheck = needsLeadCheck.length;
    logger.info("[CampaignCompletion] partitioned campaigns", {
      readyToComplete: summary.readyToComplete,
      needsLeadCheck: summary.needsLeadCheck,
      completedCampaignIdsPreview: readyToComplete.slice(0, 10).map(id => String(id)),
    });

    if (readyToComplete.length) {
      await Campaign.updateMany(
        { _id: { $in: readyToComplete } },
        { status: CampaignStatus.Completed }
      );
      summary.completedCampaignIds = readyToComplete.map(id => String(id));
      logger.info("[CampaignCompletion] marked campaigns completed", {
        completedCampaignIds: summary.completedCampaignIds,
      });

      await Promise.allSettled(readyToComplete.map(campaignId => fireCompletionWebhook(campaignId)));
    }

    if (needsLeadCheck.length) {
      logger.info("[CampaignCompletion] checking active lead campaigns", {
        count: needsLeadCheck.length,
      });

      const BATCH_SIZE = 50;
      for (let i = 0; i < needsLeadCheck.length; i += BATCH_SIZE) {
        const batch = needsLeadCheck.slice(i, i + BATCH_SIZE);
        await Promise.allSettled(batch.map(stats => checkAndCompleteLeads(stats)));
      }
    }

  } catch (error) {
    logger.error("Error in leadsCampaignStatusUpdate:", error);
  }

  await pingSite24x7("leadsCampaignStatusUpdate", Constants.CRON_END);
  logger.info("[CampaignCompletion] run finished", summary);
  return summary;
}

async function checkAndCompleteLeads(stats) {
  try {
    const campaignSequence = await getLastSequence({ campaign: stats._id });
    if (!campaignSequence) return;


    // Aggregation: sort then group for max sequence_step per lead
    const leadSequences = await CampaignEmail.aggregate([
      { $match: { campaign_id: stats._id, lead_id: { $in: stats.activeLeadIds } } },
      { $sort: { sequence_step: -1 } },
      { $group: { _id: "$lead_id", sequence_step: { $first: "$sequence_step" } } }
    ]);

    const nowCompleted = leadSequences
      .filter(ls => ls.sequence_step === campaignSequence.step)
      .map(ls => ls._id);

    if (nowCompleted.length) {
      await LeadsCampaign.updateMany(
        { _id: { $in: nowCompleted } },
        { status: LeadStatus.Completed }
      );
    }

    // Fresh check: count remaining active leads after update
    const remainingActive = await LeadsCampaign.countDocuments({
      campaign: stats._id,
      status: { $in: [LeadStatus.Contacted, LeadStatus.NotContacted] }
    });
    if (remainingActive === 0) {
      await Campaign.updateOne({ _id: stats._id }, { status: CampaignStatus.Completed });
      await fireCompletionWebhook(stats._id);
    }
  } catch (err) {
   logger.error("Webhook error for campaign", { campaignId: stats._id, error: err.message });
  }
}

async function fireCompletionWebhook(campaignId) {
  try {
    const [campaignCompleted, campaignEventObj] = await Promise.all([
      CampaignEmail.findOne({ campaign_id: campaignId }).lean(),
      getCampaignEvent(campaignId, EventOptions?.Completed)
    ]);

    if (campaignEventObj?.event && campaignEventObj?.campaign) {
      await handleIncomingWebhook(campaignEventObj.campaign, campaignEventObj.event, campaignCompleted)
        .catch(err => logger.error("Webhook failed for campaign", { campaignId, error: err.message }));
    }
  } catch (err) {
    logger.error("Webhook error for campaign", { campaignId, error: err.message });
  }
}


export async function reactivateExhaustedCampaigns(accountIds) {
  try {
    const exhaustedCampaigns = await Campaign.find({
      status: CampaignStatus.Exhausted,
      'options.emailAccounts': { $in: accountIds }
    });

    if (exhaustedCampaigns.length === 0) {
      return { reactivated: 0 };
    }

    const reactivatedIds = [];
    
    for (const campaign of exhaustedCampaigns) {
      const today = moment().toDate();
      
      const hasStarted = campaign.startImmediately || 
                         !campaign.startDate || 
                         campaign.startDate <= today;
      
      const hasNotEnded = campaign.runUntilComplete || 
                          !campaign.endDate || 
                          campaign.endDate >= today;
      
      const isWithinSchedule = hasStarted && hasNotEnded;
      
      if (isWithinSchedule && campaign.isLaunched) {
        await Campaign.findByIdAndUpdate(
          campaign._id,
          { 
            status: CampaignStatus.Active,
            errorMsg: ""
          }
        );
        
        reactivatedIds.push(campaign._id);
        
        await createCampaignLog({
          campaignId: campaign._id,
          logMessage: `Campaign automatically reactivated after account limit update`
        });
      }
    }

    return { 
      reactivated: reactivatedIds.length,
      campaignIds: reactivatedIds 
    };
  } catch (error) {
    console.error("Error reactivating exhausted campaigns:", error);
    rollbar.error("Error reactivating exhausted campaigns:", error);
    throw error;
  }
}

function isRecoverablePausedAccountError(errorMsg = "") {
  return (
    errorMsg.includes("email account(s) are paused") ||
    errorMsg.includes("No valid email accounts available")
  );
}

export async function reactivatePausedAccountErrorCampaigns(accountIds) {
  try {
    const campaigns = await Campaign.find({
      status: CampaignStatus.Error,
      errorMsg: { $exists: true, $ne: "" },
      'options.emailAccounts': { $in: accountIds }
    });

    if (campaigns.length === 0) {
      return { reactivated: 0 };
    }

    const reactivatedIds = [];

    for (const campaign of campaigns) {
      const today = moment().toDate();

      const hasStarted = campaign.startImmediately ||
        !campaign.startDate ||
        campaign.startDate <= today;

      const hasNotEnded = campaign.runUntilComplete ||
        !campaign.endDate ||
        campaign.endDate >= today;

      if (!campaign.isLaunched || !hasStarted || !hasNotEnded) {
        continue;
      }

      if (!isRecoverablePausedAccountError(campaign.errorMsg || "")) {
        continue;
      }

      await Campaign.findByIdAndUpdate(
        campaign._id,
        {
          status: CampaignStatus.Active,
          errorMsg: ""
        }
      );

      reactivatedIds.push(campaign._id);

      await createCampaignLog({
        campaignId: campaign._id,
        logMessage: `Campaign automatically reactivated after account recovery`
      });
    }

    return {
      reactivated: reactivatedIds.length,
      campaignIds: reactivatedIds
    };
  } catch (error) {
    console.error("Error reactivating paused-account campaigns:", error);
    rollbar.error("Error reactivating paused-account campaigns:", error);
    throw error;
  }
}

export async function reactivateExhaustedCampaignsDaily() {
  await pingSite24x7('reactivateExhaustedCampaignsDaily', Constants.CRON_START);
  
  try {
    const exhaustedCampaigns = await Campaign.find({
      status: CampaignStatus.Exhausted,
      isLaunched: true,
      startDate: { $lte: new Date() },
      $or: [
        { runUntilComplete: true },
        { 
          runUntilComplete: { $ne: true },
          endDate: { $gte: new Date() } 
        }
      ]
    }).populate('schedules');

    if (exhaustedCampaigns.length === 0) {
      await pingSite24x7('reactivateExhaustedCampaignsDaily', Constants.CRON_END);
      return;
    }

    const reactivatedCampaigns = [];
    const failedCampaigns = [];

    for (const campaign of exhaustedCampaigns) {
      try {
        const schedule = campaign.schedules.find(s => s.isDefault === true);
        const campaignTimezone = schedule?.timezone?.split(" ")[0] || "UTC";

        // Get current time in the campaign's selected timezone
        const nowInCampaignTZ = moment.tz(campaignTimezone);
        const currentDate = nowInCampaignTZ.format('YYYY-MM-DD');
        
        // Prevent duplicate checks on same day
        if (campaign.lastReactivationDate) {
          const lastReactivationDate = moment.tz(campaign.lastReactivationDate, campaignTimezone).format('YYYY-MM-DD');
          if (lastReactivationDate === currentDate) {
            await createCampaignLog({
              campaignId: campaign._id,
              logMessage: `Campaign already checked today (${currentDate}) in timezone ${campaignTimezone}. Last reactivation was at ${moment.tz(campaign.lastReactivationDate, campaignTimezone).format('YYYY-MM-DD HH:mm:ss')}`
            });
            
            rollbar.info(`Campaign ${campaign._id}: Already checked today (${currentDate}) in ${campaignTimezone}`);
            continue;
          }
        }

        const emailAccounts = campaign?.options?.emailAccounts || [];
        
        if (emailAccounts.length === 0) {
          rollbar.error(`Campaign ${campaign._id}: No email accounts configured`);
          continue;
        }

        // Calculate start of day in the campaign's timezone, then convert to UTC
        const startOfDayInCampaignTZ = moment
          .tz(campaignTimezone)
          .startOf("day")
          .utc()
          .format();

        const accountsDetails = await getCampaignAccountsDetails(
          emailAccounts, 
          startOfDayInCampaignTZ
        );

        const hasAvailableAccount = accountsDetails.some(
          acc => acc.status && !acc.accountExhausted
        );

        if (hasAvailableAccount) {
          await Campaign.findByIdAndUpdate(
            campaign._id,
            { 
              status: CampaignStatus.Active,
              errorMsg: "",
              lastReactivationDate: new Date()
            }
          );

          await createCampaignLog({
            campaignId: campaign._id,
            logMessage: `Campaign automatically reactivated after daily limit reset in timezone ${campaignTimezone} at ${nowInCampaignTZ.format('YYYY-MM-DD HH:mm:ss')}`
          });

          reactivatedCampaigns.push(campaign._id);
          rollbar.info(`✅ Campaign ${campaign._id}: Successfully reactivated in ${campaignTimezone}`);
        } else {
          await Campaign.findByIdAndUpdate(
            campaign._id,
            { 
              lastReactivationDate: new Date()
            }
          );
          
          await createCampaignLog({
            campaignId: campaign._id,
            logMessage: `Campaign checked but remains exhausted - no available accounts after limit reset in timezone ${campaignTimezone} at ${nowInCampaignTZ.format('YYYY-MM-DD HH:mm:ss')}`
          });
          
          rollbar.warning(`⚠️ Campaign ${campaign._id}: No available accounts after limit reset in ${campaignTimezone}`);
        }

      } catch (error) {
        rollbar.error(`Error reactivating campaign ${campaign._id}:`, error);
        failedCampaigns.push({ 
          id: campaign._id, 
          error: error.message 
        });
      }
    }

    await pingSite24x7('reactivateExhaustedCampaignsDaily', Constants.CRON_END);
    
    const result = {
      totalExhausted: exhaustedCampaigns.length,
      reactivated: reactivatedCampaigns.length,
      failed: failedCampaigns.length,
      reactivatedIds: reactivatedCampaigns,
      failedDetails: failedCampaigns
    };

    return result;

  } catch (error) {
    rollbar.error('Error in daily campaign reactivation:', error);
    await pingSite24x7('reactivateExhaustedCampaignsDaily', Constants.CRON_END);
    throw error;
  }
}

export async function scheduleDailyCampaignReactivation() {
  try {
    const result = await reactivateExhaustedCampaignsDaily();
    return result;
  } catch (error) {
    rollbar.error('Error in daily campaign reactivation cron:', error);
    throw error;
  }
}

async function assignAccountsAndVariants(
  leadsList,
  sequencesList,
  campaign,
  prioritizeLeads,
  validAccounts,
  accountsDetails,
  validLinkedinAccounts,
  totalAlreadySentCount,
  dailyMaxLimit
) {
  try {
    const contactedLeads = leadsList.filter((lead) => lead?.status === LeadStatus.Contacted);
    const notContactedLeads = leadsList.filter((lead) => lead?.status === LeadStatus.NotContacted);

    const validAccountsMap = new Map(validAccounts.map((acc) => [acc?.accountToUse?._id.toString(), acc]));
    const allAccountsMap = new Map(accountsDetails.map((acc) => [acc?.accountToUse?._id.toString(), acc]));
    let accountRoundRobinIndex = 0;

    const validLinkedinAccountsMap = new Map(validLinkedinAccounts.map((acc) => [acc?.accountToUse?._id.toString(), acc]));
    const linkedinCycleCounts = new Map(); // track per-account assignment count this cycle
    const recordLeadMailboxState = async (
      leadId,
      {
        assignedMailboxId = undefined,
        assignmentSource = undefined,
        dispatchBlockReason = undefined,
        errorMessage = undefined,
      } = {}
    ) => {
      const update = {};
      if (assignedMailboxId !== undefined) {
        update.assignedMailboxId = assignedMailboxId || null;
      }
      if (assignmentSource !== undefined) {
        update.assignmentSource = assignmentSource || null;
      }
      if (dispatchBlockReason !== undefined) {
        update.dispatchBlockReason = dispatchBlockReason || null;
      }
      if (errorMessage !== undefined) {
        update.errorMessage = errorMessage;
      }
      if (assignedMailboxId !== undefined || assignmentSource !== undefined) {
        update.lastMailboxAssignmentAt = new Date();
      }
      if (Object.keys(update).length) {
        await LeadsCampaign.findByIdAndUpdate(leadId, update);
      }
    };

    function pickAccountRoundRobin(accounts = [], cursor = 0) {
      if (!Array.isArray(accounts) || accounts.length === 0) return null;
      const startIndex = Math.max(0, Number(cursor || 0)) % accounts.length;
      for (let offset = 0; offset < accounts.length; offset += 1) {
        const candidate = accounts[(startIndex + offset) % accounts.length];
        const candidateId = candidate?.accountToUse?._id?.toString();
        if (!candidateId) {
          continue;
        }
        return candidate;
      }
      return null;
    }

    const variantsMap = {};
    for (const sequence of sequencesList) {
      const variants = await SequenceVariant.find({ sequenceId: sequence?._id, isActive: true })
        .sort({ lastTimeUsed: 1 });
      variantsMap[sequence._id] = variants;
    }

    async function processLeads(leads, startStep = 1) {
      const groupResult = [];
      for (const lead of leads) {
        // if (
        //   totalAlreadySentCount + groupResult.length >=
        //   parseInt(dailyMaxLimit)
        // ) {
        //   break;
        // }

        const results = await Promise.allSettled([
          CampaignEmail.findOne(
            { campaign_id: campaign?._id, lead_id: lead?._id , fromType : {$ne : "Multichannel"} },
            { sequence_step: 1, createdAt: 1 }
          ).sort({ createdAt: -1 }),

          CampaignEmail.findOne(
            { campaign_id: campaign?._id, lead_id: lead?._id, fromType: "Account" },
            { from: 1 }
          ).sort({ createdAt: -1 }),

          // Retrieve the last LinkedIn INVITE sent to the lead
          CampaignEmail.findOne(
            { campaign_id: campaign?._id, lead_id: lead?._id, fromType: "Multichannel" },
            { from: 1, sequence_step: 1, createdAt: 1 }
          ).sort({ createdAt: -1 })
        ]);

        const campaignEmailSent = results[0]?.status === "fulfilled" ? results[0]?.value : null;
        const lastFilteredEmail = results[1]?.status === "fulfilled" ? results[1]?.value : null;
        const lastLinkedinInvite = results[2]?.status === "fulfilled" ? results[2]?.value : null;

        let assignedAccount = null;
        let assignedLinkedinAccount = null;
        let step = startStep;
        let sequenceId = null;
        let lastEmailSentOn = null;

        if (campaignEmailSent) {
          step = campaignEmailSent.sequence_step + 1;
          lastEmailSentOn = campaignEmailSent.createdAt;
          const nextSequence = sequencesList.find((seq) => seq?.step === step);

          if (!nextSequence) {
            await LeadsCampaign.findByIdAndUpdate(lead?._id, { status: LeadStatus.Completed });
            continue;
          }

          if (lastEmailSentOn) {
            const today = moment().toDate();
            const nextEmailDate = moment(lastEmailSentOn).add(nextSequence?.waitDays || 0, "days").toDate();
            if (today <= nextEmailDate) {
              await LeadsCampaign.findByIdAndUpdate(lead?._id, { nextEmailDate: nextEmailDate });
              continue;
            }
          }
          sequenceId = nextSequence?._id;
        }
        else if (lastLinkedinInvite) {
          step = lastLinkedinInvite.sequence_step + 1;
          lastEmailSentOn = lastLinkedinInvite.createdAt;

          let nextSequence = sequencesList.find((seq) => seq?.step === step);

          if (!nextSequence) {
            // No more valid sequences, mark lead as completed
            await LeadsCampaign.findByIdAndUpdate(
              lead?._id,
              { status: LeadStatus.Completed }
            );
            continue;
          }

          const variants = variantsMap[nextSequence._id] || [];
   
          if (variants && (variants?.[0]?.type === SequencesType.LINKEDIN_MESSAGE || variants?.[0]?.subject === "LINKEDIN MESSAGE") && campaign?.options?.skipStep) {
            const UsedLinkedinAccount = validLinkedinAccountsMap.get(lastLinkedinInvite?.from?.toString());
            if (UsedLinkedinAccount) {
              const isWithinLimit = await isLinkedinAccountWithinLimit(UsedLinkedinAccount, variants[0].type ? variants[0].type : variants[0].subject);
              if (!isWithinLimit) {
                await LeadsCampaign.findByIdAndUpdate(lead?._id, { errorMessage: "No LinkedIn account available (limits exceeded)" });
                console.error('\x1b[1m\x1b[31m%s\x1b[0m', 'LinkedIn account is exhausted or not within limit, skipping this lead.');
                continue;
              }
              await LeadsCampaign.updateOne(
                {
                  _id: lead?._id,
                  errorMessage: "No LinkedIn account available (limits exceeded)"
                },
                { $set: { errorMessage: null } }
              );
              assignedLinkedinAccount = UsedLinkedinAccount;
            }

            if (assignedLinkedinAccount) {

              // Get both providerId and the cached userProfile from the helper function.
              const { providerId, userProfile: cachedUserProfile } = await getLinkedinUserProviderId(lead?.linkedInUrl, assignedLinkedinAccount?.accountToUse?.account_id);

              // Reuse the userProfile if available, otherwise fetch it.
              let userProfile = cachedUserProfile;
              if (!userProfile) {
                userProfile = await linkedinService.getUserProfile({ accountId: assignedLinkedinAccount?.accountToUse?.account_id, identifier: providerId });
              }

              if (userProfile.detail) {
                await LeadsCampaign.findByIdAndUpdate(lead?._id, { errorMessage: "LinkedIn user not found" });
                continue
              }

              await LeadsCampaign.updateOne(
                {
                  _id: lead?._id,
                  errorMessage: "LinkedIn user not found"
                },
                { $set: { errorMessage: null } }
              );

              if (userProfile.object === 'UserProfile') {
                const { is_relationship } = userProfile;
                // If the user is already in connection, just return a uniqueId (invitation not needed)
                if (is_relationship){
                  const allVariants = Object.values(variantsMap).flat();
                  const currentStepIndex = sequencesList.findIndex(seq => seq?._id?.toString() === nextSequence?._id?.toString());
                  const nextEmailStep = sequencesList.find((seq, index) => 
                    index > currentStepIndex &&
                    (variantsMap[seq._id]?.some(v =>
                      ![SequencesType.LINKEDIN_CONNECT, SequencesType.LINKEDIN_MESSAGE, SequencesType.LINKEDIN_INMAIL].includes(v.type) ||
                      !["LINKEDIN INVITE", "LINKEDIN MESSAGE", "LINKEDIN INMAIL"].includes(v.subject)
                    ))
                  );
                  nextSequence = nextEmailStep || null;
                  step = nextSequence?.step
                } 
                
              }
            }
          }
          // 🔁 Keep skipping until we find a sequence without sendMessageImmediately = true
          if(variants && variants?.some(v => v.sendMessageImmediately)) {
            step++;
            nextSequence = sequencesList.find((seq) => seq?.step === step);
          }

          sequenceId = nextSequence._id;
        }
        else {
          step = startStep + (campaignEmailSent ? campaignEmailSent?.sequence_step : 0);
          const firstSequence = sequencesList.find((seq) => seq?.step === step);
          if (firstSequence) {
            sequenceId = firstSequence._id;
          }
        }

        if (step && typeof step === 'number' && step > 0) {
          const existingQueuedEmail = await QueueCampaign.findOne({
            campaign_id: campaign?._id,
            lead_id: lead?._id,
            sequence_step: step
          });

          if (existingQueuedEmail) {
            // Skip this lead - the same sequence step is already queued and waiting to be sent
            continue;
          }
        }

        const variants = variantsMap[sequenceId] || [];
        if (variants.length === 0) continue;
        const variantIndex = groupResult.length % variants.length;
        const assignedVariant = variants[variantIndex] || null;

        await SequenceVariant.findOneAndUpdate(
          { _id: assignedVariant?._id },
          { $set: { lastTimeUsed: new Date() } }
        );

        const isLinkedinVariant = assignedVariant?.type ?
          [SequencesType.LINKEDIN_CONNECT, SequencesType.LINKEDIN_MESSAGE, SequencesType.LINKEDIN_INMAIL].includes(assignedVariant?.type) :
          ["LINKEDIN INVITE", "LINKEDIN MESSAGE", "LINKEDIN INMAIL"].includes(assignedVariant?.subject);

        // ✅ **LinkedIn Account Assignment (Optimized)**
        if (isLinkedinVariant) {
    
          const linkedinUrl = lead?.linkedInUrl;
          if (!linkedinUrl) {
            await LeadsCampaign.findByIdAndUpdate(lead?._id, { errorMessage: "No LinkedIn URL" });
            continue;
          }
          await LeadsCampaign.updateOne(
            {
              _id: lead?._id,
              errorMessage: "No LinkedIn URL" 
            },
            { $set: { errorMessage: null } }
          );
          let lastUsedLinkedinAccount = null;

          const isLinkedinMessageOrInmail = assignedVariant?.type
            ? [SequencesType.LINKEDIN_MESSAGE, SequencesType.LINKEDIN_INMAIL].includes(assignedVariant.type)
            : ["LINKEDIN MESSAGE", "LINKEDIN INMAIL"].includes(assignedVariant?.subject);

          // ✅ If sending a LINKEDIN MESSAGE or INMAIL, reuse the same account that sent the LINKEDIN INVITE
          if (isLinkedinMessageOrInmail && lastLinkedinInvite) {
            lastUsedLinkedinAccount = validLinkedinAccountsMap.get(lastLinkedinInvite?.from?.toString());
            if (!lastUsedLinkedinAccount) {
              await LeadsCampaign.findByIdAndUpdate(lead?._id, { errorMessage: "No LinkedIn account available (Account Removed)" });
              continue;
            }
            await LeadsCampaign.updateOne(
              {
                _id: lead?._id,
                errorMessage: "No LinkedIn account available (Account Removed)"
              },
              { $set: { errorMessage: null } }
            );
          }

          // ✅ If valid, use the same LinkedIn account for follow-up messages
          if (lastUsedLinkedinAccount) {
            const isWithinLimit = await isLinkedinAccountWithinLimit(lastUsedLinkedinAccount, assignedVariant.type ? assignedVariant.type : assignedVariant.subject);
            if (!isWithinLimit) {
              await LeadsCampaign.findByIdAndUpdate(lead?._id, { errorMessage: "No LinkedIn account available (limits exceeded)" });
              console.error('\x1b[1m\x1b[31m%s\x1b[0m', 'LinkedIn account is exhausted or not within limit, skipping this lead.');
              continue;
            }
            await LeadsCampaign.updateOne(
              {
                _id: lead?._id,
                errorMessage: "No LinkedIn account available (limits exceeded)"
              },
              { $set: { errorMessage: null } }
            );
            assignedLinkedinAccount = lastUsedLinkedinAccount;
          }

          // ✅ If it's a LINKEDIN INVITE, assign the first available LinkedIn account within its daily limit
          if (!assignedLinkedinAccount && (assignedVariant?.type === SequencesType.LINKEDIN_CONNECT || assignedVariant?.subject === "LINKEDIN INVITE")) {
            for (const account of validLinkedinAccountsMap.values()) {
              const isWithinLimit = await isLinkedinAccountWithinLimit(
                account,
                assignedVariant?.type ? assignedVariant?.type : assignedVariant?.subject
              );

              if (isWithinLimit) {
                assignedLinkedinAccount = account;
                break;
              }
            }

            if (!assignedLinkedinAccount) {
              assignedLinkedinAccount = null;
            }
          }

          // ✅ If it's a LINKEDIN INMAIL, assign the first available LinkedIn account within its daily limit
          if (!assignedLinkedinAccount && (assignedVariant?.type === SequencesType.LINKEDIN_INMAIL || assignedVariant?.subject === "LINKEDIN INMAIL")) {
            for (const account of validLinkedinAccountsMap.values()) {
              const isWithinLimit = await isLinkedinAccountWithinLimit(
                account,
                assignedVariant?.type ? assignedVariant?.type : assignedVariant?.subject
              );

              if (isWithinLimit) {
                assignedLinkedinAccount = account;
                break;
              }
            }

            if (!assignedLinkedinAccount) {
              assignedLinkedinAccount = null;
            }
          }

          // ✅ If it's a LINKEDIN MESSAGE, assign the first available LinkedIn account within its daily limit
          if (!assignedLinkedinAccount && (assignedVariant?.type === SequencesType.LINKEDIN_MESSAGE || assignedVariant?.subject === "LINKEDIN MESSAGE")) {
            for (const account of validLinkedinAccountsMap.values()) {

              const isWithinLimit = await isLinkedinAccountWithinLimit(
                account,
                assignedVariant?.type ? assignedVariant?.type : assignedVariant?.subject
              );

              if (isWithinLimit) {
                assignedLinkedinAccount = account;
                break; // stop at the first match (like .find)
              }
            }

            if (!assignedLinkedinAccount) {
              assignedLinkedinAccount = null;
            }

            // mandatory to connected or send invitation
            if (assignedLinkedinAccount) {

              // Get both providerId and the cached userProfile from the helper function.
              const { providerId, userProfile: cachedUserProfile } = await getLinkedinUserProviderId(linkedinUrl, assignedLinkedinAccount?.accountToUse?.account_id);

              // Reuse the userProfile if available, otherwise fetch it.
              let userProfile = cachedUserProfile;
              if (!userProfile) {
                userProfile = await linkedinService.getUserProfile({ accountId: assignedLinkedinAccount?.accountToUse?.account_id, identifier: providerId });
              }

              if (userProfile.detail) {
                await LeadsCampaign.findByIdAndUpdate(lead?._id, { errorMessage: "LinkedIn user not found" });
                continue
              }

              await LeadsCampaign.updateOne(
                {
                  _id: lead?._id,
                  errorMessage: "LinkedIn user not found" 
                },
                { $set: { errorMessage: null } }
              );

              if (userProfile.object === 'UserProfile') {
                const { is_relationship } = userProfile;
                // If the user is already in connection, just return a uniqueId (invitation not needed)
                if (!is_relationship) continue;
              }
            }


            // assignedLinkedinAccount = await assignLinkedinAccount({
            //   validLinkedinAccountsMap,
            //   usedLinkedinAccounts,
            //   assignedVariant,
            //   linkedinUrl,
            //   lead
            // });

          }

          // ❌ If no LinkedIn account is available, skip this lead
          if (!assignedLinkedinAccount) {
            continue;
          }

          // ✅ Track how many leads have been assigned to this account in the current cycle
          const _liAccId = assignedLinkedinAccount?.accountToUse?._id.toString();
          linkedinCycleCounts.set(_liAccId, (linkedinCycleCounts.get(_liAccId) || 0) + 1);
        }
        // ✅ **Email Account Assignment**
        else {
          if (campaignEmailSent && lastFilteredEmail) {
            const originalMailboxId = lastFilteredEmail?.from?.toString() || null;
            const accountFromEmail = validAccountsMap.get(originalMailboxId);
            const accountFrom = allAccountsMap.get(originalMailboxId);
            const isAccount = Boolean(accountFromEmail);

            if (isAccount) {
              assignedAccount = accountFromEmail;
              await recordLeadMailboxState(lead?._id, {
                assignedMailboxId: accountFromEmail?.accountToUse?._id || originalMailboxId,
                assignmentSource: MAILBOX_ASSIGNMENT_SOURCE.FOLLOWUP_CONTINUATION,
                dispatchBlockReason: null,
                errorMessage: "",
              });
            }
            if (!isAccount) {
              await recordLeadMailboxState(lead?._id, {
                assignedMailboxId: accountFrom?.accountToUse?._id || accountFrom?._id || originalMailboxId,
                assignmentSource: MAILBOX_ASSIGNMENT_SOURCE.FOLLOWUP_CONTINUATION,
                dispatchBlockReason: DISPATCH_BLOCK_REASON.MAILBOX_REMOVED,
                errorMessage: accountFrom
                  ? "Original mailbox is no longer available in this campaign"
                  : "Account Removed",
              });
              continue;
            }
          } else {
            if (validAccounts.length === 0) continue;
            assignedAccount = validAccounts[accountRoundRobinIndex % validAccounts.length];
            accountRoundRobinIndex++;
            if (!assignedAccount) continue;
            await recordLeadMailboxState(lead?._id, {
              assignedMailboxId: assignedAccount?.accountToUse?._id,
              assignmentSource: MAILBOX_ASSIGNMENT_SOURCE.INITIAL_SEND,
              dispatchBlockReason: null,
              errorMessage: "",
            });
          }
        }

        groupResult.push({
          ...lead,
          sequenceStep: step,
          sequenceId: sequenceId,
          variant: assignedVariant,
          accountToUse: assignedLinkedinAccount?.accountToUse || assignedAccount?.accountToUse,
        });
      }
      return groupResult;
    }

    // async function assignLinkedinAccount({
    //   validLinkedinAccountsMap,
    //   usedLinkedinAccounts,
    //   assignedVariant,
    //   linkedinUrl,
    //   lead
    // }) {
    //   let assignedLinkedinAccount = null;
    //   const stepType =
    //     assignedVariant?.type || assignedVariant?.subject || "";

    //   // Only process supported LinkedIn step types
    //   const supportedTypes = [
    //     SequencesType.LINKEDIN_CONNECT,
    //     SequencesType.LINKEDIN_INMAIL,
    //     SequencesType.LINKEDIN_MESSAGE,
    //     "LINKEDIN INVITE",
    //     "LINKEDIN INMAIL",
    //     "LINKEDIN MESSAGE",
    //   ];
    //   if (!supportedTypes.includes(stepType)) return null;

    //   // 🔍 Find first available LinkedIn account within usage limit
    //   for (const account of validLinkedinAccountsMap.values()) {
    //     const accountId = account?.accountToUse?._id?.toString();
    //     if (usedLinkedinAccounts.has(accountId)) continue;

    //     const isWithinLimit = await isLinkedinAccountWithinLimit(account, stepType);
    //     if (isWithinLimit) {
    //       assignedLinkedinAccount = account;
    //       break;
    //     }
    //     console.log("🚀 ~ assignLinkedinAccount ~ isWithinLimit:", isWithinLimit)
    //   }

    //   if (!assignedLinkedinAccount) return null;

    //   // ✅ Special handling only for LINKEDIN MESSAGE steps
    //   const isMessageStep =
    //     stepType === SequencesType.LINKEDIN_MESSAGE ||
    //     stepType === "LINKEDIN MESSAGE";

    //   if (isMessageStep) {
    //     const { providerId, userProfile: cachedUserProfile } =
    //       await getLinkedinUserProviderId(
    //         linkedinUrl,
    //         assignedLinkedinAccount?.accountToUse?._id
    //       );

    //     let userProfile = cachedUserProfile;
    //     if (!userProfile) {
    //       userProfile = await linkedinService.getUserProfile({
    //         accountId: assignedLinkedinAccount?.accountToUse?.account_id,
    //         identifier: providerId,
    //       });
    //     }

    //     // ❌ User not found
    //     if (userProfile.detail) {
    //       await LeadsCampaign.findByIdAndUpdate(lead?._id, {
    //         errorMessage: "LinkedIn user not found",
    //       });
    //       return null;
    //     }

    //     // ✅ Clear error if valid user
    //     await LeadsCampaign.updateOne(
    //       { _id: lead?._id, errorMessage: "LinkedIn user not found" },
    //       { $set: { errorMessage: null } }
    //     );

    //     console.log("🚀 ~ assignLinkedinAccount ~ !userProfile.is_relationship:", !userProfile.is_relationship)
    //     // 🔗 Skip if already connected
    //     if (userProfile.object === "UserProfile" && !userProfile.is_relationship) {
    //       return null;
    //     }
    //   }

    //   return assignedLinkedinAccount;
    // }

    return prioritizeLeads
      ? [...await processLeads(contactedLeads), ...await processLeads(notContactedLeads)]
      : [...await processLeads(notContactedLeads), ...await processLeads(contactedLeads)];

  } catch (error) {
    throw error;
  }
}

const isValidEmail = (email) => {
  const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
  return emailRegex.test(email);
};

function hasLinkedinSubject(campaign) {
  const targetType = [SequencesType.LINKEDIN_CONNECT, SequencesType.LINKEDIN_MESSAGE, SequencesType.LINKEDIN_INMAIL];
  const targetSubjects = ["LINKEDIN INVITE", "LINKEDIN MESSAGE", "LINKEDIN INMAIL"];
  return campaign.sequences.some(sequence =>
    sequence.variants.some(variant =>
      variant.type ? targetType.includes(variant.type) :
        targetSubjects.includes(variant.subject)
    )
  );
}

function hasAllLinkedinSequenceSteps(campaign) {
  return campaign.sequences.every(sequence =>
    sequence.variants.every(variant =>
      variant.type ? [SequencesType.LINKEDIN_CONNECT, SequencesType.LINKEDIN_MESSAGE, SequencesType.LINKEDIN_INMAIL].includes(variant.type) :
        ["LINKEDIN INVITE", "LINKEDIN MESSAGE", "LINKEDIN INMAIL"].includes(variant.subject)
    )
  );
}

async function getLeadsList(campaign, prioritizeLeads) {
  const contactedLeadsFilter = {
    campaign: campaign?._id,
    status: { $in: [LeadStatus.Contacted] },
    dispatchBlockReason: { $ne: DISPATCH_BLOCK_REASON.MAILBOX_REMOVED },
    $and: [
      { $or: [{ isRead: { $in: [true, false] } }, { isRead: { $exists: false } }] },
      {
        $or: [
          { nextEmailDate: { $lte: new Date() } },
          { nextEmailDate: null },
          { nextEmailDate: { $exists: false } },
        ],
      },
    ],
  };

  const notContactedLeadsFilter = {
    campaign: campaign?._id,
    status: { $in: [LeadStatus.NotContacted] },
    dispatchBlockReason: { $ne: DISPATCH_BLOCK_REASON.MAILBOX_REMOVED },
    $and: [
      { $or: [{ isRead: { $in: [true, false] } }, { isRead: { $exists: false } }] },
      {
        $or: [
          { nextEmailDate: { $lte: new Date() } },
          { nextEmailDate: null },
          { nextEmailDate: { $exists: false } },
        ],
      },
    ],
  };

  let totalSamplingSize = campaign?.options?.emailAccounts?.length || 0;
  const campaignSequenceSteps = await getSequenceStepsByCampaign(campaign?._id);
  if (hasLinkedinSubject({ sequences: campaignSequenceSteps })) {
    totalSamplingSize += campaign?.options?.linkedinAccounts?.length || 0;
  }

  const dailyTarget = parseInt(campaign?.options?.dailyMaxLimit) || 1000;
  const accountCount = Math.max(1, totalSamplingSize);

  const perRunSample = Math.max(accountCount * 10, Math.ceil(dailyTarget / 20));

  let contactedSampleSize = Math.min(perRunSample, 1000);
  let notContactedSampleSize = Math.min(Math.ceil(perRunSample / 2), 500);

  const activeCampaigns = await Campaign.countDocuments({
    status: "active",
    workspaceId: campaign.workspaceId
  });

  if (activeCampaigns > 3) {
    const loadFactor = Math.max(0.7, 3 / activeCampaigns);
    contactedSampleSize = Math.floor(contactedSampleSize * loadFactor);
    notContactedSampleSize = Math.floor(notContactedSampleSize * loadFactor);
  }

  contactedSampleSize = contactedSampleSize < 1.5 ? 1 : Math.max(1, Math.round(contactedSampleSize));
  notContactedSampleSize = notContactedSampleSize < 1.5 ? 1 : Math.max(1, Math.round(notContactedSampleSize));

  const [contactedLeads, notContactedLeads] = await Promise.all([
    LeadsCampaign.aggregate([
      { $match: contactedLeadsFilter },
      { $sample: { size: contactedSampleSize } },
    ]),
    LeadsCampaign.aggregate([
      { $match: notContactedLeadsFilter },
      { $sample: { size: notContactedSampleSize } },
    ]),
  ]);

  const leadsList = prioritizeLeads
    ? [...contactedLeads, ...notContactedLeads]
    : [...notContactedLeads, ...contactedLeads];

  const emailList = leadsList.map((doc) => doc.email);
  const blocklist = await warmupService.getBlockedEmails(
    campaign?.workspaceId,
    emailList,
  );

  const blocklistEmails = new Set(blocklist);

  const filteredLeadsList = leadsList.filter(
    (lead) => !blocklistEmails.has(lead?.email)
  );

  return filteredLeadsList;
}

export async function processSequenceVariants() {
  try {
    const campaigns = await Campaign.find(
      {
        status: CampaignStatus.Active,
        'options.winningMetric': { $exists: true, $ne: '' },
      },
      { _id: 1, options: 1 }
    );
    const campaignIds = campaigns.map(c => c?._id);
    const sequences = await CampaignSequence.find({ campaign: { $in: campaignIds } });
    const emailsBySequence = await CampaignEmail.aggregate([
      { $match: { sequence_id: { $in: sequences.map(s => s?._id) } } },
      { $group: { _id: "$sequence_id", count: { $sum: 1 } } }
    ]);

    for (const campaign of campaigns) {
      const leadCount = await LeadsCampaign.countDocuments({ campaign: campaign?._id });
      const campaignSequences = sequences.filter(seq => seq?.campaign.toString() === campaign?._id.toString());

      for (const sequence of campaignSequences) {
        const emailCount = emailsBySequence.find(e => e?._id.toString() === sequence?._id.toString())?.count || 0;

        if (emailCount >= Math.ceil(leadCount * 0.3)) {
          const winningMetric = campaign?.options?.winningMetric;

          const variants = await SequenceVariant.find({ sequenceId: sequence?._id, isActive: true });
          if (variants.length <= 1) continue;

          const variantIds = variants.map(v => v?._id);
          const variantMetrics = await CampaignActivity.aggregate([
            { $match: { type: winningMetric, variant_id: { $in: variantIds } } },
            { $group: { _id: "$variant_id", count: { $sum: 1 } } }
          ]);
          if (!variantMetrics.length) continue;

          const maxCount = Math.max(...variantMetrics.map((v) => v?.count));
          const highestCountVariantIds = variantMetrics
            .filter((v) => v.count === maxCount)
            .map((v) => v._id);

          await SequenceVariant.updateMany(
            { sequenceId: sequence?._id },
            { isActive: false }
          );

          if (highestCountVariantIds.length) {
            await SequenceVariant.updateMany(
              { _id: { $in: highestCountVariantIds } },
              { isActive: true }
            );
          }
        }
      }
    }
  } catch (error) {
    console.error("Error processing campaigns:", error);
    throw error;
  }
}

const updateLeadStatus = async (
  leadId,
  status,
  isRead
) => {
  try {
    const updatedLead = await leadsService.updateLead(leadId, {
      status,
      isRead,
    });
    return updatedLead;
  } catch (error) {
    throw error;
  }
};

async function createLinkedinStat(data,isSkipped = false) {
  try {
    if (!data) return;

    const { eventId, accountId, leadData: queueCampaign } = data;

    let activityType = queueCampaign.sequence_type ? utils.getActivityByType(queueCampaign?.sequence_type) : utils.getActivityBySubject(queueCampaign?.subject);

    const campaignEmail = await CampaignEmail.create({
      unique_id: queueCampaign?.unique_id,
      subject: queueCampaign?.subject,
      sequence_type : queueCampaign?.sequence_type,
      body: queueCampaign?.body,
      from: queueCampaign?.from,
      fromType: "Multichannel",
      campaign_id: queueCampaign?.campaign_id,
      lead_id: queueCampaign?.lead_id,
      sequence_id: queueCampaign?.sequence_id,
      label: queueCampaign?.label,
      sequence_step: queueCampaign?.sequence_step,
      variant_id: queueCampaign?.variant_id,
      message_id: eventId,
      is_skipped: isSkipped,
    });


    const activityMap = {
      [CampaignActivityType.linkedinInviteSent]: LeadStatus.linkedinInvitationSent,
      [CampaignActivityType.linkedinMessageSent]: LeadStatus.linkedinMessageSent,
      [CampaignActivityType.linkedinInMailSent]: LeadStatus.linkedinInMailSent
    };

    const activity = activityMap[activityType] ?? null;

    await leadsService.updateLeadLinkedinStatus(queueCampaign?.lead_id, activity, [accountId]);

    await createActivity({
      campaign_id: campaignEmail.campaign_id,
      sequence_id: campaignEmail.sequence_id,
      lead_id: campaignEmail.lead_id,
      type: isSkipped ? `${activityType} (skipped)` : activityType,
      account_id: campaignEmail.from,
      sequence_step: campaignEmail.sequence_step,
      campaign_email_id: campaignEmail._id,
      variant_id: campaignEmail?.variant_id,
      is_skipped: isSkipped,
    });

    await QueueCampaign.deleteOne({ _id: queueCampaign?._id });

  } catch (error) {
    rollbar.error("Error Creating LinkedIn Stat:", error);
    throw error;
  }
}
async function createStatsForRejectedEmail(campaignEmail) {
  const email = await CampaignEmail.create({
    unique_id: campaignEmail?.unique_id,
    subject: campaignEmail?.subject,
    body: campaignEmail?.body,
    from: campaignEmail?.from,
    campaign_id: campaignEmail?.campaign_id,
    lead_id: campaignEmail?.lead_id,
    sequence_id: campaignEmail?.sequence_id,
    label: campaignEmail?.label,
    sequence_step: campaignEmail?.sequence_step,
    variant_id: campaignEmail?.variant_id,
    message_id: campaignEmail?.message_id,
    email_bounced: true,
    fromType: "Account",
  });

  await LeadsCampaign.findByIdAndUpdate(campaignEmail?.lead_id, {
    isRead: false,
    status: LeadStatus.Bounced,
  });

  await createActivity({
    campaign_id: campaignEmail?.campaign_id,
    sequence_id: campaignEmail?.sequence_id,
    lead_id: campaignEmail?.lead_id,
    type: CampaignActivityType?.Sent,
    account_id: campaignEmail?.from,
    sequence_step: campaignEmail?.sequence_step,
    campaign_email_id: email?._id,
    variant_id: campaignEmail?.variant_id,
  });

  await createActivity({
    campaign_id: campaignEmail?.campaign_id,
    sequence_id: campaignEmail?.sequence_id,
    lead_id: campaignEmail?.lead_id,
    type: CampaignActivityType?.Bounce,
    account_id: campaignEmail?.from,
    sequence_step: campaignEmail?.sequence_step,
    campaign_email_id: email?._id,
    variant_id: campaignEmail?.variant_id,
  });
}

export async function spinTaxEmail(prompt, workspace) {
  const { aiWriterCredits } = await billingService.findUserPlanUsage(workspace);
  if (aiWriterCredits < 1)
    throw new HttpErrors.BadRequest("Insufficient ai credit left");
  const body = await openaiService.generateSpintaxEmail(prompt);
  await billingService.updateUserUsage(workspace, {
    aiWriterCredits: aiWriterCredits - 1,
  });
  return body;
}

export async function updateLabelData(labelId, data) {
  const label = await CampaignEmailLabel.findOneAndUpdate(
    { _id: labelId },
    { $set: data },
  );

  return true;
}


export function compareBodies(previousBody, updatedBody) {
  const previousSrcs = extractImageSrcs(previousBody);
  const updatedSrcs = new Set(extractImageSrcs(updatedBody));
  const removedSrcs = previousSrcs.filter((src) => !updatedSrcs.has(src));
  return removedSrcs;
}

function extractImageSrcs(body = '') {
  if (typeof body !== 'string') return [];
  const dom = new JSDOM(body);
  const images = [...dom.window.document.querySelectorAll('img')];
  return [...new Set(images.map(img => img.src).filter(Boolean))];
}

function extractImageSrcsFromMultipleBodies(bodies = []) {
  if (!Array.isArray(bodies)) return [];
  const srcs = bodies.flatMap(body => extractImageSrcs(body));
  return [...new Set(srcs)];
}

export async function createCampaignLog({ campaignId, logMessage }) {
  const log = new CampaignLog({ campaignId, logMessage });
  await log.save();
  return log;
}

export async function createCampaignMailboxActivityLogs({
  campaignId,
  logMessage,
  fallbackCreatedBy = null,
}) {
  const campaign = await Campaign.findById(campaignId).select("name createdBy workspaceId options.emailAccounts").lean();
  const emailAccounts = Array.isArray(campaign?.options?.emailAccounts)
    ? campaign.options.emailAccounts
        .map((email) => String(email || "").trim().toLowerCase())
        .filter(Boolean)
    : [];

  if (!campaign || !emailAccounts.length) {
    return { count: 0 };
  }

  const accounts = await Account.find({
    workspaceId: campaign.workspaceId,
    email: { $in: emailAccounts },
  })
    .select("_id createdBy email")
    .lean();

  await Promise.all(
    accounts.map((account) =>
      accountService.createLogs({
        createdBy: account?.createdBy || fallbackCreatedBy || campaign?.createdBy,
        logMessage,
        accountId: account?._id,
      })
    )
  );

  return { count: accounts.length };
}

export async function getCampaignLogs({ campaignId, offset, limit }) {
  const options = { offset, limit, sort: { createdAt: -1 } }
  const logs = await CampaignLog.paginate({ campaignId }, options)

  return logs
}

export const getVariablesByCampaign = async (campaignId) => {
  const leads = await LeadsCampaign.find({ campaign: campaignId })
    .sort({ createdAt: -1 })
    .lean();

  const lead = leads[0];
  const accounts = await Account.find({ workspaceId: lead?.workspaceId }).lean();

  const leadFieldKeys = [
    'firstName', 'lastName', 'title', 'email',
    'website', 'companyName', 'phone', 'location', 'city', 'industry', 'iceBreaker'
  ];

  const placeholders = {
    firstName: 'David',
    lastName: 'Loo',
    title: 'Owner',
    email: 'test@mail.com',
    website: 'www.success.ai',
    companyName: 'Success.ai',
    phone: '*******99',
    location: 'USA',
    city: 'New York',
    industry: 'Technology',
    iceBreaker: "Hope you're doing well!"
  };

  const leadFields = {};
  for (const key of leadFieldKeys) {
    for (const l of leads) {
      if (l[key]) {
        leadFields[key] = l[key];
        break;
      }
    }

    if (!leadFields[key]) {
      leadFields[key] = placeholders[key];
    }
  }

  const customVariables = {};
  for (const l of leads) {
    for (const v of l?.variables || []) {
      if (v?.variableTitle && v?.variableValue && !(v?.variableTitle in customVariables)) {
        customVariables[v?.variableTitle] = v?.variableValue;
      }
    }
  }

  let senderFirst = null;
  let senderLast = null;
  let signature = null;
  for (const acc of accounts) {
    const cleanedFirst = acc?.name?.first?.trim();
    const cleanedLast = acc?.name?.last?.trim();
    const cleanedSignature = acc?.signature?.replace(/<[^>]*>/g, '').trim();

    if (!senderFirst && cleanedFirst) senderFirst = cleanedFirst;
    if (!senderLast && cleanedLast) senderLast = cleanedLast;
    if (!signature && cleanedSignature) signature = acc?.signature;

    if (senderFirst && senderLast && signature) break;
  }

  return {
    ...leadFields,
    senderName: `${senderFirst || 'Noah'} ${senderLast || ''}`.trim(),
    signature: signature || 'noah',
    ...customVariables
  };
};


export async function linkedinMessageWebhook(linkedInData) {
  try {
    const { chat_id, sender, message_id, account_info, event ,message ,account_id } = linkedInData;
    const CampaignEmailData = await CampaignEmail.findOne({ message_id: chat_id }).sort({ createdAt: -1 }).lean();
    if (CampaignEmailData && event === 'message_received') {
        await CampaignEmail.updateOne(
          { _id: CampaignEmailData?._id },
          { multichannel_replied: true }
        );
    }
  } catch (error) {
    throw error;
  }
}

export async function addDealValue(lead_id, dealValue, labelId) {
  try {
    const campaignEmail = await CampaignEmail.findOne({ lead_id: lead_id, label: labelId });
    if (!campaignEmail) {
      throw new Error("CampaignEmail not found");
    }
    campaignEmail.valuePerDeal = dealValue;
    await campaignEmail.save({ validateBeforeSave: false });
    return campaignEmail;
  } catch (error) {
    throw error;
  }
}
