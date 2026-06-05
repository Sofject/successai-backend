import HttpErrors from 'http-errors';
import PartnerDetails from '../../whitelabel/partners/details/model.js';


export default async function checkAiSuperSearchAccess(req, res, next) {
  const user = req.user
  let partnerId;
  try {
    if (!user.isWhiteLabelUser) {
      return next();
    }

    if (user.isPartner) {
      partnerId = user._id;
    } else if (user.partnerAccountId) {
      partnerId = user.partnerAccountId;
    } else if (user.isTeamMember && user.teamMemberDetails?.partnerId) {
      partnerId = user.teamMemberDetails.partnerId;
    }

    if (!partnerId) {
      throw new HttpErrors.Forbidden(
        'AI Super Search is not available for your account.'
      );
    } 
    const partnerDetails = await PartnerDetails.findOne({ createdBy: partnerId }).lean();

    if (!partnerDetails) {
      throw new HttpErrors.Forbidden(
        'AI Super Search is not available for your account.'
      );
    }

    const isEnabled = partnerDetails.configs?.aiSuperSearchEnabled ?? false;

    if (!isEnabled) {
      throw new HttpErrors.Forbidden(
        'AI Super Search is not enabled for your account. Please contact your administrator.'
      );
    }

    next();
  } catch (error) {
    if (error instanceof HttpErrors.HttpError) {
      throw error;
    }
    throw new HttpErrors.InternalServerError('Failed to verify AI Super Search access');
  }
}
