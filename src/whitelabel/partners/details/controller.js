import * as partnerDetailsService from './service.js';
import rollbar from '../../../common/utils/rollbar.js';
import { s3ImageURL } from '../../../common/config.js';

export async function deleteDetails(req, res) {
  try {
    const theme = await partnerDetailsService.deletepartnerDetails(req.params.id);
    if (!theme) {
      return res.status(404).send({ message: 'Theme not found.' });
    }
    res.send({ message: 'Theme deleted successfully.' });
  } catch (error) {
    rollbar.error('Failed to delete theme.', error);
    throw error;
  }
}

export async function getPartnerDetailsByUserId(req, res) {
  try {
    const userId = req.user?.partnerAccountId ? req.user?.partnerAccountId : req.user.isTeamMember ? req.user.teamMemberDetails.partnerId : req.user._id;
    const details = await partnerDetailsService.getPartnerDetailsByUserId(userId);
    res.status(200).send(details);
  } catch (error) {
    rollbar.error('Failed to retrieve Partner Details.', error);
    throw error;
  }
}

// theme
export async function createTheme(req, res) {
  try {
    let {theme: themeData, logo, favicon, logoDark} = req?.body;
    themeData = typeof themeData === "string" ? JSON.parse(themeData) : themeData;
    themeData.logo = "";
    themeData.favicon = req.files?.favicon?.[0] ? req.files?.favicon?.[0] : (favicon && favicon != 'null') ? favicon : null;
    themeData.logoDark = "";

    if(req.files?.logo?.[0]){
      themeData.logo = req.files?.logo?.[0]; 
    } 
    else if(logo && logo != 'null')
    {
      themeData.logo = logo;
    }
    
    if(req.files?.logoDark?.[0]){
      themeData.logoDark = req.files?.logoDark?.[0]; 
    } 
    else if(logoDark && logoDark != 'null')
    {
      themeData.logoDark = logoDark;
    }

    const { alreadyExit, theme } = await partnerDetailsService.createTheme(
      themeData,
      req?.user
    );

    if (theme?.logo !== "") {
      theme.logo = s3ImageURL + theme?.logo;
    }
    if (theme.favicon) {
      theme.favicon = s3ImageURL + theme.favicon;
    }
    if (theme?.logoDark !== "") {
      theme.logoDark = s3ImageURL + theme?.logoDark;
    }
    
    res.send({
      message: `Theme ${alreadyExit ? 'updated' : 'created'}`,
      theme,
    });
  } catch (error) {
    rollbar.error('Failed to create theme.', error);
    res.status(error.status || 500).send({
      message: error.message || 'Failed to create theme',
    });
  }
}

export async function updateTheme(req, res) {
  try {
    const theme = await partnerDetailsService.updateTheme(req.params.id, req.body);
    if (!theme) {
      return res.status(404).send({ message: 'Theme not found.' });
    }
    res.send({ message: 'Theme updated successfully.', theme });
  } catch (error) {
    rollbar.error('Failed to update theme.', error);
    res.status(error.status || 500).send({
      message: error.message || 'Failed to update theme',
    });
  }
}

//custom-domain
export const getPartnerByDomain = async (req, res) => {
  const { domain } = req.query;
  if (!domain) {
    throw new Error('Domain query parameter is required');
  }

  try {
    const partner = await partnerDetailsService.findPartnerByDomain(domain);

    if (partner && partner.isAuthorized) {
      return res.status(200).send({data: partner});
    } else {
      return res.status(403).send();
    }
  } catch (error) {
    return res.status(error.code || 500).json({ error: 'Internal Server Error' });
  }
};

export const getExpiredDomainList = async (req, res) => {
  try {
    const expiredDomains = await partnerDetailsService.getExpiredDomains();
    res.status(200).send(expiredDomains);
  } catch (error) {
    return res.status(error.status || 500).json({ error: error.message || 'Internal Server Error' });
  }
};

