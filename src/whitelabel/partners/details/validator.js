import Joi from 'joi';
import validTlds from './data/validtld.json' with { type: 'json' };

// Define schema for colors
const colorsSchema = Joi.object({
  light: Joi.string()
    .pattern(/^#([A-Fa-f0-9]{6})$/)
    .required()
    .messages({ 'string.pattern.base': 'Color values must be valid hex codes' }),
  main: Joi.string()
    .pattern(/^#([A-Fa-f0-9]{6})$/)
    .required()
    .messages({ 'string.pattern.base': 'Color values must be valid hex codes' }),
  dark: Joi.string()
    .pattern(/^#([A-Fa-f0-9]{6})$/)
    .required()
    .messages({ 'string.pattern.base': 'Color values must be valid hex codes' }),
  contrastText: Joi.string()
    .pattern(/^#([A-Fa-f0-9]{6})$/)
    .required()
    .messages({ 'string.pattern.base': 'Color values must be valid hex codes' }),
  primaryText: Joi.string()
    .pattern(/^#([A-Fa-f0-9]{6})$/)
    .required()
    .messages({ 'string.pattern.base': 'Color values must be valid hex codes' }),
});

// Custom domain validation schema
const customDomainSchema = Joi.object({
  name: Joi.string()
    .invalid("app.success.ai", "staging.success.ai")
    .required()
    .custom((value, joi) => {
      if (!value) {
        return joi.error("any.required");
      }
      if (value.length > 255) {
        return joi.error("domain.maxLength");
      }

      const labels = value.split(".");

      if (labels.length < 3) {
        return joi.error("domain.structure");
      }

      if (!labels.every((label) => label.length <= 63)) {
        return joi.error("domain.labelLength");
      }

      const tld = labels.pop().toLowerCase();

      if (!validTlds.includes(tld)) {
        return joi.error("domain.tld");
      }

      return value;
    })
    .messages({
      'string.empty': 'Domain name is required',
      'any.required': 'Domain name is required',
      'any.invalid': "Don't use Success AI's domains as a custom domain.",
      'domain.maxLength': 'FQDN must be ≤ 255 characters',
      'domain.structure': 'Custom domain must follow valid structure: subdomain.domain.tld',
      'domain.labelLength': 'Each label must be ≤ 63 characters',
      'domain.tld': 'TLD must be ICANN or country-code registered',
    })
});

// SEO validation schema
const seoSchema = Joi.object({
  title: Joi.string().max(60).required().messages({
    'string.empty': 'SEO title is required',
    'string.max': 'Meta Title should be less 60 characters',
  }),
  description: Joi.string().max(160).required().messages({
    'string.empty': 'SEO description is required',
    'string.max': 'SEO description must not exceed 160 characters',
  }),
});

// Define the main schema with dynamic rules
const themeSchema = Joi.object({
  isReset: Joi.boolean().required().messages({
    'any.required': 'isReset is a mandatory field',
    'boolean.base': 'isReset must be a boolean value',
  }),
  companyName: Joi.when('isReset', {
    is: true,
    then: Joi.string().allow('').optional(), // Allow empty string for reset
    otherwise: Joi.string()
      .trim()
      .min(3)
      .max(50)
      .required()
      .messages({
        'string.empty': 'Company Name is a mandatory field',
        'string.min': 'Company Name must be at least 3 characters',
        'string.max': 'Company Name must not exceed 50 characters',
      }),
  }),
  companyAddress: Joi.when('isReset', {
    is: true,
    then: Joi.string().allow('').optional(), // Allow empty string for reset
    otherwise: Joi.string()
      .trim()
      .min(3)
      .max(255)
      .required()
      .messages({
        'string.empty': 'Company Address is a mandatory field',
        'string.min': 'Company Address must be at least 3 characters',
        'string.max': 'Company Address must not exceed 255 characters',
      }),
  }),
  companyWebsite: Joi.when('isReset', {
    is: true,
    then: Joi.string().allow('').optional(), // Allow empty string for reset
    otherwise: Joi.string()
      .trim()
      .min(3)
      .required()
      .messages({
        'string.empty': 'Company Website is a mandatory field',
        'string.min': 'Company Website must be at least 3 characters',
      }),
  }),
  supportEmail: Joi.when('isReset', {
    is: true,
    then: Joi.string().email().allow('').optional(), // Allow empty string or valid email for reset
    otherwise: Joi.string().email().required(), // Must be a valid email and required if isReset is false
  }),
  logo: Joi.when('isReset', {
    is: true,
    then: Joi.valid(null).required(), // For reset, logo must be null
    otherwise: Joi.any()
      .required()
      .messages({
        'any.required': 'Logo is a mandatory field',
      }),
  }),
  logoDark: Joi.any().optional(),
  colors: colorsSchema.required(),
  scriptContent: Joi.string().allow('').optional(),
  favicon: Joi.when('isReset', {
    is: true,
    then: Joi.valid(null).required(),
    otherwise: Joi.any()
  }),
});

// Config validation schema
const configSchema = Joi.object({
  calendlyURL: Joi.string()
    .uri({ scheme: ['http', 'https'] })
    .messages({
      'string.empty': 'Calendly URL must be a valid URL if provided',
      'string.uri': 'Calendly URL must be a valid URL starting with http or https',
    }),
  documentationURL: Joi.string()
    .uri({ scheme: ['http', 'https'] })
    .messages({
      'string.empty': 'Documentation URL must be a valid URL if provided',
      'string.uri': 'Documentation URL must be a valid URL starting with http or https',
    }),
})
  .or('calendlyURL', 'documentationURL')
  .messages({
    'object.missing': 'At least one of calendlyURL or documentationURL must be provided',
  });


// Remove config field validation schema
const removeConfigSchema = Joi.object({
  field: Joi.string()
    .valid('documentationURL', 'calendlyURL')
    .required()
    .messages({
      'any.required': 'Field name is required',
      'any.only': 'Field must be one of: documentationURL, calendlyURL',
      'string.empty': 'Field name cannot be empty',
    }),
});

// Email template schema validation
const emailTemplateSchema = Joi.object({
  subject: Joi.string()
    .trim()
    .required()
    .messages({
      'string.empty': 'Email subject is required'
    }),

  body: Joi.string()
    .trim()
    .required()
    .messages({
      'string.empty': 'Email body is required'
    })
}).required()


export function validatePartnerDetails(req, res, next) {
  const { theme, customDomain, seo, logo, favicon, configs, emailTemplate } = req.body;

  let schema;
  let error;

  if (theme) {
    const themeData = typeof theme === "string" ? JSON.parse(theme) : theme;

    // Attach files manually
    themeData.logo = req.files?.logo?.[0] || logo;
    themeData.favicon = req.files?.favicon?.[0] || favicon || null;
    schema = themeSchema;
    ({ error } = schema.validate(themeData, { abortEarly: false }));
  } else if (customDomain) {
    schema = customDomainSchema;
    ({ error } = schema.validate(customDomain, { abortEarly: false }));
  } else if (seo) {
    schema = seoSchema;
    ({ error } = schema.validate(seo, { abortEarly: false }));
  } else if (emailTemplate) {
    schema = emailTemplateSchema;
    ({ error } = schema.validate(emailTemplate, { abortEarly: false }));
  } else if (configs) {
    schema = configSchema;
    ({ error } = schema.validate(configs, { abortEarly: false }));
  } else {
    return res.status(400).send({ message: 'Invalid request. Specify at least one of theme, customDomain, seo or configs.' });
  }

  if (error) {
    const combinedErrors = error.details.map((detail) => detail.message).join('; ');
    return res.status(400).send({ message: combinedErrors });
  }

  next();
}

// Validator for remove config field endpoint
export function validateRemoveConfig(req, res, next) {
  const { field } = req.body;

  const { error } = removeConfigSchema.validate({ field }, { abortEarly: false });

  if (error) {
    const combinedErrors = error.details.map((detail) => detail.message).join('; ');
    return res.status(400).send({ message: combinedErrors });
  }

  next();
}
