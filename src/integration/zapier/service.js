import Integrations from '../models/Integration.model.js'
import User from '../../user/models/user.model.js'
import LeadCampaignSaved from '../../leads/models/leads.saved.campaign.model.js'
import Campaign from '../../campaigns/models/campaign.model.js'
import jwt from 'jsonwebtoken'
import CampaignActivity from '../../campaigns/models/campaign-activity.model.js'
import LeadsCampaign from '../../leads/models/leads-campaign.model.js'
import Person from '../../leads/models/apollo-keys-cache.model.js'
import WorkSpace from '../../workSpaces/models/workSpace.model.js'
import mongoose from 'mongoose'
import CampaignEmail from '../../campaigns/models/campaign-email.model.js'
import CampaignEmailLabel from '../../campaigns/models/campaign-email-label.model.js'
import CampaignReply from '../../campaigns/models/campaign-reply.model.js'
import SequenceVariant from '../../campaigns/models/sequence-variant.model.js'
import ZapierDeliveryLog from '../models/zapier-delivery-log.model.js'
import rollbar from "../../common/utils/rollbar.js";
import axios from 'axios'
import HttpErrors from 'http-errors'

export async function getUserIntegrations(userEmail) {
  try {
    const integrations = await Integrations.find({
      userEmail
    })
    if (!integrations) {
      return 'No integrations found for this user'
    } else {
      return integrations
    }
  } catch (error) {
    throw error
  }
}

export async function storeZapierKey(email, checked) {
  try {
    let integrations = await Integrations.findOne({
      userEmail: email,
      type: 'zapier'
    })

    if (!integrations) {
      integrations = await new Integrations()
      integrations.userEmail = email

      const expire_date = new Date()
      expire_date.setDate(expire_date.getDate() + 7)
      integrations.expires_at = expire_date
    }

    if (checked && integrations.zapierApiKey === null) {
      const token = jwt.sign({
        email
      }, process.env.JWT_SECRET)

      integrations.zapierApiKey = token
      integrations.access_token = token
      integrations.refresh_token = token
      integrations.zapierVerifiedFlag = 'Y'
    } else if (checked && integrations.zapierApiKey !== null) {
      integrations.zapierVerifiedFlag = 'Y'
    } else {
      integrations.zapierVerifiedFlag = 'N'
    }
    integrations.type = 'zapier'
    integrations.save()

    return integrations
  } catch (error) {
    throw error
  }
}

export async function verifyLoginWithZaiper(email, api_key) {
  try {
    const integrations = await Integrations.findOne({
      userEmail: email,
      zapierApiKey: api_key
    })

    return integrations
  } catch (error) {
    throw error
  }
}

export async function zapierLeads(email, api_key, campaign, page) {
  try {
    const integrations = await Integrations.findOne({
      userEmail: email,
      zapierApiKey: api_key
    })

    if (integrations) {
      const pageSize = 100
      const eventData = await LeadCampaignSaved.aggregate([
        {
          $addFields: {
            id: { $floor: { $multiply: [{ $rand: {} }, 10000] } },
            campaignStr: { $toString: '$campaign' }
          }
        },
        {
          $match: {
            campaignStr: campaign
          }
        },
        { $sort: { _id: -1 } },
        { $skip: page * pageSize },
        { $limit: pageSize },
        {
          $project: {
            data: {
              $map: {
                input: '$data',
                as: 'item',
                in: {
                  id: '$$item.id',
                  full_name: {
                    $concat: ['$$item.first_name', ' ', '$$item.last_name']
                  },
                  title: '$$item.title',
                  location: {
                    $concat: ['$$item.city', ' ', '$$item.state', ' ', '$$item.country']
                  },
                  email: '$$item.email',
                  phone_number: { $arrayElemAt: ['$$item.phone_numbers.sanitized_number', 0] },
                  industry: '$$item.organization.industry',
                  company_name: '$$item.organization.name',
                  linkedin_url: '$$item.linkedin_url',
                  website_domain: '$$item.organization.website_url'
                }
              }
            },
            _id: 0
          }
        }
      ])

      const emailData = eventData.flatMap((lead) => lead.data)
      return emailData
    } else {
      return 'No integrations found for this user'
    }
  } catch (error) {
    throw error
  }
}

