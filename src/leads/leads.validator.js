import Joi from 'joi';
import HttpErrors from 'http-errors';
import moment from 'moment';

export function validateFindLeads(req, res, next) {
  const { error } = Joi.object({
    all_results: Joi.boolean(),
    start: Joi.number().integer().min(1),
    end: Joi.number().integer().min(1),
    page_size: Joi.number().integer(),
    query: Joi.object().required(),
    totalSelected: Joi.number(),
    tabType: Joi.string(),
    search_after: Joi.array()
  }).validate(req.body);
  if (error) throw new HttpErrors.BadRequest(error.details[0].message);
  next();
}

export function validateCreateSearch(req, res, next) {
  const { error } = Joi.object({
    name: Joi.string().required(),
    query: Joi.object().required(),
    category: Joi.string().required(),
  }).validate(req.body);
  if (error) throw new HttpErrors.BadRequest(error.details[0].message);
  next();
}

export function validateUpdateSearch(req, res, next) {
  const { error } = Joi.object({
    name: Joi.string(),
    query: Joi.object(),
  }).validate(req.body);
  if (error) throw new HttpErrors.BadRequest(error.details[0].message);
  next();
}

export function validateAddLeadsToCampaign(req, res, next) {
  const { error } = Joi.object({
    name: Joi.string().optional(),
    campaignId: Joi.string().required(),
    leads: Joi.array().min(1).required(),
    checkDuplicates: Joi.boolean(),
    workspaceId: Joi.string().required(),
    useBounce: Joi.boolean(),
    dataSelected: Joi.array(),
    batchId: Joi.string(),
    all_results: Joi.boolean(),
    start: Joi.number().integer().min(1),
    end: Joi.number().integer().min(1),
    totalSelected: Joi.number().integer().min(1),
    rangeValue: Joi.number().integer().min(1),
    page_size: Joi.number().integer().min(1),
    query: Joi.object().required(),
    phoneNumber: Joi.boolean(),
  }).validate(req.body);
  if (error) throw new HttpErrors.BadRequest(error.details[0].message);
  next();
}

export function validateAddToList(req, res, next) {
  const { error } = Joi.object({
    listId: Joi.string().required(),
    checkDuplicates: Joi.boolean(),
    dataSelected: Joi.array(),
    batchId: Joi.string(),

    leads: Joi.array().items(Joi.string()).required(),
    workspaceId: Joi.string().required()
  }).validate(req.body);

  if (error) throw new HttpErrors.BadRequest(error.details[0].message);
  next();
}

export function validateFindLeadById(req, res, next) {
  const { error } = Joi.object({
    id: Joi.string().required(),
  }).validate(req.params);
  if (error) throw new HttpErrors.BadRequest(error.details[0].message);
  next();
}

export function validateLeadUsageDateRange(req, res, next) {
   if (!req.query || Object.keys(req.query).length === 0) {
    return res.status(400).json({
      error: "startDate or endDate query params are required",
    });
  }

  const { error, value } = Joi.object({
    startDate: Joi.string()
      .pattern(/^\d{2}-\d{2}-\d{4}$/)
      .optional()
      .messages({
        'string.pattern.base': 'Start date must be in MM-DD-YYYY format',
      }),
    endDate: Joi.string()
      .pattern(/^\d{2}-\d{2}-\d{4}$/)
      .optional()
      .messages({
        'string.pattern.base': 'End date must be in MM-DD-YYYY format',
      }),
  }).validate(req.query);

  if (error) {
    return res.status(400).json({ error: error.details[0].message });
  }

  // Business logic validation
  if (value.startDate || value.endDate) {
    const startDate = value.startDate ? moment(value.startDate, 'MM-DD-YYYY') : null;
    const endDate = value.endDate ? moment(value.endDate, 'MM-DD-YYYY') : null;

    if (startDate && !startDate.isValid()) {
      return res.status(400).json({ error: 'Invalid start date. Please use MM-DD-YYYY format' });
    }
    if (endDate && !endDate.isValid()) {
      return res.status(400).json({ error: 'Invalid end date. Please use MM-DD-YYYY format' });
    }

    const today = moment().startOf('day');
    if (startDate && startDate.isAfter(today)) {
      return res.status(400).json({ error: 'Start date cannot be in the future' });
    }
    if (endDate && endDate.isAfter(today)) {
      return res.status(400).json({ error: 'End date cannot be in the future' });
    }

    if (startDate && endDate && endDate.isBefore(startDate)) {
      return res.status(400).json({ error: 'End date must be greater than or equal to start date' });
    }
  }

  next();
}


export const validateSearchQuery = (req, res, next) => {
  const schema = Joi.object({
    query: Joi.string()
      .required()
      .max(500)
      .custom((value, helpers) => {
        const words = value.trim().split(/\s+/).filter(Boolean);
        if (words.length < 3) {
          return helpers.error("query.minWords");
        }
        return value;
      })
      .messages({
        "any.required": "Query is required",
        "string.base": "Query is required",
        "string.max": "Query too long. Maximum 500 characters allowed",
        "query.minWords": "Query must contain at least 3 words",
      }),
  }).unknown(true); // ✅ allows additional keys like "alignment"

  const { error, value } = schema.validate(req.body);

  if (!error) {
    req.body = value; // preserves unknown keys
    return next();
  }

  const msg = error.details[0].message;

  const responses = {
    "Query is required": {
      error: "Query is required",
      userFriendlyMessage: "Please enter a search query.",
    },
    "Query must contain at least 3 words": {
      error: msg,
      userFriendlyMessage:
        'Please enter a search query with at least 3 words (e.g., "developers in USA").',
    },
    "Query too long. Maximum 500 characters allowed": {
      error: msg,
      userFriendlyMessage:
        "Your search query is too long. Please keep it under 500 characters.",
    },
  };

  return res.status(400).send({
    success: false,
    ...(responses[msg] || { error: msg }),
  });
};

export const validateClearSearches = (req, res, next) => {
  const schema = Joi.object({
    type: Joi.string().valid("saved", "recent").insensitive().required(),
    alignment: Joi.string().valid("people", "companies").insensitive().optional(),
  });

  const { error, value } = schema.validate(req.query);

  if (error) {
    return res.status(400).json({
      success: false,
      message: error.details[0].message,
    });
  }

  req.query = value; // sanitized values
  next();
};


