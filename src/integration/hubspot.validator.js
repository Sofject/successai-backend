import Joi from 'joi';
import HttpErrors from 'http-errors';

export function validateHubspotWebHook(req, res, next) {
  const propertyRelatedEvents = [
    'contact.creation',
    'contact.propertyChange',
    'company.propertyChange',
    'deal.propertyChange'
  ];

  const optionalIfPropertyEvent = Joi.string()
    .when('subscriptionType', {
      is: Joi.valid(...propertyRelatedEvents),
      then: Joi.optional(),
      otherwise: Joi.required(),
    });

  const schema = Joi.object({
    appId: Joi.number().required(),
    eventId: Joi.number().required(),
    subscriptionId: Joi.number().required(),
    portalId: Joi.number().required(),
    occurredAt: Joi.number().required(),
    subscriptionType: Joi.string().required(),
    attemptNumber: Joi.number().required(),
    objectId: Joi.number().required(),
    changeSource: Joi.string().required(),
    propertyName: optionalIfPropertyEvent,
    propertyValue: optionalIfPropertyEvent,
    sourceId: Joi.required(),
  });

  const { error } = schema.validate(req.body[0]);
  if (error) throw new HttpErrors.BadRequest(error.details[0].message);
  next();
}