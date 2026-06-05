import Joi from 'joi';
import moment from 'moment';
import { CreateErrorResponse } from "../responseHelper.js";

export function validateGetCampaigns(req, res, next) {
  const { error } = Joi.object({
    skip: Joi.number().integer().min(0),
    limit: Joi.number().integer().min(1).max(50).required().messages({
      'number.max': 'The limit cannot be greater than 50.',
      'number.min': 'The limit cannot be less than 1.',
      'any.required': 'Limit is required',
    }),
  }).validate(req.query);
  if (error) {
    return res
      .status(400)
      .json(CreateErrorResponse(error.details[0].message));
  }
  next();
}

export function validateGetCampaign(req, res, next) {
  const { error } = Joi.object({
    campaignId: Joi.string().required(),
  }).validate(req.query);
  if (error) {
    return res
      .status(400)
      .json(CreateErrorResponse(error.details[0].message));
  }
  next();
}

export function validateSetCampaignName(req, res, next) {
  const { error } = Joi.object({
    campaignId: Joi.string().required(),
    name: Joi.string()
      .trim()
      .min(3)
      .max(150)
      .required()
      .messages({
        'any.required': 'Invalid campaign name',
        'string.empty': 'Invalid campaign name',
        'string.base': 'Name must be a string',
        'string.min': 'Name must be at least 3 characters long',
        'string.max': 'Name must not exceed 150 characters',
      }),
  }).validate(req.body);

  if (error) {
    return res
      .status(400)
      .json(CreateErrorResponse(error.details[0].message));
  }
  next();
}

export function validateCampaignAccount(req, res, next) {
  const { error } = Joi.object({
    campaignId: Joi.string().required(),
    email: Joi.string().trim().lowercase().email().empty("").required().messages({
      'any.required': 'Invalid Email',
      'string.base': 'Email must be a string',
    }),
  }).validate(req.body);
  if (error) {
    return res
      .status(400)
      .json(CreateErrorResponse(error.details[0].message));
  }
  next();
}

export function validateCampaignAccounts(req, res, next) {
  const { error } = Joi.object({
    campaignId: Joi.string().required(),
    accountList: Joi.array()
      .items(
        Joi.string().trim().lowercase().email().messages({
          'string.email': 'Each account must be a valid email address',
        })
      )
      .min(1)
      .required()
      .messages({
        'any.required': 'Account list not provided',
        'array.min': 'Account list must contain at least one email',
      }),
  }).validate(req.body);

  if (error) {
    return res
      .status(400)
      .json(CreateErrorResponse(error.details[0].message));
  }
  next();
}

export function validateUpdateCampaign(req, res, next) {
  const { error } = Joi.object({
    campaignId: Joi.string().required(),
  }).validate(req.body);
  if (error) {
    return res
      .status(400)
      .json(CreateErrorResponse(error.details[0].message));
  }
  next();
}

export function validateUpdateSchedule(req, res, next) {
  const schema = Joi.object({
    campaignId: Joi.string()
      .required()
      .messages({
        'any.required': 'Campaign ID is required',
        'string.base': 'Campaign ID must be a string',
      }),
    startDate: Joi.string()
      .pattern(/^(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])-\d{4}$/, 'mm-dd-yyyy')
      .custom((value, helpers) => {
        const date = moment(value, 'MM-DD-YYYY', true);
        if (!date.isValid()) {
          return helpers.error('date.base', { value });
        }
        if (date.isBefore(moment(), 'day')) {
          return helpers.error('date.min', { value });
        }
        return value;
      })
      .messages({
        'string.pattern.name': 'Invalid start date format. Expected format is MM-DD-YYYY',
        'date.base': 'Start date must be a valid date',
        'date.min': 'Start date cannot be in the past',
      }),
    endDate: Joi.date()
      .messages({
        'date.base': 'End date must be a valid date',
        'date.format': 'End date must be in ISO format',
      }),
    schedules: Joi.array()
      .min(1)
      .items(
        Joi.object({
          name: Joi.string()
            .required()
            .messages({
              'any.required': 'Schedule name is required',
              'string.base': 'Schedule name must be a string',
            }),
          days: Joi.object({
            1: Joi.boolean(),
            2: Joi.boolean(),
            3: Joi.boolean(),
            4: Joi.boolean(),
            5: Joi.boolean(),
            6: Joi.boolean().optional(),
            7: Joi.boolean().optional(),
          })
            .min(1)
            .required()
            .messages({
              'any.required': 'No days selected for schedule',
              'object.min': 'No days selected for schedule',
            }),
          timezone: Joi.string().required().messages({
            'any.required': 'Timezone not provided',
            'string.base': 'Timezone must be a string',
          }),
          timing: Joi.object({
            from: Joi.string()
              .pattern(/^([0-1]\d|2[0-3]):([0-5]\d)$/)
              .messages({
                'string.pattern.base': 'From time must be in HH:mm format',
              }),
            to: Joi.string()
              .pattern(/^([0-1]\d|2[0-3]):([0-5]\d)$/)
              .messages({
                'string.pattern.base': 'To time must be in HH:mm format',
              }),
          })
            .required()
            .and('from', 'to')
            .messages({
              'object.and': 'Invalid schedule timing provided',
              'any.required': 'Invalid schedule timing provided',
            }),
        })
      )
      .required()
      .messages({
        'any.required': 'No schedules provided',
        'array.min': 'No schedules provided',
      }),
  });

  const { error } = schema.validate(req.body);
  if (error) return res
    .status(400)
    .json(CreateErrorResponse(error.details[0].message));

  next();
}

