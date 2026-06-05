import express from 'express';
import * as authController from './auth.controller.js';
import auth, { passwordResetAuth } from '../common/middleware/auth.middleware.js';
import {
  validateForgotPassword,
  validateLogin,
  validateRegister,
  validateResetPassword,
  validateVerify,
  validateResendVerify,
  ValidateAppSumo,
  validateSignupAndAssignPlan,
  validateRegisterThreeDayTrial
} from './auth.validator.js';
import loginLimiter, {forgotPasswordLimiter} from '../common/middleware/internalRateLimiting.js';

const router = express.Router();

router.post('/register', validateRegister, authController.register);
router.post('/verifyAppsumo', ValidateAppSumo, authController.validateSumo);
router.get('/verifyAppsumoLicence/:id', authController.validateSumoLicence);
router.post('/verify', validateVerify, authController.verify);
router.post('/login', validateLogin, authController.login);
router.post('/logout', auth, authController.logout);
router.post('/forgot-password', forgotPasswordLimiter, validateForgotPassword, authController.forgotPassword);
router.post('/generate-2fa-secret', auth,  authController.generate2faSecret);
router.post('/verify-otp', auth,  authController.verifyOtp);
router.post('/verify-login-otp', authController.verifyLoginOtp);
router.post('/resend-verify-link', validateResendVerify, authController.resendVerify);
router.post('/reset-password', [passwordResetAuth, validateResetPassword], authController.resetPassword);
router.get('/user/:email', authController.getUser)
router.put('/user/:id', authController.updateUser)
router.post('/signup-assign-starter-plan', validateSignupAndAssignPlan, authController.signupAndAssignStarterPlan)
router.post('/register-three-day-trial', validateRegisterThreeDayTrial, authController.registerThreeDayTrial)
export default router;
