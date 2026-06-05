import Joi from 'joi';

export function validateSearchLeads(req, res, next) {

  const schema = Joi.object({
    searchParams: Joi.object({
      name: Joi.string().allow('').optional().messages({
        'string.base': 'Name must be a string',
      }),
      domain: Joi.string().optional().messages({
        'string.base': 'Domain must be a string',
      }),
      locations: Joi.array().items(Joi.string()).optional().messages({
        'array.base': 'Countries must be an array of strings',
      }),
      excludeLocations: Joi.array().items(Joi.string()).optional().messages({
        'array.base': 'Exclude Locations must be an array of strings',
      }),
      excludeCountries: Joi.array().items(Joi.string()).optional().messages({
        'array.base': 'Exclude Countries must be an array of strings',
      }),
      cities: Joi.array().items(Joi.string()).optional().messages({
        'array.base': 'Cities must be an array of strings',
      }),
      excludeCity: Joi.array().items(Joi.string()).optional().messages({
        'array.base': 'Exclude city must be an array of strings',
      }),
      states: Joi.array().items(Joi.string()).optional().messages({
        'array.base': 'States must be an array of strings',
      }),
      excludeStates: Joi.array().items(Joi.string()).optional().messages({
        'array.base': 'Exclude states must be an array of strings',
      }),
      excludeKeywords: Joi.array().items(Joi.string()).optional().messages({
        'array.base': 'Exclude keywords must be an array of strings',
      }),
      excludeTitles: Joi.array().items(Joi.string()).optional().messages({
        'array.base': 'Exclude titles must be an array of strings',
      }),
      excludeIndustries: Joi.array().items(Joi.string()).optional().messages({
        'array.base': 'Exclude industries must be an array of strings',
      }),
      excludeDomain: Joi.array().items(Joi.string()).optional().messages({
        'array.base': 'Exclude domain must be an array of strings',
      }),
      titles: Joi.array().items(Joi.string()).optional().messages({
        'array.base': 'Titles must be an array of strings',
      }),
      industries: Joi.array().items(Joi.string()).optional().messages({
        'array.base': 'Industries must be an array of strings',
      }),
      intents: Joi.array().items(Joi.string()).optional().messages({
        'array.base': 'Intent must be an array of strings',
      }),
      intentTopics: Joi.array().items(Joi.string()).optional().messages({
        'array.base': 'Intent Topic must be an array of strings',
      }),
      intentScores: Joi.array().items(Joi.string()).optional().messages({
        'array.base': 'Intent Score must be an array of strings',
      }),
      technologies: Joi.array().items(Joi.string()).optional().messages({
        'array.base': 'Technologies must be an array of strings',
      }),
      companyDomains: Joi.array().items(Joi.string()).optional().messages({
        'array.base': 'Company domains must be an array of strings',
      }),
      linkedinUrl: Joi.array().items(Joi.string()).optional().messages({
        'array.base': 'Linkedin url must be an array of strings',
      }),
      keywords: Joi.array().items(Joi.string()).optional().messages({
        'array.base': 'Keywords must be an array of strings',
      }),
      employeeCount: Joi.array().items(Joi.number().integer()).optional().messages({
        'array.base': 'Employee count must be an array of integers',
        'number.base': 'Employee count must be a number',
      }),
      annualRevenue: Joi.array().items(Joi.number().integer()).optional().messages({
        'array.base': 'Annual revenue must be an array of integers',
        'number.base': 'Annual revenue must be a number',
      }),
      totalFunding: Joi.array().items(Joi.number().integer()).optional().messages({
        'array.base': 'Total funding must be an array of integers',
        'number.base': 'Total funding must be a number',
      }),
      matchMode: Joi.string().valid('all', 'any').default('all').optional().messages({
          'string.base': 'matchMode must be a string',
          'any.only': 'matchMode must be either "all" or "any"',
      }),
      page: Joi.number().integer().min(1).default(1).optional().messages({
        'number.base': 'Page number must be a number',
        'number.min': 'Page number must be at least 1',
      }),
      perPage: Joi.number().integer().min(1).max(100).default(10).optional().messages({
        'number.base': 'Per page must be a number',
        'number.min': 'Per page must be at least 1',
        'number.max': 'Per page must be at most 100',
      }),
    }).optional().messages({
      'object.base': 'Search parameters must be an object',
    })
  });

  const { error } = schema.validate({
    searchParams: req.body.searchParams,
  });

  if (error) {
    return res.status(400).json({ error: error.details[0].message });
  }

  next();
}

