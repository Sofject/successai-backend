import axios from 'axios';
import hubspot from '../../common/config.js';
import Integrations from "../models/Integration.model.js";
import EmailHubspotData from "../models/emailHubspotData.model.js";
import {getLables} from "../../campaigns/campaign.service.js";
import Person from '../../leads/models/apollo-keys-cache.model.js';
import { fetchLeadDataByEmailIdFromCenteralDataBase } from '../zapier/service.js';
import HubspotSettings from '../models/hubspotSetting.model.js';
import CampaignEmailLabel from '../../campaigns/models/campaign-email-label.model.js';
import CampaignEmail from '../../campaigns/models/campaign-email.model.js';
import mongoose from 'mongoose';
import LeadsCampaign from '../../leads/models/leads-campaign.model.js';

export const authorizeUser = async(code) => {
  try { 
    const formData = {
      grant_type: 'authorization_code',
      client_id: hubspot.client_id,
      client_secret: hubspot.client_secret,
      redirect_uri: hubspot.redirect_uri,
      code: code
    };
  
    const payload = new URLSearchParams(formData).toString();
    const result = await axios.post(
      'https://api.hubapi.com/oauth/v1/token',
      payload,
      {
        headers: {
          'Content-Type': 'application/x-www-form-urlencoded;charset=utf-8',
        },
      },
    );

    if(result.status === 200){

      const userData = await getUserDetailsByHubspotAccessToken(result.data.access_token);

      if(userData.user){
        let expire_date = new Date();
        expire_date.setTime(expire_date.getTime() + 1800 * 1000);

        const integrations = await Integrations.findOneAndUpdate(
          { userEmail: userData.user, type: 'hubspot' },
          {
            $set: {
              userEmail: userData.user,
              expires_at: expire_date,
              access_token: result.data.access_token,
              refresh_token: result.data.refresh_token,
              type: 'hubspot',
              hubspotUserId: userData.user_id
            }
          },
          { upsert: true, new: true }
        ).lean();
        
        return {
          'status': 200,
          'message': "Integration Setup Success.",
          "hubspot_data": result.data,
          "integration_data": integrations,
          "userData": userData
        };
      }
      return {'status':404,'message':"No Users Found With This Email.","hubspot_data":null,"integration_data":null,"userData":null};
    }
  } catch (error) {
    if (error.response) {
      return {
        status: error.response.status,
        message: error.response.data.message || 'HubSpot OAuth failed',
        hubspotError: error.response.data,
      };
    } else {
      return {
        status: 500,
        message: 'Internal server error',
        error: error.message,
      };
    }
  }
}

const getUserDetailsByHubspotAccessToken = async (accessToken) => {
  try { 
    const result = await axios.get(
      `https://api.hubapi.com/oauth/v1/access-tokens/${accessToken}`,
    );

    if(result.status === 200){
      return result.data;
    } else {
      return "No Users Found";
    }
  } catch (error) {
    throw error;
  }
}

export const refreshAccessToken = async (refresh_token) => {
  try {
    const formData = {
      grant_type: 'refresh_token',
      client_id: hubspot.client_id,
      client_secret: hubspot.client_secret,
      redirect_uri: hubspot.redirect_uri,
      refresh_token,
    };
    const payload = new URLSearchParams(formData).toString();
    const result = await axios.post(
      'https://api.hubapi.com/oauth/v1/token',
      payload,
      {
        headers: {
          'Content-Type': 'application/x-www-form-urlencoded;charset=utf-8',
        },
      },
    );
    return result.data;
  } catch (error) {
    throw error;
  }
};

// Create a new contact at hubspot side
export const CreateContact = async (contactData, access_token) => {
  try {
        const response = await axios.post(
          'https://api.hubapi.com/crm/v3/objects/contacts',
          contactData,
          {
            headers: {
              'Content-Type': 'application/json',
              Authorization: `Bearer ${access_token}`, 
            },
          },
        );

        if (response.status === 201) {
          const data = response.data;
          const createdContactId = data.id; 
          return {
            message: 'Contact created successfully',
            contactId: createdContactId,
            data: response.data,
            status: 201,
          }
        } else if (response.status === 409) {
          return {
            status: 409,
            message: 'Contact already exists',
            error: response.data.message,
          }
        } else {
          return {
            status: response.status,
            message: 'API request failed', 
            error: response.data.message
          }
        }
  } catch (error) {
    throw error;
  }
};

