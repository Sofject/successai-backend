import Joi from 'joi';

export function validateAssignPlan(req, res, next) {
  const schema = Joi.object({
    subUserId: Joi.string()
      .pattern(/^[0-9a-fA-F]{24}$/)
      .required()
      .messages({
        'any.required': 'userId is a mandatory field',
        'string.pattern.base': 'userId must be a valid MongoDB ObjectId',
        'string.empty': 'userId cannot be empty',
      }),
    planId: Joi.string()
      .pattern(/^[0-9a-fA-F]{24}$/)
      .required()
      .messages({
        'any.required': 'planId is a mandatory field',
        'string.pattern.base': 'planId must be a valid MongoDB ObjectId',
        'string.empty': 'planId cannot be empty',
      }),
  });

  const { error } = schema.validate(req.params, { abortEarly: false });

  if (error) {
    const combinedErrors = error.details.map((detail) => detail.message).join('; ');
    return res.status(400).send({ message: combinedErrors });
  }

  next();
}
