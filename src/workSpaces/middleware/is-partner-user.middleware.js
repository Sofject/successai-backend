import HttpErrors from 'http-errors';
import * as userService from '../../user/user.service.js';

export default async function isPartnerUser(req, res, next) {
  const user = await userService.findById(req.user._id);

  if (user.isPartner || user.partnerAccountId) {
    if (!req?.body?.timezoneOnly) {
      throw new HttpErrors.Unauthorized('This operation is not permitted for this user!');
    }
  } 
  next();
}