export async function newEvent(email, api_key, campaign, type, lead_status = null) {
  try {
    const campaign_id = new mongoose.Types.ObjectId(campaign);
    const integrations = await Integrations.findOne({ userEmail: email, zapierApiKey: api_key });
    if (!integrations) {
      return [];
    }

    // Fetch Mail Subject and Body from CampaignEmail
    let CampaignEmailData, campaignReply, cleanReply;
    const event_type = Array.isArray(type) ? type : (type ? [type] : []);

    if (!lead_status) {
      CampaignEmailData = await CampaignEmail.findOne(
        { campaign_id: campaign_id },
        { subject: 1, body: 1, _id: 0 }
      );
    } else {
      lead_status = Array.isArray(lead_status) ? lead_status : [lead_status];
      const objectIdofLeadStatus = lead_status?.map(id => new mongoose.Types.ObjectId(id));
      CampaignEmailData = await CampaignEmail.findOne(
        {
          campaign_id: campaign_id,
          label: { $in: objectIdofLeadStatus }
        },
        {
          _id: 0,
          subject: 1,
          body: 1
        }
      );

      if (!CampaignEmailData) {
        return [];
      }
      campaignReply = await CampaignReply.findOne({ campaignId: campaign_id }, { bodyText: 1, _id: 0 })
        .sort({ createdAt: -1 });

      const match = campaignReply?.bodyText?.match(/^[\s\S]*?(?=wrote:)/i);
      cleanReply = match ? match[0]?.trim() : campaignReply?.bodyText?.trim();
    }

    const CampaignActivityData = await CampaignActivity.aggregate([
      {
        $match: { campaign_id: campaign_id, type: { $in: event_type } }
      },
      {
        $project: { _id: 1, lead_id: 1, variant_id: 1, sequence_id: 1, sequence_step: 1 }
      }
    ]);

    if (CampaignActivityData.length === 0) {
      return [];
    }

    const leadIdsArray = CampaignActivityData.map(item => item.lead_id);

    const originalEmailIds = await LeadsCampaign.aggregate([
      {
        $match: { _id: { $in: leadIdsArray } }
      },
      {
        $project: { _id: 1, email: 1 }
      }
    ]);

    const leadIdToEmailMap = new Map();
    originalEmailIds?.forEach(item => {
      leadIdToEmailMap.set(item?._id?.toString(), item?.email);
    });

    const emailToActivityIdMap = new Map();

    CampaignActivityData.forEach(activity => {
      const leadIdStr = activity?.lead_id?.toString();
      const activityIdStr = activity?._id?.toString();
      const email = leadIdToEmailMap.get(leadIdStr);

      if (email && activityIdStr) {
        emailToActivityIdMap.set(email, activityIdStr);
      }
    });


    const emailIdsArray = originalEmailIds?.filter(item => item?.email).map(item => item?.email);
    if (emailIdsArray?.length === 0) {
      return [];
    }

    const leadsData = await Person.aggregate([
      {
        $match: { email: { $in: emailIdsArray } }
      },
      {
        $project: {
          _id: 0,
          full_name: '$name',
          title: 1,
          location: {
            $concat: [
              { $ifNull: ['$city', ''] },
              { $cond: [{ $ifNull: ['$city', null] }, ', ', ''] },
              { $ifNull: ['$state', ''] },
              { $cond: [{ $ifNull: ['$state', null] }, ', ', ''] },
              { $ifNull: ['$country', ''] }
            ]
          },
          email: 1,
          phone_number: {
            $ifNull: [
              { $getField: { field: 'sanitized_number', input: { $arrayElemAt: ['$phone_numbers', 0] } } },
              ''
            ]
          },
          industry: '$organization.industry',
          company_name: '$organization.name',
          linkedin_url: 1,
          website_domain: '$organization.website_url'
        }
      }
    ]);

    // Find missing email leads
    const leadsDataEmails = new Set(leadsData?.map(lead => lead?.email));
    const remainingLeadIds = emailIdsArray.filter(email => !leadsDataEmails.has(email));

    if (remainingLeadIds?.length > 0) {
      // Fetch missing leads from the central database in parallel
      const missingLeadsPromises = remainingLeadIds.map(emailId => fetchLeadDataByEmailIdFromCenteralDataBase(emailId));
      const missingLeads = await Promise.all(missingLeadsPromises);

      // Track which emails were found in central database
      const foundInCentralDB = new Set();

      missingLeads?.forEach(responseDB => {
        if (responseDB) {
          foundInCentralDB.add(responseDB?.email);
          leadsData?.push({
            full_name: `${responseDB?.first_name || ''} ${responseDB?.last_name || ''}`.trim(),
            title: responseDB?.title || '',
            location: `${responseDB?.city || ''} ${responseDB?.state || ''} ${responseDB?.country || ''}`.trim(),
            email: responseDB?.email || '',
            phone_number: Array.isArray(responseDB?.phone_numbers) && responseDB.phone_numbers[0]?.sanitized_number || '',
            industry: responseDB?.organization?.industry || '',
            company_name: responseDB?.organization?.name || '',
            linkedin_url: responseDB?.linkedin_url || '',
            website_domain: responseDB?.organization?.website_url || ''
          });
        }
      });

      // Add dummy data for emails not found in either database
      const stillMissingEmails = remainingLeadIds.filter(email => !foundInCentralDB.has(email));

      stillMissingEmails.forEach(missingEmail => {
        leadsData.push({
          full_name: 'dummy name',
          title: 'dummy title',
          location: 'dummy location',
          email: missingEmail,
          phone_number: 'dummy phone number',
          industry: 'dummy industry',
          company_name: 'dummy company name',
          linkedin_url: 'dummy linkedin url',
          website_domain: 'dummy website domain'
        });
      });
    }

    const campaignDetails = await Campaign.findById(campaign_id, { name: 1, _id: 0 });
    const campaignName = campaignDetails?.name || '';

    let mailBody = CampaignEmailData?.body?.replace(/<[^>]*>/g, '')?.replace(/\n/g, '') || '';
    mailBody = mailBody?.replace(/&nbsp;/g, ' ')?.replace(/&amp;/g, '&');

    const mailSubject = CampaignEmailData?.subject || '';
    const sequenceVariant = await SequenceVariant.findById(CampaignActivityData[0]?.variant_id, { name: 1, _id: 0 });

    // Map emails to lead detail for quick access
    const emailToLeadDataMap = new Map();
    leadsData.forEach(lead => {
      emailToLeadDataMap.set(lead?.email, lead);
    });

    // Prepare final result array (based on unique campaign activity IDs)
    const updatedLeadsData = [];

    // Add subject and body to each lead record
    for (const activity of CampaignActivityData) {
      const activityId = activity?._id?.toString();
      const leadIdStr = activity?.lead_id?.toString();
      const email = leadIdToEmailMap.get(leadIdStr);
      const leadData = emailToLeadDataMap.get(email);

      if (!email || !leadData || !activityId) continue;

      updatedLeadsData.push({
        id: activityId, // unique per activity
        ...leadData,
        subject: mailSubject,
        body: mailBody,
        campaign_name: campaignName,
        sequence: `Step ${activity.sequence_step} of Variant ${sequenceVariant?.name || 'Unknown Sequence'}`,
        ...(cleanReply && { reply_body: cleanReply })
      });
    }

    // Build dynamic log filter
    let zapierLogFilter = { campaign_id: campaign_id };

    // Get already sent campaign_activity_ids
    const alreadySentActivityIds = await ZapierDeliveryLog.aggregate([
      { $match: zapierLogFilter },
      { $project: { id: '$campaign_activity_id', _id: 0 } }
    ]);

    const sentActivityIdsSet = new Set(
      alreadySentActivityIds?.map(item => item?.id?.toString())
    );

    // Filter out already sent leads by campaign_activity_id
    const unsentLeadsData = updatedLeadsData?.filter(lead =>
      lead?.id && !sentActivityIdsSet.has(lead?.id)
    );

    if (unsentLeadsData?.length !== 0) {
      // Insert unsent leads into log
      await ZapierDeliveryLog.insertMany(
        unsentLeadsData?.map(lead => ({
          email: lead?.email,
          campaign_id: campaign_id,
          campaign_activity_id: lead?.id,
          sent_at: new Date(),
          data: lead
        }))
      );
    }

    return updatedLeadsData;

  } catch (error) {
    rollbar.error('Error creating New Event:', error);
    throw error;
  }
}

