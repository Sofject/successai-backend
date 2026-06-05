import smtp from "./model.js";
import Account from "../../account/models/account.model.js";

export async function addSmtpAccount(requestBody, requestUser) {
  try {
    const _id = requestUser.isTeamMember ? requestUser.teamMemberDetails.wlPartnerId : requestUser._id;

    await smtp.findOneAndUpdate(
      { whiteLabelPartner: _id },
      {
        $set: {
          accountId: requestBody.accountId,
          email: requestBody.email,
          whiteLabelPartner: _id
        },
      },
      { upsert: true, new: true }
    );


    return {
      success: true,
      message: "Email configuration added successfully.",
      status: 200,
      data: {
        whiteLabelPartner: _id,
        email: requestBody.email,
        accountId: requestBody.accountId
      },
    };
  } catch (error) {
    throw error;
  }
}

export async function getPartnerEmails(user) {
  const _id = user.isPartner ? user._id : user.partnerAccountId;

  let accounts = await Account.find({ partnerAccountId: _id }, { name: 1, email: 1, emailEngineAccountId: 1 }).lean();
  const smtpAccount = await smtp.findOne({ whiteLabelPartner: _id }).lean();

  return {
    success: true,
    message: "Email configuration fetched successfully.",
    status: 200,
    data: {accounts, smtpAccount},
  };
}