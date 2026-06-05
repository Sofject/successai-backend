import User from "./models/user.model.js";
import * as userService from "./user.service.js";
import * as authService from "../auth/auth.service.js";

export function userDetails(req, res) {
  res.send(req.user);
}

export function userAndWorkspaceDetails(req, res) {
  const user = req.user;
  const workspace = req.workspace;
  res.send({ user, workspace });
}

export async function userWorkspaceDetails(req, res) {
  const user = await User.findById({ _id: req?.params?.id })
  res.send(user);
}

export async function allReplyEmails(req, res) {
  const user = await userService.getAllReplyEmails(req.user._id);
  res.send({ message: "List of User Emails", emails: user });
}

export async function update(req, res) {
  const user = await userService.update(req.user._id, req.body);
  res.send({ message: "Successfully updated", user });
}

export async function updateCompanyInfo(req, res) {
  try {
    const { companyName, companyAddress, phoneNumber } = req.body;
    const user = await userService.updateCompanyInfo(req.user._id, companyName, companyAddress, phoneNumber);
    res.status(200).send({ message: "Successfully updated", user });
  }
  catch (error) {
    res.status(error.status || 500).send({
      message: error.message || 'Failed to update company info',
    });
  }
}

export async function sendEmailVerifyCode(req, res) {
  const { email } = req.body;
  await userService.sendEmailVerifyCode(email);
  res.send({ message: "Code sent" });
}
export async function sendVerificationCode(req, res) {
  const { email } = req.body;
  await userService.sendVerificationCode(email, req.user);
  res.send({ message: "Code sent" });
}

export async function verifyReplyEmailCode(req, res) {
  const { code } = req.body;
  await userService.verifyReplyEmailCode(code);
  res.send({ message: "Verified Email" });
}

export async function updateEmail(req, res) {
  const { code, email } = req.body;
  const user = await userService.updateEmail(req.user._id, code, email);
  res.send({ message: "Email updated", user });
}

export async function updatePassword(req, res) {
  const { currentPassword, newPassword } = req.body;
  await userService.updatePassword(req.user._id, currentPassword, newPassword);
  res.send({ message: "Password updated" });
}

export async function resetPassword(req, res) {
  const { newPassword } = req?.body;
  await authService.resetPassword(req.user.id, newPassword);
  res.send({ message: "Password updated" });
}

export async function resetUsername(req, res) {
  const { firstName, lastName, companyName, userId } = req?.body;
  const response = await userService.resetUsername(firstName, lastName, companyName, userId);
  res.send({ response });
}

export async function subscriptionExtension(req, res) {
  const { workspaceId, isEarlyBirdUser } = req?.body;
  const response = await userService.subscriptionExtension(workspaceId, isEarlyBirdUser);
  res.send({ response });
}
export async function updateGoogleTracking(req, res) {
  await userService.updateTracking(req.user._id);
  res.send({ message: "User Tracked Successfully" });
}

export async function updateDomainrRapidapiKey(req, res) {
  const { domainrRapidApiKey } = req?.body;
  await userService.updateDomainrRapidapiKey(req.user._id, domainrRapidApiKey);
  res.send({ message: "Domainr RapidAPI Key updated", success: true });
}

export async function getLoginUser(req, res) {
  const { email, password } = req.body;
  const result = await userService.getLoginUser(email, password);

  if (result.exists) {
    res.status(200).send({
      exists: true,
      userId: result.userId,
      status: result.status,
      authToken: result.authToken,
    });
  } else {
    res.status(200).send({
      exists: false,
    });
  }
}

export async function checkEmail(req, res) {
  try {
    const { email } = req.body;
    const result = await userService.checkEmail(email);

    if (result.exists) {
      res.status(200).send({
        exists: true,
      });
    } else {
      res.status(200).send({
        exists: false,
      });
    }
  } catch (error) {
    res.status(500).send({
      message: "Error while checking email",
      error: error.message,
    });
  }
}

export async function sendOtpInEmail(req, res) {
  try {
    const { email } = req.body;
    await userService.sendOtpInEmail(email);
    res.send({ message: "Code sent successfully" });
  } catch (error) {
    const statusCode = error.status || error.statusCode || 500;
    res.status(statusCode).send({
      message: "Error while sending verification code",
      error: error.message,
    });
  }
}

export async function verifyOtpInEmail(req, res) {
  try {
    const { email, code } = req.body;
    const data = await userService.verifyOtp(email, code);
    res.send({ message: "Code verified successfully", data });
  } catch (error) {
    const statusCode = error.status || error.statusCode || 500;
    res.status(statusCode).send({
      message: "Error while verifying code",
      error: error.message,
    });
  }
}

export async function googleLogin(req, res) {
  try {
    const { token } = req.body;
    const data = await userService.googleLogin(token);

    if (data.exists) {
      res.status(200).send(data);
    } else {
      res.status(200).send({
        exists: false,
      });
    }
  } catch (error) {
    const statusCode = error.status || error.statusCode || 500;
    res.status(statusCode).send({
      message: "Error while verifying code",
      error: error.message,
    });
  }
}

export async function marketingSignup(req, res) {
  try {
    const { email } = req.body;
    const data = await userService.marketingSignup(email);

    if (data.exists) {
      res.status(200).send(data);
    } else {
      res.status(200).send({
        exists: false,
      });
    }
  } catch (error) {
    const statusCode = error.status || error.statusCode || 500;
    res.status(statusCode).send({
      message: "Error while marketing sign up",
      error: error.message,
    });
  }
}

export async function saveOnboarding(req, res, next) {
  try {
    const user = await userService.saveOnboardingData(req.user._id, req.body);
    res.status(201).send({
      message: 'Onboarding data saved successfully',
      onboarding: user.onboarding
    });
  } catch (error) {
    res.status(error.status || 500).send({
      message: error.message || 'Failed to save onboarding data'
    });
  }
}

export async function getOnboarding(req, res, next) {
  try {
    const onboarding = await userService.getOnboardingStatus(req.user._id);
    res.status(200).send({
      message: 'Onboarding data retrieved successfully',
      onboarding
    });
  } catch (error) {
    res.status(error.status || 500).send({
      message: error.message || 'Failed to retrieve onboarding data'
    });
  }
}

export async function updateTour(req, res, next) {
  try {
    const { tourName, completed } = req.body;
    const tours = await userService.updateTourProgress(req.user._id, tourName, completed);
    res.status(200).send({
      message: 'Tour progress updated successfully',
      tours
    });
  } catch (error) {
    res.status(error.status || 500).send({
      message: error.message || 'Failed to update tour progress'
    });
  }
}

export async function getTours(req, res, next) {
  try {
    const tours = await userService.getTourProgress(req.user._id);
    res.status(200).send({
      message: 'Tours retrieved successfully',
      tours
    });
  } catch (error) {
    res.status(error.status || 500).send({
      message: error.message || 'Failed to retrieve tours'
    });
  }
}
