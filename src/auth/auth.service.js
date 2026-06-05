import bcrypt from "bcrypt";
import qrcode from "qrcode";
import { authenticator, hotp } from "otplib";
import base32 from "thirty-two";
import HttpErrors from "http-errors";
import crypto from "crypto";
import * as mailerService from "../mailer/mailer.service.js";
import * as userService from "../user/user.service.js";
import * as tokenService from "../token/token.service.js";
import * as intercomService from "../intercom/intercom.service.js";
import * as billingService from "../billing/billing.service.js"
import {
  checkIsValidCoupon,
  checkIsValidLicence,
} from "../appsumo/appsumo.service.js";
import User from "../user/models/user.model.js";
import axios from "axios";
import WorkspacePlan from "../billing/models/workspace-plan.model.js";
import mongoose from "mongoose";
import { TeamMemberInvitationStatus } from '../whitelabel/team-management/model.js';

import { generateRandomPassword, sendWelcomeEmailLogin } from "../billing/enum/utils.js";
import { TeamMember } from '../whitelabel/team-management/model.js';
import Plan from "../billing/models/plan.model.js";
import DefaultUsage from "../billing/enum/default-usage.js";
import WorkSpace from "../workSpaces/models/workSpace.model.js";
import Member from "../workSpaces/models/members.model.js";
import { normalizeTimezone } from "../common/utils/utils.js";
import moment from "moment";
import logger from "../common/utils/logger.js";

hotp.options = { createHmacKey: (alg, secret) => base32.decode(secret).toString("hex") };

export async function register(userDetails) {
  const { email, password, sumo, googleId, timezone } = userDetails;
  let partnerAccountId = userDetails.partnerAccountId;
  const paswordPresent = password ? true : false;
  const result = await useBouncer(email);
  if (result?.status === 'undeliverable') {
    throw new HttpErrors.NotFound("Email verification failed. Please use a valid corporate or personal email address.");
  }
  let newPassword;
  if (!paswordPresent){
    newPassword =  generateRandomPassword(8);
  }
  const normalizedEmail = email.toLowerCase();
  const emailExists = await userService.findOne({ email: normalizedEmail });
  if (emailExists) throw new HttpErrors.BadRequest("Email already exists");
  userDetails.password = await bcrypt.hash(paswordPresent ? password : newPassword, 10);
  userDetails.warmupTag = crypto.randomBytes(4).toString("hex").toUpperCase();
  userDetails.lastLogout = new Date();
  userDetails.lastLogin = new Date();

  const teamMember = await TeamMember.findOne({email : email, status: "accepted"}).lean();

  if (teamMember) {
    userDetails.isTeamMember = true;
    userDetails.partnerAccountId = teamMember.partnerId;
  }
  
  if (partnerAccountId) {
    const partnerId = new mongoose.Types.ObjectId(partnerAccountId);
    const partnerExists = await userService.findById({ _id: partnerId });
    if (!partnerExists) {
      throw new HttpErrors.NotFound("Partner not exists");
    }
  }
  if (googleId) {
    userDetails.emailVerified = true;
  }
  const normalizedTimezone = normalizeTimezone(timezone);
  const shouldAutoVerifyEmail = googleId || partnerAccountId || !paswordPresent;
  let { user, stripeCustomerId } = await userService.create({ ...userDetails, email: normalizedEmail, emailVerified: shouldAutoVerifyEmail ? true : false, timezone: normalizedTimezone });
  if (!paswordPresent){
    await sendWelcomeEmailLogin(email, newPassword);
  }
  if (!partnerAccountId) {
    const intercomResponse = await intercomService.createUser(user, null);
    if (!intercomResponse?.success) {
      await userService.deleteUser({ body: { userId: user._id } });
      if (!(user?.isPartner || user?.partnerAccountId)) {
        await intercomService.deleteUserFromIntercom(normalizedEmail);
      }
      throw new HttpErrors.Conflict("User already Exists in Intercom. Try again");
    }
    await intercomService.updateIntercomUsers(user._id, false);
    
    // Send auto-verification email for regular Success.ai users who signed up with email/password.Skip for social login users (googleId) as they are auto-verified
    if (paswordPresent && !googleId) {
      mailerService.sendEmailVerificationMail(user);
    }

    mailerService.sendEmailVerificationMail(user);
  } else {
    await mailerService.sendRegMailToUserAndPartner(user);
  }
  const authToken = tokenService.generateAuthToken(user._id, user.warmupTag);
  if (user.firstLogin === true) {
    user.firstLogin = false;
    await user.save();
  }

  if (userDetails.teamMemberEmail && user._id) {
    const teamMemberData = await TeamMember.findOne({ email: userDetails.teamMemberEmail, partnerId: userDetails.partnerAccountId })
    if (teamMemberData && teamMemberData?.permissions?.manageSubUsers !== "All") {
      teamMemberData.permissions.assignedSubUsers.push(user._id)
      teamMemberData.save()
    }
  }

  return { authToken, stripeCustomerId };
}