export async function createCustomDomain(req, res) {
  try {
    const { alreadyExit, customDomain } = await partnerDetailsService.createDomain(
      req?.body?.customDomain,
      req?.user
    );
    res.send({
      message: `Custom Domain ${alreadyExit ? 'Updated' : 'Created'}`,
      customDomain,
    });
  } catch (error) {
    rollbar.error('Failed to create customDomain.', error);
    res.status(error.status || 500).send({
      message: error.message || 'Failed to create customDomain',
    });
  }
}

export async function updateDomainDetails(req, res) {
  try {
    const customDomain = await partnerDetailsService.updateCustomDomain(req.params.id, req.body);
    if (!customDomain) {
      return res.status(404).send({ message: 'Custom Domain not found.' });
    }
    res.send({ message: 'Custom Domain updated successfully.', customDomain });
  } catch (error) {
    rollbar.error('Failed to update Custom Domain.', error);
    res.status(error.status || 500).send({
      message: error.message || 'Failed to update Custom Domain',
    });
  }
}

// seo
export async function createSEOContent(req, res) {
  try {
    const { alreadyExit, seo } = await partnerDetailsService.createSEO(
      req?.body?.seo,
      req?.user
    );
    res.send({
      message: `SEO Details ${alreadyExit ? 'updated' : 'created'}`,
      seo,
    });
  } catch (error) {
    rollbar.error('Failed to create SEO.', error);
    res.status(error.status || 500).send({
      message: error.message || 'Failed to create SEO',
    });
  }
}

export async function updateSEODetails(req, res) {
  try {
    const seo = await partnerDetailsService.updateSEO(req.params.id, req.body);
    if (!seo) {
      return res.status(404).send({ message: 'SEO Details not found.' });
    }
    res.send({ message: 'SEO Details updated successfully.', seo });
  } catch (error) {
    rollbar.error('Failed to update SEO Details.', error);
    res.status(error.status || 500).send({
      message: error.message || 'Failed to update SEO Details',
    });
  }
}

// configs
export async function createConfigs(req, res) {
  try {
    const { alreadyExit, configs } = await partnerDetailsService.createConfigs(
      req?.body?.configs,
      req?.user
    );
    res.send({
      message: `Configs ${alreadyExit ? 'updated' : 'created'}`,
      configs,
    });
  } catch (error) {
    rollbar.error('Failed to create configs.', error);
    res.status(error.status || 500).send({
      message: error.message || 'Failed to create configs',
    });
  }
}

export async function updateConfigs(req, res) {
  try {
    const configs = await partnerDetailsService.updateConfigs(req.params.id, req.body);
    if (!configs) {
      return res.status(404).send({ message: 'Configs not found.' });
    }
    res.send({ message: 'Configs updated successfully.', configs });
  } catch (error) {
    rollbar.error('Failed to update configs.', error);
    res.status(error.status || 500).send({
      message: error.message || 'Failed to update configs',
    });
  }
}

// Email Template Creation
export async function createEmailTemplate(req, res) {
  try {
    const { alreadyExit,emailTemplate } = await partnerDetailsService.createEmailTemplate(
      req?.body,
      req?.user
    );
    res.send({
      message: `Email template ${alreadyExit ? 'updated' : 'created'} successfully!`,
      emailTemplate,
    });
  } catch (error) {
    rollbar.error('Failed to create email template.', error);
    res.status(error.status || 500).send({
      message: error.message || 'Failed to create email template',
    });
  }
}

export async function removeConfig(req, res, next) {
  try {
    const { field } = req.body;
    const user = req.user;

    const configs = await partnerDetailsService.removeConfigField(field, user);

    return res.status(200).json({
      message: `${field === 'documentationURL' ? 'Documentation URL' : 'Calendly URL'} removed successfully!`,
      configs
    });
  } catch (error) {
    next(error);
  }
}
//  DFY Keys Update
export async function updateDFYKeys(req, res) {
  try {
    const response = await partnerDetailsService.updateDFYKeys(req.user, req?.body);
    
    if (!response) {
      return res.status(404).send({
        message: 'Partner details not found',
      });
    }

    res.send({
      message: 'DFY Keys updated successfully.',
      data: response,
    });
  } catch (error) {
    rollbar.error('Failed to update DFY Keys.', error);
    res.status(error.status || 500).send({
      message: error.message || 'Failed to update DFY Keys',
    });
  }
}