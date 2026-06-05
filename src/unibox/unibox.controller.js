import * as uniboxService from "./unibox.service.js";
import mongoose from "mongoose";
import HttpErrors from "http-errors";
import CampaignEmail from "../campaigns/models/campaign-email.model.js";
import Account from "../account/models/account.model.js";
import Campaign from "../campaigns/models/campaign.model.js"
import rollbar from "../common/utils/rollbar.js";
import { updateCampaignEmail, getAllCampaign } from "../campaigns/campaign.service.js";
import LeadsCampaign from "../leads/models/leads-campaign.model.js";
import { deleteEmailLead } from "../leads/leads.service.js";
import {
  enqueueInboundEvent,
  InboundEventSource,
  InboundEventType,
} from "../campaign-v2/inbound-event.service.js";

export async function getAllEmails(req, res) {
  let { campaignId, accountId, unread, perPage = 20, page = 1, label, time_period, offset = 0, workspaceId, KanbanColumnId, search , cursor } = req.query;
  const filters = {};
  const timePeriodMap = {
    last_365_days: 365,
    last_180_days: 180,
    last_90_days: 90,
     last_30_days: 30,
    last_7_days: 7,
  };

  const calculateStartDate = (days) => {
    const currentDate = new Date();
    return new Date(currentDate.getTime() - days * 24 * 60 * 60 * 1000);
  };

  // if (timePeriodMap.hasOwnProperty(time_period)) {
  //   filters.createdAt = {
  //     $gte: calculateStartDate(timePeriodMap[time_period]),
  //   };
  // } else {
  //   filters.createdAt = {
  //     $gte: new Date(new Date().getTime() - 7 * 24 * 60 * 60 * 1000),
  //   };
  // }

  perPage = Number(perPage);
  page = Number(page);
  offset = Number(offset)
  if (campaignId) filters.campaign_id = new mongoose.Types.ObjectId(campaignId);
  if (accountId) filters.from = new mongoose.Types.ObjectId(accountId);
  if (label) filters.label = new mongoose.Types.ObjectId(label);

  try {
    const { emailList, totalEmailCount, totalPages } = await uniboxService.getInboxEmails({
      filters,
      perPage,
      page,
      offset,
      unread,
      workspaceId,
      KanbanColumnId,
      search: search || null,
      cursor
    });

    if (!emailList) throw new HttpErrors.NotFound("emails not found");
    res.send({ docs: emailList, totalEmailCount, perPage, offset,totalPages:totalPages });
  } catch (error) {
    console.error(error);
    rollbar.error(error);
    res.status(500).send("An error occurred while fetching emails.");
  }
}

export async function getAllSentEmails(req, res) {
  let { perPage = 20, page = 1, offset = 0, workspaceId, cursor, search, campaignId, accountId, label } = req.query;
  const filters = {};

  perPage = Number(perPage);
  page = Number(page);
  offset = Number(offset)
  if (campaignId) filters.campaign_id = new mongoose.Types.ObjectId(campaignId);
  if (accountId) filters.account_id = new mongoose.Types.ObjectId(accountId);

  try {
    const { emailSentList, totalSentEmailCount } = await uniboxService.getSentEmails({
      filters,
      perPage,
      page,
      offset,
      workspaceId,
      cursor,
      search: search || null,
      label: label || null
    });

    if (!emailSentList) throw new HttpErrors.NotFound("emails not found");
    res.send({ docs: emailSentList, totalEmailCount: totalSentEmailCount, totalSentEmailCount, perPage, offset });
  } catch (error) {
    console.error(error);
    rollbar.error("An error occurred while fetching emails.", error);
    res.status(500).send("An error occurred while fetching emails.");
  }
}

export async function sendEmailReplies(req, res) {
  const sentReply = await uniboxService.sendEmailReplies(req.body);
  res.send({ message: "Reply sent successfully" });
}

export async function deleteEmails(req, res) {
  const deleteEmails = await uniboxService.deleteEmails(req.params.id)
  res.send({ message: "Email deleted successfully" })
}

