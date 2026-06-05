import Joi from "joi";
import HttpErrors from "http-errors";
import Roles from "./enum/roles.enum.js";

const objectId = Joi.string().hex().length(24);

const OBJECT_ID_PATTERN = /^[0-9a-fA-F]{24}$/;

function objectIdItem(fieldName) {
  return Joi.string()
    .trim()
    .pattern(OBJECT_ID_PATTERN)
    .messages({
      "string.pattern.base": `${fieldName} must contain valid MongoDB ObjectIds`,
      "string.empty": `${fieldName} cannot contain empty values`,
    });
}

export function validateToken(req, res, next) {
  const { error } = Joi.object({
    id: objectId.required(),
  }).validate(req.body);
  if (error) throw new HttpErrors.BadRequest(error.details[0].message);
  next();
}

export function validateRegister(req, res, next) {
  const { error } = Joi.object({
    name: Joi.object({
      first: Joi.string().required(),
      last: Joi.string().required(),
    }).required(),
    email: Joi.string().email().lowercase().required(),
    password: Joi.string().min(8).required(),
    role: Joi.string().valid(...Object.values(Roles)),
  }).validate(req.body);
  if (error) throw new HttpErrors.BadRequest(error.details[0].message);
  next();
}

export function validateVerify(req, res, next) {
  const { error } = Joi.object({
    token: Joi.string().required(),
  }).validate(req.body);
  if (error) throw new HttpErrors.BadRequest(error.details[0].message);
  next();
}

export function validateLogin(req, res, next) {
  const { error } = Joi.object({
    email: Joi.string().email().required(),
    password: Joi.string().required(),
  }).validate(req.body);
  if (error) throw new HttpErrors.BadRequest(error.details[0].message);
  next();
}

export function validateGetUsers(req, res, next) {
  const { error } = Joi.object({
    search: Joi.string(),
    sortBy: Joi.string(),
    order: Joi.string(),
    page: Joi.number().integer().min(0),
    limit: Joi.number().integer().min(0).max(100),
    userType: Joi.string(),
    start: Joi.number().integer().min(0),
    end: Joi.number().integer().min(0),
  }).validate(req.query);
  if (error) throw new HttpErrors.BadRequest(error.details[0].message);
  next();
}

export function validateUpdatePassword(req, res, next) {
  const { error } = Joi.object({
    currentPassword: Joi.string().required(),
    newPassword: Joi.string().min(8).required(),
    confirmNewPassword: Joi.ref("newPassword"),
  }).validate(req.body);
  if (error) throw new HttpErrors.BadRequest(error.details[0].message);
  next();
}

export function validateUpdate(req, res, next) {
  const { error } = Joi.object({
    name: Joi.object({
      first: Joi.string(),
      last: Joi.string(),
    }).required(),
  }).validate(req.body);
  if (error) throw new HttpErrors.BadRequest(error.details[0].message);
  next();
}

export function validateAppSumoRegister(req, res, next) {
  const { error } = Joi.object({
    username: Joi.string().lowercase().required(),
    password: Joi.string().min(8).required(),
  }).validate(req.body);
  if (error) throw new HttpErrors.BadRequest(error.details[0].message);
  next();
}

export function validateAddCoupons(req, res, next) {
  const { error } = Joi.object({
    priceId: Joi.string().required(),
    coupons: Joi.array().items(Joi.string())
  }).validate(req.body);
  if (error) throw new HttpErrors.BadRequest(error.details[0].message);
  next();
}

export function validateUserIdParam(req, res, next) {
  const { error } = Joi.object({
    id: objectId.required(),
  }).validate(req.params);
  if (error) throw new HttpErrors.BadRequest(error.details[0].message);
  next();
}

export function validateTogglePartnerAiSuperSearch(req, res, next) {
  const { error } = Joi.object({
    partnerId: Joi.string().required().messages({
      'string.empty': 'Partner ID is required',
      'any.required': 'Partner ID is required'
    }),
    enabled: Joi.boolean().required().messages({
      'boolean.base': 'Enabled must be a boolean value',
      'any.required': 'Enabled field is required'
    })
  }).validate(req.body);
  
  if (error) throw new HttpErrors.BadRequest(error.details[0].message);
  next();
}


export function validateDeleteBlocklist(req, res, next) {
  const { error } = Joi.object({
    lists: Joi.array().items(objectIdItem("lists")).default([]),
    selectAll: Joi.boolean(),
    allSelected: Joi.boolean(),
    excludedIds: Joi.array().items(objectIdItem("excludedIds")).default([]),
    includedIds: Joi.array().items(objectIdItem("includedIds")).default([]),
  }).validate(req.body);

  if (error) throw new HttpErrors.BadRequest(error.details[0].message);
  next();
}
