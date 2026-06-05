import Joi from 'joi';

export function validCreateLeadVariable(req, res, next) {
  const leadSchema = Joi.object({
    email: Joi.string().email().required().messages({
      'string.email': 'Invalid email format',
      'any.required': 'Email is required',
    }),
    firstName: Joi.string().optional(),
    lastName: Joi.string().optional(),
    companyName: Joi.string().optional(),
    location: Joi.string().optional(),
    iceBreaker: Joi.string().optional(),
    website: Joi.string().optional(),
    linked_in_url: Joi.string().optional(),
    phone: Joi.string().optional(),
    title: Joi.string().optional(),
    industry: Joi.string().optional(),
    country: Joi.string().optional(),
    city: Joi.string().optional(),
    state: Joi.string().optional(),
    customVariables: Joi.object().pattern(Joi.string(), Joi.string()).optional(),
  });

  const schema = Joi.object({
    campaignId: Joi.string().required(),
    contacts: Joi.array().items(leadSchema).max(500).required(),
  });

  const { error } = schema.validate(req.body);

  if (error) {
    return res.status(400).json({ error: error.details[0].message });
  }

  next();
}

export function validateGetLead(req, res, next){
  const schema = Joi.object({
    email: Joi.string().email().required().messages({
      'string.email': 'Invalid email format',
    }),
    campaignId: Joi.string().optional().messages({
      'any.required': 'Campaign ID is required',
    }),
  });

  const { error } = schema.validate(req.query);

  if (error) {
    return res.status(400).json({ error: error.details[0].message });
  }

  next();
}


export function validateDeleteLead(req, res, next){
  const schema = Joi.object({
    campaignId: Joi.string().required().messages({
      'any.required': 'Campaign ID is required',
    }),
    // deleteAllFromCampaign: Joi.boolean().optional(),
    deleteList: Joi.array().items(Joi.string().email()).optional().when('delete_all_from_compaign', {
      is: true,
      then: Joi.array().forbidden().messages({
        'array.forbidden': 'Delete list cannot be used when deleting all leads from the company',
      }),
      otherwise: Joi.array().items(Joi.string().email()).messages({
        'array.items': 'Each item in delete list must be a valid email format',
      })
    }),
  });

  const { error } = schema.validate(req.body);

  if (error) {
    return res.status(400).json({ error: error.details[0].message });
  }

  next();
}


export function validateLeadStatusUpdate(req, res, next){
  const schema = Joi.object({
    campaignId: Joi.string().required().messages({
      'any.required': 'Campaign ID is required',
    }),
    email: Joi.string().email().required().messages({
      'string.email': 'Invalid email format',
      'any.required': 'Email is required',
    }),
    newStatus: Joi.string().valid(
      'Active', 
      'Completed', 
      'Unsubscribed',
      'Interested',
      'Meeting Booked',
      'Meeting Completed',
      'Closed',
      'Out of Office',
      'Not Interested',
      'Wrong Person'
    ).required().messages({
      'any.required': 'New status is required',
      'string.valid': 'Invalid status value',
    })
  });

  const { error } = schema.validate(req.body);

  if (error) {
    return res.status(400).json({ error: error.details[0].message });
  }

  next();
 }

export function validateUpdateLeadVriable(req, res, next){
  const schema = Joi.object({
    campaignId: Joi.string().required().messages({
      'any.required': 'Campaign ID is required',
    }),
    email: Joi.string().email().required().messages({
      'string.email': 'Invalid email format',
      'any.required': 'Email is required',
    }),
    variables: Joi.object().pattern(Joi.string(), Joi.string()).required().messages({
      'object.base': 'Variables must be an object with string keys and values',
      'any.required': 'Variables are required',
    })
  });

  const { error } = schema.validate(req.body);

  if (error) {
    return res.status(400).json({ error: error.details[0].message });
  }

  next();
 }

export function validateSetLeadVriable(req, res, next) {
  const schema = Joi.object({
    campaignId: Joi.string().required().messages({
      'any.required': 'Campaign ID is required',
    }),
    email: Joi.string().email().required().messages({
      'string.email': 'Invalid email format',
      'any.required': 'Email is required',
    }),
    variables: Joi.object().pattern(Joi.string(), Joi.string()).required().messages({
      'object.base': 'Variables must be an object with string key-value pairs',
      'any.required': 'Variables are required',
    })
  });
  const { error } = schema.validate(req.body);
  
  if (error) {
    return res.status(400).json({ error: error.details[0].message });
  }

  next();
}

  
export function validateRemoveLeadVriable(req, res, next){
  const schema = Joi.object({
    campaignId: Joi.string().required().messages({
      'any.required': 'Campaign ID is required',
    }),
    email: Joi.string().email().required().messages({
      'string.email': 'Invalid email format',
      'any.required': 'Email is required',
    }),
    variables: Joi.array().items(Joi.string()).optional().messages({
      'array.items': 'Each item in variables must be a string',
    })
  });

  const { error } = schema.validate(req.body);

  if (error) {
    return res.status(400).json({ error: error.details[0].message });
  }

  next();
}