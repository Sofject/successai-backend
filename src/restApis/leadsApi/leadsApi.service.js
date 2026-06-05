import LeadsCampaign from "../../leads/models/leads-campaign.model.js";
import _ from 'lodash';
import WorkSpace from "../../workSpaces/models/workSpace.model.js";
import { query } from "express";
import WorkspacePlan from "../../billing/models/workspace-plan.model.js";
import Campaign from "../../campaigns/models/campaign.model.js";

export async function updateLeads(campaignId, workspaceId, leadsArray) {
  try {

    const workspace = await WorkSpace.findById(workspaceId);
    if (!workspace) {
      return { status: 'fail', message: 'Not found' };
    }

    const campaign = await Campaign.findById(campaignId);

     if (!campaign) {
      return { status: 'fail', message: 'Campaign not found' };
    }

    const alreadyInCampaign = await LeadsCampaign.findOne({ campaign: campaignId });

    const workspaceRemainingInPlan = await WorkspacePlan.findOne({ workspace: workspace._id });
    const remainingInPlan = workspaceRemainingInPlan.planUsage;
    if (!remainingInPlan) {
      return { status: 'fail', message: 'Plan usage not found' };
    }
    const leadsCredits = remainingInPlan.leadsCredits;

    let invalidEmailCount = 0;
    let duplicateEmailCount = 0;
    const emailSet = new Set();

    const leads = await Promise.all(leadsArray.map(async (leadsData) => {
      const { email, firstName, lastName, companyName, location, iceBreaker, website, city, state, country, industry, title, phone, linked_in_url, customVariables } = leadsData;

      if (!email.includes('@')) {
        invalidEmailCount++;
        return null;
      }

      if (emailSet.has(email)) {
        duplicateEmailCount++;
        return null;
      }

      emailSet.add(email);

      const lead = await LeadsCampaign.create({
        email,
        firstName: firstName,
        lastName: lastName,
        companyName: companyName,
        location: location,
        city: city,
        state: state,
        country: country,
        industry: industry,
        title: title,
        phone: phone,
        linkedInUrl: linked_in_url,
        iceBreaker: iceBreaker,
        website,
        campaign: campaignId,
        workspaceId: workspace?._id,
        createdBy: workspace?.createdBy,
        variables: Object.entries(customVariables || {}).map(([key, value]) => ({
          variableTitle: key,
          variableValue: value,
        })),
      });

      return lead;
    }));

    const validLeads = leads.filter(lead => lead !== null);

    const result = {
      status: 'success',
      data: {
        totalSent: leadsArray.length,
        contactsUploaded: validLeads.length,
        alreadyInCampaign: alreadyInCampaign ? 1 : 0,
        invalidEmailCount: invalidEmailCount,
        duplicateEmailCount: duplicateEmailCount,
        remainingInPlan: leadsCredits
      }
    };

    return result;
  } catch (error) {
    console.error('Error creating leads:', error);
    throw error;
  }
}


export async function deleteLead(campaignId, leadsList) {
  try {
    const deleteLeads = await LeadsCampaign.deleteMany({
      email: { $in: leadsList },
      ...(campaignId && { campaign: campaignId })
    });

    if (deleteLeads.deletedCount === 0) {
      return { status: 'fail', message: 'No contacts found to delete' };
    } else {
      return { status: 'success', message: `${deleteLeads.deletedCount} contact(s) deleted successfully` };
    }
  } catch (error) {
    console.error('Error in deleteContact:', error);
    return { status: 'error', message: 'An error occurred while deleting contacts' };
  }
}

export async function getLead(leadEmail, campaignId) {
  try {
    let lead;

    if (!campaignId) {
      lead = await LeadsCampaign.find({ email: leadEmail });
    } else {
      const query = { email: leadEmail, campaign: campaignId };
      lead = await LeadsCampaign.findOne(query);
    }

    if (!lead || (Array.isArray(lead) && lead.length === 0)) {
      return { status: 'fail', message: 'Lead not found' };
    } else {
      return { status: 'success', lead };
    }

  } catch (error) {
    console.error('Error in getting Lead:', error);
    return { status: 'error', message: 'An error occurred while fetching leads' };
  }
}

