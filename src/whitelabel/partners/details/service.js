import WorkspacePlan from '../../../billing/models/workspace-plan.model.js';
import { s3ImageURL } from '../../../common/config.js';
import { defaultPartnerDetails } from '../../../common/utils/constants.js';
import { uploadFileToS3 } from '../../../common/utils/uploadImg.js';
import PartnerDetails from './model.js';
import HttpErrors from "http-errors";

const fillMissingFields = (partnerDetailsFromDb = {}) => {
  const fill = (dbObj, defaultObj) => {
    for (const key in defaultObj) {
      if (defaultObj.hasOwnProperty(key)) {
        if (dbObj[key] === undefined || dbObj[key] === null || dbObj[key] === "") {
          dbObj[key] = defaultObj[key];
        } else if (typeof dbObj[key] === 'object' && dbObj[key] !== null && typeof defaultObj[key] === 'object') {
          fill(dbObj[key], defaultObj[key]);
        }
      }
    }
  };

  const partnerDetailsCopy = JSON.parse(JSON.stringify(partnerDetailsFromDb || {}));

  fill(partnerDetailsCopy, defaultPartnerDetails);

  return partnerDetailsCopy;
};

export async function getPartnerDetailsByUserId(partnerUserId) {
  const partnerDetails = await PartnerDetails.findOne({ createdBy: partnerUserId }).select('theme customDomain seo configs createdBy dfy emailTemplate').lean();
  if (partnerDetails.theme?.logo) {
    partnerDetails.theme.logo = s3ImageURL + partnerDetails.theme.logo;
  }
  if (partnerDetails.theme?.logoDark) {
    partnerDetails.theme.logoDark = s3ImageURL + partnerDetails.theme.logoDark;
  }
  if (partnerDetails.theme?.favicon && partnerDetails.theme?.favicon != "null") {
    partnerDetails.theme.favicon = s3ImageURL + partnerDetails.theme.favicon;
  }
  else {
    partnerDetails.theme.favicon = null
  }
  return fillMissingFields(partnerDetails);
}

export async function deletepartnerDetails(id) {
  return await PartnerDetails.findByIdAndDelete(id);
}

export async function updateAiSuperSearchSetting(partnerId, enabled) {
  const updatedPartner = await PartnerDetails.findOneAndUpdate(
    { createdBy: partnerId },
    { $set: { 'configs.aiSuperSearchEnabled': enabled } },
    { new: true }
  );

  if (!updatedPartner) {
    throw new HttpErrors.NotFound('Partner details not found');
  }

  return updatedPartner;
}

export async function getAiSuperSearchSetting(partnerId) {
  const partner = await PartnerDetails.findOne({ createdBy: partnerId }).select('configs.aiSuperSearchEnabled').lean();

  if (!partner) {
    return { enabled: false };
  }

  return { enabled: partner.configs?.aiSuperSearchEnabled ?? false };
}

// theme
export async function updateTheme(id, themeData) {
  const updatedThemeDetails = await PartnerDetails.findByIdAndUpdate(id, { $set: { theme: themeData } }, { new: true, projection: { theme: 1 } });
  return updatedThemeDetails?.theme || null;
}
export async function createTheme({ companyName, supportEmail, companyAddress, companyWebsite, colors, logo, logoDark, scriptContent, favicon }, user) {
  const _id = user.partnerAccountId ? user.partnerAccountId : user._id;
  let alreadyExit = false;
  let theme = {};
  const themeData = {
    companyName,
    supportEmail,
    companyAddress,
    companyWebsite,
    colors,
    logo,
    logoDark,
    scriptContent,
    favicon
  };

  async function processImage(image, key) {
    if (image && typeof image === "object" && image.buffer) {
      themeData[key] = await uploadFileToS3(image);
    }
  }

  await Promise.all([
    processImage(themeData.logo, "logo"),
    processImage(themeData.logoDark, "logoDark"),
    processImage(themeData.favicon, "favicon"),
  ]);


  async function processImage(image, key) {
    if (image && typeof image === "object" && image.buffer) {
      themeData[key] = await uploadFileToS3(image);
    }
  }

  await Promise.all([
    processImage(themeData.logo, "logo"),
    processImage(themeData.favicon, "favicon"),
  ]);

  const userTheme = await PartnerDetails.findOne({ createdBy: _id }).select('_id').lean();

  if (userTheme) {
    const updatedTheme = await updateTheme(userTheme?._id, themeData);
    theme = updatedTheme;
    alreadyExit = true;

    return { alreadyExit, theme };
  }

  theme = await PartnerDetails.create({
    createdBy: { _id },
    theme: { ...themeData }
  });

  return { alreadyExit, theme };
}

