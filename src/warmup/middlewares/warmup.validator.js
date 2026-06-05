import Joi from 'joi';
import HttpErrors from 'http-errors';

function validateBody(schema) {
  return function (req, res, next) {
    const { error, value } = schema.validate(req.body, { stripUnknown: true, abortEarly: false });
    if (error) {
      const messages = {};
      error.details.forEach((d) => {
        messages[d.path.join('.')] = d.message;
      });
      throw new HttpErrors.BadRequest(messages);
    }
    req.body = value;
    next();
  };
}

function validateQuery(schema) {
  return function (req, res, next) {
    const { error, value } = schema.validate(req.query, { stripUnknown: true, abortEarly: false });
    if (error) {
      const messages = {};
      error.details.forEach((d) => {
        messages[d.path.join('.')] = d.message;
      });
      throw new HttpErrors.BadRequest(messages);
    }
    req.query = value;
    next();
  };
}

const objectIdRegex = /^[0-9a-fA-F]{24}$/;

export const validateBlockListEmail = validateBody(
  Joi.object({
    type: Joi.string().valid('Manual', 'CSV', 'Google', 'Google_Link').required()
      .messages({
        'string.empty': 'Type is required',
        'any.required': 'Type is required',
        'any.only': 'Type must be one of Manual, CSV, Google, or Google_Link',
      }),
    blockData: Joi.array().items(Joi.string()).optional()
      .messages({
        'array.base': 'Block data must be an array',
        'array.includes': 'Each block data item must be a string',
      }),
    link: Joi.string().when('type', {
      is: 'Google_Link',
      then: Joi.required(),
      otherwise: Joi.optional(),
    })
      .messages({
        'string.empty': 'Google sheet link is required',
        'any.required': 'Google sheet link is required when type is Google_Link',
      }),
    listType: Joi.string().valid('email', 'domain').required()
      .messages({
        'string.empty': 'List type is required',
        'any.required': 'List type is required',
        'any.only': 'List type must be either email or domain',
      }),
    admin: Joi.boolean().optional()
      .messages({
        'boolean.base': 'Admin must be a boolean value',
      }),
  })
);

export const validateGetBlocklist = validateQuery(
  Joi.object({
    limit: Joi.number().integer().min(1).optional().messages({
        'number.base': 'Limit must be a number',
        'number.integer': 'Limit must be an integer',
        'number.min': 'Limit must be at least 1',
      }),
    offset: Joi.number().integer().min(0).default(0)
      .messages({
        'number.base': 'Offset must be a number',
        'number.integer': 'Offset must be an integer',
        'number.min': 'Offset must be at least 0',
      }),
    search: Joi.string().trim().allow('').optional()
      .messages({
        'string.base': 'Search must be a string',
      }),
    listType: Joi.string().valid('email', 'domain').required()
      .messages({
        'string.empty': 'List type is required',
        'any.required': 'List type is required',
        'any.only': 'List type must be either email or domain',
      }),
  })
);

export const validateDuplicateCheck = validateBody(
  Joi.object({
    data: Joi.array().items(Joi.string()).min(1).required()
      .messages({
        'array.base': 'Data must be an array',
        'array.min': 'Data must contain at least one item',
        'array.includes': 'Each data item must be a string',
        'any.required': 'Data is required',
      }),
  })
);

export const validateDeleteBlockList = validateBody(
  Joi.object({
    list: Joi.array().items(Joi.string().regex(objectIdRegex)).min(1)
      .when('deleteAll', {
        is: true,
        then: Joi.optional(),
        otherwise: Joi.required(),
      })
      .messages({
        'array.base': 'List must be an array',
        'array.min': 'List must contain at least one item',
        'any.required': 'List is required when not delete All',
        'string.pattern.base': 'Each list item must be a valid 24-character ID',
      }),
    deleteAll: Joi.boolean().optional()
      .messages({
        'boolean.base': 'deleteAll must be a boolean value',
      }),
    listType: Joi.string().valid('email', 'domain').when('deleteAll', {
      is: true,
      then: Joi.required(),
      otherwise: Joi.optional(),
    })
      .messages({
        'string.empty': 'List type is required',
        'any.required': 'List type is required when deleteAll is true',
        'any.only': 'List type must be either email or domain',
      }),
  }).or('list', 'deleteAll')
    .messages({
      'object.missing': 'Either list or deleteAll must be provided',
    })
);