export async function useBouncer(email) {
  const apikey = process.env.USEBOUNCER_API_KEY;
  const url = `https://api.usebouncer.com/v1.1/email/verify?email=${encodeURIComponent(email)}`;

  try {
    const { data } = await axios.get(url, {
      headers: {
        "x-api-key": apikey,
      },
    });
    return data;
  } catch (e) {
    logger.error('useBouncer email verification failed', { email, error: e.message });
    return { email, error: e.message };
  }
}

export async function validateSumoUser(userDetails) {
  const { password, licence } = userDetails;
  const isValid = await checkIsValidLicence(licence);
  if (isValid?.error) {
    throw new HttpErrors.BadRequest(isValid?.errorMessage);
  }
  const emailExists = await userService.findOne({
    email: isValid?.data?.activation_email?.toLowerCase(),
  });
  if (emailExists) throw new HttpErrors.BadRequest("Email already exists");
  userDetails.password = await bcrypt.hash(password, 10);
  userDetails.warmupTag = crypto.randomBytes(4).toString("hex").toUpperCase();
  userDetails.email = isValid?.data?.activation_email?.toLowerCase();
  userDetails.lastLogout = new Date();
  let user = await userService.validateAndCreateUser(userDetails, isValid);
  intercomService.createUser(user, isValid, isValid?.data?.plan_id);
  await intercomService.updateIntercomUsers(user._id, false);
  const authToken = tokenService.generateAuthToken(user._id, user.warmupTag);
  return authToken;
}

export async function verify(token, skipUpdate = false) {
  let userId;

  try {
    ({ userId } = tokenService.verifyLoginToken(token));
  } catch (e) {
    throw new HttpErrors.BadRequest("Invalid Token");
  }
  let user;
  if (!skipUpdate) {
    user = await userService.update(userId, { emailVerified: true });
    if (!user.isDeleted && !(user.isPartner || user.partnerAccountId)) {
      const intercomUser = await intercomService.findUserFromIntercom(
        user.email
      );
      const attribute = {
        id: intercomUser.id,
        customAttributes: {
          account_activated: true,
        },
      };

      const intercomEvent = {
        eventName: "Email verified",
        userId: user._id,
        id: user._id,
        email: user.email,
        metadata: {},
        createdAt: Math.round(Date.now() / 1000),
      };

      await intercomService.createIntercomAttribute(attribute, user);
      await intercomService.createIntercomEvent(intercomEvent,user);
    }
  } else {
    user = await userService.findOne({ _id: userId });
    await userService.update(userId, { emailVerified: true });
  }

  if (!!user.isDeleted) {
    throw new HttpErrors.BadRequest(
      "User is disabled please contact support team."
    );
  }

  const authToken = tokenService.generateAuthToken(user._id);
  return authToken;
}

