import Campaign from "../../campaigns/models/campaign.model.js";
import Account from "../../account/models/account.model.js"
import moment from "moment-timezone";
import CampaignSchedule from "../../campaigns/models/campaign-schedule.model.js";
import LeadsCampaign from "../../leads/models/leads-campaign.model.js";
import CampaignActivity from "../../campaigns/models/campaign-activity.model.js";
import mongoose from "mongoose";
import CampaignEmail from "../../campaigns/models/campaign-email.model.js";
import AccountWarmupStats from "../../account/models/account_warmup_stats.js";
import WorkSpace from "../../workSpaces/models/workSpace.model.js";

async function getLeadCounts(id) {
  const leadCounts = await LeadsCampaign.aggregate([
    { $match: { campaign: new mongoose.Types.ObjectId(id) } },
    { $group: { _id: "$status", count: { $sum: 1 } } },
    { $group: { _id: null, counts: { $push: { status: "$_id", count: "$count" } }, totalLeads: { $sum: "$count" } } },
    { $unwind: "$counts" },
    { $project: { _id: 0, status: "$counts.status", count: "$counts.count", totalLeads: 1 } },
  ]);

  return {
    totalLeads: leadCounts[0]?.totalLeads || 0,
    contacted: leadCounts.find(item => item.status === 'contacted')?.count || 0,
    notContacted: leadCounts.find(item => item.status === 'not contacted')?.count || 0,
    completed: leadCounts.find(item => item.status === 'completed')?.count || 0,
    bounced: leadCounts.find(item => item.status === 'bounced')?.count || 0,
    unsubscribed: leadCounts.find(item => item.status === 'unsubscribe')?.count || 0,
  };
}

async function getNewContactedLeads(id, startDate, endDate) {
  let matchStage = {};
  if (startDate) {
    const start = moment(startDate, 'MM-DD-YYYY').startOf('day').toDate();
    matchStage.createdAt = { $gte: start };
    if (endDate) {
      const end = moment(endDate, 'MM-DD-YYYY').endOf('day').toDate();
      matchStage.createdAt.$lte = end;
    }
  }
  const campaignId = new mongoose.Types.ObjectId(id);
  const count = await CampaignEmail.countDocuments({
    campaign_id: campaignId,
    sequence_step: 1,
    isDeleted: false,
    ...matchStage,
  });
  return count;
}

async function getCampaignActivity(id, start, end) {
  let startDate = start ? moment(start, 'MM-DD-YYYY').valueOf() : null;
  let endDate = end ? moment(end, 'MM-DD-YYYY').valueOf() : moment().valueOf();

  const campaign = await Campaign.findById({_id: id}).select('workspaceId');
  const workspace = await WorkSpace.findById({_id: campaign?.workspaceId});
  const campaignTimeZone = workspace?.timezone.split(' ')[0];

  if (startDate) {
    startDate = convertTimestampToTimezone(startDate, campaignTimeZone).startOf("day").toDate();
  }
  endDate = convertTimestampToTimezone(endDate, campaignTimeZone).endOf("day").toDate();

  const matchConditions = {
    campaign_id: new mongoose.Types.ObjectId(id),
    createdAt: { $lte: endDate },
  };

  if (startDate) {
    matchConditions.createdAt.$gte = startDate;
  }

  const graph = await CampaignActivity.aggregate([
    {
      $match: matchConditions,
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
        uniqueOpen: {
          $sum: { $cond: { if: { $eq: ["$type", "unique_open"] }, then: 1, else: 0 } },
        },
        reply: {
          $sum: { $cond: { if: { $eq: ["$type", "reply"] }, then: 1, else: 0 } },
        },
        click: {
          $sum: { $cond: { if: { $eq: ["$type", "click"] }, then: 1, else: 0 } },
        },
        uniqueClick: {
          $sum: { $cond: { if: { $eq: ["$type", "unique_click"] }, then: 1, else: 0 } },
        },
      },
    },
  ]);
  return graph;
}

async function getCampaignName(id) {
  const campaign = await Campaign.findById(id, { name: 1 });
  return campaign?.name;
}