export function validateSearchComapnyLeads(req, res, next) {
  console.log('[Company Validator] Original request body:', JSON.stringify(req.body, null, 2));

  const schema = Joi.object({
    searchParams: Joi.object({
      locations: Joi.array().items(Joi.string()).optional().allow(null).allow(''),
      companyKeywords: Joi.array().items(Joi.string()).optional().allow(null).allow(''),
      domainNames: Joi.array().items(Joi.string()).optional().allow(null).allow(''),
      technologies: Joi.array().items(Joi.string()).optional().allow(null).allow(''),
      industryNames: Joi.array().items(Joi.string()).optional().allow(null).allow(''),
      annualRevenue: Joi.array().items(Joi.number()).optional().allow(null).allow(''),
      linkedinUrl: Joi.array().items(Joi.string()).optional().allow(null).allow('').messages({
        'array.base': 'Linkedin url must be an array of strings',
      }),
      employees: Joi.array().optional().allow('').allow(null),
      orgName: Joi.string().optional().allow('').allow(null),
      startFrom: Joi.number().integer().min(1).default(1).optional(),
      perPage: Joi.number().integer().min(1).max(100).default(25).optional()
    }).optional().messages({
      'object.base': 'Search parameters must be an object',
    })
  });

  // Clean up empty values before validation
  const cleanParams = {
    searchParams: {}
  };

  // Only include non-empty values
  if (req.body.searchParams) {
    Object.entries(req.body.searchParams).forEach(([key, value]) => {
      if (value !== '' && value !== null && !(Array.isArray(value) && value.length === 0)) {
        cleanParams.searchParams[key] = value;
      }
    });
  }

  console.log('[Company Validator] Cleaned params:', JSON.stringify(cleanParams, null, 2));

  const { error } = schema.validate(cleanParams);

  if (error) {
    console.log('[Company Validator] Validation error:', error.details[0].message);
    console.log('[Company Validator] Error details:', JSON.stringify(error.details, null, 2));
    return res.status(400).json({ error: error.details[0].message });
  }

  console.log('[Company Validator] Validation passed successfully');

  next();
}

export function validateLeadVerification(req, res, next) {
  const schema = Joi.object({
    email: Joi.string()
      .email()
      .required()
      .messages({
        'string.email': 'The provided value must be a valid email address',
        'any.required': 'Single email is required',
      })
  });
   
  const { error } = schema.validate(req.body);
   
  if (error) {
    return res.status(400).json({ error: error.details[0].message });
  }
   
  next();
}

export function validateEnrichment(req, res, next) {
  const schema = Joi.object({
    leadIds: Joi.array()
      .items(Joi.string().trim().required())
      .min(1)
      .max(100)
      .required()
      .messages({
        "array.base": "leadIds must be an array.",
        "array.min": "leadIds must contain at least one value.",
        'array.max': 'You can request up to 100 company domains at a time',
        "any.required": "leadIds field is required."
      }),
    type: Joi.string()
      .valid("linkedin", "phone", "domain", "email")
      .required()
      .messages({
        "any.only": "type must be one of: linkedin, phone, domain, email.",
        "any.required": "type field is required."
      }),
    page: Joi.number().integer().min(1).default(1),
    perPage: Joi.number().integer().min(1).max(100).default(25),
  });

  const { error } = schema.validate(req.body);

  if (error) {
    return res.status(400).json({
      error: error.details[0].message
    });
  }

  next();
}