// custom-domain
export const findPartnerByDomain = async (domain) => {
  try {
    const partner = await PartnerDetails.findOne({ 'customDomain.name': domain }).select('theme customDomain createdBy').lean();

    if (partner.theme?.logoDark && partner.theme?.logoDark !== "null") {
      partner.theme.logoDark = s3ImageURL + partner.theme.logoDark;
    }
    else if (partner.theme?.logo) {
      partner.theme.logo = s3ImageURL + partner.theme.logo;
    }
    if (partner.theme?.favicon) {
      partner.theme.favicon = s3ImageURL + partner.theme.favicon;
    }

    partner.isAuthorized = authorizeDomain(partner);

    return partner;
  } catch (error) {
    throw new Error('Error fetching partner details: ' + error.message);
  }
};

export const getExpiredDomains = async () => {
  try {
    // Use aggregation to retrieve expired domains and their corresponding document IDs
    const results = await PartnerDetails.aggregate([
      { $match: { "customDomain.expiredDomains": { $exists: true, $not: { $size: 0 } } } }, // Match documents with non-empty expiredDomains
      {
        $project: {
          _id: 1, // Include the document ID
          expiredDomains: "$customDomain.expiredDomains", // Include the expired domains
        },
      },
    ]);

    // Flatten the array of expired domains
    const expiredDomainNames = results.flatMap(result => result.expiredDomains);

    // Update the matched documents to clear the expiredDomains field
    await PartnerDetails.updateMany(
      { _id: { $in: results.map(result => result._id) } },
      { $set: { "customDomain.expiredDomains": [] } }
    );


    return expiredDomainNames;
  } catch (error) {
    throw new HttpErrors.BadRequest('Error fetching expired domains');
  }
};

export async function updateCustomDomain(id, newDomain, oldDomain) {
  const updateData = {
    $set: { 'customDomain.name': newDomain },
  };

  if (oldDomain) {
    updateData.$push = {
      'customDomain.expiredDomains': oldDomain,
    };
  }

  const updatedDomainDetails = await PartnerDetails.findByIdAndUpdate(id, updateData, { new: true });

  return updatedDomainDetails?.customDomain || null;
}

export async function createDomain({ name }, user) {
  const _id = user.partnerAccountId ? user.partnerAccountId : user._id;
  let alreadyExit = false;
  let customDomain = {};
  const domainData = {
    name: name
  };

  const partnerDomain = await PartnerDetails.findOne({ createdBy: _id }).select('customDomain.name').lean();
  const oldDomain = partnerDomain?.customDomain?.name
  if (oldDomain === name) throw new HttpErrors.BadRequest(`The Custom Domain "${name}" is already exists!`);

  // Check entered domain not exist in non-logged in user 
  const partnerDomainData = await PartnerDetails.find({
    $and: [
      { createdBy: { $ne: _id } },
      {
        $or: [
          { 'customDomain.name': name },
          { 'customDomain.expiredDomains': name }
        ]
      }
    ]
  }).select('_id').lean();

  if (partnerDomainData.length > 0) throw new HttpErrors.BadRequest('Domain is owned by another user');

  if (partnerDomain) {
    const updatedDomain = await updateCustomDomain(partnerDomain?._id, name, oldDomain);
    customDomain = updatedDomain;
    alreadyExit = true;

    return { alreadyExit, customDomain };
  }

  customDomain = await PartnerDetails.create({
    createdBy: { _id },
    customDomain: { ...domainData }
  });

  return { alreadyExit, customDomain };
}

// seo
export async function updateSEO(id, seoData) {
  const updatedSeoDetails = await PartnerDetails.findByIdAndUpdate(id, { $set: { seo: seoData } }, { new: true });
  return updatedSeoDetails?.seo || null;
}

export async function createSEO({ title, description }, user) {
  const _id = user.partnerAccountId ? user.partnerAccountId : user._id;
  let alreadyExit = false;
  let seo = {};
  const seoData = {
    title,
    description
  };

  const partnerSeo = await PartnerDetails.findOne({ createdBy: _id }).select('_id').lean();

  if (partnerSeo) {
    const updatedSeo = await updateSEO(partnerSeo?._id, seoData);
    seo = updatedSeo;
    alreadyExit = true;

    return { alreadyExit, seo };
  }

  seo = await PartnerDetails.create({
    createdBy: { _id },
    seo: { ...seoData }
  });

  return { alreadyExit, seo };
}