export async function login({ origin, email, password, isGoogleLogin, isMicrosoftLogin, isFacebookLogin, captchaToken, isChromeExtension }) {
  const normalizedEmail = email?.toLowerCase();
  const localOrigin = 'http://localhost:3000';
  const isWhiteLabelDomain = origin !== process.env.FRONTEND_URL && origin !== localOrigin;
  const isSocialLogin = isGoogleLogin || isMicrosoftLogin || isFacebookLogin;
  const isAnyLogin = isSocialLogin || isChromeExtension || isWhiteLabelDomain;
  if (!isAnyLogin && process.env.NODE_ENV != 'local') {


    const isValidCaptcha = await captchaVerification(captchaToken);

    if (!isValidCaptcha) {
      throw new HttpErrors.Unauthorized("CAPTCHA verification failed");
    }
  }


  const user = await userService.findOne({ email: normalizedEmail });
  if (!user) throw new HttpErrors.Unauthorized("Invalid email or password");

  if (!!user.isDeleted) {
    throw new HttpErrors.BadRequest(
      "User is disabled please contact support team."
    );
  }

  
  const now = new Date();
  const LOCKOUT_DURATION = 30 * 60 * 1000
  const MAX_FAILED_ATTEMPTS = 10;
  const lockoutDurationMinutes = Math.max(1, Math.ceil(LOCKOUT_DURATION / (60 * 1000)));

  if (user.accountLockedUntil && user.accountLockedUntil > now) {
    const remainingMinutes = Math.ceil((user.accountLockedUntil - now) / (60 * 1000));
    throw new HttpErrors.Forbidden(
      `Account is temporarily locked due to too many failed login attempts. Please try again after ${remainingMinutes} minute${remainingMinutes > 1 ? 's' : ''}.`
    );
  }

  
  if (user.accountLockedUntil && user.accountLockedUntil <= now) {
    await userService.update(user._id, {
      failedLoginAttempts: 0,
      accountLockedUntil: null,
      lastFailedLoginAttempt: null
    });
    user.failedLoginAttempts = 0;
    user.accountLockedUntil = null;
    user.lastFailedLoginAttempt = null;
  }

  const isValidPassword = await bcrypt.compare(password, user.password);
  let differetProvider = false;
  if (!isValidPassword && isSocialLogin) {
    differetProvider = true;
  }

  if (!isValidPassword && !isSocialLogin) {
    const failedAttempts = (user.failedLoginAttempts || 0) + 1;
    const updateData = {
      failedLoginAttempts: failedAttempts,
      lastFailedLoginAttempt: now
    };

    if (failedAttempts >= MAX_FAILED_ATTEMPTS) {
      updateData.accountLockedUntil = new Date(now.getTime() + LOCKOUT_DURATION);
      await userService.update(user._id, updateData);
      throw new HttpErrors.Forbidden(
        `Account has been temporarily locked due to too many failed login attempts. Please try again after ${lockoutDurationMinutes} minute${lockoutDurationMinutes > 1 ? 's' : ''} or reset your password.`
      );
    }

    await userService.update(user._id, updateData);
    const remainingAttempts = MAX_FAILED_ATTEMPTS - failedAttempts;
    throw new HttpErrors.Unauthorized(
     `Invalid email or  password.`
    );
  }

  if (user.failedLoginAttempts > 0 || user.accountLockedUntil || user.lastFailedLoginAttempt) {
    await userService.update(user._id, {
      failedLoginAttempts: 0,
      accountLockedUntil: null,
      lastFailedLoginAttempt: null,
      lastLogin: new Date()
    });
  } else {
    await userService.update(user._id, { lastLogin: new Date() });
  }

  // if (!user.emailVerified) {
  //   throw new HttpErrors.BadRequest('Email not verified');
  // }
  const authToken = tokenService.generateAuthToken(user._id, user.warmupTag);
  let returningObj = {
    id: user?._id,
    first_name: user?.name.first,
    last_name: user?.name.last,
    email: user?.email,
    authToken: authToken,
    twofaEnabled: user?.twofaEnabled,
    email: user?.email,
    isWhiteLabelUser: !!(isWhiteLabelDomain || user?.isPartner || user?.partnerAccountId),
  }
  if (isAnyLogin) {
    if (differetProvider) {
      returningObj.message = "Different provider login";
    }

  }

  if (user.isTeamMember) {
    const teamMember = await TeamMember.findOne({ email: user.email }).lean();
    returningObj.teamMember = teamMember;
  }
  return returningObj;
}

export function logout(user) {
  return userService.update(user._id, { lastLogout: new Date() });
}

