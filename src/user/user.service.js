import HttpErrors from "http-errors";
import User from "./models/user.model.js";
import EmailVerifyCode from "./models/email-verify-code.model.js";
import bcrypt from "bcrypt";
import jwt from "jsonwebtoken";
import moment from "moment";
import * as crypto from "crypto";
import * as mailerService from "../mailer/mailer.service.js";
import {
  createAppSumoUserUsage,
  createUserPlan,
} from "../billing/billing.service.js";
import { deleteCoupon } from "../appsumo/appsumo.service.js";
import UserEmails from "./models/user-emails.modal.js";
import Productlicence from "../appsumo/models/productlicence.model.js";
import rollbar from "../common/utils/rollbar.js";
import Account from "../account/models/account.model.js"
import * as workspaceService from "../workSpaces/workSpace.service.js"
import WorkspacePlan from "../billing/models/workspace-plan.model.js";
import { createUserList } from "../lists/list.service.js";
import * as tokenService from "../token/token.service.js";
import { normalizeTimezone } from "../common/utils/utils.js";
import { generateRandomPassword } from "../billing/enum/utils.js";
export async function create(userDetails) {
  const { email, password, sumo, timezone } = userDetails;
  const user = await User.create(userDetails);
  const { workSpace } = await workspaceService.addWorkSpace({ name: 'My Organization' }, user);
  workSpace.isActive = true;
  workSpace.warmupTag = user?.warmupTag;
  workSpace.timezone = normalizeTimezone(timezone);
  await workSpace.save();
  await createUserList(user, workSpace?._id);
  const stripeCustomerId = await createUserPlan(user, sumo, workSpace?._id);
  return { user, stripeCustomerId };
}

export async function validateAndCreateUser(userDetails, licenceData) {
  const { email, password, licence } = userDetails;
  userDetails.appSumoCode = licence;
  userDetails.assignedPlan = licenceData?.data?.plan_id;
  userDetails.firstLogin = false;
  const user = await User.create(userDetails);
  const { workSpace } = await workspaceService.addWorkSpace({ name: 'My Organization' }, user);
  workSpace.appSumoCode = licence;
  workSpace.assignedPlan = licenceData?.data?.plan_id;
  workSpace.isActive = true;
  workSpace.warmupTag = user?.warmupTag;
  await workSpace.save();
  await createAppSumoUserUsage(user, licenceData, workSpace?._id);
  return user;
}

export function findOne(filter) {
  return User.findOne(filter);
}

export async function getLoginUser(email, password) {
  try {
    const user = await User.findOne({ email: email.toLowerCase() });
    if (user) {
      // Check if user is deleted
      if (user.isDeleted) {
        throw new HttpErrors.BadRequest("User is disabled please contact support team.");
      }

      if (password !== undefined) {
        const isValidPassword = await bcrypt.compare(password, user.password);
        if (!isValidPassword) {
          throw new HttpErrors.Unauthorized("Invalid email or password");
        }
      }
      
      // Update lastLogin to mark user as signed in (same as login function)
      await User.findByIdAndUpdate(user._id, { lastLogin: new Date() });

      // Generate auth token (same token type as regular login)
      const authToken = tokenService.generateLoginToken(user._id);
      
      return {
        exists: true,
        userId: user._id,
        status: "active",
        authToken: authToken,
      };
    }
    return {
      exists: false,
    };
  } catch (error) {
    throw error;
  }
}

export async function checkEmail(email) {
  try {
    const user = await User.findOne({ email: email.toLowerCase() });
    if (user) {
      return {
        exists: true,
      };
    }
    return {
      exists: false,
    };
  } catch (error) {
    throw error;
  }
}

export function findById(id) {
  return User.findById(id);
}

export async function getAllReplyEmails(id) {
  const user = await UserEmails.find({ userId: id });
  if (!user) throw new HttpErrors.NotFound("User not found");
  return user;
}
export async function update(id, userDetails, isUpdateEmail=false) {
  if(isUpdateEmail){
    const emailExists = await User.findOne({ email: userDetails.email, _id: { $ne: id } });
    if (emailExists) throw new HttpErrors.Conflict("Email already exists");
  }
  const user = await User.findByIdAndUpdate(id, userDetails, { new: true });
  if (!user) throw new HttpErrors.NotFound("User not found");
  return user;
}

export async function updateCompanyInfo(id, companyName, companyAddress, phoneNumber) {
  try {
    const user = await User.findByIdAndUpdate(id, { $set: { companyName, companyAddress, phoneNumber } }, { new: true });
    if (!user) throw new HttpErrors.NotFound("User not found");
    return user;
  }
  catch (error) {
    res.status(error.status || 500).send({
      message: error.message || 'Failed to update company info',
    });
  }
}

