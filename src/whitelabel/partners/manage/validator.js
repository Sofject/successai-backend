import Joi from 'joi';

export function validatePartnerConfigurationDetails(req, res, next) {
  // Define the main schema
  const schema = Joi.object({
    partnerStatus: Joi.boolean().required().messages({
      'any.required': 'Partner Status is a mandatory field',
      'boolean.base': 'Partner Status must be a boolean value',
    }),
    userId: Joi.string()
    .pattern(/^[0-9a-fA-F]{24}$/)
    .required()
    .messages({
      'any.required': 'userId is a mandatory field',
      'string.pattern.base': 'userId must be a valid MongoDB ObjectId',
      'string.empty': 'userId cannot be empty',
    }),
    freeTrialExpiresAt: Joi.date()
      .allow(null)
      .optional()
      .messages({
        'date.base': 'freeTrialExpiresAt must be a valid date',
      }),
  });

  // Validate the request body with `abortEarly: false` to capture all errors
  const { error } = schema.validate(req.body, { abortEarly: false });

  if (error) {
    const combinedErrors = error.details.map((detail) => detail.message).join('; ');
    return res.status(400).send({ message: combinedErrors });
  }

  next();
}

export function validateAssignPlan(req, res, next) {
  // Define the main schema
  const schema = Joi.object({
    userId: Joi.string()
      .pattern(/^[0-9a-fA-F]{24}$/)
      .required()
      .messages({
        'any.required': 'userId is a mandatory field',
        'string.pattern.base': 'userId must be a valid MongoDB ObjectId',
        'string.empty': 'userId cannot be empty',
      }
    ),
    planId: Joi.string()
      .pattern(/^[0-9a-fA-F]{24}$/)
      .required()
      .messages({
        'any.required': 'planId is a mandatory field',
        'string.pattern.base': 'planId must be a valid MongoDB ObjectId',
        'string.empty': 'planId cannot be empty',
      }
    ),
    partnerId: Joi.string()
      .pattern(/^[0-9a-fA-F]{24}$/)
      .required()
      .messages({
        'any.required': 'partnerId is a mandatory field',
        'string.pattern.base': 'partnerId must be a valid MongoDB ObjectId',
        'string.empty': 'partnerId cannot be empty',
      }
    ),
  });

  // Validate the request body with `abortEarly: false` to capture all errors
  const { error } = schema.validate(req.body, { abortEarly: false });

  if (error) {
    const combinedErrors = error.details.map((detail) => detail.message).join('; ');
    return res.status(400).send({ message: combinedErrors });
  }

  next();
}

export function validatePartnerId(req, res, next) {
  // Define the main schema
  const schema = Joi.object({
    partnerId: Joi.string()
      .pattern(/^[0-9a-fA-F]{24}$/)
      .required()
      .messages({
        'any.required': 'partnerId is a mandatory field',
        'string.pattern.base': 'partnerId must be a valid MongoDB ObjectId',
        'string.empty': 'partnerId cannot be empty',
      }
    ),
  });

  // Validate the request body with `abortEarly: false` to capture all errors
  const { error } = schema.validate(req.body, { abortEarly: false });

  if (error) {
    const combinedErrors = error.details.map((detail) => detail.message).join('; ');
    return res.status(400).send({ message: combinedErrors });
  }

  next();
}
