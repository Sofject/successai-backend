import Joi from 'joi';
import HttpErrors from 'http-errors';
import * as constants from '../constants.js';

function validateBody(schema) {
  return function (req, res, next) {
    const { error, value } = schema.validate(req.body, { stripUnknown: true, abortEarly: false });
    if (error) {
      const messages = {}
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
      const messages = {}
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

export const validateCreateWorkSpace = validateBody(
  Joi.object({
    name: Joi.string().trim().min(1).max(100).required()
      .messages({
        'string.empty': 'Workspace name is required',
        'string.min': 'Workspace name is required',
        'string.max': 'Workspace name must not exceed 100 characters',
        'any.required': 'Workspace name is required',
      }),
  })
);

export const validateUpdateWorkSpace = validateBody(
  Joi.object({
    name: Joi.string().trim().min(1).max(100)
      .messages({
        'string.empty': 'Workspace name cannot be empty',
        'string.max': 'Workspace name must not exceed 100 characters',
      }),
    timezone: Joi.string().trim()
      .messages({
        'string.empty': 'Timezone cannot be empty',
      }),
    timezoneOnly: Joi.boolean()
      .messages({
        'boolean.base': 'timezoneOnly must be a boolean',
      }),
  }).or('name', 'timezone', 'timezoneOnly')
    .messages({
      'object.missing': 'At least one of name, timezone, or timezoneOnly is required',
    })
);

export const validateUpdateWorkSpaceStatus = validateBody(
  Joi.object({
    workspaceId: Joi.string().regex(objectIdRegex).required()
      .messages({
        'string.empty': 'Workspace ID is required',
        'string.pattern.base': 'Workspace ID must be a valid 24-character ID',
        'any.required': 'Workspace ID is required',
      }),
  })
);

export const validateSendInvitation = validateBody(
  Joi.object({
    email: Joi.string().email().lowercase().required()
      .messages({
        'string.empty': 'Email is required',
        'string.email': 'Please provide a valid email address',
        'any.required': 'Email is required',
      }),
    role: Joi.string().valid(...Object.values(constants.WORKSPACE_ROLES).filter(role => role !== constants.WORKSPACE_ROLES.owner)).required()
      .messages({
        'string.empty': 'Role is required',
        'any.required': 'Role is required',
        'any.only': 'Role must be one of Admin, Editor, or Viewer',
      }),
  })
);

export const validateStatusInvitation = validateBody(
  Joi.object({
    token: Joi.string().required()
      .messages({
        'string.empty': 'Token is required',
        'any.required': 'Token is required',
      }),
    status: Joi.string().valid('accepted', 'declined').required()
      .messages({
        'string.empty': 'Status is required',
        'any.required': 'Status is required',
        'any.only': 'Status must be either accepted or declined',
      }),
  })
);

export const validateUpdateMemberRole = validateBody(
  Joi.object({
    role: Joi.string().valid(...Object.values(constants.WORKSPACE_ROLES).filter(role => role !== constants.WORKSPACE_ROLES.owner)).required()
      .messages({
        'string.empty': 'Role is required',
        'any.required': 'Role is required',
        'any.only': 'Role must be one of Admin, Editor, or Viewer',
      }),
  })
);

export const validateGetMembers = validateQuery(
  Joi.object({
    status: Joi.string().valid('pending', 'accepted', 'declined').required()
      .messages({
        'string.empty': 'Status is required',
        'any.required': 'Status is required',
        'any.only': 'Status must be one of pending, accepted, or declined',
      }),
    id: Joi.string().regex(objectIdRegex).required()
      .messages({
        'string.empty': 'Workspace ID is required',
        'string.pattern.base': 'Workspace ID must be a valid 24-character ID',
        'any.required': 'Workspace ID is required',
      }),
    page: Joi.number().integer().min(1).optional()
      .messages({
        'number.base': 'Page must be a number',
        'number.min': 'Page must be at least 1',
      }),
    limit: Joi.number().integer().min(1).max(100).optional()
      .messages({
        'number.base': 'Limit must be a number',
        'number.min': 'Limit must be at least 1',
        'number.max': 'Limit must not exceed 100',
      }),
    search: Joi.string().trim().optional(),
    sortBy: Joi.string().valid('createdAt', 'email', 'role').default('createdAt')
      .messages({
        'any.only': 'sortBy must be one of createdAt, email, or role',
      }),
    order: Joi.string().valid('asc', 'desc').default('desc')
      .messages({
        'any.only': 'Order must be either asc or desc',
      }),
  })
);

export const validateLeaveWorkspace = validateBody(
  Joi.object({
    email: Joi.string().email().lowercase().required()
      .messages({
        'string.empty': 'Email is required',
        'string.email': 'Please provide a valid email address',
        'any.required': 'Email is required',
      }),
    workspaceId: Joi.string().regex(objectIdRegex).required()
      .messages({
        'string.empty': 'Workspace ID is required',
        'string.pattern.base': 'Workspace ID must be a valid 24-character ID',
        'any.required': 'Workspace ID is required',
      }),
  })
);
