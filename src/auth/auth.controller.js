import * as authService from "./auth.service.js";
import { checkIsValidLicence } from "../appsumo/appsumo.service.js";
import Sentry, { setTag, logger } from "../common/utils/sentry.js";

export async function register(req, res) {
  return Sentry.startSpan(
    {
      op: "auth.controller.register",
      name: "Register User",
      attributes: { body: req.body },
    },
    async () => {
      setTag("module", "auth");
      setTag("operation", "register");

      const { authToken, stripeCustomerId } = await authService.register(
        req.body,
      );

      logger.info("User registered successfully", {
        email: req.body.email,
        stripeCustomerId,
      });

      return res.send({
        message: "Successfully Registered",
        authToken,
        stripeCustomerId,
      });
    },
  );
}

export async function validateSumo(req, res) {
  return Sentry.startSpan(
    {
      op: "auth.controller.validateSumo",
      name: "Validate AppSumo User",
    },
    async (span) => {
      setTag("module", "auth-controller");
      setTag("action", "validate-sumo");

      const authToken = await authService.validateSumoUser(req.body);

      logger.info("Sumo user validated successfully", {
        email: req.body.email,
      });

      res.send({ message: "Successfully Registered", authToken });
    },
  );
}

export async function validateSumoLicence(req, res) {
  return Sentry.startSpan(
    {
      op: "auth.controller.validateSumoLicence",
      name: "Validate AppSumo Licence",
    },
    async (span) => {
      setTag("module", "auth-controller");
      setTag("action", "validate-sumo-licence");

      span.setAttribute("licenceId", req.params.id);

      const authToken = await checkIsValidLicence(req.params.id);

      logger.info("Sumo licence validated successfully", {
        licenceId: req.params.id,
      });

      res.send({ authToken });
    },
  );
}

export async function verify(req, res) {
  return Sentry.startSpan(
    {
      op: "auth.controller.verify",
      name: "Verify Email",
    },
    async (span) => {
      setTag("module", "auth-controller");
      setTag("action", "verify");

      const { token, skipUpdate } = req.body;
      span.setAttribute("skipUpdate", skipUpdate);

      const authToken = await authService.verify(token, skipUpdate);

      logger.info("Email verification successful", {
        skipUpdate,
      });

      res.send({ authToken });
    },
  );
}

export async function login(req, res) {
  return Sentry.startSpan(
    {
      op: "auth.controller.login",
      name: "User Login",
    },
    async (span) => {
      setTag("module", "auth-controller");
      setTag("action", "login");

      const { origin } = req.headers;
      span.setAttribute("origin", origin);
      span.setAttribute("email", req.body.email);

      const authToken = await authService.login({ origin, ...req.body });

      logger.info("User logged in successfully", {
        email: req.body.email,
        origin,
      });

      res.send({ message: "Logged In", authToken });
    },
  );
}

export async function logout(req, res) {
  return Sentry.startSpan(
    {
      op: "auth.controller.logout",
      name: "User Logout",
    },
    async (span) => {
      setTag("module", "auth");
      setTag("operation", "logout");

      Sentry.setUser({
        id: req.user._id || req.user.id,
        email: req.user.email,
        username: req.user.name,
      });

      span.setAttribute("userId", req.user._id || req.user.id);

      await authService.logout(req.user);

      logger.info("User logged out successfully", {
        userId: req.user._id || req.user.id,
      });

      res.send({ message: "Logged Out" });
    },
  );
}

export async function resendVerify(req, res) {
  return Sentry.startSpan(
    {
      op: "auth.controller.resendVerify",
      name: "Resend Verification Email",
    },
    async (span) => {
      setTag("module", "auth-controller");
      setTag("action", "resend-verify");

      const email = req.body;
      span.setAttribute("email", email.email || email);

      await authService.resendVerify(email);

      logger.info("Verification link resent successfully", {
        email: email.email || email,
      });

      res.send({ message: "Verification link sent" });
    },
  );
}

export async function forgotPassword(req, res) {
  return Sentry.startSpan(
    {
      op: "auth.controller.forgotPassword",
      name: "Forgot Password",
    },
    async (span) => {
      setTag("module", "auth-controller");
      setTag("action", "forgot-password");


      const { email, captchaToken } = req.body;
      span.setAttribute("email", email);
      span.setAttribute("hasCaptcha", !!captchaToken);

      const message = await authService.forgotPassword(email, captchaToken);

      logger.info("Password recovery email sent successfully", {
        email,
      });

      res.send({ message });
    },
  );
}