export async function deleteBulkEmails(req, res) {
  const ids = req?.body?.ids;
  const value = true;
  const workspace = req?.workspace;

  let accounts = [];
  let campaigns = [];
  let campaignsWithUnreadCount = [];
  let accountsWithUnreadCount = [];

  await Promise.all(ids.map(async (id) => {
    const { accounts: emailAccounts, campaigns: emailCampaigns } = await fetchAndProcessEmail(id, value);
    accounts = [...accounts, ...emailAccounts];
    campaigns = [...campaigns, ...emailCampaigns];
    await uniboxService.deleteEmails(id);
    campaignsWithUnreadCount = await getCampaignsWithUnreadCount(campaigns);
    accountsWithUnreadCount = await getAccountsWithUnreadCount(accounts);
  }));

  const campaignDatacount = await uniboxService.getUnreadCount(workspace);
  const message = "Email(s) deleted successfully";

  res.send({ accountsWithUnreadCount, campaignsWithUnreadCount, campaignDatacount, message });
}

export async function removeEmailLead(req, res) {
  const ids = req?.body?.ids;
  let data = req?.body?.data;
  const value = true;
  const user = req?.user;
  const workspace = req?.workspace;

  let accounts = [];
  let campaigns = [];
  let campaignsWithUnreadCount = [];
  let accountsWithUnreadCount = [];

  await Promise.all(ids.map(async (id) => {
    const { accounts: emailAccounts, campaigns: emailCampaigns, openedEmail } = await fetchAndProcessEmail(id, value);
    accounts = [...accounts, ...emailAccounts];
    campaigns = [...campaigns, ...emailCampaigns];

    const leadEmail = await LeadsCampaign.findById({ _id: openedEmail?.lead_id }, { email: 1 }).lean();
    if (leadEmail) {
      data.email = leadEmail?.email;
      await deleteEmailLead(data, user, workspace);
    } else {
      await CampaignEmail.findByIdAndUpdate(
        { _id: openedEmail?._id },
        { $set: { isDeleted: true } },
        { new: true }
      );
    }
    campaignsWithUnreadCount = await getCampaignsWithUnreadCount(campaigns);
    accountsWithUnreadCount = await getAccountsWithUnreadCount(accounts);
  }));

  const campaignDatacount = await uniboxService.getUnreadCount(workspace);
  const message = data?.allCampaign && data?.blocklist
    ? "Lead added to blocklist and deleted successfully"
    : data?.blocklist
      ? "Lead added to blocklist"
      : "Lead(s) deleted successfully";

  res.send({ accountsWithUnreadCount, campaignsWithUnreadCount, campaignDatacount, message });
}

export async function getEmailReplies(req, res) {
  let { campaignEmailId } = req.query;
  // const filters = {
  //   _id: new mongoose.Types.ObjectId(campaignEmailId),
  // };
  // await uniboxService.updateAllRepliedEmails(campaignEmailId);
  let { replies } = await uniboxService.getEmailRepliesFromDB({
    filters: { campaignEmailId },
  });
  // if (replies.length == 0) {
  //   // await uniboxService.updateEmailReplies({ filters });
  //   replies = await uniboxService.getEmailRepliesFromDB({
  //     filters: { campaignEmailId },
  //   });
  // } else {
  //   // uniboxService.updateEmailReplies({ filters });
  // }
  if (!replies) throw new HttpErrors.NotFound("reply emails not found");
  res.send({ docs: replies });
}

export async function sendEmailForward(req, res) {
  const fordward = await uniboxService.sendEmailForward(req.body);
  res.send({ message: "Forward email sent" });
}

export async function openEmails(req, res) {
  const id = req.params.id
  const value = req.body.value
  let openedEmail = await uniboxService.OpenedEmails(id, value);
  openedEmail = await CampaignEmail.findById({_id: openedEmail?._id})
  const unreadCount = await uniboxService.getUnreadCount(req?.workspace);
  const account = await Account.findById({_id: openedEmail?.from}, {email: 1})
  const campaign = await Campaign.findById({_id: openedEmail?.campaign_id}, {name: 1})
  res.send({ message: "Email Opened successfully", email: account?.email, name: campaign?.name, unreadEmailCount: unreadCount })
}