export async function getCampaignAnalyticsGraphData(id, workspaceId) {
  try {
    const campaign = await Campaign.findById({ _id: id, workspaceId: workspaceId });

    if (!campaign) {
      return { status: "fail", returnStatus: 404, message: "Campaign not found" }
    }

    const [leadCounts, campaignActivity] = await Promise.all([
      getLeadCounts(id),
      getCampaignActivity(id)
    ]);

    const graph = campaignActivity[0] || {};

    const result = {
      campaignId: id,
      campaignName: campaign?.name,
      totalLeads: leadCounts?.totalLeads,
      contacted: leadCounts?.contacted,
      notYetContacted: leadCounts?.notContacted,
      leadsWhoRead: graph?.open || 0,
      leadsWhoReplied: graph?.reply || 0,
      bounced: leadCounts?.bounced,
      unsubscribed: leadCounts?.unsubscribed,
      completed: leadCounts?.completed,
    }
    return { status: 'success', result };
  } catch (err) {
    return { status: 'fail', returnStatus: 404, message: 'Campaign not found' };
  }
}

async function fetchCampaignData(campaignId, startDate, endDate) {
  const results = await Promise.allSettled([
    getCampaignName(campaignId),
    getCampaignActivity(campaignId, startDate, endDate),
    getNewContactedLeads(campaignId, startDate, endDate),
  ]);

  const campaignName = results[0].status === 'fulfilled' ? results[0].value : 'Unknown Campaign';
  const campaignActivity = results[1].status === 'fulfilled' ? results[1].value : [{}];
  const newLeads = results[2].status === 'fulfilled' ? results[2].value : 0;

  const { open = 0, reply = 0, sent = 0 } = campaignActivity[0] || {};

  return {
    campaignId: campaignId,
    campaignName: campaignName,
    emailsRead: open,
    leadsReplied: reply,
    newLeadsContacted: newLeads,
    emailsSent: sent,
  };
}


export async function getCampaignCountData(id, startDate, endDate, workspaceId) {
  try {
    if (startDate) {
      const start = validateDate(startDate, 'start date');
      if (start?.status === 'fail') {
        return start;
      }
    }
    if (endDate) {
      const end = validateDate(endDate, 'end date');
      if (end.status === 'fail') {
        return end;
      }
      if (moment(endDate, 'MM-DD-YYYY').isBefore(moment(startDate, 'MM-DD-YYYY'))) {
        return { status: 'fail', returnStatus: 400, message: 'End date cannot be less than start date.' };
      }
    }
    let result = [];
    if (id) {
      if (!mongoose.Types.ObjectId.isValid(id) || id.length !== 24) {
        return { status: 'fail', returnStatus: 400, message: 'Invalid campaign ID' };
      }
      const campaign = await Campaign.findById({ _id: id, workspaceId: workspaceId });
      if (!campaign) {
        return { status: 'fail', returnStatus: 404, message: 'Campaign not found' };
      }

      result = await fetchCampaignData(id, startDate, endDate);
      return { status: 'success', result };
    }
    const campaigns = await Campaign.find({ workspaceId: workspaceId });
    if (campaigns.length == 0) {
      return { status: 'fail', returnStatus: 404, message: 'Campaigns not found' };
    }
    const campaignDataPromises = campaigns.map(({ _id }) =>
      fetchCampaignData(_id, startDate, endDate)
    );

    const results = await Promise.allSettled(campaignDataPromises);

    result = results
      .filter(result => result?.status === 'fulfilled')
      .map(result => result?.value);

    return { status: 'success', result };
  } catch {
    return { status: 'fail', returnStatus: 404, message: 'Campaign not found' };
  }
}