export async function updateLeadStatus(campaignId, email, newStatus) {
  try {
    const query = campaignId
      ? { campaign: campaignId, email: email }
      : { email: email };

    const update = { status: newStatus, updatedAt: new Date() };

    const leadStatus = await LeadsCampaign.findOneAndUpdate(query, update, { new: true });

    if (!leadStatus) {
      return { status: 'fail', message: 'contact not found' };
    } else {
      return { status: 'success', message: 'success', leadStatus };
    }

  } catch (error) {
    console.error('Error updating contact status:', error);
    return { status: 'error', message: 'An error occurred while updating contact status' };
  }

}

export async function updateLeadVariable(campaign, email, fields) {
  try {
    const updatedLead = await LeadsCampaign.findOneAndUpdate(
      {
        campaign: campaign,
        email: email,
      },
      {
        $set: fields
      },
      { new: true }
    );

    if (!updatedLead) {
      return { status: 'fail', message: 'Contact not found' };
    } else {
      return {
        status: 'success',
        message: 'Contact updated successfully',
        data: updatedLead,
      };
    }
  } catch (error) {
    console.error('Error updating Contact:', error);
    return {
      status: 'error',
      message: 'An error occurred while updating the Contact',
    };
  }
}

export async function setLeadVariable(campaign, email, variables) {
  try {
    const lead = await LeadsCampaign.findOne({ campaign: campaign, email: email });

    if (!lead) {
      return { status: 'fail', message: 'Contact not found' };
    }

    const restrictedVariables = ['email', 'firstName', 'lastName', 'companyName', 'title', 'website', 'location', 'phone', 'iceBreaker'];
    const existingRestrictedVariables = [];

    for (const [variableTitle, variableValue] of Object.entries(variables)) {
      const variableExists = lead.variables.some(variable => variable.variableTitle === variableTitle);

      if (variableExists) {
        if (restrictedVariables.includes(variableTitle)) {
          existingRestrictedVariables.push(variableTitle);
        } else {
          lead.variables.forEach(variable => {
            if (variable.variableTitle === variableTitle) {
              variable.variableValue = variableValue;
            }
          });
        }
      } else {
        lead.variables.push({
          variableTitle: variableTitle,
          variableValue: variableValue,
          type: null,
          textType: null,
          textValue: null
        });
      }
    }

    if (existingRestrictedVariables.length > 0) {
      return {
        status: 'fail',
        message: `The following variables already exist and cannot be updated: ${existingRestrictedVariables.join(', ')}`,
      };
    }

    await lead.save();

    return {
      status: 'success',
      message: 'Lead updated successfully',
      data: lead
    };
  } catch (error) {
    console.error('Error updating contact:', error);
    return { status: 'error', message: 'An error occurred while updating the contact' };
  }
}

export async function deleteLeadVariable(campaignId, email, variableTitle) {

  if (Array.isArray(variableTitle)) {
    variableTitle = variableTitle[0];
  }

  try {
    const query = campaignId
      ? { campaign: campaignId, email: email }
      : { email: email };

    let update;

    if (['lastName', 'companyName', 'title', 'website', 'location', 'phone', 'iceBreaker'].includes(variableTitle)) {
      update = {
        $set: { [variableTitle]: "" },
        updatedAt: new Date()
      };
    } else {
      update = {
        $pull: { variables: { variableTitle: variableTitle } },
        updatedAt: new Date()
      };
    }

    const leadStatus = await LeadsCampaign.findOneAndUpdate(query, update, { new: true });

    if (!leadStatus) {
      return { status: 'fail', message: 'Contact or variable not found' };
    } else {
      return { status: 'success', message: 'Variable removed successfully',leadStatus };
    }
  } catch (error) {
    console.error('Error deleting Contact variable:', error);
    return { status: 'error', message: 'An error occurred while deleting the variable' };
  }
}


