import Joi from 'joi';
import HttpErrors from 'http-errors';
import { ManageSubUsersStatus,TeamMemberInvitationStatus } from './model.js';

const objectIdRegex = /^[0-9a-fA-F]{24}$/;

const permissionsSchema = Joi.object({
  manageSubUsers: Joi.string()
    .valid(...Object.values(ManageSubUsersStatus))
    .required(),
  assignedSubUsers: Joi.array().items(Joi.string().regex(objectIdRegex)),
  manageBranding: Joi.boolean().default(false),
  managePlans: Joi.boolean().default(false),
  manageTeamMembers: Joi.boolean().default(false),
})

function validateBody(schema) {
  return function (req, res, next) {
    const { error, value } = schema.validate(req.body, { stripUnknown: true });
    if (error) {
      throw new HttpErrors.BadRequest(error.details[0].message);
    }
    req.body = value;
    next()
  }
}

export const validateSendInvitation = validateBody(
  Joi.object({
    email: Joi.string().email().lowercase().required(),
    permissions: permissionsSchema.required(),
  })
)

export function validateInvitationStatus(req, res, next) {
  const { error } = Joi.object({
    token: Joi.string().required(),
    status: Joi.string().required(),
    partnerAccountId:Joi.string().required()
  }).validate(req.body);
  if (error) throw new HttpErrors.BadRequest(error.details[0].message);
  next();
}

export const validateUpdatePermissions = validateBody(
  Joi.object({
    permissions: permissionsSchema.required(),
  })
)


export function validateGetTeamMembers(req, res, next) {
  const queryParams = { ...req.query };

  if (queryParams.page) {
    queryParams.page = parseInt(queryParams.page, 10);
  }

  if (queryParams.limit) {
    queryParams.limit = parseInt(queryParams.limit, 10);
  }

  req.query = queryParams;

  const { error, value } = Joi.object({
    status: Joi.string().valid(...Object.values(TeamMemberInvitationStatus)).required(),
    search: Joi.string().optional(),
    sortBy: Joi.string().default('createdAt').optional(),
    order: Joi.string().valid('asc', 'desc').default('desc').optional(),
    page: Joi.number().integer().min(1).default(1).optional(),
    limit: Joi.number().integer().min(1).max(100).optional(),
    userType: Joi.string().optional(),
  }).validate(req.query);

  req.query = value;

  if (error) throw new HttpErrors.BadRequest(error.details[0].message);
  next();
}
