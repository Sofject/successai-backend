import * as accountService from '../account/account.service.js'
import CampaignEmail from '../campaigns/models/campaign-email.model.js'
import CampaignReply from '../campaigns/models/campaign-reply.model.js'
import CampaignActivity from '../campaigns/models/campaign-activity.model.js'
import moment from 'moment'
import HttpErrors from 'http-errors'
import * as utils from '../common/utils/utils.js'
import CampaignActivityType from '../campaigns/enum/campaign-activity-type.enum.js'
// Import from V1 and V2, use feature flag to select
import { createActivity as createActivityV1, createBlocklistRecordFromLead as createBlocklistRecordFromLeadV1, getCampaignEvent as getCampaignEventV1, updateCampaignEmail as updateCampaignEmailV1 } from '../campaigns/campaign.service.js'
import { createActivity as createActivityV2, createBlocklistRecordFromLead as createBlocklistRecordFromLeadV2, getCampaignEvent as getCampaignEventV2, updateCampaignEmail as updateCampaignEmailV2 } from '../campaign-v2/campaign-v2.service.js'
const USE_CAMPAIGN_V2 = process.env.USE_CAMPAIGN_V2 === 'true';
const createActivity = USE_CAMPAIGN_V2 ? createActivityV2 : createActivityV1;
const createBlocklistRecordFromLead = USE_CAMPAIGN_V2 ? createBlocklistRecordFromLeadV2 : createBlocklistRecordFromLeadV1;
const getCampaignEvent = USE_CAMPAIGN_V2 ? getCampaignEventV2 : getCampaignEventV1;
const updateCampaignEmail = USE_CAMPAIGN_V2 ? updateCampaignEmailV2 : updateCampaignEmailV1;
import Campaign from '../campaigns/models/campaign.model.js'
import LeadsCampaign from '../leads/models/leads-campaign.model.js'
import {
  checkEmailConfig,
} from '../common/services/smtp.service.js'
import { sendCampaignEmail as sendCampaignEmailV2 } from '../campaign-v2/email-v2.service.js'
import { isSharedSenderEnabledFor } from "../mailer/provider-router/route.service.js";
import * as azureService from '../common/services/azure.service.js'
import Account from '../account/models/account.model.js'
import User from '../user/models/user.model.js'
import rollbar from '../common/utils/rollbar.js'
import logger from '../common/utils/logger.js'
import { evaluateEmailReply } from '../common/services/openai.service.js'
import CampaignEmailLabel from '../campaigns/models/campaign-email-label.model.js'
import handleIncomingWebhook from '../common/utils/handleIncomingWebhook.js'
import EventOptions from '../integration/enum/webhook-inegration.enum.js'
import Event from '../integration/models/Intergration-webhook.model.js'
import KanbanColumn from '../DealPipeLineCRM/models/KanbanColumn.js';
import mongoose from "mongoose";
import { uploadImage } from '../common/utils/uploadImg.js'
import { getLead } from '../leads/leads.service.js'
import ReplyMappingFailure from '../campaigns/models/reply-mapping-failure.model.js'
import {
  inlineQuillClassesToStyles,
  replacePTags,
  convertToPlainText,
} from '../mailer/provider-router/payload-builder.service.js'

const bouncePatterns = [
  /deferred/,
  /connection timed out/,
  /undeliverable/,
  /delivery failure/,
  /warning/,
  /could not send message/,
];

const NON_ACTIONABLE_REPLY_LABELS = new Set(['Other']);

const escapeRegex = (value = '') => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

function normalizeEmailAddress(value = '') {
  return String(value || '').trim().toLowerCase();
}

function pickThreadRecipient({
  senderEmail,
  toEmails = [],
  fromEmails = [],
  leadEmail = null,
}) {
  const normalizedSender = normalizeEmailAddress(senderEmail);
  const normalizedLead = normalizeEmailAddress(leadEmail);
  const normalizedTo = (toEmails || []).map(normalizeEmailAddress).filter(Boolean);
  const normalizedFrom = (fromEmails || []).map(normalizeEmailAddress).filter(Boolean);

  const fromCandidate = normalizedFrom.find((email) => email && email !== normalizedSender);
  if (fromCandidate) {
    return fromCandidate;
  }

  const toCandidate = normalizedTo.find((email) => email && email !== normalizedSender);
  if (toCandidate) {
    return toCandidate;
  }

  const explicitLeadRecipient =
    normalizedLead && normalizedLead !== normalizedSender ? normalizedLead : null;
  if (explicitLeadRecipient) {
    return explicitLeadRecipient;
  }

  return normalizedFrom[0] || normalizedTo[0] || explicitLeadRecipient || null;
}

async function resolveReplyLabelByName(labelName) {
  if (!labelName || typeof labelName !== 'string') return null;

  const normalizedLabelName = labelName.trim();
  if (!normalizedLabelName) return null;

  return CampaignEmailLabel.findOne({
    name: { $regex: `^\\s*${escapeRegex(normalizedLabelName)}\\s*$`, $options: 'i' },
    workspaceId: { $exists: false }
  }).lean();
}

async function shouldApplyReplyLabel({ campaignEmail, nextLabel }) {
  if (!nextLabel?._id) {
    return { apply: false, reason: 'missing_resolved_label', currentLabelName: null };
  }

  if (!campaignEmail?.label) {
    return { apply: true, reason: 'no_existing_label', currentLabelName: null };
  }

  const currentLabel = await CampaignEmailLabel.findById(campaignEmail.label).select('name').lean();
  const currentLabelName = currentLabel?.name?.trim() || null;
  const nextLabelName = nextLabel?.name?.trim() || null;

  if (!currentLabelName) {
    return { apply: true, reason: 'existing_label_not_found', currentLabelName };
  }

  if (String(campaignEmail.label) === String(nextLabel._id)) {
    return { apply: false, reason: 'same_label', currentLabelName };
  }

  if (
    nextLabelName &&
    NON_ACTIONABLE_REPLY_LABELS.has(nextLabelName) &&
    currentLabelName &&
    !NON_ACTIONABLE_REPLY_LABELS.has(currentLabelName)
  ) {
    return { apply: false, reason: 'prevent_non_actionable_downgrade', currentLabelName };
  }

  return { apply: true, reason: 'label_changed', currentLabelName };
}

