import Joi from 'joi';

export function validateAnalyticsCampaign(req, res, next) {
  const { error } = Joi.object({
    campaignId: Joi.string().required().messages({
      'any.required': 'Campaign_id is required',
    }),
  }).validate(req.query);
  if (error) {
    return res.status(400).json({ error: error.details[0].message });
  }
  next();
}

export function validateCountCampaign(req, res, next) {
  const { error } = Joi.object({
    campaignId: Joi.string().optional(),
    startDate: Joi.string().required().messages({
      'any.required': 'Start_date is required',
    }),
    endDate: Joi.string().optional()
  }).validate(req.query);
  if (error) {
    return res.status(400).json({ error: error.details[0].message });
  }
  next();
}

export function validateWarmupSummay(req, res, next) {
  const { error } = Joi.object({
    email: Joi.string().required().messages({
      'any.required': 'Email is required',
    }),
    startDate: Joi.string().required().messages({
      'any.required': 'Start_date is required',
    }),
    endDate: Joi.string().optional()
  }).validate(req.query);
  if (error) {
    return res.status(400).json({ error: error.details[0].message });
  }
  next();
}

export function validateCampaignEmailSent(req, res, next) {
  const { error } = Joi.object({
    email: Joi.string().optional(),
  }).validate(req.query);
  if (error) {
    return res.status(400).json({ error: error.details[0].message });
  }
  next();
}