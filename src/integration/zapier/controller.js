import * as zapierIntegrationsService from './service.js'

export async function getUserIntegrations (req, res) {
  try {
    const { email: userEmail } = req.params
    const integration = await zapierIntegrationsService.getUserIntegrations(userEmail)
    res.send(integration)
  } catch (error) {
    res.status(error).json({ message: error?.message })
  }
}

export const storeZapierKey = async (req, res) => {
  const { email, checked } = req.body

  try {
    const integrations = await zapierIntegrationsService.storeZapierKey(email, checked)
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
      const integrations = await zapierIntegrationsService.verifyLoginWithZaiper(email, api_key)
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
      const leads = await zapierIntegrationsService.zapierLeads(email, api_key, campaign, page)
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
      const events = await zapierIntegrationsService.newEvent(email, api_key, campaign, event_type)
      res.status(200).json(events)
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
      const emailReplyReceiveEvent = await zapierIntegrationsService.newEvent(email, api_key, campaign, ["reply"], lead_status)
      res.status(200).json(emailReplyReceiveEvent)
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
      const campaignList = await zapierIntegrationsService.campaignList(email, api_key)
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
      const emailLabelList = await zapierIntegrationsService.emailLabelList(email, api_key)
      res.status(200).json(emailLabelList);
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
      const workSpaceList = await zapierIntegrationsService.workSpaceList(email, api_key)
      res.status(200).json(workSpaceList);
    } catch (err) {
      res.status(err).json({ message: err?.message })
    }
  }
}

export const zapierDataEnrichmentAction = async (req, res) => {
  try {
    const { email,search_email_address, api_key } = req.query
    const enrichedData = await zapierIntegrationsService.zapierDataEnrichmentAction(email,search_email_address, api_key)
    res.status(200).json(enrichedData);
  } catch (err) {
    res.status(err).json({ message: err?.message })
  }
}