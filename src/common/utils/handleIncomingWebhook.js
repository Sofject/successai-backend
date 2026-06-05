import axios from "axios";
import Account from "../../account/models/account.model.js";
import Lead from '../../leads/models/leads-campaign.model.js';
import IntegrationsLogs from "../../integration/models/integration-logs.model.js";

const EVENT_EMOJIS = {
  'email_sent': '📧',
  'email_opened': '👀',
  'email_link_clicked': '🔗',
  'reply_received': '💬',
  'email_bounced': '⚠️',
  'lead_marked_interested': '💚',
  'lead_marked_not_interested': '❌',
  'lead_marked_neutral': '📧',
  'meeting_booked': '📅',
  'closed': '🔄',
  'meeting_complete_not_closed': '✔️',
  'out_of_office': '🏠',
  'wrong_person': '⚫',
  'lead_unsubscribed': '✉️',
  'campaign_completed': '🏁'
};

async function findAccount(accountId) {
  const account = await Account.findById(accountId, 'email').lean();
  if (!account) {
    throw new Error('Account not found. The account may have been deleted.');
  }
  return account;
}

async function findLead(leadId) {
  const lead = await Lead.findById(leadId, 'email firstName companyName').lean();
  if (!lead) {
    throw new Error('Lead not found');
  }
  return lead;
}

async function createIntegrationLog(fromEmail, toEmail, eventType, createdBy, campaignId, workspaceId ) {
  await IntegrationsLogs.create({
    from: fromEmail,
    to: toEmail,
    eventType: eventType,
    createdBy: createdBy,
    campaignId: campaignId,
    workspaceId: workspaceId
  });
}

function createBodySnippet(body) {
  if (!body) return 'N/A';
  
  const plainText = body
    .replace(/<[^>]*>/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  
  const firstSentence = plainText.split(/[.!?]/)[0].trim();
  
  if (firstSentence.length > 150) {
    return firstSentence.substring(0, 150).trim() + '...';
  }
  
  return firstSentence + (plainText.length > firstSentence.length ? '...' : '');
}

function createSlackPayload(data) {
  const emoji = EVENT_EMOJIS[data.event] || '📬';
  const eventName = data.event.replace(/_/g, ' ').replace(/\b\w/g, l => l.toUpperCase());

  const blocks = [
    {
      type: 'section',
      text: {
        type: 'mrkdwn',
        text: `*${emoji} ${eventName}*`
      }
    },
    {
      type: 'section',
      text: {
        type: 'mrkdwn',
        text: `*Lead:*\n${data.to}`
      }
    },
    {
      type: 'section',
      text: {
        type: 'mrkdwn',
        text: `*Campaign:*\n${data.campaignName || 'N/A'}`
      }
    }
  ];

  if (data.body) {
    const snippet = createBodySnippet(data.body);
    blocks.push({
      type: 'section',
      text: {
        type: 'mrkdwn',
        text: `*Message:*\n${snippet}`
      }
    });
  }

  return { blocks };
}

async function postWebhook(url, data) {
  const payload = url.includes('hooks.slack.com') ? createSlackPayload(data) : data;

  await axios.post(url, payload, {
    headers: {
      'Content-Type': 'application/json',
    },
    timeout: 10000,
  });
}

export async function handleIncomingWebhook(campaign, event, data) {
  try {
    const [account, lead] = await Promise.all([
      findAccount(data?.from),
      findLead(data?.lead_id)
    ]);

    await createIntegrationLog(account.email, lead.email, event.eventType, campaign.createdBy, event.campaignId, campaign?.workspaceId);

    const postData = {
      firstName: lead.firstName,
      company: lead.companyName,
      from: account.email,
      to: lead.email,
      event: event.eventType,
      timeStamps: new Date().toISOString(),
      id: data?._id,
      uniqueID: data?.unique_id,
      body: data?.bodyTextHtml || data?.body,
      subject: data?.subject,
      sequenceId: data?.suquence_id,
      isDeleted: data?.isDeleted,
      label: data?.label,
      sequenceStep: data?.sequenceStep,
      campaignId: campaign?._id,
      campaignName: campaign?.name,
      threadId: data?.lead_id
    };

    await postWebhook(event.webhookUrl, postData);
  } catch (e) {
    console.error('Error in handleIncomingWebhook:', e);
    throw e;
  }
}

export default handleIncomingWebhook;
