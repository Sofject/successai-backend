import Joi from 'joi';

const OBJECT_ID_PATTERN = /^[0-9a-fA-F]{24}$/;

const objectIdSchema = (fieldName) =>
  Joi.string()
    .pattern(OBJECT_ID_PATTERN)
    .required()
    .messages({
      'any.required': `${fieldName} is mandatory`,
      'string.pattern.base': `${fieldName} must be a valid ObjectId`,
    });

export function validateSearchDomain(req, res, next) {
  const schema = Joi.object({
    domain: Joi.string().trim().lowercase().required(),
  });

  const { error } = schema.validate(req.params, { abortEarly: false });
  if (error) {
    return res.status(400).json({
      message: error.details.map(d => d.message).join('; ')
    });
  }
  next();
}

const contactDetailsSchema = Joi.object({
  firstName: Joi.string().trim().optional(),
  lastName: Joi.string().trim().optional(),
  email: Joi.string().email().required(),
  status: Joi.string().trim().optional(),
  _id: Joi.string().trim().optional(),
  startDate: Joi.string().trim().optional(),
  endDate: Joi.date().optional()
});

const domainSchema = Joi.object({
  domain: Joi.string().trim().required(),
  keyword: Joi.string().allow('').optional(),
  price: Joi.number().min(0).allow(null).optional(),
  host: Joi.string().allow('').optional(),
  subdomain: Joi.string().allow('').optional(),
  zone: Joi.string().allow('').optional(),
  path: Joi.string().allow('').optional(),
  registerURL: Joi.string().uri().allow('').optional(),
  isAvailable: Joi.boolean().optional(),
  contactDetails: Joi.array().items(contactDetailsSchema).allow(null).optional(),
  tld: Joi.string().allow('').optional(),
  currency: Joi.string().allow('').optional(),
  provider: Joi.string().allow('').optional(),
});

const priceSchema = Joi.object({
  domainCount: Joi.number().optional(),
  mailboxCount: Joi.number().optional(),
  domainPrice: Joi.number().optional(),
  mailboxPrice: Joi.number().optional(),
  domainSetupChargePerUnit: Joi.number().optional(),
  mailboxSetupChargePerUnit: Joi.number().optional(),
  domainTotal: Joi.number().optional(),
  domainSetupCharge: Joi.number().optional(),
  mailboxTotal: Joi.number().optional(),
  mailboxSetupCharge: Joi.number().optional(),
  subtotal: Joi.number().optional()
});

export function validatePlaceOrder(req, res, next) {
  const domainField = req.body?.domain;
  
  let domainValidation;
  if (Array.isArray(domainField)) {
    domainValidation = Joi.array().items(domainSchema).min(1).required();
  } else if (typeof domainField === 'string') {
    domainValidation = Joi.string().trim().lowercase().required();
  } else {
    domainValidation = Joi.alternatives()
      .try(
        Joi.string().trim().lowercase().required(),
        Joi.array().items(domainSchema).min(1).required()
      )
      .required()
      .messages({
        'alternatives.match': '"domain" must be either a string or an array of domain objects'
      });
  }

  const schema = Joi.object({
    user: objectIdSchema('user'),
    domain: domainValidation,
    forwardDomain: Joi.string().allow('').optional(),
    keyword: Joi.string().default('base'),
    provider: Joi.string().valid('godaddy', 'whoisxml').default('godaddy'),
    price: Joi.alternatives()
      .try(
        Joi.number().min(0).allow(null),
        priceSchema
      )
      .optional(),
    currency: Joi.string().length(3).uppercase().default('USD'),
    extraDomains: Joi.array().allow(null).optional(),
  });

  const { error, value } = schema.validate(req.body, { abortEarly: false, convert: true });
  if (error) {
    return res.status(400).json({
      message: error.details.map(d => d.message).join('; ')
    });
  }

  req.body = value;
  next();
}

export function validateGetOrdersQuery(req, res, next) {
  const schema = Joi.object({
    fromDate: Joi.string().trim().isoDate().allow('').optional().messages({
      'string.isoDate': 'fromDate must be a valid ISO 8601 date'
    }),
    toDate: Joi.string().trim().isoDate().allow('').optional().messages({
      'string.isoDate': 'toDate must be a valid ISO 8601 date'
    }),
  }).unknown(true);

  const { error, value } = schema.validate(req.query, { abortEarly: false, convert: true });
  if (error) {
    return res.status(400).json({
      status: false,
      message: error.details.map(d => d.message).join('; ')
    });
  }

  req.query = value;
  next();
}

export function validateUpdateOrderStatus(req, res, next) {
  const bodySchema = Joi.object({
    status: Joi.string()
      .valid('pending', 'active', 'completed', 'inactive', 'failed', 'cancelled')
      .required()
      .messages({
        'any.only': 'Status must be one of pending, active, completed, inactive, failed, cancelled',
        'any.required': 'Status is required'
      }),
    email: Joi.string().email().optional(),
    contactId: objectIdSchema('contactId').optional(),
    orders: Joi.array().items(contactDetailsSchema).allow(null).optional(),
  });

  const { error } = bodySchema.validate(req.body, { abortEarly: false });

  if (error) {
    return res.status(400).json({
      status: false,
      message: error.details.map(d => d.message).join(', ')
    });
  }

  next();
}

export function validateGenerateInvoice(req, res, next) {
  const schema = Joi.object({
    month: Joi.number().integer().min(1).max(12).required().messages({
      'number.min': 'month must be between 1 and 12',
      'number.max': 'month must be between 1 and 12',
      'any.required': 'month is required'
    }),
    year: Joi.number().integer().min(2000).max(2100).required().messages({
      'any.required': 'year is required'
    }),
    partnerId: Joi.string().pattern(OBJECT_ID_PATTERN).optional().messages({
      'string.pattern.base': 'partnerId must be a valid ObjectId'
    })
  });

  const { error, value } = schema.validate(req.body, { abortEarly: false, convert: true });
  if (error) {
    return res.status(400).json({
      status: false,
      message: error.details.map(d => d.message).join('; ')
    });
  }

  req.body = value;
  next();
}