export const getContactByEmail = async (email, access_token) => {
  try {
    const response = await axios.post(
      `https://api.hubapi.com/crm/v3/objects/contacts/search`,
      {
        filterGroups: [
          {
            filters: [
              {
                propertyName: "email",
                operator: "EQ",
                value: email,
              },
            ],
          },
        ],
        properties: [
          "id",
          "name",
          "firstname",
          "lastname",
          "email"
        ],
        limit: 1,
      },
      {
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${access_token}`,
        },
      }
    );

    if (response.status === 200 && response.data.results.length > 0) {
      return {
        message: 'Contact fetched successfully',
        data: response.data.results[0],
        status: 200,
      };
    } else {
      return {
        message: 'Contact Not Found',
        data: null,
        status: 404,
      };
    }
  } catch (error) {
    throw error;
  }
};

// Update a contact by ID at hubspot side
export const updateContactById = async (id, updatedData, access_token) => {
  try {

    const response = await axios.patch(
      `https://api.hubapi.com/crm/v3/objects/contacts/${id}`,
      updatedData,
      {
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${access_token}`, 
        },
      },
    );

    if (response.status === 200) {
      const data = response.data;
      const createdContactId = data.id; 
      return {
        message: 'Contact updated successfully',
        contactId: createdContactId,
        data: response.data,
        status: 200,
      }
    } else {
      
      return {
        status: response.status,
        message: 'API request failed', 
        error: response.data.message
      }
    }

  } catch (error) {
    throw error;
  }
};

// Delete a contact by ID at hubspot side
export const deleteContactById = async (id,access_token) => {
  try {
    const deleteData = {
      "objectId": id
    }

    const response = await axios.post(
      `https://api.hubapi.com/crm/v3/objects/contacts/gdpr-delete`,
      deleteData,
      {
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${access_token}`, 
        },
      }
    );

    if (response.status === 204) { 
      return {
        message: 'Contact deleted successfully',
        status: 204,
      }
    } else if (response.status === 404) {
      return {
        message: 'Contact Not Found',
        status: 404,
      }
    }

  } catch (error) {
    throw error;
  }  
};

// Getting User Details & Generating access token
export const getUserDetailsByHubspotUserId = async (emailOrId, type = "id") => {
  try {
    const query = type === "email"
      ? { userEmail: emailOrId, type: 'hubspot' }
      : { hubspotUserId: emailOrId, type: 'hubspot' };

    let integrations = await Integrations.findOne(query)
      .select('access_token refresh_token expires_at userEmail hubspotUserId')
      .lean();

    if (!integrations) {
      return {
        message: 'No Integration Found For This User',
        data: null,
        status: 404,
      };
    }

    const currentDateUTC = Date.now();
    const expiresAtUTC = new Date(integrations.expires_at).getTime();

    if (currentDateUTC > expiresAtUTC) {
      const newAccessToken = await refreshAccessToken(integrations.refresh_token);

      const newExpiryDate = new Date(currentDateUTC + 1800 * 1000);
      await Integrations.findOneAndUpdate(
        query,
        {
          $set: {
            expires_at: newExpiryDate,
            access_token: newAccessToken.access_token
          }
        }
      );

      // Update the lean object for response
      integrations.access_token = newAccessToken.access_token;
      integrations.expires_at = newExpiryDate;
    }

    return {
      message: 'Integration Fetch Successfully',
      data: integrations,
      status: 200,
    };

  } catch (error) {
    throw error;
  }
};

const getUserDetailsByEmailId = async (email) => {
  const leadsData = await Person.aggregate([
    {
      $match: { email: email }
    },
    {
      $project: {
        id: '$_id',
        _id: 0,
        full_name: '$name',
        title: 1,
        city: 1,
        state: 1,
        country: 1,
        email: 1,
        phone_number: { $arrayElemAt: ['$phone_numbers.sanitized_number', 0] },
        industry: '$organization.industry',
        company_name: '$organization.name',
        linkedin_url: 1,
        website_domain: '$organization.website_url'
      }
    }
  ]);

  if (leadsData.length === 0) {
    const missingLeads = await fetchLeadDataByEmailIdFromCenteralDataBase(email);
        
    if(missingLeads){
      leadsData.push({
        id: missingLeads.id,
        full_name: `${missingLeads.first_name} ${missingLeads.last_name}`,
        title: missingLeads.title,
        city: missingLeads.city,
        state: missingLeads.state,
        country: missingLeads.country,
        email: missingLeads.email,
        phone_number: missingLeads.phone_numbers && missingLeads.phone_numbers[0]?.sanitized_number || '',
        industry: missingLeads.organization?.industry || '',
        company_name: missingLeads.organization?.name || '',
        linkedin_url: missingLeads.linkedin_url || '',
        website_domain: missingLeads.organization?.website_url || ''
      });
    }
  }
  return leadsData[0];
}

export const getHubspotIdByEmailModelId = async (personEmail, emailModelId) => {
  try {
    const data = await EmailHubspotData.find({
      userEmail: personEmail,
      emailModelId: new mongoose.Types.ObjectId(emailModelId)
    })
      .select('hubSpotEmailId emailModelId userEmail')
      .lean();

    if (data && data.length > 0) {
      return {
        message: 'Email fetch successfully',
        data: data,
        status: 200,
      };
    } else {
      return {
        status: 404,
        message: 'Data Not Found',
        error: 'No matching records found'
      };
    }

  } catch (error) {
    throw error;
  }
}

export const deleteHubspotIdAtDatasModal = async (hubSpotEmailId) => {
  await EmailHubspotData.findOneAndDelete({_id: hubSpotEmailId});
}

// Helper function to check if deal already exists for a contact
const checkExistingDeal = async (contactId, access_token, pipeline) => {
  try {
    // Get all deals associated with the contact
    const response = await axios.get(
      `https://api.hubapi.com/crm/v3/objects/contacts/${contactId}/associations/deals`,
      {
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${access_token}`,
        },
      }
    );

    if (response.data?.results?.length > 0) {
      // Get deal details to check pipeline and stage
      const dealIds = response.data.results.map(deal => deal.id);
      
      for (const dealId of dealIds) {
        const dealResponse = await axios.get(
          `https://api.hubapi.com/crm/v3/objects/deals/${dealId}`,
          {
            headers: {
              'Content-Type': 'application/json',
              Authorization: `Bearer ${access_token}`,
            },
            params: {
              properties: 'pipeline,dealstage,dealname'
            }
          }
        );

        const existingDeal = dealResponse.data;
        
        // Check if deal exists in the same pipeline (you can customize this condition)
        if (response.data?.results?.length > 0) {
          return {
            exists: true,
            deal: existingDeal
          };
        }
      }
    }

    return { exists: false, deal: null };
  } catch (error) {
    // If no associations found or error, return false
    if (error.response?.status === 404) {
      return { exists: false, deal: null };
    }
    throw error;
  }
};

export const createDeal = async (dealDetails) => {
  try {
    const { email, access_token, amount, deal_pipeline, pipeline_stage, fields, label, CampaignEmailId } = dealDetails;
    let toId, dealname, leadStatus;

    const labelDetails = await CampaignEmailLabel.findById(label)
      .select('name')
      .lean();

    switch (labelDetails?.name) {
      case "Interested":
        leadStatus = 'OPEN';
        break;
      case "LEAD":
        leadStatus = 'NEW';
        break;
      case "Meeting booked":
        leadStatus = 'IN_PROGRESS';
        break;
      case "Meeting completed":
        leadStatus = "CONNECTED";
        break;
      case "Closed":
        leadStatus = "OPEN_DEAL";
        break;
      case "Out of office":
        leadStatus = "BAD_TIMING";
        break;
      case "Wrong person":
      case "Not interested":
        leadStatus = "UNQUALIFIED";
        break;
      default:
        leadStatus = "OPEN";
        break;
    }

    const contact = await getContactByEmail(email?.leads?.email, access_token);

    if (contact?.data?.id) {
      toId = contact.data.id;
      dealname = contact.data.properties.firstname
        ? `${contact.data.properties.firstname} ${contact.data.properties.lastname}`
        : contact.data.properties.email;
    } else {
      const UserDetails = await getUserDetailsByEmailId(email?.leads?.email);

      let userData = {
        properties: {
          firstname: email?.leads?.firstName,
          lastname: email?.leads?.lastName,
          email: email?.leads?.email,
          hs_lead_status: leadStatus
        }
      };

      if (UserDetails) {
        fields.forEach((field) => {
          if (!field?.defaultField && UserDetails[field?.sourceField]) {
            userData.properties[field?.targetField] = UserDetails[field?.sourceField];
          }
        });
      }

      dealname = userData.properties.firstname
        ? `${userData.properties.firstname} ${userData.properties.lastname}`
        : userData.properties.email;

      const newContact = await CreateContact(userData, access_token);
      toId = newContact.data.id;

      await CampaignEmail.findByIdAndUpdate(CampaignEmailId, { hubspotObjectId: toId });
    }

    // Check for existing deal before creating a new one
    const existingDealCheck = await checkExistingDeal(toId, access_token, deal_pipeline, pipeline_stage, dealname);

    if (existingDealCheck.exists) {
      return {
        message: 'Deal already exists for this contact',
        emailId: "",
        data: existingDealCheck.deal,
        status: 200,
        isDuplicate: true
      };
    }

    // Create new deal if no duplicate found
    const dealData = {
      associations: [
        {
          types: [
            {
              associationCategory: "HUBSPOT_DEFINED",
              associationTypeId: 3
            }
          ],
          to: {
            id: toId
          }
        }
      ],
      properties: {
        amount: amount,
        dealname: dealname,
        pipeline: deal_pipeline,
        dealstage: pipeline_stage,
      }
    };

    const response = await axios.post(
      'https://api.hubapi.com/crm/v3/objects/deals',
      dealData,
      {
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${access_token}`,
        },
      }
    );

    return {
      message: 'Deal created successfully',
      emailId: "",
      data: response,
      status: 201,
      isDuplicate: false
    };
  } catch (error) {
    throw error;
  }
};

// Create a new Deal at hubspot side
export const pipelineList = async (access_token) => {
  try {
    const response = await axios.get(
      'https://api.hubapi.com/crm/v3/pipelines/DEAL',
      {
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${access_token}`,
        },
      }
    );

    if (response.status === 200) {
      return {
        message: 'Pipeline Fetch successfully',
        data: response.data,
        status: 200,
      }
    } else {
      return {
        status: response.status,
        message: 'API request failed',
        error: response.data.message
      }
    }
  } catch (error) {
    throw error;
  }
};

// returns all the labels of the email campaign
export const getCampaignEmailLabelListByWorkspace = async (workspaceId) => {
  try {
    let labels = await getLables(workspaceId);
    if (labels) {
      return {
        message: 'Labels Fetch successfully',
        data: labels,
        status: 200,
      }
    } else {
      return {
        status: '404',
        message: 'Labels Not Found',
        error: 'Labels Not Found'
      }
    }
  } catch (error) {
    throw error;
  }
}

// Save Settings for the Hubspot Integration
export const saveHubspotSettings = async (data, userId) => {
  try {
    const result = await HubspotSettings.findOneAndUpdate(
      { userId: userId },
      { $set: data },
      { upsert: true, new: true, setDefaultsOnInsert: true }
    );

    if (result) {
      return {
        message: 'HubSpotSetting Saved successfully',
        data: result,
        status: 200,
      }
    }
  } catch (error) {
    throw error;
  }
}

export const getHubspotSettings = async (userId) => {
  try {
    const result = await HubspotSettings.findOne({ userId: userId })
      .select('dealTriggerPoint dealStageWithPipeline activityStatus mappings userId')
      .lean();

    return {
      message: 'HubSpotSetting Fetch successfully',
      data: result,
      status: 200,
    }
  } catch (error) {
    throw error;
  }
}

export const updateDetailsByHubspotWebHook = async (subscriptionType, propertyValue, propertyName, objectId) => {
  try {
    if (subscriptionType === "contact.propertyChange") {
      if (propertyName === "hs_lead_status") {
        let labelName;

        switch (propertyValue) {
          case "OPEN":
            labelName = 'Interested';
            break;
          case "NEW":
            labelName = 'LEAD';
            break;
          case "IN_PROGRESS":
            labelName = 'Meeting booked';
            break;
          case "CONNECTED":
            labelName = "Meeting completed";
            break;
          case "OPEN_DEAL":
            labelName = "Closed";
            break;
          case "BAD_TIMING":
            labelName = "Out of office";
            break;
          case "UNQUALIFIED":
            labelName = "Wrong person";
            break;
          default:
            labelName = "Interested";
            break;
        }

        const labelDetails = await CampaignEmailLabel.findOne({ name: labelName })
          .select('_id')
          .lean();

        const query = { hubspotObjectId: objectId };
        const update = { $set: { label: labelDetails?._id } };
        const result = await CampaignEmail.findOneAndUpdate(query, update);

        if (result) {
          return {
            message: 'Label Updated successfully',
            status: 200,
          };
        } else {
          return {
            message: 'No matching record found, no update performed',
            status: 204,
          };
        }
      }
      else {
        const campaignEmailData = await CampaignEmail.findOne({ hubspotObjectId: objectId })
          .select('lead_id')
          .lean();

        if (campaignEmailData && campaignEmailData.lead_id) {
          const data = {};

          const propertyMap = {
            "firstname": "firstName",
            "lastname": "lastName",
            "jobtitle": "title",
            "city": "city",
            "state": "state",
            "country": "country",
            "industry": "industry",
            "phone": "phone",
            "company": "companyName",
            "hs_linkedin_url": "linkedInUrl",
            "website": "website"
          };

          if (propertyMap[propertyName]) {
            data[propertyMap[propertyName]] = propertyValue;
          }

          if (Object.keys(data).length > 0) {
            const LeadsCampaignResult = await LeadsCampaign.findByIdAndUpdate(
              campaignEmailData.lead_id,
              data
            );

            if (LeadsCampaignResult) {
              return {
                message: 'Lead Details Updated successfully',
                status: 200,
              };
            }
          }
        }

        return {
          message: 'No matching record found, no update performed',
          status: 204,
        };
      }
    }
  } catch (error) {
    throw error;
  }
}

export const updateContactLabelAtHubspotSide = async (userEmail, hubspotObjectId, label) => {
  try {
    // Getting Access Token
    let userData = await getUserDetailsByHubspotUserId(userEmail, "email");
    if (userData.status === 404) {
      throw new Error("User Hubspot Integration not found");
    }

    const labelDetails = await CampaignEmailLabel.findById(label)
      .select('name')
      .lean();

    let leadStatus;

    switch (labelDetails?.name) {
      case "Interested":
        leadStatus = 'OPEN';
        break;
      case "LEAD":
        leadStatus = 'NEW';
        break;
      case "Meeting booked":
        leadStatus = 'IN_PROGRESS';
        break;
      case "Meeting completed":
        leadStatus = "CONNECTED";
        break;
      case "Closed":
        leadStatus = "OPEN_DEAL";
        break;
      case "Out of office":
        leadStatus = "BAD_TIMING";
        break;
      case "Wrong person":
      case "Not interested":
        leadStatus = "UNQUALIFIED";
        break;
      default:
        leadStatus = "OPEN";
        break;
    }

    const updatedData = {
      properties: {
        hs_lead_status: leadStatus
      }
    };

    const result = await updateContactById(hubspotObjectId, updatedData, userData.data.access_token);
    if (result.status) {
      return true;
    } else {
      throw new Error("Error in updating contact label at hubspot side");
    }

  } catch (error) {
    throw error;
  }
}

export const createLeadAtSuccessAI = async (objectId) => {
  try {
    const lead = await getContactById(objectId, process.env.HUBSPOT_ACCESS_TOKEN);
  } catch (error) {
    throw error;
  }
}

export const getContactById = async (objectId, access_token) => {
  try {
    const response = await axios.get(
      `https://api.hubapi.com/crm/v3/objects/contacts/${objectId}`,
      {
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${access_token}`,
        },
        params: {
          properties: 'id,firstname,lastname,email'
        }
      }
    );

    if (response.status === 200 && response.data) {
      return {
        message: 'Contact fetched successfully',
        data: response.data,
        status: 200,
      };
    } else {
      return {
        message: 'Contact Not Found',
        data: null,
        status: 404,
      };
    }
  } catch (error) {
    if (error.response?.status === 404) {
      return {
        message: 'Contact Not Found',
        data: null,
        status: 404,
      };
    }
    throw error;
  }
};