export async function openBulkEmails(req, res) {
  const ids = req?.body?.ids;
  const value = req?.body?.value;

  let accounts = [];
  let campaigns = [];

  await Promise.all(ids.map(async (id) => {
    let openedEmail = await uniboxService.OpenedEmails(id, value);
    openedEmail = await CampaignEmail.findById({_id: openedEmail?._id});
    const account = await Account.findById({_id: openedEmail?.from});
    const campaign = await Campaign.findById({_id: openedEmail?.campaign_id});
    accounts.push(account);
    campaigns.push(campaign);
  }));
  const campaignsWithUnreadCount = await getCampaignsWithUnreadCount(campaigns);
  const accountsWithUnreadCount = await getAccountsWithUnreadCount(accounts);
  const unreadCount = await uniboxService.getUnreadCount(req?.workspace);

  res.send({ accountsWithUnreadCount, campaignsWithUnreadCount, unreadCount });
}

export async function updateBulkCampaignEmail(req, res) {
  const ids = req.body.ids
  const labelId = req.body.labelId
  await Promise.all(ids.map(async (id) => {
    await updateCampaignEmail(id, labelId);
  }));
  res.send({ message: "Bulk label updated" });
}

export async function email_reply_webhook(req, res){
  const isBounce = req?.body?.data?.isBounce;
  res.status(200).send('Received')

  if(!isBounce){
    try {
      await enqueueInboundEvent({
        source: InboundEventSource.EmailEngine,
        eventType: InboundEventType.Reply,
        rawPayload: req?.body,
        headers: req?.headers,
        query: req?.query,
      })
    } catch (error) {
      rollbar.error('Error in email_reply_webhook enqueue:', error)
    }
  }
}

async function fetchAndProcessEmail(id, value) {
  let accounts = [];
  let campaigns = [];

  let openedEmail = await uniboxService.OpenedEmails(id, value);
  openedEmail = await CampaignEmail.findById({ _id: openedEmail?._id });
  const account = await Account.findById({ _id: openedEmail?.from });
  const campaign = await Campaign.findById({ _id: openedEmail?.campaign_id });

  accounts.push(account);
  campaigns.push(campaign);

  return { accounts, campaigns, openedEmail };
}

async function getCampaignsWithUnreadCount(campaigns) {
  return await Promise.all(
    campaigns.map(async (campaign) => {
      const actualUnreadCount = await CampaignEmail.countDocuments({
        campaign_id: campaign?._id,
        portal_email_opened: false,
        email_replied: true,
        isDeleted: { $ne: true }
      });
      return {
        ...campaign?._doc,
        actualUnreadCount
      };
    })
  );
}

async function getAccountsWithUnreadCount(accounts) {
  return await Promise.all(
    accounts.map(async (account) => {
      const actualUnreadCount = await CampaignEmail.countDocuments({
        from: account?._id,
        portal_email_opened: false,
        email_replied: true,
        isDeleted: { $ne: true }
      });

      return {
        ...account?._doc,
        actualUnreadCount
      };
    })
  );
}

export async function getLinkedInChats(req, res) {
  const { cursor, accountType, campaignId } = req?.query
  try {
    const chats = await uniboxService.retrieveLinkedInChats(cursor, accountType, req?.user, campaignId);
    res.send(chats)
  } catch (error) {
    // res.status(error.status || HttpErrors.InternalServerError).send(error.message)
    const statusCode = Number(error.status || error.statusCode) || 500;
    res.status(statusCode).json({ error: error.message || 'Internal Server Error' });
  }
}

export async function getLinkedMessagesFromChatId(req, res) {
  const { cursor, chatId, limit } = req?.query
  try {
    const messages = await uniboxService.retrieveMessagesFromChatId(chatId, cursor, limit)
    res.send(messages)
  } catch (error) {
    res.status(error.status || HttpErrors.InternalServerError).send(error.message)
  }
}

export async function postMessageToChat(req, res) {
  const { chatId, text, quoteId } = req?.body
  try {
    const response = await uniboxService.sendMessagesToChat(chatId, text, quoteId, req?.user)
    res.send(response)
  } catch (error) {
    res.status(error.status || HttpErrors.InternalServerError).send(error.message)
  }
}