// configs
export async function updateConfigs(id, configData) {
  // Use $set with dot notation to update only provided fields without removing existing ones
  const updateFields = {};
  if (configData.calendlyURL !== undefined) {
    updateFields['configs.calendlyURL'] = configData.calendlyURL;
  }
  if (configData.documentationURL !== undefined) {
    updateFields['configs.documentationURL'] = configData.documentationURL;
  }

  const updatedConfigDetails = await PartnerDetails.findByIdAndUpdate(
    id,
    { $set: updateFields },
    { new: true }
  );

  return updatedConfigDetails?.configs || null;
}

export async function createConfigs({ calendlyURL, documentationURL }, user) {
  const _id = user.partnerAccountId ? user.partnerAccountId : user._id;
  let alreadyExit = false;
  let configs = {};

  // Build configData object with only provided fields
  const configData = {};
  if (calendlyURL !== undefined) {
    configData.calendlyURL = calendlyURL;
  }
  if (documentationURL !== undefined) {
    configData.documentationURL = documentationURL;
  }

  const partnerConfig = await PartnerDetails.findOne({ createdBy: _id }).select('_id').lean();
  if (partnerConfig) {
    const updatedConfig = await updateConfigs(partnerConfig?._id, configData);
    configs = updatedConfig;
    alreadyExit = true;

    return { alreadyExit, configs };
  }

  configs = await PartnerDetails.create({
    createdBy: { _id },
    configs: { ...configData }
  })

  return { alreadyExit, configs };
}

// Remove specific config field (documentationURL or calendlyURL)
export async function removeConfigField(field, user) {
  const _id = user.partnerAccountId ? user.partnerAccountId : user._id;
  
  // Validate field name
  const allowedFields = ['documentationURL', 'calendlyURL'];
  if (!allowedFields.includes(field)) {
    throw new HttpErrors.BadRequest(`Invalid field: ${field}. Allowed fields are: ${allowedFields.join(', ')}`);
  }

  const partnerConfig = await PartnerDetails.findOne({ createdBy: _id }).select('_id configs').lean();
  
  if (!partnerConfig) {
    throw new HttpErrors.NotFound('Partner configuration not found');
  }

  // Use $unset to remove the specific field from configs
  const updatedConfigDetails = await PartnerDetails.findByIdAndUpdate(
    partnerConfig._id,
    { $unset: { [`configs.${field}`]: 1 } },
    { new: true }
  );

  return updatedConfigDetails?.configs || {};
}

async function authorizeDomain(partner) {
  const wp = await WorkspacePlan.findOne({ user: partner.createdBy })
    .select('freeTrialExpiresAt -_id')
    .lean();

  const expiresAt = wp?.freeTrialExpiresAt;
  if (!expiresAt) return false;

  return new Date(expiresAt) > new Date();
}

export async function createEmailTemplate(template, user) {
  const _id = user.partnerAccountId ? user.partnerAccountId : user._id;
  let alreadyExit = false;
  template.emailTemplate.body = template?.emailTemplate?.body?.replace(/^(<p><br><\/p>\s*)+/g, '').replace(/(\s*<p><br><\/p>)+$/g, '')
  const partnerTemplate = await PartnerDetails.findOne({ createdBy: _id }).lean();

  if (partnerTemplate) {
    const emailTemplate = await updateEmailTemplate(partnerTemplate?._id, template?.emailTemplate);
    alreadyExit = true
    return { alreadyExit, emailTemplate };
  }

  const emailTemplate = await PartnerDetails.create({
    createdBy: { _id },
    theme: { 
      emailTemplate
    }
  });

  return { alreadyExit, emailTemplate };
}

// update email template
export async function updateEmailTemplate(id, template) {
  const updatedEmailTemplate = await PartnerDetails.findByIdAndUpdate(id, { $set: { emailTemplate: template } }, { new: true });
  return updatedEmailTemplate?._doc?.emailTemplate || null;
}


// DFY-Keys
export async function updateDFYKeys(user, keyData) {
  const partnerId = user.isPartner ? user._id : user.partnerAccountId;
  
  if (!partnerId) {
    throw new HttpErrors.BadRequest('Partner account not found.');
  }

  const updatedDFYKeysDetails = await PartnerDetails.findOneAndUpdate(
    { createdBy: partnerId }, 
    { 
      $set: { 
        dfy: {
          secretKey: keyData?.secretKey,
          apiKey: keyData?.apiKey
        }
      }
    }, 
    { new: true }
  );
        
  return updatedDFYKeysDetails?.dfy || null;
}