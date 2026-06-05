import * as integrationsService from './integration.service.js';

export async function custom_webhook (req, res) {
  try {
    const event = await integrationsService.storeEvent(req?.body, req?.user)
    if (event?.message?.includes('Webhook with this event name and campaign already exists.')) {
      res.send({ message: event?.message })
    } else {
      res.send({ message: 'Webhoook created', event })
    }
  } catch (error) {
    res.status(error).json({ message: error.message })
  }
}

export async function getAllWebhooks (req, res) {
  try {
  //  const { search } = req?.query
    const query = {
      //    'tags.label': new RegExp(search?.replace(/[^a-zA-Z0-9]/g, "\\$&"), "i"),
      workspaceId: req?.workspace
    }
    const allWebhooks = await integrationsService.getAllWebhooks(query)
    return res.send(allWebhooks)
  } catch (error) {
    res.status(error).json({ message: error.message })
  }
};

export async function deleteWebhook (req, res) {
  const webhook = await integrationsService.deleteWebhook(req.params.id)
  res.send({ message: 'Webhook deleted', webhook })
}

export async function getAllIntegrationLogs (req, res) {
  try {
    const {
      id,
      eventType,
      offset = 0,
      limit = 10
    } = req.query

    const options = {
      offset,
      limit,
      sort: { timestamp: -1 }
    }

    const thirtyDaysAgo = new Date()
    thirtyDaysAgo.setDate(thirtyDaysAgo.getDate() - 30)

    const query = {
      workspaceId: req.workspace,
      campaignId: id,
      eventType,
      timestamp: { $gte: thirtyDaysAgo }

    }
    const allWebhooks = await integrationsService.getAllIntegrationLogs(query, options)
    return res.send(allWebhooks)
  } catch (error) {
    res.status(error).json({ message: error.message })
  }
}

export async function updateApiKey (req, res) {
  try {
    const workspace = req?.body.workspace
    const apiKey = await integrationsService.updateApiKey(workspace)
    res.send({ message: 'API key generated successfully', apiKey })
  } catch (error) {
    res.status(error).json({ message: error?.message })
  }
}

export async function getApiKey (req, res) {
  try {
    const { workspace } = req.query
    const apiKey = await integrationsService.getApiKey(workspace)
    res.send({ message: 'Api Key', apiKey })
  } catch (error) {
    res.status(error).json({ message: error?.message })
  }
}

export async function dummyData (req, res) {
  try {
    const dummyData = await integrationsService.sendDummyData(req?.body, req?.user)
    res.send({ message: 'Dummy data sent', dummyData })
  } catch (error) {
    res.status(error).json({ message: error?.message })
  }
}

// zapier Integrations
export async function getUserIntegrations(req, res) {
  try {
    const { email: userEmail } = req.params
    const integration = await integrationsService.getUserIntegrations(userEmail)
    res.send(integration)
  } catch (error) {
    res.status(error).json({ message: error?.message })
  }
}

export const storeZapierKey = async (req, res) => {
  const { email, checked } = req.body

  try {
    const integrations = await integrationsService.storeZapierKey(email, checked)
    res.status(200).json(integrations)
  } catch (err) {
    res.status(err).json({ message: err?.message })
  }
}

export const verifyLoginWithZaiper = async (req, res) => {
  const { email, api_key } = req.query

  if (!email || !api_key) {
    res.status(500).json({
      message: 'Request params not found'
    })
  } else {
    try {
      const integrations = await integrationsService.verifyLoginWithZaiper(email, api_key)
      if (!integrations) {
        res.status(200).json([])
        return
      }

      res.status(200).json({
        message: 'loggedin successfully',
        data: integrations
      })
    } catch (err) {
      res.status(err).json({ message: err?.message })
    }
  }
}

export const zapierLeads = async (req, res) => {
  const { email, api_key, campaign } = req.query

  if (!email || !api_key || !campaign) {
    res.status(500).json({
      message: 'Request params not found'
    })
  } else {
    try {
      const page = Number(req.query.page) || 0
      const leads = await integrationsService.zapierLeads(email, api_key, campaign, page)
      if (leads === 'No integrations found for this user') {
        res.status(200).json([])
      } else {
        res.status(200).json(leads)
      }
    } catch (err) {
      res.status(err).json({ message: err?.message })
    }
  }
}

