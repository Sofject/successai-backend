import Joi from 'joi';
import HttpErrors from 'http-errors';

export function validateRegister(req, res, next) {
  const { error } = Joi.object({
    name: Joi.object({
      first: Joi.string().allow('', null),
      last: Joi.string().allow('', null),
    }),
    email: Joi.string().email().lowercase().required(),
    teamMemberEmail: Joi.string().email().lowercase().optional(),
    password: Joi.string().min(8).allow('', null),
    googleId: Joi.string().allow('', null),
    sumo: Joi.string().allow('', null),
    partnerAccountId: Joi.string().allow('', null),
    isTeamMember: Joi.boolean().default(false),
    timezone: Joi.string().allow('', null),
  }).validate(req.body);
  if (error) throw new HttpErrors.BadRequest(error.details[0].message);
  next();
}
export function ValidateAppSumo(req, res, next) {
  const { error } = Joi.object({
    name: Joi.object({
      first: Joi.string().required(),
      last: Joi.string().required(),
    }).required(),
    password: Joi.string().min(8).required(),
    licence : Joi.string().required(),
  }).validate(req.body);
  if (error) throw new HttpErrors.BadRequest(error.details[0].message);
  next();
}

export function validateResendVerify(req, res, next) {
  const { error } = Joi.object({
    email: Joi.string().email().lowercase().required(),
  }).validate(req.body);
  if (error) throw new HttpErrors.BadRequest(error.details[0].message);
  next();
}

export function validateVerify(req, res, next) {
  const { error } = Joi.object({
    token: Joi.string().required(),
    skipUpdate: Joi.boolean(),
  }).validate(req.body);
  if (error) throw new HttpErrors.BadRequest(error.details[0].message);
  next();
}

export async function validateLogin (req, res, next) {
  const origin = req.headers.origin || req.headers['x-origin'];
  const localOrigin = 'http://localhost:3000';
  const isWhiteLabelDomain = origin !== process.env.FRONTEND_URL && origin !== localOrigin;
  const isSocialLogin = req.body.isGoogleLogin || req.body.isMicrosoftLogin || req.body.isFacebookLogin;

  const { error } = Joi.object({
    email: Joi.string().email().required(),
    password: Joi.string().required(),
    captchaToken: isWhiteLabelDomain || isSocialLogin
      ? Joi.any().optional()
      : Joi.string().required(),
    isGoogleLogin: Joi.boolean().default(false),
    isChromeExtension: Joi.boolean().default(false),
    isMicrosoftLogin: Joi.boolean().default(false),
    isFacebookLogin: Joi.boolean().default(false),
  }).validate(req.body);
  if (error) throw new HttpErrors.BadRequest(error.details[0].message);
  next();
}

export function validateForgotPassword(req, res, next) {
  const { error } = Joi.object({
    email: Joi.string().email().required(),
    captchaToken: Joi.string().required(),
  }).validate(req.body);
  if (error) throw new HttpErrors.BadRequest(error.details[0].message);
  next();
}

export function validateResetPassword(req, res, next) {
  const { error } = Joi.object({
    newPassword: Joi.string().min(8).required(),
    confirmNewPassword: Joi.ref('newPassword'),
  }).validate(req.body);
  if (error) throw new HttpErrors.BadRequest(error.details[0].message);
  next();
}

export function validateSignupAndAssignPlan(req, res, next) {
  const { error } = Joi.object({
    email: Joi.string().email().lowercase().required(),
    password: Joi.string().optional(),
    paymentMethodId: Joi.string().optional(),
    cardName: Joi.string().optional(),
    country: Joi.string().optional(),
  }).validate(req.body);
  if (error) throw new HttpErrors.BadRequest(error.details[0].message);
  next();
}

export function validateRegisterThreeDayTrial(req, res, next) {
  const { error } = Joi.object({
    email: Joi.string().email().lowercase().required(),
    password: Joi.string().min(8).optional(),
  }).validate(req.body);
  if (error) throw new HttpErrors.BadRequest(error.details[0].message);
  next();
}
