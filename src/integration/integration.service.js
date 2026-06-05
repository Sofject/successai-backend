import Event from './models/Intergration-webhook.model.js'
import IntegrationsLogs from './models/integration-logs.model.js'
import IntegrationApiKey from './models/integration-api-key.model.js'
import { generateApiKey } from 'generate-api-key'
import axios from 'axios'
import HttpErrors from 'http-errors'


export async function storeEvent(data, user) {
  try {
    if (!data) {
      throw new Error('Invalid data object')
    }
    const { webhookUrl, event, campaign, workspaceId } = data
    const { id, name } = campaign

    const existingWebhook = await Event.findOne({ campaignId: id, eventType: event, workspaceId: workspaceId }).lean()
    if (existingWebhook) {
      return {
        status: 400,
        message: 'Webhook with this event name and campaign already exists.',
        webhook: existingWebhook
      }
    }

    const eventData = await Event.create({
      webhookUrl,
      eventType: event,
      campaignId: id,
      campaignName: name,
      createdBy: user,
      workspaceId
    })
    return eventData
  } catch (error) {
    console.error('Error creating event:', error)
    throw error
  }
}

export async function getAllWebhooks(query) {
  try {
    const events = await Event.find(query).sort({ createdAt: -1 })
    return events
  } catch (error) {
    console.error('Error adding Webhook to account:', error)
    throw error
  }
}

export async function getAllIntegrationLogs(query, options) {
  try {
    const integrationLogs = await IntegrationsLogs.paginate(query, options)
    return integrationLogs
  } catch (error) {
    console.error('Error adding webhook log to account:', error)
    throw error
  }
}

export async function deleteWebhook(id) {
  const campaign = await Event.findByIdAndDelete(id)
  if (!campaign) throw new HttpErrors.NotFound('Webhook not found')
  return campaign
}

export async function updateApiKey(workspace) {
  try {
    const apiKey = generateApiKey({ method: 'bytes', min: 24, max: 28 })
    await IntegrationApiKey.findOneAndUpdate(
      { workspace },
      {
        apiKey,
        workspace
      },
      {
        new: true,
        upsert: true
      }
    )
    return apiKey
  } catch (error) {
    console.log('Error updating api key', error)
    throw error
  }
}

export async function getApiKey(workspace) {
  const apiKeyData = await IntegrationApiKey.findOne({ workspace })
  return apiKeyData?.apiKey
}

export async function sendDummyData(data) {
  const response = {
    from: 'successai@email.com',
    to: 'lead@email.com',
    event: data.event,
    timeStamps: new Date().toISOString(),
    id: '66ac7f6fabfd12125c1b121fbc',
    uniqueID: '900071a6-f1ab-4ff7-bd8b-e7f72d24b871',
    body: '<html><head></head><body><p>Subject: Update Required</p><p><br></p><p>Email:</p><p>testing webhook</p><p><br></p><p>fasasfa@fdsfsdgxsdfh.com</p><p>Fasasfa</p><p></p><p></p><p></p><p></p><p></p><p></p><p>waleed</p><p></p><p>Test 1 Account</p><p></p><p>Regards,</p><p>Test 1 Account</p><p></p><p>waleed</p><p></p></body></html><br><br><img src="https://trackstaging.success.ai/api/campaigns/track/900071a6-f1ab-4ff7-bd8b-e7f72d24b871" width="1" height="1" border="0" alt="" />',
    subject: 'subject',
    isDeleted: 'false',
    label: '652669bc41eec309ccadasa',
    campaignId: '66a3493adadsa88fa22b3d2702468'
  }

  try {
    let payload;

    if (data.webhookUrl.includes('hooks.slack.com')) {
      payload = {
        text: `*${data.event}*\n\n` +
          `*From:* ${response.from}\n` +
          `*To:* ${response.to}\n` +
          `*Campaign:* ${response.campaignName || 'N/A'}\n` +
          `*Subject:* ${response.subject}\n` +
          `*Time:* ${response.timeStamps}`
      };
    } else {
      payload = response
    }

    const result = await axios.post(data.webhookUrl, payload, {
      headers: {
        'Content-Type': 'application/json'
      },
      timeout: 10000
    })
    return {
      status: result?.status,
      data: result?.data
    }
  } catch (error) {
    console.error('Error sending Dummy data', error)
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
    data: JSON.stringify(queryBody)
  }

  try {
    const response = await axios(config)
    const hits = response.data.hits.hits
    if (hits.length > 0) {
      const result = hits[0]._source
      return result
    } else {
      // console.log('No data found for the given leadId.');
      return null
    }
  } catch (error) {
    if (error.response) {
      console.error('Response error:', error.response.status, error.response.data)
    } else if (error.request) {
      console.error('No response received:', error.request)
    } else {
      console.error('Request setup error:', error.message)
    }
    throw error
  }
}