export const newEvent = async (req, res) => {
  const { email, api_key, campaign, event_type } = req.query
  if (!email || !api_key || !campaign || !event_type) {
    res.status(500).json({
      message: 'Request params not found'
    })
  } else {
    try {
      const events = await integrationsService.newEvent(email, api_key, campaign, event_type)
      res.status(200).json(events)
    } catch (err) {
      res.status(err).json({ message: err?.message })
    }
  }
}

export const campaignList = async (req, res) => {
  const { email, api_key } = req.query

  if (!email || !api_key) {
    res.status(500).json({
      message: 'Request params not found'
    })
  } else {
    try {
      const campaignList = await integrationsService.campaignList(email, api_key)
      res.status(200).json(campaignList);
    } catch (err) {
      res.status(err).json({ message: err?.message })
    }
  }
}

export const emailLabelList = async (req, res) => {
  const { email, api_key } = req.query

  if (!email || !api_key) {
    res.status(400).json({
      message: 'Request params not found'
    })
  } else {
    try {
      const emailLabelList = await integrationsService.emailLabelList(email, api_key)
      res.status(200).json(emailLabelList);
    } catch (err) {
      res.status(err).json({ message: err?.message })
    }
  }
}

export const emailReplyReceiveEvent = async (req, res) => {
  const { email, api_key, campaign, lead_status } = req.query
  if (!email || !api_key || !campaign || !lead_status) {
    res.status(400).json({
      message: 'Request params not found'
    })
  } else {
    try {
      const emailReplyReceiveEvent = await integrationsService.newEvent(email, api_key, campaign, ["reply"], lead_status)
      res.status(200).json(emailReplyReceiveEvent)
    } catch (err) {
      res.status(err).json({ message: err?.message })
    }
  }
}

export const workSpaceList = async (req, res) => {
  const { email, api_key } = req.query

  if (!email || !api_key) {
    res.status(500).json({
      message: 'Request params not found'
    })
  } else {
    try {
      const workSpaceList = await integrationsService.workSpaceList(email, api_key)
      res.status(200).json(workSpaceList);
    } catch (err) {
      res.status(err).json({ message: err?.message })
    }
  }
}

export const zapierDataEnrichmentAction = async (req, res) => {
  try {
    const { email, search_email_address, api_key } = req.query
    const enrichedData = await integrationsService.zapierDataEnrichmentAction(email, search_email_address, api_key)
    res.status(200).json(enrichedData);
  } catch (err) {
    res.status(err).json({ message: err?.message })
  }
}

// HubSpot Integrations
export const authorizeUser = async (req, res) => {
  const { code } = req.body;

  // Check if required fields are missing
  if (!code) {
    res.status(400).json({
      message: 'Request data not found'
    });
  }

  try {
    let accessData = await hubspotService.authorizeUser(code);
    res.status(accessData.status).json(accessData);
  } catch (err) {
    res.status(err).json({ message: err?.message })
  }
}

export const contactSave = async (req, res) => {
  const { contact } = req.body;

  // Check if required fields are missing
  if (!contact) {
    res.status(400).json({
      message: 'Request data not found'
    });
  }

  try {
    // Getting Access Token
    let result = await hubspotService.getUserDetailsByHubspotUserId(req?.user.email, "email");

    if (result.status === 404) {
      res.status(404).json({ message: result.message, contact: null, error: result.error });
    }

    // Contact Save Request
    let CreateContact = await hubspotService.CreateContact(contact, result.data.access_token);
    if (CreateContact.status === 201) {
      res.status(201).json({ message: CreateContact.message, contact: CreateContact.data, error: '' });
    } else {
      res.status(CreateContact.status).json({ message: CreateContact.message, error: CreateContact.error });
    }
  } catch (err) {
    res.status(err).json({ message: err?.message })
  }
}

