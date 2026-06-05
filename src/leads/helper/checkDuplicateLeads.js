import LeadsCampaign from "../models/leads-campaign.model.js";

export async function checkAlreadyExist(
  campaign,
  workspaceId,
  leads,
  checkDuplicateInAll = false
) {
  const leadArray = [];
  for (const lead of leads) {
    if (checkDuplicateInAll) {
      const findAllLead = await LeadsCampaign.findOne({
        workspaceId,
        leadId: lead,
      });

      if (!findAllLead) {
        leadArray.push(lead);
      }
    } else {
      const findLead = await LeadsCampaign.findOne({
        campaign,
        workspaceId,
        leadId: lead,
      });

      if (!findLead) {
        leadArray.push(lead);
      }
    }
  }

  return leadArray;
}