export async function forgotPassword(email, captchaToken) {
  const isValidCaptcha = await captchaVerification(captchaToken);
  if (!isValidCaptcha) {
    throw new HttpErrors.Unauthorized("CAPTCHA verification failed");
  }
  const normalizedEmail = String(email || '').trim().toLowerCase();
  if (!normalizedEmail) {
    throw new HttpErrors.BadRequest('Email is required');
  }
  const user = await userService.findOne({ email: normalizedEmail });
  if (user) {
    const resetToken = tokenService.generatePasswordResetToken(user._id);
    const resetExpires = new Date(Date.now() + 60 * 60 * 1000);
    await userService.update(user._id, {
      passwordResetToken: resetToken,
      passwordResetExpires: resetExpires,
    });
    await mailerService.sendForgotPasswordMail({
      ...user.toObject(),
      passwordResetToken: resetToken,
    });
    return "Reset password email sent!";
  }
  const inviteEmailRegex = new RegExp(
    `^${normalizedEmail.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`,
    'i'
  );
  const [teamInvite, workspaceInvite] = await Promise.all([
    TeamMember.findOne({
      email: inviteEmailRegex,
      status: {
        $in: [TeamMemberInvitationStatus.PENDING, TeamMemberInvitationStatus.ACCEPTED],
      },
    }).select("partnerId token status").lean(),
    Member.findOne({ email: inviteEmailRegex, status: { $in: ["pending", "accepted"] } }).select("workspaceId token status").lean(),
  ]);
  if (teamInvite) {
    const partnerUser = await User.findById(teamInvite.partnerId).select("email name").lean();
    if (!partnerUser) {
      throw new HttpErrors.Gone("Invitation is no longer valid");
    }
    await mailerService.inviteWhiteLabelTeamMember(
      normalizedEmail,
      teamInvite.token,
      partnerUser,
    );
    return "This email was invited but your account setup isn't complete. We've sent a setup link to finish creating your account.";
  }
  if (workspaceInvite) {
    await mailerService.sendInvitationEmail(
      normalizedEmail,
      workspaceInvite.workspaceId,
      workspaceInvite.token,
    );
    return "This email was invited but your account setup isn't complete. We've sent a setup link to finish creating your account.";
  }
  throw new HttpErrors.NotFound("No account or invitation found for this email");
}

export async function resetPassword(userId, password) {
  const user = await userService.findById(userId);
  if (!user) throw new HttpErrors.NotFound("User not found");
  // Always validate token and expiry
  if (!user.passwordResetToken) {
    throw new HttpErrors.BadRequest("Invalid or expired password reset link");
  }
  if (!user.passwordResetExpires || user.passwordResetExpires < new Date()) {
    throw new HttpErrors.BadRequest("Password reset link has expired");
  }
  const hash = await bcrypt.hash(password, 10);
  return userService.update(userId, {
    password: hash,
    passwordResetToken: null,
    passwordResetExpires: null
  });
}

function verifyToken(token, secret, counter) {
  if (authenticator.check(token, secret)) {
    return { valid: true };
  }
  for (let i = 0; i <= 10; i++) {
    if (hotp.check(token, secret, counter + i)) {
      return { valid: true, counter: counter + i };
    }
  }
  return { valid: false };
}

export async function generate2faSecret(email, disable2fa = null, token = null) {
  const normalizedEmail = email?.toLowerCase();
  if (!normalizedEmail) {
    throw new HttpErrors.BadRequest("Email is required");
  }
 
  const user = await User.findOne({ email: normalizedEmail });
  if (!user) {
    throw new HttpErrors.NotFound("User not found");
  }
 
  if (disable2fa) {
    if (!user.twofaSecret) {
      throw new HttpErrors.BadRequest("2FA is not configured");
    }
 
    const normalizedToken = token?.replace(/\s/g, "").replace(/[^0-9]/g, "");
    if (!normalizedToken) {
      throw new HttpErrors.BadRequest("OTP verification failed: Token is required");
    }

    const result = verifyToken(normalizedToken, user.twofaSecret, user.twofaCounter || 0);
    if (!result.valid) {
      throw new HttpErrors.BadRequest("OTP verification failed: Invalid token");
    }
 
    user.twofaSecret = "";
    user.twofaEnabled = false;
    user.twofaCounter = 0;
    await user.save();
    return { message: "2FA Disabled", twofaEnabled: user.twofaEnabled };
  } else {
    if (user.twofaEnabled) {
      return {
        message: "2FA already verified and enabled",
        twofaEnabled: user.twofaEnabled,
      };
    }
 
    const secret = authenticator.generateSecret();
    user.twofaSecret = secret;
    user.twofaCounter = 0;
    await user.save();
    const appName = "Success.ai";
    const qrImageDataUrl = await qrcode.toDataURL(
      authenticator.keyuri(normalizedEmail, appName, secret)
    );
 
    return {
      message: "2FA secret generation successful",
      secret: secret,
      qrImageDataUrl: qrImageDataUrl,
      twofaEnabled: user.twofaEnabled,
    };
  }
}

