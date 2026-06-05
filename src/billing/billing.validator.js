import Joi from 'joi';
import HttpErrors from 'http-errors';
import { domainEntrySchema } from '../DFYInfraSetUp/middleware/DFYInfraSetUp.validators.js';

function validateBody(schema) {
  return (req, _res, next) => {
    const { error, value } = schema.validate(req.body, {
      stripUnknown: true,
      abortEarly: false,
    });

    if (error) {
      const messages = error.details.map((d) => d.message).join("; ");
      throw new HttpErrors.BadRequest(messages);
    }

    req.body = value;
    next();
  };
}

export function validateUpdatePlan(req, res, next) {
  const { error } = Joi.object({
    basePlans: Joi.array().items(
      Joi.object({
        priceId: Joi.string().required(),
        quantity: Joi.number().integer().min(1).default(1),
        category: Joi.string().optional()
      })
    ).required(),
    addOns: Joi.array().items(
      Joi.object({
        priceId: Joi.string().required(),
        quantity: Joi.number().integer().min(1).default(1)
      })
    ).default([]),
    planName: Joi.string().required(),
    paymentMethodId: Joi.string().optional(),
    workspaceId: Joi.string().optional(),
    paymentMethodType:Joi.string().required(),
    promoCode: Joi.string().optional().allow('', null),
    couponCode: Joi.string().optional().allow('', null),
  }).validate(req.body);
  
  if (error) throw new HttpErrors.BadRequest(error.details[0].message);
  next();
}

export function validatePaymentMethodId(req, res, next) {
  const { error } = Joi.object({
    paymentMethodId: Joi.string().required(),
  }).validate(req.body);

  if (error) throw new HttpErrors.BadRequest(error.details[0].message);
  next();
}

const createDomainSubscriptionSchema = Joi.object({
  userEmail: Joi.string().trim().email().lowercase().required(),
  domains: Joi.array().items(domainEntrySchema).min(1).required(),
  type: Joi.string().valid("google", "microsoft").default("google"),
  forwardDomain: Joi.string().trim().max(253).allow("").optional(),
  extraDomains: Joi.array().items(Joi.string().trim().max(253)).optional(),
  paymentMethodId: Joi.string().trim().required(),
  paymentMethodType: Joi.string().trim().optional(),
});

export const validateCreateDomainSubscription = validateBody(createDomainSubscriptionSchema);