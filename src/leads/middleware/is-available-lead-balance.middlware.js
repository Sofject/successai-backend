import * as billingService from '../../billing/billing.service.js';
import HttpErrors from 'http-errors';

export async function checkAvailableLeadCredit(req, res, next) {
  const { leads} = req.body;
  const { leadsCredits } = await billingService.findUserPlanUsage(req?.workspace);
    if (leadsCredits < leads.length) {
      throw new HttpErrors.BadRequest('Insufficient lead credits'); 
  } 
  next();
}

export async function checkAvailableCompanyCredit(req, res, next) {
  const { companies  } = req.body;
  const { leadsCredits } = await billingService.findUserPlanUsage(req?.workspace);
    if (leadsCredits < companies.length) {
      throw new HttpErrors.BadRequest('Insufficient lead credits');
    }
  next();
}