export async function verifyOtp(email, token) {
  const normalizedEmail = email?.toLowerCase();
  if (!normalizedEmail) {
    throw new HttpErrors.BadRequest("Email is required");
  }

  const user = await User.findOne({ email: normalizedEmail });
  if (!user) {
    throw new HttpErrors.NotFound("User not found");
  }
  if (!user.twofaSecret) {
    return {
      message: "2FA is not configured. Generate a 2FA secret first",
      twofaEnabled: user.twofaEnabled,
    };
  }
  if (!token) {
    return {
      message: "OTP verification failed: Token is required",
      twofaEnabled: user.twofaEnabled,
    };
  }

  if (user.twofaEnabled) {
    return {
      message: "2FA already verified and enabled",
      twofaEnabled: user.twofaEnabled,
    };
  }

  token = token.replace(/\s/g, "").replace(/[^0-9]/g, "");
  const result = verifyToken(token, user.twofaSecret, user.twofaCounter || 0);
  if (!result.valid) {
    return {
      message: "OTP verification failed: Invalid token",
      twofaEnabled: user.twofaEnabled,
    };
  } else {
    user.twofaEnabled = true;
    if (result.counter !== undefined) user.twofaCounter = result.counter;
    await user.save();

    return {
      message: "OTP verification successful",
      twofaEnabled: user.twofaEnabled,
    };
  }
}

export async function verifyLoginOtp(email, token) {
  const normalizedEmail = email?.toLowerCase();
  if (!normalizedEmail) {
    throw new HttpErrors.BadRequest("Email is required");
  }

  const user = await User.findOne({ email: normalizedEmail });
  if (!user) {
    throw new HttpErrors.NotFound("User not found");
  }
  if (!user.twofaSecret) {
    return {
      message: "2FA is not configured for this user",
      status: false,
    };
  }
  if (!token) {
    return {
      message: "OTP verification failed: Token is required",
      status: false,
    };
  }

  token = token.replace(/\s/g, "").replace(/[^0-9]/g, "");
  const result = verifyToken(token, user.twofaSecret, user.twofaCounter || 0);
  if (!result.valid) {
    return {
      message: "OTP verification failed: Invalid token",
      status: false,
    };
  } else {
    if (result.counter !== undefined) {
      user.twofaCounter = result.counter;
    }
    await user.save();
    return {
      message: "OTP verification successful",
      status: true,
    };
  }
}

export async function getUser(email, partnerAccountId = null) {
  try {
    const normalizedEmail = email?.toLowerCase();
    const user = partnerAccountId ? await User.findOne({ email: normalizedEmail, partnerAccountId: partnerAccountId }) : await User.findOne({ email: normalizedEmail });
    if (!user) {
      // console.log('User not found for email:', normalizedEmail);
      return null;
    }

    return user;
  } catch (error) {
    throw error;
  }
}

export async function updateUser(id, newEmail) {
  try {
    const existingUserPromise = User.findById(id);
    const checkUserWithNewEmail = await User.findOne({ email: newEmail });
    const planPromise = WorkspacePlan.findOne({ user: id }).select('stripeCustomerId');

    const [existingUser, plan] = await Promise.all([existingUserPromise, planPromise]);

    if (!existingUser) {
      throw new HttpErrors.BadRequest("User not found with this id.");
    } else if (checkUserWithNewEmail && newEmail !== existingUser.email) {
      throw new HttpErrors.BadRequest("Email already exists");
    }

    const oldEmail = existingUser.email;
    const shouldUpdateIntercom = !(user?.isPartner || user?.partnerAccountId);

    const intercomUser = shouldUpdateIntercom
      ? await intercomService.findUserFromIntercom(oldEmail)
      : null;

    existingUser.email = newEmail;

    const promises = [
      billingService.updateUserEmail(plan.stripeCustomerId, newEmail),
      existingUser.save(),
    ];

    if (shouldUpdateIntercom) {
      promises.unshift(intercomService.updateIntercomEmail(intercomUser?.id, newEmail));
    }

    const results = await Promise.all(promises);

    const [updatedIntercom, updatedStripe, updatedUser] = shouldUpdateIntercom ? results : [undefined, ...results];

    const stripeCustomerId = plan?.stripeCustomerId;
    return { updatedUser, stripeCustomerId };
  } catch (error) {
    throw error;
  }
}

