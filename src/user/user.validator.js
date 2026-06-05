import Joi from 'joi';
import HttpErrors from 'http-errors';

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

export function validateUpdateCompanyInfo(req, res, next) {
  const { error } = Joi.object({
    companyName: Joi.string().allow('', null),
    companyAddress: Joi.string().allow('', null),
    phoneNumber: Joi.string().allow('', null),
  }).validate(req.body);
  if (error) throw new HttpErrors.BadRequest(error.details[0].message);
  next();
}

export function validateSendEmailVerifyCode(req, res, next) {
  const { error } = Joi.object({
    email: Joi.string().required(),
  }).validate(req.body);
  if (error) throw new HttpErrors.BadRequest(error.details[0].message);
  next();
}
export function validateReplyEmailCode(req, res, next) {
  const { error } = Joi.object({
    code: Joi.string().required(),
  }).validate(req.body);
  if (error) throw new HttpErrors.BadRequest(error.details[0].message);
  next();
}

export function validateUpdateEmail(req, res, next) {
  const { error } = Joi.object({
    code: Joi.string().required(),
    email: Joi.string().required(),
  }).validate(req.body);
  if (error) throw new HttpErrors.BadRequest(error.details[0].message);
  next();
}

export function validateUpdatePassword(req, res, next) {
  const { error } = Joi.object({
    currentPassword: Joi.string().required(),
    newPassword: Joi.string().min(8).required(),
    confirmNewPassword: Joi.ref('newPassword'),
  }).validate(req.body);
  if (error) throw new HttpErrors.BadRequest(error.details[0].message);
  next();
}

export function validateResetPassword(req, res, next) {
  const { error } = Joi.object({
    id: Joi.string().required(),
    newPassword: Joi.string().min(8).required(),
    confirmNewPassword: Joi.ref('newPassword'),
  }).validate(req.body);
  if (error) throw new HttpErrors.BadRequest(error.details[0].message);
  next();
}

export function validateGetLoginUser(req, res, next) {
  const { error } = Joi.object({
    email: Joi.string().email().required(),
    password: Joi.string().required(),
  }).validate(req.body);
  if (error) throw new HttpErrors.BadRequest(error.details[0].message);
  next();
}

export function validateCheckEmail(req, res, next) {
  const { error } = Joi.object({
    email: Joi.string().email().required(),
  }).validate(req.body);
  if (error) throw new HttpErrors.BadRequest(error.details[0].message);
  next();
}

export function validateSendOtpInEmail(req, res, next) {
  const { error } = Joi.object({
    email: Joi.string().email().required(),
  }).validate(req.body);
  if (error) throw new HttpErrors.BadRequest(error.details[0].message);
  next();
}

export function validateVerifyOtpInEmail(req, res, next) {
  const { error } = Joi.object({
    email: Joi.string().email().required(),
    code: Joi.string().required(),
  }).validate(req.body);
  if (error) throw new HttpErrors.BadRequest(error.details[0].message);
  next();
}

export function validateGoogleLogin(req, res, next) {
  const { error } = Joi.object({
    token: Joi.string().required(),
  }).validate(req.body);
  if (error) throw new HttpErrors.BadRequest(error.details[0].message);
  next();
}

export function validateMarketingSignup(req, res, next) {
  const schema = Joi.object({
    email: Joi.string().email().required(),
    name: Joi.object({
      first: Joi.string().allow('').optional(),
      last: Joi.string().allow('').optional(),
    }).optional(),
    password: Joi.string().allow('').optional(),
    sumo: Joi.string().allow('').optional(),
  });
  const { error } = schema.validate(req.body);
  if (error) {
    throw new HttpErrors.BadRequest(error.details[0].message);
  }

  next();
}

export function validateOnboardingData(req, res, next) {
  const { error } = Joi.object({
    firstName: Joi.string().allow(null, ''),
    lastName: Joi.string().allow(null, ''),
    companyName: Joi.string().allow(null, ''),
    role: Joi.string().allow(null, ''),
    industry: Joi.string().allow(null, ''),
    companySize: Joi.string().allow(null, ''),
    referralSource: Joi.string().allow(null, ''),
  }).validate(req.body);
  if (error) throw new HttpErrors.BadRequest(error.details[0].message);
  next();
}

export function validateTourUpdate(req, res, next) {
  const { error } = Joi.object({
    tourName: Joi.string().required(),
    completed: Joi.boolean().required(),
  }).validate(req.body);
  if (error) throw new HttpErrors.BadRequest(error.details[0].message);
  next();
}

