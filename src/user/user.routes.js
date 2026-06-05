import express from "express";
import * as userController from "./user.controller.js";
import auth, { passwordResetAuth } from "../common/middleware/auth.middleware.js";
import multer from "multer";
import path from "path";
import {
  validateSendEmailVerifyCode,
  validateUpdate,
  validateUpdateEmail,
  validateUpdatePassword,
  validateReplyEmailCode,
  validateResetPassword,
  validateUpdateCompanyInfo,
  validateGetLoginUser,
  validateCheckEmail,
  validateOnboardingData,
  validateTourUpdate,
  validateSendOtpInEmail,
  validateVerifyOtpInEmail,
  validateGoogleLogin,
  validateMarketingSignup,
} from "./user.validator.js";
import tfa from "../tfa/middleware/tfa.middleware.js";
import uploadImg from "../common/utils/uploadImg.js";

const router = express.Router();

router.get("/me", auth, userController.userDetails);
router.get("/me/workspace", auth, userController.userAndWorkspaceDetails);
router.get("/:id", auth, userController.userWorkspaceDetails);
router.put("/me", [auth, validateUpdate], userController.update);
router.put("/me/company-info", [auth, validateUpdateCompanyInfo], userController.updateCompanyInfo);
router.post(
  "/me/send-email-verify-code",
  [auth, tfa, validateSendEmailVerifyCode],
  userController.sendEmailVerifyCode
);

router.post(
  "/me/send-reply-email-verification",
  [auth, validateSendEmailVerifyCode],
  userController.sendVerificationCode
);
router.post(
  "/me/verify-email-code",
  [validateReplyEmailCode],
  userController.verifyReplyEmailCode
);

router.post("/me/all-reply-emails", auth, userController.allReplyEmails);
router.put(
  "/me/email",
  [auth, validateUpdateEmail],
  userController.updateEmail
);
router.get(
  "/me/update-google-tracking",
  [auth],
  userController.updateGoogleTracking
);
router.put(
  "/me/password",
  [auth, validateUpdatePassword],
  userController.updatePassword
);

router.put(
  "/reset-password",
  [passwordResetAuth, validateResetPassword],
  userController.resetPassword
);

router.post("/upload/image", async (req, res) => {
  const signedUrl = await uploadImg(req);
  res.send({ message: "Signed Url Created", signedUrl });
});

router.put(
  "/name-change",
  userController.resetUsername
);

router.put(
  "/subscription-extension",
  [auth],
  userController.subscriptionExtension
);

router.post(
  "/update-domainr-rapidapi-key",
  [auth],
  userController.updateDomainrRapidapiKey
)


router.post(
  "/get-login-user",
  [validateGetLoginUser],
  userController.getLoginUser,
);

router.post("/check-email", [validateCheckEmail], userController.checkEmail);

router.post(
  "/send-otp-email",
  [validateSendOtpInEmail],
  userController.sendOtpInEmail,
);

router.post(
  "/verify-otp-email",
  [validateVerifyOtpInEmail],
  userController.verifyOtpInEmail,
);

router.post(
  "/google-login",
  [validateGoogleLogin],
  userController.googleLogin,
)

router.post(
  "/marketing-signup",
  [validateMarketingSignup],
  userController.marketingSignup
)

// Onboarding routes
router.post(
  "/me/onboarding",
  [auth, validateOnboardingData],
  userController.saveOnboarding
);

router.get(
  "/me/onboarding",
  auth,
  userController.getOnboarding
);

// Tour progress routes
router.post(
  "/me/tours",
  [auth, validateTourUpdate],
  userController.updateTour
);

router.get(
  "/me/tours",
  auth,
  userController.getTours
);

export default router;
