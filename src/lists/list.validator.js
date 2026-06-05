import Joi from 'joi';
import HttpErrors from 'http-errors';

export function validateCreateList(req, res, next) {
  const { error } = Joi.object({
    name: Joi.string().required(),
    workspaceId: Joi.string().required(),
    activeTab: Joi.string().required()
  }).validate(req.body);
  if (error) throw new HttpErrors.BadRequest(error.details[0].message);
  next();
}

export function validateGetLists(req, res, next) {
  const { error } = Joi.object({
    search: Joi.string(),
    offset: Joi.number().integer().min(0),
    limit: Joi.number().integer().min(0),
    workspaceId: Joi.string().required(),
    masterList: Joi.boolean(),
    alignment: Joi.string().valid('People', 'Companies')
  }).validate(req.query);
  if (error) throw new HttpErrors.BadRequest(error.details[0].message);
  next();
}

export function validateAddToList(req, res, next) {
  const { error } = Joi.object({
    listId: Joi.string().required(),
    leads: Joi.array().items(Joi.string()).required(),
    workspaceId: Joi.string().required()
  }).validate(req.body);
  
  if (error) throw new HttpErrors.BadRequest(error.details[0].message);
  next();
}

export function validateAddListLeadsToCampaign(req, res, next) {
  const bodySchema = Joi.object({
    campaignId: Joi.string().required(),
    listId: Joi.string(), // Optional - can provide either listId or leads array
    leads: Joi.array(), // Optional - can provide either listId or leads array  
    checkDuplicates: Joi.boolean(),
    bounceCheck: Joi.boolean(),
    workspaceId: Joi.string().required()
  }).xor('listId', 'leads'); // Either listId or leads must be provided, but not both

  const querySchema = Joi.object({
    offset: Joi.number().integer().min(0),
    limit: Joi.number().integer().min(1).max(10000),
    start: Joi.number().integer().min(1),
    end: Joi.number().integer().min(1),
    search: Joi.string(),
    queryHash: Joi.string()
  });

  const { error: bodyError } = bodySchema.validate(req.body);
  if (bodyError) throw new HttpErrors.BadRequest(bodyError.details[0].message);

  const { error: queryError } = querySchema.validate(req.query);
  if (queryError) throw new HttpErrors.BadRequest(queryError.details[0].message);

  // Validate that start <= end if both are provided
  if (req.query.start && req.query.end && parseInt(req.query.start) > parseInt(req.query.end)) {
    throw new HttpErrors.BadRequest("Start index must be less than or equal to end index");
  }

  next();
}

// export function validateUpdateLead(req, res, next) {
//   const { error } = Joi.object({
//     id: Joi.string().required().label('List ID'),
//     leadId: Joi.string().required().label('Lead ID'),
//   }).validate(req.params);
//   if (error) throw new HttpErrors.BadRequest(error.details[0].message);
//   next();
// }


export function validateUpdateLead(req, res, next) {
  const paramsSchema = Joi.object({
    id: Joi.string().required().label('List ID'),
    leadId: Joi.string().required().label('Lead ID'),
  });

  const bodySchema = Joi.object({
    email: Joi.string()
      .email()
      .allow('')
      .messages({ 'string.email': 'Please enter valid email address' }),

    linkedInUrl: Joi.string()
      .pattern(/^(https?:\/\/)?(www\.)?linkedin\.com\/.+$/i)
      .allow('')
      .messages({
        'string.uri': 'Please enter a valid LinkedIn URL',
        'string.pattern.base': 'Please enter a valid LinkedIn URL',
      }),

    phoneNumbers: Joi.string()
      .pattern(/^[0-9+\-\s()]*$/)
      .allow('', null)
      .messages({
        'string.pattern.base': 'Phone number cannot contain letters',
      }),

    variables: Joi.array()
      .items(
        Joi.object({
          variableTitle: Joi.string().allow(''),
          variableValue: Joi.string().allow(''),
          _id: Joi.string().optional(),
        })
      )
      .optional(),
  }).unknown(true);

  const { error: paramsError } = paramsSchema.validate(req.params);
  if (paramsError) {
    throw new HttpErrors.BadRequest(paramsError.details[0].message);
  }

  const { error: bodyError } = bodySchema.validate(req.body, {
    abortEarly: false,
  });

  if (bodyError) {
    const errors = {};
    bodyError.details.forEach((err) => {
      errors[err.context.key] = err.message;
    });

    return res.status(400).json({
      success: false,
      errors,
      message: "Failed to update saved leads",
    });
  }

  next();
}


export function validateCompanyUpdateLead(req, res, next) {

  const paramsSchema = Joi.object({
    id: Joi.string().required().label('List ID'),
    leadId: Joi.string().required().label('Lead ID'),
  });

  const bodySchema = Joi.object({
    email: Joi.string()
      .email()
      .allow('')
      .messages({ 'string.email': 'Please enter a valid email address' }),

    phone_numbers: Joi.string()
      .pattern(/^[0-9+\-\s()]*$/)
      .allow('', null)
      .messages({
        'string.pattern.base': 'Phone number cannot contain letters',
      }),

    linkedin_url: Joi.string()
      .pattern(/^(https?:\/\/)?(www\.)?linkedin\.com\/.+$/i)
      .allow('')
      .messages({
        'string.uri': 'Please enter a valid LinkedIn URL',
        'string.pattern.base': 'Please enter a valid LinkedIn URL',
      }),

    website: Joi.string()
      .uri()
      .pattern(/^(https?:\/\/)?(www\.)?[a-zA-Z0-9-]+\.[a-zA-Z]{2,}(\.[a-zA-Z]{2,})?([\/\w.-]*)*\/?$/)
      .allow('')
      .messages({
        'string.uri': 'Please enter a valid website URL',
        'string.pattern.base': 'Website must contain www and a valid domain',
      }),

    annual_revenue: Joi.number()
      .integer()
      .min(0)
      .allow(null, '')
      .messages({
        'number.base': 'Annual revenue must be a number',
        'number.integer': 'Annual revenue must be an integer',
        'number.min': 'Annual revenue cannot be negative',
      }),

    employee_count: Joi.number()
      .integer()
      .min(0)
      .allow(null, '')
      .messages({
        'number.base': 'Employee count must be a number',
        'number.integer': 'Employee count must be an integer',
        'number.min': 'Employee count cannot be negative',
      }),

    founded_year: Joi.number()
      .integer()
      .min(0)
      .allow(null, '')
      .messages({
        'number.base': 'Founded year must be a number',
        'number.integer': 'Founded year must be an integer',
        'number.min': 'Founded year cannot be negative',
      }),

    variables: Joi.array()
      .items(
        Joi.object({
          variableTitle: Joi.string().allow(''),
          variableValue: Joi.string().allow(''),
          _id: Joi.string().optional(),
        })
      )
      .optional(),
  }).unknown(true);

  const { error: paramsError } = paramsSchema.validate(req.params);
  if (paramsError) {
    throw new HttpErrors.BadRequest(paramsError.details[0].message);
  }

  const { error: bodyError } = bodySchema.validate(req.body, {
    abortEarly: false,
  });

  if (bodyError) {
    const errors = {};
    bodyError.details.forEach((err) => {
      errors[err.context.key] = err.message;
    });

    return res.status(400).json({
      success: false,
      errors,
      message: "Failed to update saved leads",
    });
  }

  next();
}