async function captchaVerification(code) {
  try {
    const result = await axios.post('https://challenges.cloudflare.com/turnstile/v0/siteverify', {
      secret: process.env.CLOUDFARE_SECRET,
      response: code
    }, {
      headers: {
        'Content-Type': 'application/json'
      }
    });

    const outcome = result.data;

    return outcome?.success;

  } catch (error) {
    logger.error('Cloudflare captcha verification failed', { error: error.message });
    return false;
  }
}

export async function signupAndAssignStarterPlan(email, password) {
  try {
    const normalizedEmail = email.toLowerCase();
    
    // Check if email already exists
    const emailExists = await userService.findOne({ email: normalizedEmail });
    if (emailExists) {
      throw new HttpErrors.BadRequest("Email already exists");
    }

    const passwordToUse = password || generateRandomPassword(12);
    
    // Create user details
    const userDetails = {
      email: normalizedEmail,
      password: passwordToUse,
      emailVerified: true, // Auto-verify for this flow
      warmupTag: crypto.randomBytes(4).toString("hex").toUpperCase(),
      lastLogout: new Date(),
      lastLogin: new Date(),
    };

    // Hash password
    userDetails.password = await bcrypt.hash(passwordToUse, 10);

    // Create user and workspace
    const { user, stripeCustomerId } = await userService.create({
      ...userDetails,
      email: normalizedEmail,
    });

    // Refresh user to get updated currentWorkspace (workspace is set in addWorkSpace)
    const refreshedUser = await userService.findById(user._id);
    if (!refreshedUser) {
      throw new HttpErrors.InternalServerError("Failed to retrieve created user");
    }

    // Get user's workspace - try currentWorkspace first, if not set, find by createdBy
    let workspace;
    if (refreshedUser.currentWorkspace) {
      workspace = await WorkSpace.findById(refreshedUser.currentWorkspace);
    }
    
    // Fallback: find workspace by createdBy if currentWorkspace is not set
    if (!workspace) {
      workspace = await WorkSpace.findOne({ createdBy: refreshedUser._id });
      if (workspace) {
        // Update user's currentWorkspace
        await userService.update(refreshedUser._id, { currentWorkspace: workspace._id });
      }
    }

    if (!workspace) {
      throw new HttpErrors.NotFound("Workspace not found");
    }

    // Get Starter Lead finder plan (monthly)
    const starterPlanPriceId = process.env.SENDING_STARTER_LEAD_DATABASE_MONTHLY_PRICE_ID;
    const starterPlan = await Plan.findOne({ priceId: starterPlanPriceId });
    
    if (!starterPlan) {
      throw new HttpErrors.NotFound("Starter Lead finder plan not found");
    }

    // Get workspace plan
    const workspacePlan = await WorkspacePlan.findOne({ workspace: workspace._id });
    if (!workspacePlan) {
      throw new HttpErrors.NotFound("Workspace plan not found");
    }

    // Update workspace plan with Starter Lead finder plan features
    const planUsage = {
      activeLeads: starterPlan.features.activeLeads || 0,
      monthlyEmails: starterPlan.features.monthlyEmails || 0,
      leadsCredits: starterPlan.features.leadsCredits || 0,
      buyerIntendDataTopiscs: starterPlan.features.buyerIntendDataTopiscs || 0,
      // Keep other default values
      aiWriterCredits: starterPlan.features.aiWriterCredits || 0,
      linkedinCredits: DefaultUsage?.linkedinCredits || 10,
      dailyLeadLimit: DefaultUsage?.dailyLeadLimit || 0,
      emailAccountsLimit: starterPlan.features.emailAccountsLimit || DefaultUsage?.emailAccountsLimit || 10,
      bounceCredit: DefaultUsage?.bounceCredit || 0,
      savedContacts: starterPlan.features.savedContacts || 0,
      dealPipeline: starterPlan.features.dealPipeline || 0,
      dataEnrichmentCredits: starterPlan.features.dataEnrichmentCredits || 0,
      buyerIntendData: starterPlan.features.buyerIntendData || false,
      advancedFilters: false,
      abTesting: false,
      aiFilters: false,
      mailboxConnection: false,
      customDomainTracking: false,
      globalBlocklist: false,
      emailWarmup: false,
      multiChannelLinkedinOutreach: false,
      unibox: false,
      aiAutoReplies: false,
      zapierIntegration: false,
      hubspotIntegration: false,
      salesforceIntegration: false,
      pipedriveIntegration: false,
      webhookIntegration: false,
      advancedApis: false,
    };

    // Update workspace plan
    await WorkspacePlan.findOneAndUpdate(
      { workspace: workspace._id },
      { $set: { planUsage } },
      { new: true }
    );

    // Create Intercom user
    const intercomResponse = await intercomService.createUser(user, null);
    if (!intercomResponse?.success) {
      await userService.deleteUser({ body: { userId: user._id } });
      await intercomService.deleteUserFromIntercom(normalizedEmail);
      throw new HttpErrors.Conflict("User already Exists in Intercom. Try again");
    }
    await intercomService.updateIntercomUsers(user._id, false);

    // Update lastLogin to mark user as signed in (same as login function)
    await userService.update(user._id, { lastLogin: new Date() });

    // Generate auth token (same token type as regular login)
    const authToken = tokenService.generateLoginToken(user._id);
    
    // Update firstLogin
    if (user.firstLogin === true) {
      user.firstLogin = false;
      await user.save();
    }

    return {
      authToken,
      userId: user._id,
      email: user.email,
      message: "User created and Starter Lead finder plan assigned successfully"
    };
  } catch (error) {
    logger.error('signupAndAssignStarterPlan failed', { email, error: error.message });
    throw error;
  }
}