export async function getAccountSummaryData(email, startDate, endDate, workspaceId) {
  try {
    let matchStage = { email };
    let result = {};

    const account = await Account.findOne({ email: email, workspaceId: workspaceId });
    if (!account) {
      return { status: 'fail', returnStatus: 404, message: 'Account not found' };
    }

    if (startDate) {
      const start = validateDate(startDate, 'start date');
      if (start?.status === 'fail') {
        return start;
      }
      const startMoment = moment(startDate, 'MM-DD-YYYY').startOf('day').toDate();
      matchStage.createdAt = { $gte: startMoment };
    }

    if (endDate) {
      const end = validateDate(endDate, 'end date');
      if (end.status === 'fail') {
        return end;
      }
      const endMoment = moment(endDate, 'MM-DD-YYYY').endOf('day').toDate();
      if (moment(endDate, 'MM-DD-YYYY').isBefore(moment(startDate, 'MM-DD-YYYY'))) {
        return { status: 'fail', returnStatus: 400, message: 'End date cannot be less than start date.' };
      }
      matchStage.createdAt = { ...matchStage.createdAt, $lte: endMoment };
    }

    const stats = await AccountWarmupStats.aggregate([
      {
        $match: matchStage
      },
      {
        $group: {
          _id: null,
          inbox_count: { $sum: '$inbox_count' },
          received_count: { $sum: '$received_count' },
          sent_count: { $sum: '$sent_count' },
          spam_count: { $sum: '$spam_count' }
        }
      },
      {
        $project: {
          _id: 0,
          inbox_count: 1,
          received_count: 1,
          sent_count: 1,
          spam_count: 1
        }
      }
    ]).exec();
    const data = {
      inboxCount: 0,
      receivedCount: 0,
      sentCount: 0,
      spamCount: 0
    }
    result = stats[0] ? stats[0] : data;
    return { status: 'success', result };
  }
  catch (err) {
    return { status: 'fail', returnStatus: 404, message: 'Account not found' };
  }
}

export function convertTimestampToTimezone(timestamp, timezone) {
  const numberTime = Number(timestamp)
  const momentDate = moment(numberTime);

  const time = momentDate.tz(timezone);
  return time;
}

function validateDate(date, label) {
  if (!moment(date, 'MM-DD-YYYY', true).isValid()) {
    return { status: 'fail', returnStatus: 400, message: `Invalid ${label} format. Expected format is MM-DD-YYYY.` };
  }

  if (moment(date, 'MM-DD-YYYY').isAfter(moment())) {
    return { status: 'fail', returnStatus: 400, message: `${label} cannot be in the future.` };
  }
  return { status: 'success' };
}

export async function getCampaignEmailSentTodayCount(email, workspaceId) {
  try {
    let result = [];

    if (email) {
      const account = await Account.findOne({ email: email, workspaceId: workspaceId });
      if (!account) {
        return { status: 'fail', returnStatus: 404, message: 'Account not found' };
      }
      result = await getAccountStats([account]);
      return { status: 'success', result };
    }

    const accounts = await Account.find({ workspaceId: workspaceId });
    if (accounts.length == 0) {
      return { status: 'fail', returnStatus: 404, message: 'Accounts not found' };
    }
    result = await getAccountStats(accounts);
    return { status: 'success', result };
  } catch (err) {
    console.log(`err`, err)
    return { status: 'fail', returnStatus: 404, message: 'Account not found' };
  }
}

export async function getAccountStats(accounts) {
  const ids = accounts.map(account => account._id);
  const results = await CampaignActivity.aggregate([
    {
      $match: {
        account_id: { $in: ids },
        createdAt: {
          $gte: moment().startOf("day").toDate(),
        },
      },
    },
    {
      $group: {
        _id: "$account_id",
        sent: {
          $sum: { $cond: { if: { $eq: ["$type", "sent"] }, then: 1, else: 0 } },
        },
        open: {
          $sum: { $cond: { if: { $eq: ["$type", "open"] }, then: 1, else: 0 } },
        },
        uniqueOpen: {
          $sum: { $cond: { if: { $eq: ["$type", "unique_open"] }, then: 1, else: 0 } },
        },
        reply: {
          $sum: { $cond: { if: { $eq: ["$type", "reply"] }, then: 1, else: 0 } },
        },
        click: {
          $sum: { $cond: { if: { $eq: ["$type", "click"] }, then: 1, else: 0 } },
        },
        uniqueClick: {
          $sum: { $cond: { if: { $eq: ["$type", "unique_click"] }, then: 1, else: 0 } },
        },
      },
    },
  ]);
  const finalResults = ids.map(id => {
    const account = accounts.find(acc => acc?._id.toString() === id.toString());
    const result = results.find(r => r?._id?.toString() === id.toString());
    return {
      accountId: id,
      email: account?.email,
      sent: result ? result?.sent : 0,
      open: result ? result?.open : 0,
      reply: result ? result?.reply : 0,
      click: result ? result?.click : 0,
    };
  });
  return finalResults;
}