// ============================================
// HELPER FUNCTIONS
// ============================================

/**
 * Verify Zapier integration - Reusable helper to avoid code duplication
 */
async function verifyZapierIntegration(email, apiKey) {
  return await Integrations.findOne({
    userEmail: email,
    zapierApiKey: apiKey
  })
    .select('_id userEmail zapierApiKey zapierVerifiedFlag')
    .lean();
}

/**
 * Get user with workspace info
 */
async function getUserWithWorkspace(email) {
  return await User.findOne({ email })
    .select('_id email currentWorkspace')
    .lean();
}

/**
 * Get User Integrations
 */
export async function getUserIntegrations(userEmail) {
  try {
    const integrations = await Integrations.find({ userEmail })
      .select('userEmail type access_token expires_at zapierApiKey zapierVerifiedFlag createdAt')
      .lean();

    if (!integrations || integrations.length === 0) {
      return 'No integrations found for this user';
    }
    return integrations;
  } catch (error) {
    throw error;
  }
}

/**
 * Store Zapier Key 
 */
export async function storeZapierKey(email, checked) {
  try {
    let integrations = await Integrations.findOne({
      userEmail: email,
      type: 'zapier'
    }).select('userEmail zapierApiKey zapierVerifiedFlag access_token refresh_token expires_at type');

    if (!integrations) {
      integrations = new Integrations();
      integrations.userEmail = email;

      const expire_date = new Date();
      expire_date.setDate(expire_date.getDate() + 7);
      integrations.expires_at = expire_date;
    }

    if (checked && integrations.zapierApiKey === null) {
      const token = jwt.sign({ email }, process.env.JWT_SECRET);

      integrations.zapierApiKey = token;
      integrations.access_token = token;
      integrations.refresh_token = token;
      integrations.zapierVerifiedFlag = 'Y';
    } else if (checked && integrations.zapierApiKey !== null) {
      integrations.zapierVerifiedFlag = 'Y';
    } else {
      integrations.zapierVerifiedFlag = 'N';
    }

    integrations.type = 'zapier';
    await integrations.save();

    return integrations;
  } catch (error) {
    throw error;
  }
}

/**
 * Verify Login With Zapier
 */
export async function verifyLoginWithZaiper(email, api_key) {
  try {
    const integrations = await Integrations.findOne({
      userEmail: email,
      zapierApiKey: api_key
    })
      .select('_id userEmail zapierApiKey zapierVerifiedFlag')
      .lean();

    return integrations;
  } catch (error) {
    throw error;
  }
}

/**
 * Zapier Leads
 */
export async function zapierLeads(email, api_key, campaign, page) {
  try {
    const integrations = await verifyZapierIntegration(email, api_key);

    if (!integrations) {
      return 'No integrations found for this user';
    }

    const pageSize = 100;
    const campaignId = new mongoose.Types.ObjectId(campaign);

    const eventData = await LeadCampaignSaved.aggregate([
      {
        $match: {
          campaign: campaignId
        }
      },
      { $sort: { _id: -1 } },
      { $skip: page * pageSize },
      { $limit: pageSize },
      {
        $addFields: {
          id: { $floor: { $multiply: [{ $rand: {} }, 10000] } }
        }
      },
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
    ]);

    const emailData = eventData.flatMap((lead) => lead.data);
    return emailData;
  } catch (error) {
    throw error;
  }
}

/**
 * New Event
 */
