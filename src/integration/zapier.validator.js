import Joi from 'joi';
import HttpErrors from 'http-errors';

export function validateDataEnrichmentAction(req,res, next) {
  const { error } = Joi.object({
    api_key: Joi.string().required(),
    email: Joi.string().lowercase().email().required(),
    search_email_address: Joi.string().lowercase().email().required()
  }).validate(req.query);
  if (error) throw new HttpErrors.BadRequest(error.details[0].message);
  next();
}