export async function resetPassword(req, res) {
  return Sentry.startSpan(
    {
      op: "auth.controller.resetPassword",
      name: "Reset Password",
    },
    async (span) => {
      setTag("module", "auth-controller");
      setTag("action", "reset-password");

      Sentry.setUser({
        id: req.user.id,
        email: req.user.email,
      });

      span.setAttribute("userId", req.user.id);

      const { newPassword } = req.body;
      await authService.resetPassword(req.user.id, newPassword);

      logger.info("Password reset successfully", {
        userId: req.user.id,
      });

      res.send({ message: "Password Reset" });
    },
  );
}

export async function generate2faSecret(req, res) {
  return Sentry.startSpan(
    {
      op: "auth.controller.generate2faSecret",
      name: "Generate 2FA Secret",
    },
    async (span) => {
      setTag("module", "auth-controller");
      setTag("action", "generate-2fa-secret");
 
      const { disable2fa, token } = req.body;
      const email = req.user?.email;
      span.setAttribute("email", email);
      span.setAttribute("disable2fa", disable2fa);
 
      const response = await authService.generate2faSecret(email, disable2fa, token);
 
      logger.info(logger.fmt`2FA secret generated successfully for ${email}`, {
        email,
        disable2fa,
      });
 
      res.send({ message: response });
    },
  );
}

export async function verifyOtp(req, res) {
  return Sentry.startSpan(
    {
      op: "auth.controller.verifyOtp",
      name: "Verify OTP",
    },
    async (span) => {
      setTag("module", "auth-controller");
      setTag("action", "verify-otp");

      const { token } = req.body;
      const email = req.user?.email;
      span.setAttribute("email", email);

      const response = await authService.verifyOtp(email, token);

      logger.info("OTP verified successfully", {
        email,
      });

      res.send({ message: response });
    },
  );
}

export async function verifyLoginOtp(req, res) {
  return Sentry.startSpan(
    {
      op: "auth.controller.verifyLoginOtp",
      name: "Verify Login OTP",
    },
    async (span) => {
      setTag("module", "auth-controller");
      setTag("action", "verify-login-otp");

      const { email, token } = req.body;
      span.setAttribute("email", email);

      const response = await authService.verifyLoginOtp(email, token);

      logger.info("Login OTP verified successfully", {
        email,
      });

      res.send({ message: response });
    },
  );
}

export async function updateUser(req, res) {
  return Sentry.startSpan(
    {
      op: "auth.controller.updateUser",
      name: "Update User",
    },
    async (span) => {
      setTag("module", "auth-controller");
      setTag("action", "update-user");

      span.setAttribute("userId", req.params.id);
      span.setAttribute("newEmail", req.body.email);

      const { updatedUser, stripeCustomerId } = await authService.updateUser(
        req.params.id,
        req.body.email,
      );

      logger.info("User updated successfully", {
        userId: req.params.id,
        newEmail: req.body.email,
        stripeCustomerId,
      });

      res.send({ updatedUser, stripeCustomerId });
    },
  );
}

export async function getUser(req, res) {
  return Sentry.startSpan(
    {
      op: "auth.controller.getUser",
      name: "Get User Data",
    },
    async (span) => {
      setTag("module", "auth-controller");
      setTag("action", "get-user");

      const email = req.params.email;
      span.setAttribute("email", email);

      const response = await authService.getUser(email);

      logger.debug(logger.fmt`User data retrieved for ${email}`);

      res.send(response);
    },
  );
}

export async function signupAndAssignStarterPlan(req, res) {
  return Sentry.startSpan(
    {
      op: "auth.controller.signupAndAssignStarterPlan",
      name: "Signup and Assign Starter Plan",
    },
    async (span) => {
      setTag("module", "auth-controller");
      setTag("action", "signup-starter-plan");

      const { email, password } = req.body;
      span.setAttribute("email", email);

      const result = await authService.signupAndAssignStarterPlan(email, password);

      logger.info("User signed up with starter plan successfully", {
        email,
        userId: result.userId,
      });

      res.status(201).send({
        message: result.message,
        authToken: result.authToken,
        userId: result.userId,
        email: result.email,
      });
    },
  );
}

export async function registerThreeDayTrial(req, res) {
  return Sentry.startSpan(
    {
      op: "auth.controller.registerThreeDayTrial",
      name: "Register User with 3-Day Trial",
    },
    async (span) => {
      setTag("module", "auth-controller");
      setTag("action", "register-three-day-trial");

      const { email, password } = req.body;
      span.setAttribute("email", email);

      const result = await authService.registerThreeDayTrial(email, password);

      logger.info("User registered with 3-day trial successfully", {
        email,
        userId: result.userId,
      });

      res.status(201).send({
        message: result.message,
        authToken: result.authToken,
        userId: result.userId,
        email: result.email,
      });
    },
  );
}