export const campaignList = async (email, api_key) => {
  const integrations = await Integrations.findOne({
    userEmail: email,
    zapierApiKey: api_key
  })

  if (integrations) {
    const user = await User.findOne({
      email
    })

    if (user) {
      const userCampaignList = await Campaign.aggregate([
        {
          $match: { workspaceId: new mongoose.Types.ObjectId(user.currentWorkspace) }
        },
        {
          $project: {
            id: '$_id',
            name: 1,
            _id: 0
          }
        }
      ])

      return userCampaignList
    } else {
      return [];
    }
  } else {
    return [];
  }
}

export const emailLabelList = async (email, api_key) => {
  const integrations = await Integrations.findOne({
    userEmail: email,
    zapierApiKey: api_key
  })

  if (integrations) {
    const user = await User.findOne({
      email
    })

    if (user) {
      const labels = await CampaignEmailLabel.aggregate([
        {
          $match: {
            $or: [
              { createdBy: { $exists: false } },
              { workspaceId: user.currentWorkspace }
            ]
          }
        },
        {
          $project: {
            id: '$_id',
            name: 1,
            _id: 0
          }
        }
      ]);

      return labels
    }
  }
  return [];
}

export const workSpaceList = async (email, api_key) => {
  const integrations = await Integrations.findOne({
    userEmail: email,
    zapierApiKey: api_key
  })

  if (integrations) {
    const user = await User.findOne({
      email
    })

    if (user) {
      const workSpaces = await WorkSpace.aggregate([
        {
          $match: { _id: new mongoose.Types.ObjectId(user.currentWorkspace) }
        },
        {
          $project: {
            id: '$_id',
            workspace: '$name',
            _id: 0
          }
        }
      ])

      return workSpaces
    } else {
      return [];
    }
  } else {
    return [];
  }
}