export const contactUpdate = async (req, res) => {
  const { id, contact } = req.body;

  // Check if required fields are missing
  if (!id || !contact) {
    res.status(400).json({
      message: 'Request data not found'
    });
  }

  try {

    // Getting Access Token
    let result = await hubspotService.getUserDetailsByHubspotUserId(req?.user.email, "email");
    if (result.status === 404) {
      res.status(404).json({ message: result.message, contact: null, error: result.error });
    }

    const updatedData = {
      properties: {
        firstname: contact.firstname,
        lastname: contact.lastname,
        jobtitle: contact.title,
        company: contact.company,
        email: contact.email,
        city: contact.city,
        state: contact.state,
        country: contact.country,
        hs_linkedin_url: contact.hs_linkedin_url,
        phone: contact.phone
      },
    };

    // Updating Contact By Id
    let updateContact = await hubspotService.updateContactById(id, updatedData, result.data.access_token);
    if (updateContact.status === 200) {
      res.status(200).json({ message: updateContact.message, contact: updateContact.data, error: '' });
    } else {
      res.status(updateContact.status).json({
        message: updateContact.message,
        error: updateContact.error,
      });
    }
  } catch (err) {
    res.status(err).json({ message: err?.message })
  }
}

export const contactDelete = async (req, res) => {
  const { id } = req.body;

  // Check if required fields are missing
  if (!id) {
    res.status(400).json({
      message: 'Request data not found'
    });
  }

  try {

    // Getting Access Token
    let result = await hubspotService.getUserDetailsByHubspotUserId(req?.user.email, "email");
    if (result.status === 404) {
      res.status(404).json({ message: result.message, contact: null, error: result.error });
    }

    // Deleting Contact By Id
    let deleteContact = await hubspotService.deleteContactById(id, result.data.access_token);
    if (deleteContact.status === 204) {
      res.status(204).json({ message: deleteContact.message, error: '' });
    } else {
      res.status(deleteContact.status).json({
        message: deleteContact.message,
        error: deleteContact.error,
      });
    }
  } catch (err) {
    res.status(err).json({ message: err?.message })
  }
}

export const getHubspotIntegrations = async (req, res) => {
  try {
    let result = await hubspotService.getUserDetailsByHubspotUserId(req?.user.email, "email");

    if (result.status === 200) {
      res.status(200).json({ message: result.message, data: result.data, error: result.error });
    } else {
      res.status(result.status).json({ message: result.message, data: [], error: result.error });
    }

  } catch (err) {
    res.status(err).json({ message: err?.message })
  }
}

export const createDealAtHubspot = async (req, res) => {
  try {
    const { id, amount, deal_pipeline, pipeline_stage, dealname } = req.body;
    const { emailList } = await getInboxEmailsById(id);

    if (emailList.length === 0) {
      res.status(404).json({ message: "email not found", error: CreateDeal.error });
    } else {
      let result = await hubspotService.getUserDetailsByHubspotUserId(req?.user.email, "email");

      if (result.status === 404) {
        res.status(404).json({ message: result.message, contact: null, error: result.error });
      }

      const dealData = {
        email: emailList[0],
        access_token: result.data.access_token,
        amount: amount,
        deal_pipeline: deal_pipeline,
        pipeline_stage: pipeline_stage,
        dealname: dealname
      }
      const userId = req?.user.email;

      // Contact Save Request
      const dealQueueResult = await dealCreationQueue.add('dealCreationJob', {
        dealData,
        userId,
      }, {
        attempts: 1,
        backoff: {
          type: 'exponential',
          delay: 3000, // Start with a 3-second delay
        },
        removeOnComplete: true,
        removeOnFail: {
          age: 24 * 3600, // Keep failed jobs for 24 hours
        },
      });

      res.status(200).json({ message: "Deal Created Successfully", error: '' });
    }
  } catch (error) {
    rollbar.error(error);
    res.status(error).json({ message: error.message });
  }
}

