import express from "express";
import * as partnerDetailsController from './controller.js';
import auth, {
  expireDomainAuth,
  whiteLabelBrandingManagementAccess,
  accessTheme
} from '../../../common/middleware/auth.middleware.js';
import { validatePartnerDetails, validateRemoveConfig } from './validator.js';

const router = express.Router();

router.delete(
  '/theme/:id',
  auth,
  whiteLabelBrandingManagementAccess,
  partnerDetailsController.deleteDetails
);
router.get(
  '/theme',
  auth,
  accessTheme,
  partnerDetailsController.getPartnerDetailsByUserId
);

// theme
router.post(
  '/theme',
  auth,
  whiteLabelBrandingManagementAccess,
  validatePartnerDetails,
  partnerDetailsController.createTheme
);

router.put(
  '/theme/:id',
  auth,
  whiteLabelBrandingManagementAccess,
  validatePartnerDetails,
  partnerDetailsController.updateTheme
);

// custom-domain
router.get('/custom-domain', 
  partnerDetailsController.getPartnerByDomain
);

router.post(
  '/custom-domain',
  auth,
  whiteLabelBrandingManagementAccess,
  validatePartnerDetails,
  partnerDetailsController.createCustomDomain
);

router.put(
  '/custom-domain/:id',
  auth,
  whiteLabelBrandingManagementAccess,
  validatePartnerDetails,
  partnerDetailsController.updateDomainDetails
);

router.get(
  '/expired-domains',
  expireDomainAuth,
  partnerDetailsController.getExpiredDomainList
);

// seo
router.post(
  '/seo',
  auth,
  whiteLabelBrandingManagementAccess,
  validatePartnerDetails,
  partnerDetailsController.createSEOContent
);

// seo
router.post(
  '/email-template',
  auth,
  whiteLabelBrandingManagementAccess,
  validatePartnerDetails,
  partnerDetailsController.createEmailTemplate
);

router.put(
  '/seo/:id',
  auth,
  whiteLabelBrandingManagementAccess,
  validatePartnerDetails,
  partnerDetailsController.updateSEODetails
);

// configs
router.post(
  '/configs',
  auth,
  whiteLabelBrandingManagementAccess,
  validatePartnerDetails,
  partnerDetailsController.createConfigs
);

router.put(
  '/configs/:id',
  auth,
  whiteLabelBrandingManagementAccess,
  validatePartnerDetails,
  partnerDetailsController.updateConfigs
);

router.delete('/configs/remove', auth, validateRemoveConfig, partnerDetailsController.removeConfig);

router.put(
  '/dfy-key',
  auth,
  partnerDetailsController.updateDFYKeys
);

export default router;
