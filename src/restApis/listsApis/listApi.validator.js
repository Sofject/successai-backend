import Joi from 'joi';

export function validateCreateList(req, res, next) {
  const { error } = Joi.object({
    name: Joi.string()
      .trim()
      .min(3)
      .max(150)
      .required()
      .messages({
        'any.required': 'List name is required',
        'string.empty': 'List name cannot be empty',
        'string.base': 'List name must be a string',
        'string.min': 'List name must be at least 3 characters long',
        'string.max': 'List name must not exceed 150 characters',
      }),
  }).validate(req.body);

  if (error) {
    return res.status(400).json({ error: error.details[0].message });
  }
  next();
}

export function validateDeleteList(req, res, next) {
  const { error } = Joi.object({
    listId: Joi.string().required().messages({
      'any.required': 'List ID is required',
      'string.base': 'List ID must be a string',
    }),
  }).validate(req.body);

  if (error) {
    return res.status(400).json({ error: error.details[0].message });
  }
  next();
}

export function validateGetList(req, res, next) {
  const { error } = Joi.object({
    listId: Joi.string().required().messages({
      'any.required': 'List ID is required',
      'string.base': 'List ID must be a string',
    }),
  }).validate(req.query);

  if (error) {
    return res.status(400).json({ error: error.details[0].message });
  }
  next();
}

export function validateGetAllLists(req, res, next) {
  const { error } = Joi.object({
    alignment: Joi.string().valid('people', 'companies').messages({
      'any.only': 'Alignment must be either "people" or "companies"',
    }),
    skip: Joi.number().integer().min(0).default(0).messages({
      'number.base': 'Skip must be a number',
      'number.min': 'Skip cannot be negative',
    }),
    limit: Joi.number().integer().min(1).max(50).default(50).messages({
      'number.base': 'Limit must be a number',
      'number.min': 'Limit must be at least 1',
      'number.max': 'Limit cannot exceed 50',
    }),
    search: Joi.string().allow('').optional(),
  }).validate(req.query);

  if (error) {
    return res.status(400).json({ error: error.details[0].message });
  }
  next();
}

export function validateAddContacts(req, res, next) {
  const { error } = Joi.object({
    listId: Joi.string().required().messages({
      'any.required': 'List ID is required',
      'string.base': 'List ID must be a string',
    }),
    contacts: Joi.array()
      .items(
        Joi.object({
          id: Joi.string(),
          email: Joi.string().email().allow(''),
          first_name: Joi.string().allow(''),
          last_name: Joi.string().allow(''),
          name: Joi.string().allow(''),
          title: Joi.string().allow(''),
          company: Joi.string().allow(''),
          domain: Joi.string().allow(''),
          website: Joi.string().allow(''),
          industry: Joi.string().allow(''),
          location: Joi.string().allow(''),
          phone_numbers: Joi.string().allow(''),
          linkedin_url: Joi.string().allow(''),
          profile_pic: Joi.string().allow(''),
          organization: Joi.object().allow(null),
        }).unknown(true)
      )
      .min(1)
      .max(500)
      .required()
      .messages({
        'array.min': 'At least one contact is required',
        'array.max': 'Maximum 500 contacts can be added at once',
        'any.required': 'Contacts array is required',
      }),
    skipDuplicates: Joi.boolean().default(true),
  }).validate(req.body);

  if (error) {
    return res.status(400).json({ error: error.details[0].message });
  }
  next();
}

export function validateRemoveContacts(req, res, next) {
  const { error } = Joi.object({
    listId: Joi.string().required().messages({
      'any.required': 'List ID is required',
      'string.base': 'List ID must be a string',
    }),
    contactIds: Joi.array()
      .items(Joi.string())
      .min(1)
      .required()
      .messages({
        'array.min': 'At least one contact ID is required',
        'any.required': 'Contact IDs array is required',
      }),
  }).validate(req.body);

  if (error) {
    return res.status(400).json({ error: error.details[0].message });
  }
  next();
}

export function validateSendToCampaign(req, res, next) {
  const { error } = Joi.object({
    listId: Joi.string().required().messages({
      'any.required': 'List ID is required',
      'string.base': 'List ID must be a string',
    }),
    campaignId: Joi.string().required().messages({
      'any.required': 'Campaign ID is required',
      'string.base': 'Campaign ID must be a string',
    }),
    skipDuplicates: Joi.boolean().default(true),
    bounceCheck: Joi.boolean().default(true),
    offset: Joi.number().integer().min(0).default(0),
    limit: Joi.number().integer().min(1).max(10000).default(1000),
    start: Joi.number().integer().min(1),
    end: Joi.number().integer().min(1),
    search: Joi.string().allow(''),
    queryHash: Joi.string().allow(''),
  }).validate(req.body);

  if (error) {
    return res.status(400).json({ error: error.details[0].message });
  }

  // Validate that if start is provided, end is also provided and vice versa
  if ((req.body.start && !req.body.end) || (!req.body.start && req.body.end)) {
    return res.status(400).json({ error: 'Both start and end must be provided together' });
  }

  // Validate that start is less than end
  if (req.body.start && req.body.end && req.body.start > req.body.end) {
    return res.status(400).json({ error: 'Start must be less than or equal to end' });
  }

  next();
}

export function validateExportList(req, res, next) {
  const { error } = Joi.object({
    listId: Joi.string().required().messages({
      'any.required': 'List ID is required',
      'string.base': 'List ID must be a string',
    }),
    format: Joi.string().valid('json', 'csv').default('json').messages({
      'any.only': 'Format must be either "json" or "csv"',
    }),
    offset: Joi.number().integer().min(0).default(0),
    limit: Joi.number().integer().min(1).max(10000).default(1000),
    start: Joi.number().integer().min(1),
    end: Joi.number().integer().min(1),
  }).validate(req.query);

  if (error) {
    return res.status(400).json({ error: error.details[0].message });
  }

  // Validate that if start is provided, end is also provided and vice versa
  if ((req.query.start && !req.query.end) || (!req.query.start && req.query.end)) {
    return res.status(400).json({ error: 'Both start and end must be provided together' });
  }

  // Validate that start is less than end
  if (req.query.start && req.query.end && parseInt(req.query.start) > parseInt(req.query.end)) {
    return res.status(400).json({ error: 'Start must be less than or equal to end' });
  }

  next();
}

export function validateGetLeadsFromList(req, res, next) {
  const { error } = Joi.object({
    listId: Joi.string().required().messages({
      'any.required': 'List ID is required',
      'string.base': 'List ID must be a string',
    }),
    offset: Joi.number().integer().min(0).default(0).messages({
      'number.base': 'Offset must be a number',
      'number.min': 'Offset cannot be negative',
    }),
    limit: Joi.number().integer().min(1).max(1000).default(50).messages({
      'number.base': 'Limit must be a number',
      'number.min': 'Limit must be at least 1',
      'number.max': 'Limit cannot exceed 1000',
    }),
    search: Joi.string().allow('').optional(),
  }).validate(req.query);

  if (error) {
    return res.status(400).json({ error: error.details[0].message });
  }
  next();
}
