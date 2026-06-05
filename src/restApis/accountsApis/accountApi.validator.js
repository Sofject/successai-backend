import Joi from 'joi';
import { CreateErrorResponse } from "../responseHelper.js";

export function validateGetAccounts(req, res, next) {
    const { error } = Joi.object({
        skip: Joi.number().integer().min(0).optional(),
        limit: Joi.number().integer().min(0).max(50).optional().messages({
          'number.max': 'The limit cannot be greater than 50.',
        }),
    }).validate(req.query);
    if (error) {
        return res.status(400).json({ error: error.details[0].message });
    }
    next();
}

export function validateGetAccountEmail(req, res, next) {
    const { error } = Joi.object({
        email: Joi.string().required(),
    }).validate(req.query);
    if (error) {
        return res.status(400).json({ error: error.details[0].message });
    }
    next();
}

export function validateVital(req, res, next) {
  const { error } = Joi.object({
    accounts: Joi.array().items(Joi.string().lowercase().email()).min(1).required().messages({
      'any.required': 'Account list not provided',
      'array.min': 'Account list not provided',
    }),
  }).validate(req.body);
  if (error) {
    return res
      .status(400)
      .json(CreateErrorResponse(error.details[0].message));
  }
  next();
}

export function validateEnableAndPauseWarmup(req, res, next) {
  const { error } = Joi.object({
    email: Joi.string().email().required(),
  }).validate(req.body);

  if (error) {
    return res
      .status(400)
      .json(CreateErrorResponse(error.details[0].message));
  }
  next();
}

export function validateDeleteAccount(req, res, next) {
  const { error } = Joi.object({
    emails: Joi.array().items(Joi.string().lowercase().email()).min(1).required().messages({
      'any.required': 'Email list not provided',
      'array.min': 'Email list not provided',
    }),
  }).validate(req.body);

  if (error) {
    return res
      .status(400)
      .json(CreateErrorResponse(error.details[0].message));
  }
  next();
}