import Joi from "joi";
import HttpErrors from "http-errors";
import { INBOXKIT, CONTACT_STATUS_RANK, MAILBOX_STATUS_MAP } from "../../inboxKit/config.js";

const OBJECT_ID_PATTERN = /^[0-9a-fA-F]{24}$/;
const PROVIDERS = Object.values(INBOXKIT.providers);

const ORDER_STATUSES = [
  ...new Set([
    ...Object.keys(CONTACT_STATUS_RANK),
    ...Object.values(MAILBOX_STATUS_MAP),
    "completed",
  ]),
];

function validateBody(schema) {
  return (req, _res, next) => {
    const { error, value } = schema.validate(req.body, {
      stripUnknown: true,
      abortEarly: false,
    });

    if (error) {
      const errors = {};
      for (const detail of error.details) {
        errors[detail.path.join(".")] = detail.message;
      }
      throw new HttpErrors.BadRequest(JSON.stringify(errors));
    }

    req.body = value;
    next();
  };
}

function validateQuery(schema) {
  return (req, _res, next) => {
    const { error, value } = schema.validate(req.query, {
      stripUnknown: true,
      abortEarly: false,
    });

    if (error) {
      const errors = {};
      for (const detail of error.details) {
        errors[detail.path.join(".")] = detail.message;
      }
      throw new HttpErrors.BadRequest(JSON.stringify(errors));
    }

    req.query = value;
    next();
  };
}

function validateParams(schema) {
  return (req, _res, next) => {
    const { error, value } = schema.validate(req.params, {
      stripUnknown: true,
      abortEarly: false,
    });

    if (error) {
      const errors = {};
      for (const detail of error.details) {
        errors[detail.path.join(".")] = detail.message;
      }
      throw new HttpErrors.BadRequest(JSON.stringify(errors));
    }

    req.params = value;
    next();
  };
}

const searchDomainQuerySchema = Joi.object({
  keyword: Joi.string().trim().min(1).max(100).required().messages({
    "string.empty": "keyword is required",
    "string.min": "keyword must be at least 1 character",
    "string.max": "keyword must not exceed 100 characters",
    "any.required": "keyword is required",
  }),
  provider: Joi.string()
    .valid(...PROVIDERS)
    .optional()
    .messages({ "any.only": `provider must be one of: ${PROVIDERS.join(", ")}` }),
  tlds: Joi.alternatives()
    .try(Joi.array().items(Joi.string().trim()), Joi.string().trim())
    .optional(),
  page: Joi.number().integer().min(1).default(1).messages({
    "number.min": "page must be at least 1",
  }),
  num: Joi.number().integer().min(1).max(100).default(10).messages({
    "number.min": "num must be at least 1",
    "number.max": "num must not exceed 100",
  }),
});

const checkDomainAvailabilityQuerySchema = Joi.object({
  domain: Joi.string().trim().min(3).max(253).required().messages({
    "string.empty": "domain is required",
    "string.min": "domain must be at least 3 characters",
    "string.max": "domain must not exceed 253 characters",
    "any.required": "domain is required",
  }),
});

const contactDetailSchema = Joi.object({
  firstName: Joi.string().trim().min(1).max(100).required().messages({
    "string.empty": "firstName is required",
    "any.required": "firstName is required",
  }),
  lastName: Joi.string().trim().min(1).max(100).required().messages({
    "string.empty": "lastName is required",
    "any.required": "lastName is required",
  }),
  email: Joi.string().trim().email().lowercase().required().messages({
    "string.email": "email must be a valid email address",
    "any.required": "email is required",
  }),
});

export const domainEntrySchema = Joi.object({
  domain: Joi.string().trim().min(3).max(253).required().messages({
    "string.empty": "domain is required",
    "any.required": "domain is required",
  }),
  provider: Joi.string()
    .valid(...PROVIDERS)
    .default("google")
    .messages({ "any.only": `provider must be one of: ${PROVIDERS.join(", ")}` }),
  forwardDomain: Joi.string().trim().max(253).allow("").optional(),
  extraDomains: Joi.array().items(Joi.string().trim().max(253)).optional(),
  contactDetails: Joi.array().items(contactDetailSchema).min(1).required().messages({
    "array.min": "At least one contact is required per domain",
    "any.required": "contactDetails is required",
  }),
});

const placeOrderBodySchema = Joi.object({
  user: Joi.string().trim().email().lowercase().required().messages({
    "string.email": "user must be a valid email address",
    "any.required": "user is required",
  }),
  workspace: Joi.string().pattern(OBJECT_ID_PATTERN).required().messages({
    "string.pattern.base": "workspace must be a valid ID",
    "any.required": "workspace is required",
  }),
  domains: Joi.array().items(domainEntrySchema).min(1).required().messages({
    "array.min": "At least one domain is required",
    "any.required": "domains is required",
  }),
  forwardDomain: Joi.string().trim().max(253).allow("").optional(),
  type: Joi.string().trim().optional(),
});

const getOrdersQuerySchema = Joi.object({
  ops: Joi.custom((value, helpers) => {
    if (value === undefined || value === null) return [];
    if (Array.isArray(value)) return value;
    if (typeof value === 'string') {
      try { const parsed = JSON.parse(value); if (Array.isArray(parsed)) return parsed; } catch {}
    }
    return helpers.error('any.invalid');
  }).optional().default([]),
  page: Joi.alternatives()
    .try(Joi.number().integer().min(1), Joi.string().valid("all"))
    .default(1),
  limit: Joi.number().integer().min(1).max(200).default(10).messages({
    "number.min": "limit must be at least 1",
    "number.max": "limit must not exceed 200",
  }),
  csv: Joi.any().optional(),
});

const getOrderUsersQuerySchema = Joi.object({
  limit: Joi.number().integer().min(1).max(200).default(10),
  page: Joi.number().integer().min(1).optional(),
  query: Joi.string().trim().max(200).optional(),
  status: Joi.string()
    .valid(...ORDER_STATUSES)
    .optional()
    .messages({ "any.only": `status must be one of: ${ORDER_STATUSES.join(", ")}` }),
  sortBy: Joi.string().trim().optional(),
});

const updateOrderStatusParamsSchema = Joi.object({
  orderId: Joi.string().trim().min(1).required().messages({
    "string.empty": "orderId is required",
    "any.required": "orderId is required",
  }),
});

const bulkOrderItemSchema = Joi.object({
  _id: Joi.string().pattern(OBJECT_ID_PATTERN).optional(),
  email: Joi.string().trim().email().lowercase().optional(),
}).or("_id", "email");

const updateOrderStatusBodySchema = Joi.object({
  email: Joi.string().trim().email().lowercase().optional().messages({
    "string.email": "email must be a valid email address",
  }),
  status: Joi.string().trim().optional(),
  updatedStatus: Joi.string().trim().optional(),
  orders: Joi.array().items(bulkOrderItemSchema).optional(),
  msg: Joi.string().trim().max(500).allow("").optional(),
}).or("status", "updatedStatus");

export const validateSearchDomain = validateQuery(searchDomainQuerySchema);

export const validateCheckDomainAvailability = validateQuery(
  checkDomainAvailabilityQuerySchema
);

export const validatePlaceOrder = validateBody(placeOrderBodySchema);

export const validateGetOrders = validateQuery(getOrdersQuerySchema);

export const validateGetOrderUsers = validateQuery(getOrderUsersQuerySchema);

export const validateUpdateOrderStatusParams = validateParams(
  updateOrderStatusParamsSchema
);

export const validateUpdateOrderStatusBody = validateBody(
  updateOrderStatusBodySchema
);