export const getPipelinesForDeal = async (req, res) => {
  try {
    // Getting Access Token
    let result = await hubspotService.getUserDetailsByHubspotUserId(req?.user.email, "email");

    if (result.status === 404) {
      res.status(404).json({ message: result.message, contact: null, error: result.error });
    }

    // get Pipeline List
    let pipelineList = await hubspotService.pipelineList(result.data.access_token);
    if (pipelineList.status === 200) {
      res.status(200).json({ message: pipelineList.message, data: pipelineList.data, error: '' });
    } else {
      res.status(pipelineList.status).json({ message: pipelineList.message, error: pipelineList.error });
    }
  } catch (error) {
    rollbar.error(error);
    res.status(error).json({ message: error?.message })
  }
}

export const getCampaignEmailLabelListByWorkspace = async (req, res) => {
  try {
    let result = await hubspotService.getCampaignEmailLabelListByWorkspace(req?.user?.currentWorkspace);

    if (result.status === 200) {
      res.status(200).json({ message: result.message, labels: result.data, error: null });
    } else {
      res.status(result.status).json({ message: result.message, labels: null, error: result.error });
    }
  } catch (error) {
    rollbar.error(error);
    res.status(error).json({ message: error?.message })
  }
}

export const saveHubspotSettings = async (req, res) => {
  try {
    let result = await hubspotService.saveHubspotSettings(req?.body, req?.user?._id);

    if (result.status === 200) {
      res.status(200).json({ message: result.message, labels: result.data, error: null });
    } else {
      res.status(result.status).json({ message: result.message, labels: null, error: result.error });
    }
  } catch (error) {
    rollbar.error(error);
    res.status(error).json({ message: error?.message })
  }
}

export const getHubspotSettings = async (req, res) => {
  try {
    let result = await hubspotService.getHubspotSettings(req?.user?._id);

    if (result.status === 200) {
      res.status(200).json({ message: result.message, data: result.data, error: null });
    } else {
      res.status(result.status).json({ message: result.message, data: null, error: result.error });
    }
  } catch (error) {
    rollbar.error(error);
    res.status(error).json({ message: error?.message })
  }
}

export const autoDealCreateAtHubspot = async (CampaignEmailId, deal_pipeline, pipeline_stage, userEmail, fields, label) => {
  try {
    const { emailList } = await getInboxEmailsById(CampaignEmailId);
    if (emailList.length === 0) {
      return { status: 404, message: "email not found", error: CreateDeal.error };
    } else {
      let result = await hubspotService.getUserDetailsByHubspotUserId(userEmail, "email");

      if (result.status === 404) {
        return { status: 404, message: result.message, error: result.error };
      }

      const dealData = {
        email: emailList[0],
        access_token: result.data.access_token,
        deal_pipeline: deal_pipeline,
        pipeline_stage: pipeline_stage,
        fields: fields,
        label: label,
        CampaignEmailId: CampaignEmailId,
      }
      const userId = userEmail;
      // Create Deal
      await dealCreationQueue.add('dealCreationJob', {
        dealData,
        userId,
      }, {
        attempts: 1,
        backoff: {
          type: 'exponential',
          delay: 3000, // Start with a 3-second delay
        },
        removeOnComplete: true,
        removeOnFail: {
          age: 24 * 3600, // Keep failed jobs for 24 hours
        },
      });

      return { status: 200, message: "Deal Created Successfully", error: null };
    }
  } catch (error) {
    rollbar.error(error);
    throw error;
  }
}

export const hubSpotWebHook = async (req, res) => {
  try {
    const { subscriptionType, propertyValue, propertyName, objectId } = req.body[0];

    if (subscriptionType === "contact.creation") {
      const result = await hubspotService.createLeadAtSuccessAI(objectId);
      if (result) {
        res.status(200).json({ message: "Data Updated Successfully", error: null });
      } else {
        res.status(result.status).json({ message: "Data Not Updated", error: result.error });
      }
    } else {
      const result = await hubspotService.updateDetailsByHubspotWebHook(subscriptionType, propertyValue, propertyName, objectId);
      if (result) {
        res.status(200).json({ message: "Data Updated Successfully", error: null });
      } else {
        res.status(result.status).json({ message: "Data Not Updated", error: result.error });
      }
    }

  } catch (error) {
    rollbar.error(error);
    throw error;
  }
}