export function validateCreateCampaign(req, res, next) {
  const schema = Joi.object({
    name: Joi.string().required().messages({
      'any.required': 'Campaign name is required',
      'string.base': 'Campaign name must be a string',
    }),
    timezone: Joi.string().required().messages({
      'any.required': 'Timezone not provided',
      'string.base': 'Timezone must be a string',
    }),
  });

  const { error } = schema.validate(req.body);
  if (error) {
    return res
      .status(400)
      .json(CreateErrorResponse(error.details[0].message));
  }

  next();
}

export function validateCreateSequance(req, res, next) {
  const schema = Joi.object({
    campaign: Joi.string().required().messages({
      'any.required': 'Campaign ID is required',
      'string.base': 'Campaign ID must be a string',
    }),
    subject: Joi.string().required().messages({
      'any.required': 'Subject is required',
      'string.base': 'Subject must be a string',
      'string.empty': 'Subject cannot be empty',
    }),
    body: Joi.string().required().messages({
      'any.required': 'Body is required',
      'string.base': 'Body must be a string',
      'string.empty': 'Body cannot be empty',
    }),
    type: Joi.string()
      .valid('email.scratch', 'linkedin.connect', 'linkedin.message', 'linkedin.inmail')
      .required()
      .messages({
        'any.required': 'Type is required',
        'string.base': 'Type must be a string',
        'any.only': 'Type must be one of: email.scratch, linkedin.connect, linkedin.message, linkedin.inmail',
      }),
    waitDays: Joi.number().integer().min(1).default(1).messages({
      'number.base': 'Wait days must be a number',
      'number.min': 'Wait days must be at least 1',
      'number.integer': 'Wait days must be an integer',
    }),
  });

  const { error } = schema.validate(req.body);
  if (error) {
    return res.status(400).json({ error: error.details[0].message });
  }

  next();
}

export function validateCreateVariants(req, res, next) {
  const schema = Joi.object({
    sequenceId: Joi.string().required().messages({
      'any.required': 'Sequence ID is required',
      'string.base': 'Sequence ID must be a string',
    }),
    subject: Joi.string().required().messages({
      'any.required': 'Subject is required',
      'string.base': 'Subject must be a string',
      'string.empty': 'Subject cannot be empty',
    }),
    body: Joi.string().required().messages({
      'any.required': 'Body is required',
      'string.base': 'Body must be a string',
      'string.empty': 'Body cannot be empty',
    }),
    type: Joi.string()
      .valid('email.scratch', 'linkedin.connect', 'linkedin.message', 'linkedin.inmail')
      .required()
      .messages({
        'any.required': 'Type is required',
        'string.base': 'Type must be a string',
        'any.only': 'Type must be one of: email.scratch, linkedin.connect, linkedin.message, linkedin.inmail',
      }),
  });

  const { error } = schema.validate(req.body);
  if (error) {
    return res.status(400).json({ error: error.details[0].message });
  }

  next();
}

export function validateUpdateSequence(req, res, next) {
  const schema = Joi.object({
    waitDays: Joi.number().integer().min(1).required().messages({
      'any.required': 'Wait days is required',
      'number.base': 'Wait days must be a number',
      'number.min': 'Wait days must be at least 1',
      'number.integer': 'Wait days must be an integer',
    }),
  });

  // Validate params
  const paramsSchema = Joi.object({
    id: Joi.string().required().messages({
      'any.required': 'Sequence ID is required',
      'string.base': 'Sequence ID must be a string',
    }),
  });

  const bodyValidation = schema.validate(req.body);
  if (bodyValidation.error) {
    return res.status(400).json({ error: bodyValidation.error.details[0].message });
  }

  const paramsValidation = paramsSchema.validate(req.params);
  if (paramsValidation.error) {
    return res.status(400).json({ error: paramsValidation.error.details[0].message });
  }

  next();
}

export function validateDeleteSequence(req, res, next) {
  const schema = Joi.object({
    sequenceId: Joi.string().required().messages({
      'any.required': 'Sequence ID is required',
      'string.base': 'Sequence ID must be a string',
    }),
  });

  const { error } = schema.validate(req.body);
  if (error) {
    return res.status(400).json({ error: error.details[0].message });
  }

  next();
}

export function validateDeleteVariant(req, res, next) {
  const schema = Joi.object({
    variantId: Joi.string().required().messages({
      'any.required': 'Variant ID is required',
      'string.base': 'Variant ID must be a string',
    }),
  });

  const { error } = schema.validate(req.body);
  if (error) {
    return res.status(400).json({ error: error.details[0].message });
  }

  next();
}