export const zapierDataEnrichmentAction = async (email, search_email_address, api_key) => {
  try {
    const integrations = await Integrations.findOne({
      userEmail: email,
      zapierApiKey: api_key
    })
    if (!integrations) {
      const error = new HttpErrors.NotFound('No integrations found for this user')
      throw error;
    } else {
      const leads = await fetchLeadDataByEmailIdFromCenteralDataBase(search_email_address);

      if (leads) {
        const results = [{
          name: leads.name,
          title: leads.title,
          city: leads.city,
          state: leads.state,
          country: leads.country,
          email: leads.email,
          phone_number: leads.phone_numbers[0]?.sanitized_number || '',
          industry: leads.organization?.industry || '',
          company: leads.organization?.name || '',
          linkedin_url: leads.linkedin_url || '',
          photo_url: leads.photo_url || '',
          website_domain: leads.organization?.website_url || ''
        }]
        return results;
      }
      return [];
    }
  } catch (error) {
    throw error
  }
}

export async function fetchLeadDataByEmailIdFromCenteralDataBase(emailId) {
  const apiKey = process.env.ELASTIC_SEARCH_API_KEY
  const url = process.env.ELASTIC_SEARCH_URL

  const queryBody = { query: { match: { 'email.keyword': emailId } } }

  const config = {
    method: 'post',
    maxBodyLength: Infinity,
    url: `${url}/_search`,
    headers: {
      'Content-Type': 'application/json',
      'Cache-Control': 'no-cache',
      Authorization: `ApiKey ${apiKey}`
    },
    data: JSON.stringify(queryBody),
  }
  try {
    const response = await axios(config)
    const hits = response.data.hits.hits
    if (hits.length > 0) {
      const result = hits[0]._source
      return result
    } else {
      return null
    }
  } catch (error) {
    throw error
  }
}