import Joi from 'joi';

export function validateCreateCustomPlan(req, res, next) {
  const isUpdate = req.method === 'PUT' || req.method === 'PATCH';

  const numberField = () =>
    isUpdate ? Joi.number().min(0).default(0) : Joi.number().min(0).required();

  const booleanField = () =>
    isUpdate ? Joi.boolean().default(false) : Joi.boolean().required();

  const schema = Joi.object({
    planName: Joi.string().min(1).required(),
    activeLeads: numberField(),
    monthlyEmails: numberField(),
    aiWriterCredits: numberField(),
    leadsCredits: numberField(),
    linkedinCredits: numberField(),
    dailyLeadLimit: numberField(),
    emailAccountsLimit: numberField(),
    bounceCredit: numberField(),
    savedContacts: Joi.number().min(0).optional().default(0),
    dealPipeline: numberField(),
    dataEnrichmentCredits: Joi.number().min(0).default(0),
    buyerIntendDataTopiscs: numberField(),
    dfyDomains: Joi.number().min(0).optional().default(0),
    dfyBrandedEmails: Joi.number().min(0).optional().default(0),
    buyerIntendData: booleanField(),
    advancedFilters: booleanField(),
    abTesting: booleanField(),
    aiFilters: booleanField(),
    mailboxConnection: booleanField(),
    customDomainTracking: booleanField(),
    globalBlocklist: booleanField(),
    emailWarmup: booleanField(),
    multiChannelLinkedinOutreach: booleanField(),
    unibox: booleanField(),
    aiAutoReplies: booleanField(),
    zapierIntegration: booleanField(),
    hubspotIntegration: booleanField(),
    salesforceIntegration: booleanField(),
    pipedriveIntegration: booleanField(),
    webhookIntegration: booleanField(),
    advancedApis: booleanField()
  });
  

  // Validate the request body with `abortEarly: false` to capture all errors
  const { error } = schema.validate(req.body, { abortEarly: false });

  if (error) {
    const combinedErrors = error.details.map((detail) => detail.message).join('; ');
    return res.status(400).send({ message: combinedErrors });
  }

  next();
}