export async function sendEmailVerifyCode(email) {
  const code = crypto.randomBytes(3).toString("hex").toUpperCase();

  const emailExists = await User.findOne({ email });
  if (emailExists) throw new HttpErrors.BadRequest("Email already exists");

  mailerService.sendCodeMail(email, code);

  await EmailVerifyCode.deleteMany({ email });
  return EmailVerifyCode.create({ email, code });
}

export async function sendOtpInEmail(email) {
  const user = await User.findOne({ email: email.toLowerCase() });

  if (!user) throw new HttpErrors.NotFound("User not found");

  const code = crypto.randomBytes(3).toString("hex").toUpperCase();

  const emailExists = await UserEmails.findOne({
    email: email,
  });

  if (emailExists) {
    emailExists.verificationCode = code;
    emailExists.isVerified = false;
    await emailExists.save();
  } else {
    const emailVerification = new UserEmails({
      userId: user._id,
      email,
      verificationCode: code,
    });
    await emailVerification.save();
  }

  await mailerService.sendCodeMail(email, code);

  return code;
}

export async function sendVerificationCode(email, user) {
  const code = crypto.randomBytes(3).toString("hex").toUpperCase();
  const emailExists = await UserEmails.findOne({
    email: email,
    userId: user._id,
  });
  if (emailExists) {
    emailExists.verificationCode = code;
    await emailExists.save();
  } else {
    const emailVerification = new UserEmails({
      userId: user._id,
      email,
      verificationCode: code,
    });
    await emailVerification.save();
  }
  mailerService.sendVerifyReplyEmail(email, code);
  return code;
}

export async function verifyReplyEmailCode(code) {
  const codeExists = await UserEmails.findOne({ verificationCode: code });
  if (!codeExists) throw new HttpErrors.BadRequest("Invalid link");
  codeExists.isVerified = true;
  const data = await codeExists.save();
  return data;
}

export async function verifyOtp(email, code) {
  const codeExists = await UserEmails.findOne({ email, verificationCode: code, isVerified:false });
  if (!codeExists) throw new HttpErrors.BadRequest("Invalid OTP");
  codeExists.isVerified = true;
  await codeExists.save();

  const user = await User.findOne({ email: email.toLowerCase() });

  await User.findByIdAndUpdate(user._id, { lastLogin: new Date() });

  const authToken = tokenService.generateLoginToken(user._id);

  return {
    exists: true,
    userId: user._id,
    status: "active",
    authToken: authToken,
  };
}

export async function googleLogin(token) {
  const decoded = jwt.decode(token);

  if (!decoded || !decoded.email) {
    throw new HttpErrors.BadRequest("Invalid Google token");
  }

  const user = await User.findOne({ email: decoded.email.toLowerCase() });

  if (!user) {
    return {
      exists: false,
    };
  }

  await User.findByIdAndUpdate(user._id, { lastLogin: new Date() });

  const authToken = tokenService.generateLoginToken(user._id);

  return {
    exists: true,
    userId: user._id,
    status: "active",
    authToken: authToken,
  };
}

export async function marketingSignup(email) {
  
  let user = await User.findOne({ email: email.toLowerCase() });

  if (!user) {
    user = await User.create({
      email: email.toLowerCase(),
      password: generateRandomPassword(12),
      emailVerified: true,
      warmupTag: crypto.randomBytes(4).toString("hex").toUpperCase(),
      lastLogout: new Date(),
      lastLogin: new Date(),
    });
  } else {
    await User.findByIdAndUpdate(user._id, { lastLogin: new Date() });
  }

  const authToken = tokenService.generateLoginToken(user._id);

  return {
    exists: true,
    userId: user._id,
    status: "active",
    authToken: authToken,
  };
}

export async function updateEmail(id, code, email) {
  const emailExists = await User.findOne({ email });
  if (emailExists) throw new HttpErrors.BadRequest("Email already exists");

  const evCode = await EmailVerifyCode.findOne({ email, code });
  if (!evCode) throw new HttpErrors.BadRequest("Invalid Code");

  await evCode.deleteOne();

  return update(id, { email });
}
export async function getUserById(id) {
  const user = await User.findById(id);
  if (!user) throw new HttpErrors.NotFound("User not found");
  return user;
}