function formatEmailHeader(name, address) {
  if (!address) {
    return '';
  }

  const cleanName = typeof name === 'string'
    ? name.replace(/<[^>]*>/g, '').replace(/^["'\s]+|["'\s]+$/g, '').trim()
    : '';

  return cleanName ? `"${cleanName}" <${address}>` : address;
}

function parseHeaderMailbox(headerValue) {
  if (typeof headerValue !== 'string') {
    return null;
  }

  const cleanHeader = headerValue.replace(/\s+/g, ' ').trim();
  if (!cleanHeader) {
    return null;
  }

  const bracketMatch = cleanHeader.match(/^(.*?)\s*<([^>]+)>$/);
  if (bracketMatch) {
    return {
      name: bracketMatch[1]?.replace(/^["']|["']$/g, '').trim(),
      address: bracketMatch[2]?.trim()
    };
  }

  if (cleanHeader.includes('@')) {
    return {
      name: '',
      address: cleanHeader.replace(/^["']|["']$/g, '').trim()
    };
  }

  return null;
}

export async function getEmailUpdated(replies) {
  try {
    const { data } = replies
    const normalizeMessageId = (value) =>
      String(value || '').trim().replace(/^<+|>+$/g, '').trim().toLowerCase();

    let messageId = normalizeMessageId(data?.inReplyTo);
    if (!messageId) {
      messageId = normalizeMessageId(data?.headers?.['in-reply-to']?.[0]);
    }

    const subject = data?.subject?.toLowerCase();
    const bodyText = data?.text?.plain?.toLowerCase();

    if (bouncePatterns.some(pattern => pattern.test(subject) || pattern.test(bodyText))) {
      return;
    }

    const messageText = data?.text?.id
    let campaign

    const messageIdVariants = messageId
      ? [messageId, `<${messageId}>`]
      : [];

    if (messageIdVariants.length) {
      campaign = await CampaignEmail.findOne({ message_id: { $in: messageIdVariants } });
    }

    if (!campaign && messageIdVariants.length) {
      const campaignReply = await CampaignReply.findOne(
        { message_id: { $in: messageIdVariants } },
        { campaignEmailId: 1 }
      )
      if (campaignReply) {
        campaign = await CampaignEmail.findOne({ _id: campaignReply.campaignEmailId })
      }
    }

    if (!campaign) {
      const htmlContent = data?.text?.html;

      if (htmlContent) {
        const commentMatch = htmlContent?.match(/<!--\s*campaign-token:(trc_[a-zA-Z0-9]+)\s*-->/i);
        const divMatch = !commentMatch && htmlContent?.match(/<div[^>]*style=["'][^"']*\bdisplay\s*:\s*none\b[^"']*["'][^>]*>(.*?)<\/div>/is);
        const uniqueId = commentMatch
          ? commentMatch[1]
          : divMatch?.[1]?.replace(/<br\s*\/?>/gi, '')?.trim();
        if (uniqueId) {
          campaign = await CampaignEmail.findOne({ unique_id: uniqueId });
        }
      }
    }

    if (!campaign) {
      const failure = {
        messageId: data?.messageId || null,
        inReplyTo: data?.inReplyTo || null,
        references: Array.isArray(data?.references) ? data.references : [],
        from: data?.from?.address || null,
        to: Array.isArray(data?.to) ? data.to.map(e => e?.address).filter(Boolean).join(', ') : null,
        subject: data?.subject || null,
        receivedDate: replies?.date || new Date(),
        reason: 'mapping_failed_email_engine',
      };
      logger.warn('[ReplyIngestion][Unibox] reply could not be mapped to a campaign email', failure);
      rollbar.warning('[ReplyIngestion][Unibox] reply mapping failure', failure);
      try { await ReplyMappingFailure.create(failure); } catch (_) {}
      return;
    }

    if (!campaign.campaign_id || !campaign.lead_id) {
      return;
    }

    if (messageId && campaign) {
      const senderAccount = await Account.findById(campaign.from).select('email').lean()
      const senderAddress = String(senderAccount?.email || '').trim().toLowerCase()
      const incomingFromAddress = String(data?.from?.address || '').trim().toLowerCase()
      const isSentFolderMessage = data?.messageSpecialUse === '\\Sent'
      const isOutboundFromSenderAccount =
        Boolean(senderAddress) &&
        Boolean(incomingFromAddress) &&
        senderAddress === incomingFromAddress

      if (isSentFolderMessage || isOutboundFromSenderAccount) {
        logger.info('[ReplyIngestion][Unibox] skipping outbound/sent message', {
          campaignEmailId: String(campaign?._id || ''),
          campaignId: String(campaign?.campaign_id || ''),
          accountId: String(campaign?.from || ''),
          senderAddress: senderAddress || null,
          incomingFromAddress: incomingFromAddress || null,
          messageId: data?.messageId || null,
          inReplyTo: messageId || null,
          messageSpecialUse: data?.messageSpecialUse || null,
          subject: data?.subject || null,
        })
        return
      }

      const textAsHtml = utils.convertToTextAsHtml(data?.text?.html)
      const headerRecipient = parseHeaderMailbox(data?.headers?.to?.[0])
      const recipient = headerRecipient || data?.to?.[0]
      const from = formatEmailHeader(data?.from?.name, data?.from?.address)
      const to = formatEmailHeader(recipient?.name, recipient?.address)
      
      const subject = data?.subject?.includes(':')
                      ? data.subject.split(':')[1].trim()
                      : data?.subject || '';
      const replyIds = []
      let automaticReply = false
      const openAilabel = await evaluateEmailReply(data?.text?.plain)

      if (openAilabel === 'Unsubscribed') {
        const lead = await getLead(campaign.lead_id);

        await createBlocklistRecordFromLead(lead);
      }

      const labelId = await resolveReplyLabelByName(openAilabel)
      const reply = {
        bodyText: data?.text?.plain,
        bodyTextHtml: textAsHtml,
        accountId: campaign.from,
        campaignEmailId: campaign._id,
        campaignId: campaign.campaign_id,
        date: replies.date,
        from,
        inReplyTo: messageId,
        reply_on: replies.date,
        subject,
        to,
        cc: data?.cc,
        bcc: data?.bcc,
        message_text: messageText
      }

      let addReply
      try {
        addReply = await CampaignReply.findOneAndUpdate(
          { message_id: data?.messageId },
          { $set: reply },
          { upsert: true, returnOriginal: false, rawResult: true }
        )
      } catch (error) {
        if (error?.code === 11000) {
          addReply = {
            value: await CampaignReply.findOne({ message_id: data?.messageId }),
            lastErrorObject: { updatedExisting: true }
          }
        } else {
          throw error
        }
      }

      const wasExistingDocument = addReply.lastErrorObject?.updatedExisting === true
      if (wasExistingDocument) {
        logger.info('[ReplyIngestion][Unibox] reply already exists, reconciling downstream state', {
          campaignEmailId: String(campaign?._id || ''),
          campaignId: String(campaign?.campaign_id || ''),
          messageId: data?.messageId || null,
        })
      }

      const updatedDocumentId = addReply?.value?._id || addReply?._id
      replyIds.push(updatedDocumentId)

      const emailUpdate = await CampaignEmail.findOneAndUpdate(
        { _id: campaign._id, email_replied: false },
        {
          $set: {
            is_reply: true,
            email_replied: true,
            email_replied_on: moment().toDate(),
            automatic_reply: automaticReply,
            label: labelId ?? campaign?.label
          }
        }
      ).lean()

      const currentCampaignEmail = emailUpdate || campaign
      const labelDecision = await shouldApplyReplyLabel({
        campaignEmail: currentCampaignEmail,
        nextLabel: labelId,
      })

      logger.info('[ReplyLabel][Unibox] evaluated reply label', {
        campaignId: String(campaign?.campaign_id || ''),
        campaignEmailId: String(campaign?._id || ''),
        leadId: String(campaign?.lead_id || ''),
        messageId: data?.messageId,
        threadId: data?.threadId,
        from,
        aiLabel: openAilabel,
        resolvedLabelId: labelId?._id ? String(labelId._id) : null,
        resolvedLabelName: labelId?.name || null,
        currentLabelId: currentCampaignEmail?.label ? String(currentCampaignEmail.label) : null,
        currentLabelName: labelDecision.currentLabelName,
        decision: labelDecision.reason,
        automaticReply,
      })

      if (labelDecision.apply) {
        const accountOwner = await Account.findById(campaign.from).select('createdBy').lean()
        const ownerUser = accountOwner?.createdBy
          ? await User.findById(accountOwner.createdBy).select('email').lean()
          : null

        await updateCampaignEmail(
          campaign._id,
          labelId._id,
          accountOwner?.createdBy ?? null,
          ownerUser?.email ?? null
        )
      } else {
        logger.info('[ReplyLabel][Unibox] skipped label sync', {
          campaignId: String(campaign?.campaign_id || ''),
          campaignEmailId: String(campaign?._id || ''),
          leadId: String(campaign?.lead_id || ''),
          messageId: data?.messageId,
          aiLabel: openAilabel,
          resolvedLabelName: labelId?.name || null,
          currentLabelName: labelDecision.currentLabelName,
          reason: labelDecision.reason,
        })
      }
      
      await CampaignActivity.findOneAndUpdate(
        {
          campaign_id: campaign.campaign_id,
          lead_id: campaign.lead_id,
          type: CampaignActivityType.Reply,
          sequence_step: campaign.sequence_step,
        },
        {
          $setOnInsert: {
            sequence_id: campaign.sequence_id,
            account_id: campaign.from,
            campaign_email_id: campaign._id,
            variant_id: campaign?.variant_id,
          },
        },
        { upsert: true }
      )

      const currentCampaign = await Campaign.findOne({ _id: campaign.campaign_id });
      if (currentCampaign?.options?.trackOpen) {
        const activity = await CampaignActivity.findOneAndUpdate(
          {
            campaign_id: campaign.campaign_id,
            sequence_id: campaign.sequence_id,
            lead_id: campaign.lead_id,
            type: CampaignActivityType.Opened,
            sequence_step: campaign.sequence_step
          },
          {
            $setOnInsert: {
              account_id: campaign.from,
              campaign_email_id: campaign._id,
              variant_id: campaign?.variant_id,
            },
            $set: {
              campaign_id: campaign.campaign_id,
              sequence_id: campaign.sequence_id,
              lead_id: campaign.lead_id,
              type: CampaignActivityType.Opened,
              sequence_step: campaign.sequence_step
            }
          },
          { upsert: true, new: true }
        )
        if (activity) {
          await LeadsCampaign.findOneAndUpdate(
            { _id: campaign.lead_id },
            { open: true }
          )
          await CampaignEmail.findOneAndUpdate({ _id: campaign?._id }, { $set: { email_opened: true } })
        }
      }

      await CampaignEmail.findOneAndUpdate(
        { _id: campaign?._id },
        { $addToSet: { replies: [...replyIds] } }
      )

      if (campaign?.portal_email_opened === true || !campaign?.is_reply) {
        await CampaignEmail.findOneAndUpdate({ _id: campaign?._id }, { $set: { portal_email_opened: false } })

        await Account.findByIdAndUpdate(
          campaign.from,
          { $inc: { unreadCount: 1 } },
          { new: true }
        )

        await Campaign.findByIdAndUpdate(
          campaign.campaign_id,
          { $inc: { unreadCount: 1 } },
          { new: true }
        )
      }


      const replyEvent = await CampaignReply.findOne({ message_id: data?.messageId }).sort({ reply_on: -1 })
      const event = await Event.findOne({
        campaignId: { $in: [replyEvent?.campaignId, "all"] },
        eventType: EventOptions?.Reply,
      });
      if (event && !campaign?.is_reply) {
        const webhookData = {
          _id: replyEvent._id,
          from: campaign.from,
          lead_id: campaign.lead_id,
          body: replyEvent.bodyText || replyEvent.bodyTextHtml
            .replace(/<[^>]+>/g, '')
            .replace(/\s+/g, ' ')
            .trim(),
          subject: replyEvent.subject,
          campaign_id: campaign.campaign_id,
          sequence_id: campaign.sequence_id,
          sequenceStep: campaign.sequence_step,
          unique_id: campaign.unique_id,
        };
        const campaignEventObj = await getCampaignEvent(replyEvent.campaignId, EventOptions?.Reply);
        if (webhookData && campaignEventObj?.campaign) {
          try {
            await handleIncomingWebhook(campaignEventObj.campaign, campaignEventObj.event, webhookData);
          } catch (webhookError) {
            console.error('Webhook failed:', webhookError.message);
          }
        }
      }
    }
  } catch (error) {
    console.error('Error in getEmailUpdated:', error)
    rollbar.error('Error in getEmailUpdated:', error)
  }
}

export async function getInboxEmails({
  filters = {},
  perPage = 20,
  page = 1,
  offset = 0,
  unread,
  workspaceId,
  KanbanColumnId,
  search = null,
  cursor,
}) {
  try {
    const campaigns = await Campaign.find({ workspaceId })
      .select(['_id'])
      .exec()
    const campaignIds = campaigns.map((document) => document._id)

    const query = {
      campaign_id: { 
        $in: campaignIds,
        $exists: true,
        $ne: null 
      },
      lead_id: {
        $exists: true,
        $ne: null
      },
      email_replied: true,
      isDeleted: { $ne: true },
      ...filters
    }

    if (unread) {
      query.portal_email_opened = false
    }

    if (KanbanColumnId) {
      const colmnId = new mongoose.Types.ObjectId(KanbanColumnId);

      const column = await KanbanColumn.find({ _id: colmnId }, { title: 1, _id: 0 });

      if (column?.length > 0 && column[0]?.title) {

        const campaignEmailLabelId = await CampaignEmailLabel.findOne({ name: { $regex: `.*${column[0].title}.*`, $options: 'i' } }, { _id: 1 });
        if (campaignEmailLabelId) {
          query.label = campaignEmailLabelId._id
        }
      }
    }

    const safeSearch = search ? escapeRegex(search.trim()) : null

    const totalEmailCountPipeline = [
      { $match: query },
      ...(safeSearch
        ? [
            {
              $lookup: {
                from: 'leads_campaign',
                let: { toId: '$lead_id' },
                pipeline: [
                  { $match: { $expr: { $and: [{ $eq: ['$_id', '$$toId'] }, { $regexMatch: { input: '$email', regex: safeSearch, options: 'i' } }] } } },
                  { $project: { _id: 1, email: 1 } }
                ],
                as: 'leads'
              }
            },
            { $match: { 'leads.0': { $exists: true } } }
          ]
        : []),
      { $count: 'total' }
    ]
    const totalEmailCountResult = await CampaignEmail.aggregate(
      totalEmailCountPipeline
    )
    const totalEmailCount =
      totalEmailCountResult.length > 0 ? totalEmailCountResult[0].total : 0

    if (cursor && !isNaN(new Date(cursor).getTime())) {
      query.createdAt = { ...(query.createdAt || {}), $lt: new Date(cursor) }
    }

    // Calculate offset based on current page and perPage
    // offset = (page - 1) * perPage;
    const totalPages = Math.ceil(totalEmailCount / perPage);

    const emailListPipeline = [
      { $match: query },
      {
        $project: {
          unique_id: 1,
          subject: 1,
          body: 1,
          from: 1,
          campaign_id: 1,
          lead_id: 1,
          sequence_id: 1,
          email_clicked: 1,
          email_opened: 1,
          message_id: 1,
          createdAt: 1,
          email_replied_on: 1,
          label: 1,
          portal_email_opened: 1
        }
      },
      {
        $lookup: {
          from: 'accounts',
          let: { toId: '$from' },
          pipeline: [
            { $match: { $expr: { $eq: ['$_id', '$$toId'] } } },
            { $project: { _id: 1, name: 1, email: 1 } }
          ],
          as: 'fromAccount'
        }
      },
      { $unwind: { path: '$fromAccount', preserveNullAndEmptyArrays: true } },
      {
        $lookup: {
          from: 'leads_campaign',
          let: { toId: '$lead_id' },
          pipeline: [
            { $match: { $expr: safeSearch ? { $and: [{ $eq: ['$_id', '$$toId'] }, { $regexMatch: { input: '$email', regex: safeSearch, options: 'i' } }] } : { $eq: ['$_id', '$$toId'] } } },
            {
              $project: {
                _id: 1,
                name: 1,
                email: 1,
                firstName: 1,
                lastName: 1,
                title: 1,
                city: 1,
                state: 1,
                country: 1,
                industry: 1,
                phone: 1,
                linkedInUrl: 1,
                website: 1,
                companyName: 1
              }
            }
          ],
          as: 'leads'
        }
      },
      ...(safeSearch ? [{ $match: { 'leads.0': { $exists: true } } }] : []),
      { $unwind: { path: '$leads', preserveNullAndEmptyArrays: true } },
      {
        $lookup: {
          from: 'campaign_reply',
          let: { toId: '$_id' },
          pipeline: [
            { $match: { $expr: { $eq: ['$campaignEmailId', '$$toId'] } } },
            {
              $project: {
                bodyText: 1,
                bodyTextHtml: 1,
                subject: 1,
                to: 1,
                from: 1,
                messageId: 1,
                inReplyTo: 1,
                date: 1,
                accountId: 1,
                campaignEmailId: 1,
                campaignId: 1,
                _id: 0
              }
            },
            { $sort: { date: -1, createdAt: -1 } }
          ],
          as: 'mailReplies'
        }
      },
      // Start of Join Campaign Info and Sequence Info
      // Join Campaign Info
      {
        $lookup: {
          from: 'campaigns',
          localField: 'campaign_id',
          foreignField: '_id',
          as: 'campaignInfo'
        }
      },
      { $unwind: { path: '$campaignInfo', preserveNullAndEmptyArrays: true } },

      // Join Sequence Info
      {
        $lookup: {
          from: 'campaign_sequences',
          localField: 'sequence_id',
          foreignField: '_id',
          as: 'sequenceInfo'
        }
      },
      { $unwind: { path: '$sequenceInfo', preserveNullAndEmptyArrays: true } },
      // Final projection with campaign name and sequence step
      {
        $project: {
          unique_id: 1,
          subject: 1,
          body: 1,
          from: 1,
          campaign_id: 1,
          campaignName: '$campaignInfo.name',
          sequence_id: 1,
          sequenceStep: '$sequenceInfo.step',
          lead_id: 1,
          email_clicked: 1,
          email_opened: 1,
          message_id: 1,
          createdAt: 1,
          email_replied_on: 1,
          label: 1,
          portal_email_opened: 1,
          fromAccount: 1,
          leads: 1,
          mailReplies: 1
        }
      },
      // End of Join Campaign Info and Sequence Info
      { $sort: { createdAt: -1 } },
      ...(cursor ? [] : [{ $skip: offset }]),
      { $limit: perPage }
    ]

    const emailList = await CampaignEmail.aggregate(emailListPipeline)
    await CampaignEmail.populate(emailList, { path: 'label' })
    // console.log(emailList[0]);
    return { emailList, totalEmailCount, totalPages }
  } catch (error) {
    console.error(error)
    rollbar.error('getInboxEmails', error)
    throw new Error('An error occurred while fetching inbox emails.')
  }
}

export async function getSentEmails({
  filters = {},
  perPage = 20,
  page = 1,
  offset = 0,
  workspaceId,
  cursor,
  search = null,
  label = null
}) {
  try {
    const campaigns = await Campaign.find({ workspaceId })
      .select(['_id'])
      .exec()
    const campaignIds = campaigns.map((document) => document._id)

    const safeSearch = search ? escapeRegex(search.trim()) : null

    // Map filters: controller sends campaign_id/account_id, CampaignReply uses campaignId/accountId
    const mappedFilters = {}
    if (filters.campaign_id) mappedFilters.campaignId = filters.campaign_id
    if (filters.account_id) mappedFilters.accountId = filters.account_id

    // Only show emails manually sent by users from Unibox (isReplied:true)
    const query = {
      campaignId: { $in: campaignIds },
      isReplied: true,
      ...mappedFilters
    }

    // Label filter: join campaign_emails to check label
    const labelStages = label
      ? [
          {
            $lookup: {
              from: 'campaign_emails',
              let: { ceId: '$campaignEmailId' },
              pipeline: [
                { $match: { $expr: { $eq: ['$_id', '$$ceId'] }, label: new mongoose.Types.ObjectId(label) } },
                { $project: { _id: 1 } }
              ],
              as: '_labelMatch'
            }
          },
          { $match: { '_labelMatch.0': { $exists: true } } }
        ]
      : []

    // Search by lead email via campaignEmailId -> CampaignEmail -> lead_id -> LeadsCampaign
    const searchStages = safeSearch
      ? [
          {
            $lookup: {
              from: 'campaign_emails',
              let: { ceId: '$campaignEmailId' },
              pipeline: [
                { $match: { $expr: { $eq: ['$_id', '$$ceId'] } } },
                { $project: { _id: 1, lead_id: 1 } }
              ],
              as: '_searchCE'
            }
          },
          { $unwind: { path: '$_searchCE', preserveNullAndEmptyArrays: false } },
          {
            $lookup: {
              from: 'leads_campaign',
              let: { leadId: '$_searchCE.lead_id' },
              pipeline: [
                { $match: { $expr: { $and: [{ $eq: ['$_id', '$$leadId'] }, { $regexMatch: { input: '$email', regex: safeSearch, options: 'i' } }] } } },
                { $project: { _id: 1, email: 1 } }
              ],
              as: '_searchLeads'
            }
          },
          { $match: { '_searchLeads.0': { $exists: true } } }
        ]
      : []

    const countPipeline = [{ $match: query }, ...searchStages, ...labelStages, { $count: 'total' }]
    const countResult = await CampaignReply.aggregate(countPipeline)
    const totalSentEmailCount = countResult.length > 0 ? countResult[0].total : 0

    if (cursor && !isNaN(new Date(cursor).getTime())) {
      query.createdAt = { ...(query.createdAt || {}), $lt: new Date(cursor) }
    }

    const pipeline = [
      { $match: query },
      ...searchStages,
      ...labelStages,
      {
        $project: {
          campaignId: 1,
          accountId: 1,
          campaignEmailId: 1,
          subject: 1,
          bodyText: 1,
          from: 1,
          to: 1,
          isReplied: 1,
          createdAt: 1,
          date: 1,
        }
      },
      // Join sender account
      {
        $lookup: {
          from: 'accounts',
          let: { accId: '$accountId' },
          pipeline: [
            { $match: { $expr: { $eq: ['$_id', '$$accId'] } } },
            { $project: { _id: 1, name: 1, email: 1 } }
          ],
          as: 'fromAccount'
        }
      },
      { $unwind: { path: '$fromAccount', preserveNullAndEmptyArrays: true } },
      // Join CampaignEmail to get lead_id and label
      {
        $lookup: {
          from: 'campaign_emails',
          let: { ceId: '$campaignEmailId' },
          pipeline: [
            { $match: { $expr: { $eq: ['$_id', '$$ceId'] } } },
            { $project: { _id: 1, lead_id: 1, label: 1, subject: 1, body: 1, campaign_id: 1 } }
          ],
          as: '_campaignEmailDoc'
        }
      },
      { $unwind: { path: '$_campaignEmailDoc', preserveNullAndEmptyArrays: true } },
      // Join lead via CampaignEmail.lead_id
      {
        $lookup: {
          from: 'leads_campaign',
          let: { leadId: '$_campaignEmailDoc.lead_id' },
          pipeline: [
            { $match: { $expr: safeSearch
              ? { $and: [{ $eq: ['$_id', '$$leadId'] }, { $regexMatch: { input: '$email', regex: safeSearch, options: 'i' } }] }
              : { $eq: ['$_id', '$$leadId'] }
            } },
            { $project: { _id: 1, name: 1, email: 1, firstName: 1, lastName: 1 } }
          ],
          as: 'leads'
        }
      },
      { $unwind: { path: '$leads', preserveNullAndEmptyArrays: true } },
      // Join label from email_label collection
      {
        $lookup: {
          from: 'email_label',
          let: { labelId: '$_campaignEmailDoc.label' },
          pipeline: [
            { $match: { $expr: { $eq: ['$_id', '$$labelId'] } } },
            { $project: { _id: 1, name: 1, color: 1 } }
          ],
          as: '_labelDoc'
        }
      },
      {
        $addFields: {
          label: { $arrayElemAt: ['$_labelDoc', 0] },
          campaign_email_id: {
            _id: '$_campaignEmailDoc._id',
            subject: '$_campaignEmailDoc.subject',
            body: '$_campaignEmailDoc.body',
            campaign_id: '$_campaignEmailDoc.campaign_id',
            label: { $arrayElemAt: ['$_labelDoc', 0] }
          },
          campaign_id: '$campaignId',
          account_id: '$accountId',
        }
      },
      { $sort: { createdAt: -1 } },
      ...(cursor ? [] : [{ $skip: offset }]),
      { $limit: perPage }
    ]

    const emailSentList = await CampaignReply.aggregate(pipeline)
    return { emailSentList, totalSentEmailCount }
  } catch (error) {
    console.error(error)
    rollbar.error('An error occurred while fetching sent emails.', error)
    throw new Error('An error occurred while fetching sent emails.')
  }
}

export async function getmyInboxEmails({ filters = {}, user }) {
  try {
    const campaigns = await Campaign.find({ createdBy: user._id })
      .select(['_id'])
      .exec()
    const campaignIds = campaigns.map((document) => document._id)
    const query = {
      campaign_id: { 
        $in: campaignIds,
        $exists: true,    
        $ne: null          
      },
      lead_id: {           
        $exists: true,
        $ne: null
      },
      email_replied: true,
      isDeleted: { $ne: true },
      ...filters
    }
    const totalEmailCountPipeline = [{ $match: query }, { $count: 'total' }]
    const totalEmailCountResult = await CampaignEmail.aggregate(
      totalEmailCountPipeline
    )
    const totalEmailCount =
      totalEmailCountResult.length > 0 ? totalEmailCountResult[0].total : 0

    const emailListPipeline = [
      { $match: query },
      {
        $project: {
          unique_id: 1,
          subject: 1,
          body: 1,
          from: 1,
          campaign_id: 1,
          lead_id: 1,
          sequence_id: 1,
          email_clicked: 1,
          email_opened: 1,
          message_id: 1,
          createdAt: 1,
          email_replied_on: 1,
          label: 1,
          portal_email_opened: 1
        }
      },
      {
        $lookup: {
          from: 'accounts',
          let: { toId: '$from' },
          pipeline: [
            { $match: { $expr: { $eq: ['$_id', '$$toId'] } } },
            { $project: { _id: 1, name: 1, email: 1 } }
          ],
          as: 'fromAccount'
        }
      },
      { $unwind: { path: '$fromAccount', preserveNullAndEmptyArrays: true } },
      {
        $lookup: {
          from: 'leads_campaign',
          let: { toId: '$lead_id' },
          pipeline: [
            { $match: { $expr: { $eq: ['$_id', '$$toId'] } } },
            {
              $project: {
                _id: 1,
                name: 1,
                email: 1,
                firstName: 1,
                lastName: 1
              }
            }
          ],
          as: 'leads'
        }
      },
      { $unwind: { path: '$leads', preserveNullAndEmptyArrays: true } },
      { $sort: { email_replied_on: -1, createdAt: -1 } }
    ]

    const emailList = await CampaignEmail.aggregate(emailListPipeline)

    return { emailList, totalEmailCount }
  } catch (e) {
    // logger.log(e);
  }
}

export async function getEmailRepliesFromDB({ filters = {} }) {
  try {
    const replies = await CampaignReply.find(filters, {
      bodyText: 1,
      bodyTextHtml: 1,
      subject: 1,
      to: 1,
      from: 1,
      messageId: '$message_id',
      inReplyTo: 1,
      date: 1,
      accountId: 1,
      campaignEmailId: 1,
      campaignId: 1,
      isReplied: 1,
      cc: 1,
      bcc: 1,
      _id: 0
    }).sort({ date: -1 })

    const campaignEmailId = filters?.campaignEmailId || null
    if (!campaignEmailId) {
      return { replies }
    }

    const originalEmail = await CampaignEmail.findById(campaignEmailId, {
      body: 1,
      subject: 1,
      to: 1,
      fromEmail: 1,
      message_id: 1,
      createdAt: 1,
      sent_on: 1,
      campaign_id: 1,
      lead_id: 1,
      from: 1,
    }).lean()

    if (!originalEmail) {
      return { replies }
    }

    const lead = originalEmail?.lead_id
      ? await LeadsCampaign.findById(originalEmail.lead_id, { email: 1 }).lean()
      : null
    const account = originalEmail?.from
      ? await Account.findById(originalEmail.from, { email: 1 }).lean()
      : null

    const originalThreadMessage = {
      bodyText: utils.convertHtmlToText(originalEmail?.body || ''),
      bodyTextHtml: originalEmail?.body || '',
      subject: originalEmail?.subject || '',
      to: lead?.email || originalEmail?.to || '',
      from: originalEmail?.fromEmail || account?.email || '',
      messageId: originalEmail?.message_id || null,
      inReplyTo: null,
      date: originalEmail?.sent_on || originalEmail?.createdAt || null,
      accountId: originalEmail?.from || null,
      campaignEmailId,
      campaignId: originalEmail?.campaign_id || null,
      isReplied: false,
      cc: [],
      bcc: [],
      isOriginal: true,
    }

    const unifiedReplies = [originalThreadMessage, ...replies]
      .sort((left, right) => {
        const leftDate = new Date(left?.date || 0).getTime()
        const rightDate = new Date(right?.date || 0).getTime()
        return rightDate - leftDate
      })

    return { replies: unifiedReplies }
  } catch (e) {
    // logger.log(e);
  }
}

export async function getUserLeadsCount({ workspace }) {
  try {
    const campaigns = await Campaign.find({ workspaceId: workspace?._id })
      .select(['_id'])
      .exec()
    const campaignIds = campaigns.map((document) => document._id)
    const query = {
      campaign: { $in: campaignIds }
    }
    // First, perform an aggregation to get the total count.
    const totalEmailCount = await LeadsCampaign.aggregate([
      { $match: query },
      { $count: 'emailCount' }
    ])
    return totalEmailCount[0]?.emailCount ? totalEmailCount[0]?.emailCount : 0
  } catch (e) {
    // logger.log(e);
  }
}

export async function sendEmailReplies(data) {
  let {
    to,
    subject,
    from,
    inReplyTo,
    messageId,
    body,
    accountId,
    campaignEmailId,
    campaignId,
    cc,
    bcc,
  } = data
  const reply = await CampaignReply.findOne(
    { message_id: messageId },
    { message_text: 1, graphMessageId: 1 }
  )
  const originalCampaignEmail =
    campaignEmailId
      ? await CampaignEmail.findById(campaignEmailId, { from: 1, lead_id: 1, message_id: 1, graphMessageId: 1 })
      : null
  const parentReplyAccount =
    messageId
      ? await CampaignReply.findOne({ message_id: messageId }, { accountId: 1 })
      : null
  const toEmails = await utils.extractEmailsFromString(to)
  const fromEmails = await utils.extractEmailsFromString(from)
  const lead =
    originalCampaignEmail?.lead_id
      ? await LeadsCampaign.findById(originalCampaignEmail.lead_id).select('email').lean()
      : null
  const senderAccountProjection = 'name signature email provider sendRoute googleRefreshToken microsoftRefreshToken smtp'
  const fallbackMailboxEmails = [...new Set([...(toEmails || []), ...(fromEmails || [])].filter(Boolean))];
  const senderAccount =
    (accountId ? await Account.findById(accountId).select(senderAccountProjection) : null) ||
    (parentReplyAccount?.accountId
      ? await Account.findById(parentReplyAccount.accountId).select(senderAccountProjection)
      : null) ||
    (originalCampaignEmail?.from
      ? await Account.findById(originalCampaignEmail.from).select(senderAccountProjection)
      : null) ||
    (fallbackMailboxEmails.length
      ? await Account.findOne({ email: { $in: fallbackMailboxEmails } }).select(senderAccountProjection)
      : null)
  if (!senderAccount) {
    throw new HttpErrors.NotFound('Email account doesn\'t exist')
  }
  const senderName = senderAccount?.name?.first + ' ' + senderAccount?.name?.last
  const sharedSenderEnabled = isSharedSenderEnabledFor("unibox");
  const shouldUseProviderAwareSend =
    senderAccount?.sendRoute === 'router' ||
    senderAccount?.provider === 'microsoft_oauth' ||
    senderAccount?.provider === 'google_oauth';
  if (!sharedSenderEnabled && !shouldUseProviderAwareSend) {
    const smtpConfig = await accountService.getAccountSmtpSettings({
      email: senderAccount.email
    })
    if (!smtpConfig) {
      throw new HttpErrors.NotFound(`SMTP config not found for ${senderAccount.email}`)
    }

    const isConfigValid = await checkEmailConfig(smtpConfig)
    if (!isConfigValid) {
      throw new HttpErrors.BadRequest(`SMTP config not valid for ${senderAccount.email}`)
    }
  }

  const formatMails = (list) =>
    Array.isArray(list) && list.length ? list.map(email => ({ address: email })) : undefined;

  const ccList = formatMails(cc);
  const bccList = formatMails(bcc);
  const recipientEmail = pickThreadRecipient({
    senderEmail: senderAccount?.email,
    toEmails,
    fromEmails,
    leadEmail: lead?.email || null,
  });

  if (!recipientEmail) {
    throw new HttpErrors.BadRequest('Unable to resolve reply recipient for this thread')
  }

  try {
    console.log('[Unibox] sendEmailReplies route selection', {
      accountId: senderAccount?._id?.toString?.() || accountId || null,
      senderEmail: senderAccount?.email || null,
      provider: senderAccount?.provider || null,
      sendRoute: senderAccount?.sendRoute || null,
      sharedSenderEnabled,
      shouldUseProviderAwareSend,
      replyTo: recipientEmail,
    });
    const messageSenderName = senderName
    const base64ImageRegex = /data:image\/\w+;base64,([A-Za-z0-9+/=]+)/g;
    const matches = [...body.matchAll(base64ImageRegex)];
    if (matches.length > 0) {
      const updatedBody = await uploadImage(matches, body);
      body = updatedBody;
    }
    const emailSchedule = await getDynamicData(recipientEmail, senderAccount.email, subject, body)
    
    // Build the References header for email threading
    // Get the original campaign email message_id
    const originalEmail = originalCampaignEmail || await CampaignEmail.findById(campaignEmailId, { message_id: 1 });
    
    // Get all replies in this thread sorted by date
    const threadReplies = await CampaignReply.find(
      { campaignEmailId },
      { message_id: 1, graphMessageId: 1 }
    ).sort({ date: 1 });
    
    // Build References header: original email + all replies' message IDs
    const references = [];
    if (originalEmail?.message_id) {
      references.push(originalEmail.message_id);
    }
    threadReplies.forEach(reply => {
      if (reply.message_id && reply.message_id !== messageId) {
        references.push(reply.message_id);
      }
    });
    // Add the message being replied to if not already in the list
    if (messageId && !references.includes(messageId)) {
      references.push(messageId);
    }
    
    const referencesHeader = references.join(' ');
    
    const sendPayload = {
      emailData: {
        type: 'html',
        fromEmail: senderAccount.email,
        to: recipientEmail,
        subject: emailSchedule?.subject,
        body: emailSchedule?.body,
        inReplyTo: messageId,
        name: messageSenderName,
        senderName: messageSenderName,
        cc: ccList,
        bcc: bccList,
        campaign_id: campaignId,
        unique_id: campaignEmailId,
      },
      messageText: reply?.message_text,
      previousMessage: referencesHeader,
    };

    let message;
    if (senderAccount?.provider === 'microsoft_oauth') {
      const latestInboundReply = [...threadReplies]
        .reverse()
        .find((threadReply) => threadReply?.graphMessageId);
      message = await azureService.sendReplyViaGraphAPI(senderAccount, {
        graphMessageId:
          reply?.graphMessageId ||
          latestInboundReply?.graphMessageId ||
          originalCampaignEmail?.graphMessageId ||
          null,
        internetMessageId: messageId || originalCampaignEmail?.message_id || null,
        html: `${replacePTags(inlineQuillClassesToStyles(emailSchedule?.body || ''))}<!-- campaign-token:${campaignEmailId} -->`,
        text: convertToPlainText(emailSchedule?.body || ''),
        cc: ccList,
        bcc: bccList,
      });
    } else {
      message = await sendCampaignEmailV2({
        ...sendPayload,
        account: senderAccount,
        bypassSharedSender: true,
        bypassV2AccessCheck: true,
      })
    }

    console.log('[Unibox] sendEmailReplies provider result', {
      accountId: senderAccount?._id?.toString?.() || accountId || null,
      senderEmail: senderAccount?.email || null,
      provider: senderAccount?.provider || null,
      result: message || null,
    });

    if (!message?.messageId) {
      throw new Error(message?.error || 'Reply send failed');
    }

    const finalSubject = emailSchedule?.subject || subject
    const finalBodyHtml = emailSchedule?.body || body
    const textBody = utils.convertHtmlToText(finalBodyHtml)
    return CampaignReply.create({
      bodyText: textBody,
      bodyTextHtml: finalBodyHtml,
      subject: finalSubject,
      to: recipientEmail,
      from: senderAccount.email,
      message_id: message.messageId,
      inReplyTo: messageId || inReplyTo || null,
      graphMessageId: message?.graphMessageId || null,
      threadId: message?.threadId || null,
      date: moment().toDate(),
      accountId: senderAccount._id,
      campaignEmailId,
      campaignId,
      isReplied: true,
      cc: ccList,
      bcc: bccList,
    })
  } catch (err) {
    rollbar.error('[Unibox] sendEmailReplies failed', {
      accountId: senderAccount?._id?.toString?.() || accountId || null,
      senderEmail: senderAccount?.email || null,
      provider: senderAccount?.provider || null,
      sendRoute: senderAccount?.sendRoute || null,
      sharedSenderEnabled,
      shouldUseProviderAwareSend,
      to: recipientEmail,
      inReplyTo: messageId || null,
      error: err?.message || err,
    });
    throw new HttpErrors.BadRequest(`Failed to send email reply: ${err.message}`)
  }
}

export async function sendEmailForward(data) {
  const {
    subject,
    forwardEmail,
    body,
    fromAccount,
    _id,
    from
  } = data
  const campaignId = data?.campaign_id
  const messageId = data?.message_id
  const fwdReplies = await CampaignReply.find({ inReplyTo: messageId })
  const htmlBody = fwdReplies
    .map((reply) => {
      const formatEmails = (emails) =>
        Array.isArray(emails) && emails.length
          ? emails.map((e) => `&lt;${e.address}&gt;`).join(', ')
          : '';

      const formattedCc = formatEmails(reply?.cc);

      return `<span><strong>From:</strong> ${reply.from}</span><br>
            <span><strong>Date:</strong> ${reply.date}</span><br>
            <span><strong>To:</strong> ${reply.to}</span><br>
            ${formattedCc ? `<span><strong>Cc:</strong> ${formattedCc}</span><br>` : ''}
            <span><strong>Subject:</strong> ${reply.subject}</span><br><br>
            <span>${reply.bodyTextHtml}</span><br>
            <p>---------------------</p>`
    })
    .join('');

  const fwdsubject =
    'Fwd: ' + subject.replaceAll('Re: ', '').replaceAll('Fwd: ', '')
  // const emailRegex = /^[A-Za-z0-9._%-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,4}$/
  // if (!emailRegex.test(forwardEmail)) { throw new HttpErrors.BadRequest('Email is not valid') }
  const emailRegex = /^[A-Za-z0-9._%-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}$/
  if (!Array.isArray(forwardEmail) || forwardEmail.length === 0) {
    throw new HttpErrors.BadRequest('At least one recipient email is required')
  }

  const invalidEmails = forwardEmail.filter(email => !emailRegex.test(email))
  if (invalidEmails.length > 0) {
    throw new HttpErrors.BadRequest(`Invalid email(s): ${invalidEmails.join(', ')}`)
  }
  const senderAccountProjection = 'name signature email provider sendRoute googleRefreshToken microsoftRefreshToken smtp'
  const senderAccount =
    (from ? await Account.findById(from).select(senderAccountProjection) : null) ||
    (fromAccount?._id ? await Account.findById(fromAccount._id).select(senderAccountProjection) : null) ||
    (fromAccount?.email ? await Account.findOne({ email: fromAccount.email }).select(senderAccountProjection) : null)

  if (!senderAccount) {
    throw new HttpErrors.BadRequest("Email account doesn't exist")
  }

  const email = senderAccount.email
  const sharedSenderEnabled = isSharedSenderEnabledFor("unibox");
  const shouldUseProviderAwareSend =
    senderAccount?.sendRoute === 'router' ||
    senderAccount?.provider === 'microsoft_oauth' ||
    senderAccount?.provider === 'google_oauth';

  if (!sharedSenderEnabled && !shouldUseProviderAwareSend) {
    const smtpConfig = await accountService.getAccountSmtpSettings({ email })
    if (!smtpConfig) {
      throw new HttpErrors.NotFound(`SMTP config not found for ${email}`)
    }

    const isConfigValid = await checkEmailConfig(smtpConfig)
    if (!isConfigValid) {
      throw new HttpErrors.BadRequest(`SMTP config not valid for ${email}`)
    }
  }
  const senderName = `${senderAccount?.name?.first || ''} ${senderAccount?.name?.last || ''}`.trim()
  try {
    console.log('[Unibox] sendEmailForward route selection', {
      accountId: senderAccount?._id?.toString?.() || from || null,
      senderEmail: senderAccount?.email || null,
      provider: senderAccount?.provider || null,
      sendRoute: senderAccount?.sendRoute || null,
      sharedSenderEnabled,
      shouldUseProviderAwareSend,
      recipients: forwardEmail,
    });

    const textBody = utils.convertHtmlToText(body)

    const replies = await Promise.all(
      forwardEmail.map(async (emailTo) => {
        const sendPayload = {
          emailData: {
            type: 'html',
            fromEmail: email,
            to: emailTo,
            subject: fwdsubject,
            body: htmlBody,
            name: senderAccount?.name,
            senderName: senderName || email,
            campaign_id: campaignId,
            unique_id: _id,
          },
        };

        const message = await sendCampaignEmailV2({
          ...sendPayload,
          account: senderAccount,
          bypassSharedSender: true,
          bypassV2AccessCheck: true,
        })

        console.log('[Unibox] sendEmailForward provider result', {
          accountId: senderAccount?._id?.toString?.() || from || null,
          senderEmail: senderAccount?.email || null,
          provider: senderAccount?.provider || null,
          recipient: emailTo,
          result: message || null,
        });

        if (!message?.messageId) {
          throw new Error(message?.error || `Forward send failed for ${emailTo}`);
        }

        return CampaignReply.create({
          bodyText: textBody,
          bodyTextHtml: body,
          subject: fwdsubject,
          to: emailTo,
          from: email,
          message_id: message.messageId,
          inReplyTo: '',
          date: moment().toDate(),
          accountId: senderAccount._id,
          campaignEmailId: _id,
          campaignId,
          isReplied: true
        })
      })
    )
    return replies
  } catch (err) {
    rollbar.error('[Unibox] sendEmailForward failed', {
      accountId: senderAccount?._id?.toString?.() || from || null,
      senderEmail: senderAccount?.email || null,
      provider: senderAccount?.provider || null,
      sendRoute: senderAccount?.sendRoute || null,
      sharedSenderEnabled,
      shouldUseProviderAwareSend,
      recipients: forwardEmail,
      error: err?.message || err,
    });
    throw new HttpErrors.BadRequest(`Failed to forward email: ${err.message}`)
  }
}

export async function deleteEmails(id) {
  return CampaignEmail.findByIdAndUpdate(id, { isDeleted: true })
}

export async function OpenedEmails(id, value) {
  const campaignEmail = await CampaignEmail.findById(id)

  if (!campaignEmail) {
    throw new Error('Email not found')
  }

  if (campaignEmail?.portal_email_opened !== value) {
    const updateQuery = {
      $set: { portal_email_opened: value }
    }
    const options = { new: true }
    const updatedCampaignEmail = await CampaignEmail.findByIdAndUpdate(id, updateQuery, options)
    if (!updatedCampaignEmail) {
      throw new Error('Failed to update email')
    }

    const unreadCountIncrement = value ? -1 : 1

    await Promise.all([
      Account.findByIdAndUpdate(updatedCampaignEmail?.from, { $inc: { unreadCount: unreadCountIncrement } }, { new: true }),
      Campaign.findByIdAndUpdate(updatedCampaignEmail?.campaign_id, { $inc: { unreadCount: unreadCountIncrement } }, { new: true })
    ])

    return updatedCampaignEmail
  }
  return campaignEmail
}

export async function getUnreadCount(workspace) {
  const totalUnreadCount = await CampaignEmail.aggregate([
    {
      $match: {
        campaign_id: {
          $in: await Campaign.find({ workspaceId: workspace?._id }).distinct('_id')
        },
        lead_id: {
          $exists: true,
          $ne: null
        },
        portal_email_opened: false,
        email_replied: true,
        isDeleted: { $ne: true }
      }
    },
    {
      $group: {
        _id: null,
        totalUnread: { $sum: 1 }
      }
    }
  ])

  return totalUnreadCount.length > 0 ? totalUnreadCount[0].totalUnread : 0
}

export async function deleteMultipleEmails(ids) {
  return CampaignEmail.updateMany(
    {
      lead_id: { $in: ids }
    },
    { isDeleted: true }
  )
}

export async function updateUnreadCounts() {
  try {
    let skip = 0
    const limit = 1000
    const totalUsers = await User.countDocuments()
    // console.log(`total`, totalUsers)
    while (skip < totalUsers) {
      const users = await User.find().limit(limit).skip(skip)
      // console.log(`Processing users from ${skip} to ${skip + users.length}`);
      await Promise.all(users.map(async (user) => {
        try {
          const campaigns = await Campaign.find({ createdBy: user._id })
            .select(['_id'])
            .exec()
          const campaignIds = campaigns.map((document) => document._id)
          await updateAccountUnreadCounts(user?._id, campaignIds)
        } catch (error) {
          console.error('Error updating unread counts for user account:', user?._id, error)
          rollbar.error('Error updating unread counts for user account:', user?._id, error)
        }
        try {
          await updateCampaignUnreadCounts(user?._id)
        } catch (error) {
          console.error('Error updating unread counts for user: campaign', user?._id, error)
          rollbar.error('Error updating unread counts for user: campaign', user?._id, error)
        }
      }))
      skip += limit
    }
  } catch (error) {
    console.error('Error fetching users:', error)
    rollbar.error('Error fetching users:', error)
  }
}

async function updateAccountUnreadCounts(userId, campaignIds) {
  try {
    const accountIds = await Account.find({ createdBy: userId })
      .distinct('_id')

    if (!accountIds.length) return

    const unreadCounts = await CampaignEmail.aggregate([
      {
        $match: {
          from: { $in: accountIds },
          campaign_id: { $in: campaignIds },
          portal_email_opened: false,
          email_replied: true,
          lead_id: {
            $exists: true,
            $ne: null
          },
          isDeleted: { $ne: true }
        }
      },
      {
        $group: {
          _id: "$from",
          unreadCount: { $sum: 1 }
        }
      }
    ])

    if (!unreadCounts.length) return

    const bulkOps = unreadCounts.map(({ _id, unreadCount }) => ({
      updateOne: {
        filter: { _id },
        update: { $set: { unreadCount } }
      }
    }))

    await Account.bulkWrite(bulkOps)
    
  } catch (error) {
    console.error('Error updating account unread counts:', userId, error)
    rollbar.error('Error updating account unread counts:', userId, error)
  }
}

async function updateCampaignUnreadCounts(userId) {
  try {
    const campaignIds = await Campaign.find({ createdBy: userId })
      .distinct('_id')

    if (!campaignIds.length) return

    const unreadCounts = await CampaignEmail.aggregate([
      {
        $match: {
          campaign_id: { $in: campaignIds },
          portal_email_opened: false,
          email_replied: true,
          lead_id: {
            $exists: true,
            $ne: null
          },
          isDeleted: { $ne: true }
        }
      },
      {
        $group: {
          _id: "$campaign_id",
          unreadCount: { $sum: 1 }
        }
      }
    ])

    if (!unreadCounts.length) return

    const bulkOps = unreadCounts.map(({ _id, unreadCount }) => ({
      updateOne: {
        filter: { _id },
        update: { $set: { unreadCount } }
      }
    }))

    await Campaign.bulkWrite(bulkOps)
    
  } catch (error) {
    console.error('Error updating campaign unread counts:', userId, error)
    rollbar.error('Error updating campaign unread counts:', userId, error)
  }
}

export async function getEngagedReplyCount(start, end, campaignInput) {
  try {
    const engagedLabelNames = [
      'Interested',
      'Not interested',
      'Meeting booked',
      'Meeting completed',
      'Unsubscribed',
    ];

    const engagedLabels = await CampaignEmailLabel.find({ 
      name: { $in: engagedLabelNames } 
    }).select('_id').lean();

    if (engagedLabels.length === 0) return 0;

    const engagedLabelIds = engagedLabels.map(label => label._id);
    const campaignIds = Array.isArray(campaignInput) ? campaignInput : [campaignInput];

    const replyCount = await CampaignEmail.countDocuments({
      campaign_id: { $in: campaignIds },
      email_replied: true,
      isDeleted: { $ne: true },
      label: { $in: engagedLabelIds },
      createdAt: { $gte: start, $lte: end }
    });

    return replyCount;
  } catch (error) {
    rollbar.error('getEngagedReplyCount', error);
    throw new Error('An error occurred while fetching the engaged reply count.');
  }
}

export async function getInterestedReplyCount(start, end, campaignInput) {
  try {
    const interestedLabel = await CampaignEmailLabel.findOne({ 
      name: 'Interested' 
    }).select('_id').lean();

    if (!interestedLabel) return 0;

    const campaignIds = Array.isArray(campaignInput) ? campaignInput : [campaignInput];

    const replyCount = await CampaignEmail.countDocuments({
      campaign_id: { $in: campaignIds },
      email_replied: true,
      isDeleted: { $ne: true },
      label: interestedLabel._id,
      createdAt: { $gte: start, $lte: end }
    });

    return replyCount;
  } catch (error) {
    rollbar.error('getInterestedReplyCount', error);
    throw new Error('An error occurred while fetching the Interested reply count.');
  }
}

export async function getDynamicData(to, from, subject, body) {
  const lead = await LeadsCampaign.findOne({ email: to })
  const account = await Account.findOne({ email: from }, 'name signature').exec()

  const senderName = account.name.first + ' ' + account.name.last
  const signature = account.signature

  const senderData = { senderName, signature }

  const subjectConverted = await utils.replaceVariables(subject, lead, senderData)

  const bodyConverted = await utils.replaceVariables(body, lead, senderData)
  return {
    subject: subjectConverted,
    body: bodyConverted
  }
}

export async function getInboxEmailsById(Id) {
  try {

    const query = {
      _id: new mongoose.Types.ObjectId(Id),
      isDeleted: { $ne: true }
    }

    const emailListPipeline = [
      { $match: query },
      {
        $project: {
          lead_id: 1,
          createdAt: 1,
          updatedAt: 1
        }
      },
      {
        $lookup: {
          from: 'leads_campaign',
          let: { toId: '$lead_id' },
          pipeline: [
            { $match: { $expr: { $eq: ['$_id', '$$toId'] } } },
            {
              $project: {
                _id: 1,
                name: 1,
                email: 1,
                firstName: 1,
                lastName: 1
              }
            }
          ],
          as: 'leads'
        }
      },
      { $unwind: { path: '$leads', preserveNullAndEmptyArrays: true } },
    ]

    const emailList = await CampaignEmail.aggregate(emailListPipeline);
    return { emailList }
  } catch (error) {
    console.error(error)
    rollbar.error('getInboxEmails', error)
    throw new Error('An error occurred while fetching inbox emails.')
  }
}


export async function retrieveMessagesFromChatId(chatId, cursor, limit) {
  try {
    const res = await axios.get(`${UnipileURL}/chats/${chatId}/messages`, {
      headers: {
        'accept': 'application/json',
        'X-API-KEY': UnipileAPIKey
      },
      params: {
        cursor,
        limit
      }
    })

    // console.log(res.data)
    return (res.data)
  } catch (error) {
    rollbar.error('retrieveMessagesFromChatId', error)
    throw new Error(`An error occurred while fetching messages for chatId: ${chatId}.`)
  }
}

export async function sendMessagesToChat(chatId, text, quoteId, user) {
  const accountId = await getAccountId(user?.email)
  const form = new FormData();
  form.append('account_id', accountId[0].account_id);
  form.append('text', text);
  form.append('quote_id', quoteId);

  const options = {
    method: 'POST',
    headers: {
      accept: 'application/json',
      'X-API-KEY': UnipileAPIKey
    }
  };

  options.body = form;
  try {
    const res = await fetch(`${UnipileURL}/chats/${chatId}/messages`, options).then(res => res.json())

    return (res)
  } catch (error) {
    rollbar.error('retrieveMessagesFromChatId', error)
    throw new Error(`An error occurred while sending message to chatId: ${chatId}.`)
  }
}

export async function retrieveLinkedInChats(cursorFromClient, accountType, user, campaignId) {
  const accountIdList = await getAccountId(user.email, campaignId);

  if (!accountIdList?.length) {
    throw HttpErrors(404, 'No LinkedIn accounts connected.');
  }

  const chatsResults = await Promise.allSettled(
    accountIdList.map(account =>
      fetchChatsForAccount(account, accountType, cursorFromClient)
    )
  );

  let allChats = chatsResults
    .filter(r => r.status === 'fulfilled')
    .flatMap(r => r.value)
    .filter(Boolean);

  allChats.sort((a, b) => {
    const dateA = new Date(a.lastMessageAt || 0).getTime();
    const dateB = new Date(b.lastMessageAt || 0).getTime();
    return dateB - dateA;
  });

  return { chats: allChats };
}

async function fetchChatsForAccount(account, accountType, cursor) {
  try {
    const params = { limit: 40 };
    if (account?.account_id) params.account_id = account.account_id;
    if (accountType) params.account_type = accountType.toUpperCase();
    if (cursor) params.cursor = cursor;
    const { data } = await axios.get(`${UnipileURL}/chats`, {
      headers: { accept: 'application/json', 'X-API-KEY': UnipileAPIKey },
      params
    });

    const items = data?.items ?? [];
    if (!items.length) return [];

    const providerIds = [...new Set(
      items.map(chat => chat?.attendee_provider_id).filter(Boolean)
    )];

    const profilesMap = await fetchProfilesBatch(providerIds, account.account_id);

    return items
      .map(chat => {
        const profile = profilesMap[chat.attendee_provider_id];
        if (!chat?.id || !profile) return null;
        return {
          id: chat.id,
          accountId: account.account_id,
          accountType: chat.account_type,
          contentType: chat.content_type,
          unreadCount: chat.unread_count,
          lastMessageAt: chat.last_message_at || chat.timestamp || null,
          profile: {
            firstName: profile.first_name ?? '',
            lastName: profile.last_name ?? '',
            headline: profile.headline ?? '',
            country: profile.primary_locale?.country ?? '',
            language: profile.primary_locale?.language ?? '',
            followerCount: profile.follower_count ?? 0,
            connectionsCount: profile.connections_count ?? 0,
            location: profile.location ?? '',
            profilePhoto: profile.profile_picture_url ?? '',
            contactInfo: profile.contact_info ?? {}
          }
        };
      })
      .filter(Boolean);

  } catch (error) {
    rollbar.warn('Failed to fetch chats for account', {
      accountId: account.account_id,
      error: error.message
    });
    return [];
  }
}

async function fetchProfilesBatch(providerIds, accountId) {
  const results = await Promise.allSettled(
    providerIds.map(pid => getProfileFromAccountId(pid, accountId))
  );

  return results.reduce((map, result, idx) => {
    if (result.status === 'fulfilled' && result.value) {
      map[providerIds[idx]] = result.value;
    }
    return map;
  }, {});
}

export async function getProfileFromAccountId(providerId, accountId) {
  if (!providerId || !accountId) {
    rollbar.warn('Missing providerId or accountId', { providerId, accountId });
    return null;
  }
  try {
    const { data } = await axios.get(`${UnipileURL}/users/${providerId}`, {
      headers: { accept: 'application/json', 'X-API-KEY': UnipileAPIKey },
      params: { account_id: accountId }
    });
    return data ?? null;
  } catch (error) {
    rollbar.warn('Failed to fetch LinkedIn profile', {
      providerId,
      accountId,
      status: error.response?.status,
      statusText: error.response?.statusText,
      message: error.message
    });
    return null;
  }
}

async function getAccountId(userEmail, campaignId) {
  try {
    let accounts = [];
    if (campaignId) {
      const campaign = await Campaign.findOne({ _id: campaignId })
        .select('options.linkedinAccounts')
        .lean();
      const accountEmails = (campaign?.options?.linkedinAccounts || [])
        .map(acc => acc.split(' ')[0]);
      accounts = await MultiChannel.find({
        email: userEmail,
        "account_obj.email": { $in: accountEmails }
      }).lean();
    } else {
      accounts = await MultiChannel.find({ email: userEmail }).lean();
    }
    if (!accounts?.length) {
      throw HttpErrors(404, `No LinkedIn account connected for ${userEmail}.`);
    }
    return accounts;
  } catch (error) {
    rollbar.error('getAccountId error', { error, userEmail, campaignId });
    if (HttpErrors.isHttpError(error)) throw error;
    throw HttpErrors(500, `Error retrieving LinkedIn accounts for ${userEmail}`);
  }
}
