import Joi from 'joi';

// Reusable MongoDB ObjectId pattern
const OBJECT_ID_PATTERN = /^[0-9a-fA-F]{24}$/;

// Reusable ObjectId schema
const objectIdSchema = (fieldName) =>
  Joi.string()
    .pattern(OBJECT_ID_PATTERN)
    .required()
    .messages({
      'any.required': `${fieldName} is a mandatory field`,
      'string.pattern.base': `${fieldName} must be a valid MongoDB ObjectId`,
      'string.empty': `${fieldName} cannot be empty`,
    });

/**
 * Validate plan ID parameter
 */
export function validatePlanId(req, res, next) {
  const schema = Joi.object({
    id: objectIdSchema('id'),
  });

  const { error } = schema.validate(req.params, { abortEarly: false });

  if (error) {
    const combinedErrors = error.details.map((detail) => detail.message).join('; ');
    return res.status(400).send({ message: combinedErrors });
  }

  next();
}

/**
 * Validate user ID parameter
 */
export function validateUserId(req, res, next) {
  const schema = Joi.object({
    userId: objectIdSchema('userId'),
  });

  // Check both params and body for userId
  const data = req.params.userId ? req.params : req.body;

  const { error } = schema.validate(data, { abortEarly: false, allowUnknown: true });

  if (error) {
    const combinedErrors = error.details.map((detail) => detail.message).join('; ');
    return res.status(400).send({ message: combinedErrors });
  }

  next();
}

/**
 * Validate update plan request
 */
export function validateUpdatePlan(req, res, next) {
  const paramsSchema = Joi.object({
    id: objectIdSchema('id'),
  });

  const bodySchema = Joi.object({
    planName: Joi.string().min(1).max(100).optional(),
    activeLeads: Joi.number().integer().min(0).optional(),
    monthlyEmails: Joi.number().integer().min(0).optional(),
    aiWriterCredits: Joi.number().integer().min(0).optional(),
    leadsCredits: Joi.number().integer().min(0).optional(),
    linkedinCredits: Joi.number().integer().min(0).optional(),
    dailyLeadLimit: Joi.number().integer().min(0).optional(),
    emailAccountsLimit: Joi.number().integer().min(0).optional(),
    bounceCredit: Joi.number().integer().min(0).optional(),
    savedContacts: Joi.number().integer().min(0).optional(),
    dealPipeline: Joi.number().integer().min(0).optional(),
    dataEnrichmentCredits: Joi.number().integer().min(0).optional(),
    buyerIntendDataTopiscs: Joi.number()
      .integer()
      .min(0)
      .max(12)
      .optional()
      .messages({
        'number.max': 'Intend Data Topics cannot exceed 12',
      }),
    yearlyPrice: Joi.number().precision(2).min(0).optional(),
  }).min(1); // At least one field must be provided for update

  // Validate params
  const paramsValidation = paramsSchema.validate(req.params, { abortEarly: false });
  if (paramsValidation.error) {
    const combinedErrors = paramsValidation.error.details
      .map((detail) => detail.message)
      .join('; ');
    return res.status(400).send({ message: combinedErrors });
  }

  // Validate body
  const bodyValidation = bodySchema.validate(req.body, { abortEarly: false });
  if (bodyValidation.error) {
    const combinedErrors = bodyValidation.error.details
      .map((detail) => detail.message)
      .join('; ');
    return res.status(400).send({ message: combinedErrors });
  }

  next();
}

export function validateCreatePlan(req, res, next) {
  const isUpdate = req.method === 'PUT' || req.method === 'PATCH';

  const numberField = () =>
    isUpdate ? Joi.number().min(0).default(0) : Joi.number().min(0).required();

  const schema = Joi.object({
    planName: Joi.string().min(1).max(100).required(),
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
    dataEnrichmentCredits: numberField(),
    buyerIntendDataTopiscs: numberField()
      .max(12)
      .messages({
        'number.max': 'Intend Data Topics cannot exceed 12',
      }),
    yearlyPrice: Joi.number().precision(2).min(0).required(),
  });

  const { error } = schema.validate(req.body, { abortEarly: false });

  if (error) {
    const combinedErrors = error.details.map((detail) => detail.message).join('; ');
    return res.status(400).send({ message: combinedErrors });
  }

  next();
}

export function validateAssignPlan(req, res, next) {
  const schema = Joi.object({
    partnerId: objectIdSchema('partnerId'),
    planId: objectIdSchema('planId'),
  });

  const { error } = schema.validate(req.params, { abortEarly: false });

  if (error) {
    const combinedErrors = error.details.map((detail) => detail.message).join('; ');
    return res.status(400).send({ message: combinedErrors });
  }

  next();
}

export function validateRemovePlan(req, res, next) {
  const schema = Joi.object({
    partnerId: objectIdSchema('partnerId'),
  });

  const { error } = schema.validate(req.params, { abortEarly: false });

  if (error) {
    const combinedErrors = error.details.map((detail) => detail.message).join('; ');
    return res.status(400).send({ message: combinedErrors });
  }

  next();
}