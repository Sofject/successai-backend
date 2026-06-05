import Joi from 'joi';

export function validateSmtp(req, res, next) {
  const { error } = Joi.object({
    email: Joi.string().lowercase().email().required(),
    accountId: Joi.string().required(),
    }).validate(req.body);
  if (error) throw new HttpErrors.BadRequest(error.details[0].message);
  next();
}