export async function registerThreeDayTrial(email, password) {
  try {
    const normalizedEmail = email.toLowerCase();

    const emailExists = await userService.findOne({ email: normalizedEmail });
    if (emailExists) {
      throw new HttpErrors.BadRequest("Email already exists");
    }

    const result = await useBouncer(normalizedEmail);
    if (result?.status === 'undeliverable') {
      throw new HttpErrors.NotFound("Email verification failed. Please use a valid corporate or personal email address.");
    }

    const passwordToUse = password || generateRandomPassword(8);

    const userDetails = {
      email: normalizedEmail,
      password: passwordToUse,
      emailVerified: true,
      warmupTag: crypto.randomBytes(4).toString("hex").toUpperCase(),
      lastLogout: new Date(),
      lastLogin: new Date(),
    };

    userDetails.password = await bcrypt.hash(passwordToUse, 10);

    const { user } = await userService.create({
      ...userDetails,
      email: normalizedEmail,
    });

    if (!password) {
      await sendWelcomeEmailLogin(normalizedEmail, passwordToUse);
    }

    const refreshedUser = await userService.findById(user._id);
    if (!refreshedUser) {
      throw new HttpErrors.InternalServerError("Failed to retrieve created user");
    }

    let workspace;
    if (refreshedUser.currentWorkspace) {
      workspace = await WorkSpace.findById(refreshedUser.currentWorkspace);
    }

    if (!workspace) {
      workspace = await WorkSpace.findOne({ createdBy: refreshedUser._id });
      if (workspace) {
        await userService.update(refreshedUser._id, { currentWorkspace: workspace._id });
      }
    }

    if (!workspace) {
      throw new HttpErrors.NotFound("Workspace not found");
    }

    await mailerService.sendRegMailToUserAndPartner(user);

    const updateData = { lastLogin: new Date() };
    if (refreshedUser.firstLogin === true) {
      updateData.firstLogin = false;
    }
    await userService.update(refreshedUser._id, updateData);

    const authToken = tokenService.generateLoginToken(user._id);

    return {
      authToken,
      userId: user._id,
      email: user.email,
      message: "User registered successfully with 3-day trial"
    };
  } catch (error) {
    logger.error('registerThreeDayTrial failed', { email, error: error.message });
    throw error;
  }
}

export async function resendVerify(email) {
  const user = await userService.findOne(email);
  if (!user) throw new HttpErrors.NotFound("Email not found");
  mailerService.sendEmailVerificationMail(user);
}