export async function updatePassword(id, currentPassword, newPassword) {
  const user = await User.findById(id);
  if (!user) throw new HttpErrors.NotFound("User not found");
  const isValid = await bcrypt.compare(currentPassword, user.password);
  if (!isValid) throw new HttpErrors.BadRequest("Invalid password");
  if (user.firstLogin === true) {
    user.firstLogin = false;
    await user.save();
  }
  user.password = await bcrypt.hash(newPassword, 10);
  return user.save();
}

export async function resetPassword(id, newPassword) {
  const user = await User.findById(id);
  if (!user) throw new HttpErrors.NotFound("User not found");

  const password = await bcrypt.hash(newPassword, 10);
  return await User.findByIdAndUpdate({ _id: id }, { password : password });
}

export async function resetUsername(firstName, lastName, companyName, userId) {
  try {
    const user = await User.findById(userId);
    if (!user) {
      return { success: false, message: "User not found!" };
    }
    const updateFields = {};
    if (companyName) updateFields.companyName = companyName;
    if (firstName) updateFields['name.first'] = firstName;
    if (lastName) updateFields['name.last'] = lastName;

    if (Object.keys(updateFields).length === 0) {
      return { success: false, message: "No valid fields provided for update." };
    }
    const updatedUser = await User.findByIdAndUpdate(
      userId,
      { $set: updateFields },
      { new: true }
    );

    if (!updatedUser) {
      return { success: false, message: "Failed to update user." };
    }
    
    return {
      success: true,
      message: "User's has been updated successfully.",
      user: updatedUser
    };
  } catch (error) {
    console.error("Error updating user:", error);
    return { success: false, message: "An error occurred while updating the user.", error: error.message };
  }
}

export async function subscriptionExtension(workspaceId, isEarlyBirdUser) {
  try {
    const workspacePlan = await WorkspacePlan.findOne({
      workspace: workspaceId,
    });
    
    if (!workspacePlan) {
      return { success: false, message: "Workspace plan not found" };
    }

    if (!isEarlyBirdUser) {
      if (workspacePlan?.subscriptionExtension) {
        return { success: false, message: "Additional 2 months have already been given to the user." };
      }

      let updateFields = { subscriptionExtension: true };
      let updateMessage = "Trial availability updated.";

      if (workspacePlan.subscription?.sendingWarmup?.expiresAt) {
        updateFields["subscription.sendingWarmup.expiresAt"] = new Date(
          new Date(workspacePlan.subscription.sendingWarmup.expiresAt).setMonth(
            new Date(workspacePlan.subscription.sendingWarmup.expiresAt).getMonth() + 2
          )
        );
        updateMessage += " Warmup subscription extended by 2 months.";
      } else {
        updateMessage += " No warmup subscription found to extend.";
      }

      const updatedWorkspacePlan = await WorkspacePlan.findByIdAndUpdate(
        workspacePlan._id,
        { $set: updateFields },
        { new: true }
      );

      if (updatedWorkspacePlan) {
        return { success: true, message: updateMessage };
      } else {
        return { success: false, message: "Failed to update workspace plan." };
      }
    } else {
      if (!workspacePlan.EarlyBidDetails?.paymentIntentId || !workspacePlan.EarlyBidDetails?.planId) {
        return { success: false, message: "EarlyBidDetails is missing required fields. Update aborted." };
      }
      if (workspacePlan?.lifetimeSubscriptionExtension) {
        return { success: false, message: "Additional 2 months have already been given to the user." };
      }

      let updateFields = {
        lifetimeSubscriptionExtension: true
      };

      let updateMessage = "Lifetime subscription extension enabled.";

      if (workspacePlan.freeTrialExpiresAt) {
        updateFields.freeTrialExpiresAt = new Date(
          new Date(workspacePlan.freeTrialExpiresAt).setMonth(
            new Date(workspacePlan.freeTrialExpiresAt).getMonth() + 2
          )
        );
        updateMessage += " Free trial extended by 2 months.";
      } else {
        updateMessage += " No free trial found to extend.";
      }

      const updatedWorkspacePlan = await WorkspacePlan.findByIdAndUpdate(
        workspacePlan._id,
        { $set: updateFields },
        { new: true }
      );

      if (updatedWorkspacePlan) {
        return { success: true, message: updateMessage };
      } else {
        return { success: false, message: "Failed to update workspace plan." };
      }
    }
  } catch (error) {
    console.error("Error updating trial:", error);
    return { success: false, message: "An error occurred while updating trial." };
  }
}

export async function updateTracking(id) {
  const user = await User.findById(id);
  if (!user) throw new HttpErrors.NotFound("User not found");
  user.isTrackedByGoogleAds = true;
  return user.save();
}