export async function newEvent(email, api_key, campaign, type, lead_status = null) {
  try {
    const campaign_id = new mongoose.Types.ObjectId(campaign);

    const integrations = await verifyZapierIntegration(email, api_key);
    if (!integrations) {
      return [];
    }

    const event_type = Array.isArray(type) ? type : (type ? [type] : []);

    const [CampaignActivityData, campaignDetails] = await Promise.all([
      CampaignActivity.aggregate([
        {
          $match: {
            campaign_id: campaign_id,
            type: { $in: event_type }
          }
        },
        {
          $project: {
            _id: 1,
            lead_id: 1,
            variant_id: 1,
            sequence_id: 1,
            sequence_step: 1
          }
        }
      ]),
      Campaign.findById(campaign_id)
        .select('name')
        .lean()
    ]);

    if (CampaignActivityData.length === 0) {
      return [];
    }

    // Build lead_status query
    let labelQuery = {};
    if (lead_status) {
      const statusArray = Array.isArray(lead_status) ? lead_status : [lead_status];
      const objectIdofLeadStatus = statusArray.map(id => new mongoose.Types.ObjectId(id));
      labelQuery = { label: { $in: objectIdofLeadStatus } };
    }

    const [CampaignEmailData, campaignReply, sequenceVariant] = await Promise.all([
      CampaignEmail.findOne(
        { campaign_id: campaign_id, ...labelQuery },
        { subject: 1, body: 1, _id: 0 }
      ).lean(),

      lead_status
        ? CampaignReply.findOne({ campaignId: campaign_id })
          .select('bodyText')
          .sort({ createdAt: -1 })
          .lean()
        : Promise.resolve(null),

      CampaignActivityData[0]?.variant_id
        ? SequenceVariant.findById(CampaignActivityData[0].variant_id)
          .select('name')
          .lean()
        : Promise.resolve(null)
    ]);

    if (lead_status && !CampaignEmailData) {
      return [];
    }

    let cleanReply;
    if (campaignReply?.bodyText) {
      const match = campaignReply.bodyText.match(/^[\s\S]*?(?=wrote:)/i);
      cleanReply = match ? match[0]?.trim() : campaignReply.bodyText.trim();
    }

    // Get lead IDs and fetch original emails
    const leadIdsArray = CampaignActivityData.map(item => item.lead_id);

    const originalEmailIds = await LeadsCampaign.aggregate([
      {
        $match: { _id: { $in: leadIdsArray } }
      },
      {
        $project: { _id: 1, email: 1 }
      }
    ]);

    // ✅ Build Maps for O(1) lookup
    const leadIdToEmailMap = new Map();
    originalEmailIds.forEach(item => {
      leadIdToEmailMap.set(item._id.toString(), item.email);
    });

    const emailToActivityIdMap = new Map();
    CampaignActivityData.forEach(activity => {
      const leadIdStr = activity.lead_id?.toString();
      const activityIdStr = activity._id?.toString();
      const email = leadIdToEmailMap.get(leadIdStr);
      if (email && activityIdStr) {
        emailToActivityIdMap.set(email, activityIdStr);
      }
    });

    const emailIdsArray = originalEmailIds
      .filter(item => item?.email)
      .map(item => item.email);

    if (emailIdsArray.length === 0) {
      return [];
    }

    // ✅ Fetch Person data with optimized aggregation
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

    // Find missing leads
    const leadsDataEmails = new Set(leadsData.map(lead => lead.email));
    const remainingLeadIds = emailIdsArray.filter(email => !leadsDataEmails.has(email));

    if (remainingLeadIds.length > 0) {
      // ✅ Batch fetch from central database (already uses Promise.all)
      const missingLeadsPromises = remainingLeadIds.map(
        emailId => fetchLeadDataByEmailIdFromCenteralDataBase(emailId)
      );
      const missingLeads = await Promise.all(missingLeadsPromises);
      const foundInCentralDB = new Set();

      missingLeads.forEach(responseDB => {
        if (responseDB) {
          foundInCentralDB.add(responseDB.email);
          leadsData.push({
            full_name: `${responseDB.first_name || ''} ${responseDB.last_name || ''}`.trim(),
            title: responseDB.title || '',
            location: `${responseDB.city || ''} ${responseDB.state || ''} ${responseDB.country || ''}`.trim(),
            email: responseDB.email || '',
            phone_number: responseDB.phone_numbers?.[0]?.sanitized_number || '',
            industry: responseDB.organization?.industry || '',
            company_name: responseDB.organization?.name || '',
            linkedin_url: responseDB.linkedin_url || '',
            website_domain: responseDB.organization?.website_url || ''
          });
        }
      });

      // Add dummy data for missing emails
      const stillMissingEmails = remainingLeadIds.filter(
        email => !foundInCentralDB.has(email)
      );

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

    const campaignName = campaignDetails?.name || '';

    let mailBody = CampaignEmailData?.body?.replace(/<[^>]*>/g, '')?.replace(/\n/g, '') || '';
    mailBody = mailBody.replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&');
    const mailSubject = CampaignEmailData?.subject || '';

    // ✅ Build email to lead map for O(1) lookup
    const emailToLeadDataMap = new Map();
    leadsData.forEach(lead => {
      emailToLeadDataMap.set(lead.email, lead);
    });

    // Prepare final result
    const updatedLeadsData = [];

    for (const activity of CampaignActivityData) {
      const activityId = activity._id?.toString();
      const leadIdStr = activity.lead_id?.toString();
      const email = leadIdToEmailMap.get(leadIdStr);
      const leadData = emailToLeadDataMap.get(email);

      if (!email || !leadData || !activityId) continue;

      updatedLeadsData.push({
        id: activityId,
        ...leadData,
        subject: mailSubject,
        body: mailBody,
        campaign_name: campaignName,
        sequence: `Step ${activity.sequence_step} of Variant ${sequenceVariant?.name || 'Unknown Sequence'}`,
        ...(cleanReply && { reply_body: cleanReply })
      });
    }

    // ✅ Get already sent activity IDs
    const alreadySentActivityIds = await ZapierDeliveryLog.aggregate([
      { $match: { campaign_id: campaign_id } },
      { $project: { id: '$campaign_activity_id', _id: 0 } }
    ]);

    const sentActivityIdsSet = new Set(
      alreadySentActivityIds.map(item => item.id?.toString())
    );

    // Filter out already sent
    const unsentLeadsData = updatedLeadsData.filter(
      lead => lead.id && !sentActivityIdsSet.has(lead.id)
    );

    if (unsentLeadsData.length > 0) {
      await ZapierDeliveryLog.insertMany(
        unsentLeadsData.map(lead => ({
          email: lead.email,
          campaign_id: campaign_id,
          campaign_activity_id: lead.id,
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

/**
 * Campaign List
 */
export const campaignList = async (email, api_key) => {
  try {
    // ✅ PARALLEL: Check integration and get user at same time
    const [integrations, user] = await Promise.all([
      verifyZapierIntegration(email, api_key),
      getUserWithWorkspace(email)
    ]);

    if (!integrations || !user) {
      return [];
    }

    const userCampaignList = await Campaign.aggregate([
      {
        $match: {
          workspaceId: new mongoose.Types.ObjectId(user.currentWorkspace)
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

    return userCampaignList;
  } catch (error) {
    throw error;
  }
};

/**
 * Email Label List
 */
export const emailLabelList = async (email, api_key) => {
  try {
    // ✅ PARALLEL: Check integration and get user at same time
    const [integrations, user] = await Promise.all([
      verifyZapierIntegration(email, api_key),
      getUserWithWorkspace(email)
    ]);

    if (!integrations || !user) {
      return [];
    }

    const labels = await CampaignEmailLabel.aggregate([
      {
        $match: {
          $or: [
            { createdBy: { $exists: false } },
            { workspaceId: new mongoose.Types.ObjectId(user.currentWorkspace) }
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

    return labels;
  } catch (error) {
    throw error;
  }
};

/**
 * Workspace List
 */
export const workSpaceList = async (email, api_key) => {
  try {
    // ✅ PARALLEL: Check integration and get user at same time
    const [integrations, user] = await Promise.all([
      verifyZapierIntegration(email, api_key),
      getUserWithWorkspace(email)
    ]);

    if (!integrations || !user) {
      return [];
    }

    const workSpaces = await WorkSpace.aggregate([
      {
        $match: {
          _id: new mongoose.Types.ObjectId(user.currentWorkspace)
        }
      },
      {
        $project: {
          id: '$_id',
          workspace: '$name',
          _id: 0
        }
      }
    ]);

    return workSpaces;
  } catch (error) {
    throw error;
  }
};

/**
 * Zapier Data Enrichment Action
 */
export const zapierDataEnrichmentAction = async (email, search_email_address, api_key) => {
  try {
    const integrations = await verifyZapierIntegration(email, api_key);

    if (!integrations) {
      throw new HttpErrors.NotFound('No integrations found for this user');
    }

    const leads = await fetchLeadDataByEmailIdFromCenteralDataBase(search_email_address);

    if (leads) {
      return [{
        name: leads.name,
        title: leads.title,
        city: leads.city,
        state: leads.state,
        country: leads.country,
        email: leads.email,
        phone_number: leads.phone_numbers?.[0]?.sanitized_number || '',
        industry: leads.organization?.industry || '',
        company: leads.organization?.name || '',
        linkedin_url: leads.linkedin_url || '',
        photo_url: leads.photo_url || '',
        website_domain: leads.organization?.website_url || ''
      }];
    }
    return [];
  } catch (error) {
    throw error;
  }
};