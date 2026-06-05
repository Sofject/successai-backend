import * as campaignService from '../campaign.service.js';
import HttpErrors from 'http-errors';

export default async function isUserCampaign(req, res, next) {
  const campaign = await campaignService.getCampaign({
    _id: req.params.id,
  });
  if (!campaign) {
    throw new HttpErrors.NotFound('Campaign not found');
  }
  
  if (!req.user.currentWorkspace) {
    throw new HttpErrors.Forbidden('User workspace not found');
  }

  if (campaign.workspaceId.toString() !== req.user.currentWorkspace.toString()) {
    throw new HttpErrors.Forbidden('You do not have access to this campaign');
  }
  
  next();
}