export async function createAppSumoPlan(user, data) {
  const updatedUser = await User.findByIdAndUpdate(user.id, {
    appSumoCode: data?.coupon?.code,
    assignedPlan: data?.coupon?.priceId,
  });
  await deleteCoupon(data?.coupon?.code);
  return updatedUser;
}

export const fetchUsersInLast14Days = async () => {
  try {
    const currentDate = moment();
    const fourteenDaysAgo = moment().subtract(14, "days");

    const users = await User.find({
      createdAt: { $gte: fourteenDaysAgo.toDate(), $lte: currentDate.toDate() },
      $or: [
        { assignedPlan: null },
        { assignedPlan: { $exists: false } },
        { isAppSumoRefund: true },
        { isAppSumoRefund: { $exists: false } }
      ]
    });

    return users;
  } catch (error) {
    // console.error("Error fetching users:", error);
    rollbar.error("Error fetching users:", error);
  }
};

export async function deleteUser(req) {
  const {
    userId
  } = req.body;
  const user = await User.findById(userId);
  if (user?._id && user?.email) {

    if(user?.isPartner === true){
      await deletePartnerUsers(user?._id);
    } else if(user?.partnerAccountId) {
      const partnerUser = await User.findById(user?.partnerAccountId, 'currentWorkspace');
    }

    await WorkspacePlan.deleteOne({ user });
    await Productlicence.deleteOne({ activation_email: user.email });
    await User.findByIdAndDelete(user?._id);
    await Account.deleteMany({createdBy: user?._id});
    return { message: "User deleted successfully!" }
  } else {
    return { message: "User not present!" }
  }
}

const deletePartnerUsers = async (partnerAccountId) => {
  // Find all users associated with the partnerAccountId
  const users = await User.find({ partnerAccountId });
  
  if (users.length === 0) return; // If no users, exit early
  
  // // Extract user IDs and emails
  const userIds = users.map(user => user._id);
  const userEmails = users.map(user => user.email);

  // Delete related records using bulk operations
  await Promise.allSettled([
    WorkspacePlan.deleteMany({ user: { $in: userIds } }), // Delete all workspace plans for the users
    Productlicence.deleteMany({ activation_email: { $in: userEmails } }), // Delete product licenses for user emails
    User.deleteMany({_id: {$in: userIds }}), // Delete the user
    Account.deleteMany({ createdBy: { $in: userIds } }) // Delete accounts created by the users
  ]);
};



export async function updateSearchVerification() {
  try {
    const result = await User.updateMany(
      {},
      {
        $set: { "searchVerification": false }
      }
    );

    console.log(`${result.modifiedCount} documents were updated.`);
  } catch (error) {
    console.error('Error updating documents:', error);
  } finally {
    await client.close();
  }
}

export async function updateDomainrRapidapiKey(userId, apiKey) {
  try {
    await User.updateOne(
      { _id: userId },
      {
        $set: { domainrRapidApiKey: apiKey }
      }
    );
  } catch (error) {
    throw error;
  }
}

// Onboarding service functions

export async function saveOnboardingData(userId, onboardingData) {
  const { role, industry, companySize, referralSource, firstName, lastName, companyName } = onboardingData;

  const updateFields = {};

  if (firstName) updateFields['name.first'] = firstName;
  if (lastName) updateFields['name.last'] = lastName;
  if (companyName) updateFields.companyName = companyName;

  const user = await User.findByIdAndUpdate(
    userId,
    { $set: updateFields },
    { new: true }
  );

  if (!user) throw new HttpErrors.NotFound("User not found");
  return user;
}

export async function getOnboardingStatus(userId) {
  const user = await User.findById(userId).select('onboarding');
  if (!user) throw new HttpErrors.NotFound("User not found");
  return user.onboarding;
}

export async function updateTourProgress(userId, tourName, completed = true) {
  const user = await User.findByIdAndUpdate(
    userId,
    { $set: { [`tours.${tourName}`]: completed } },
    { new: true }
  );

  if (!user) throw new HttpErrors.NotFound("User not found");
  return user.tours;
}

export async function getTourProgress(userId) {
  const user = await User.findById(userId).select('tours');
  if (!user) throw new HttpErrors.NotFound("User not found");
  return user.tours || {};
}

export async function bulkUpdateTours(userId, toursData) {
  const user = await User.findByIdAndUpdate(
    userId,
    { $set: { tours: toursData } },
    { new: true }
  );

  if (!user) throw new HttpErrors.NotFound("User not found");
  return user.tours;
}
