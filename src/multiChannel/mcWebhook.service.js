import MultiChannel from "./models/multichannel.model.js";
import { deductLinkedinCredit } from "../leads/helper/creditDeduction.js";
import { saveLinkedinUserInCache } from "./multichannel.controller.js";
import UnipileConnector from "../common/services/unipile/common.js";
import LinkedinLimits from "./models/linkedinLimits.model.js";
import User from "../user/models/user.model.js";

const unipileConnector = new UnipileConnector();

export async function handleStatusOK(accountId) {
    try {
        const updatedAccount = await MultiChannel.findOneAndUpdate(
            { account_id: accountId },
            { account_status: "OK" },
            { new: true }
        );

        if (!updatedAccount) return;
    } catch (error) {
        handleError(error);
    }
}

export async function handleErrorStatus(accountId) {
    try {
        const updatedAccount = await MultiChannel.findOneAndUpdate(
            { account_id: accountId },
            { account_status: "STOPPED" },
            { new: true }
        );

        if (!updatedAccount) return;
    } catch (error) {
        handleError(error);
    }
}

export async function handleConnectingStatus(accountId) {
    try {
        const updatedAccount = await MultiChannel.findOneAndUpdate(
            { account_id: accountId },
            { account_status: "CONNECTING" },
            { new: true }
        );

        if (!updatedAccount) return;
    } catch (error) {
        handleError(error);
    }
}

export async function handleDeletedAccount(accountId) {
    try {
        const account = await MultiChannel.findOneAndDelete({ account_id: accountId });

        if (!account) return;

        await deductLinkedinCredit(account.workspace_id, -1);
    } catch (error) {
        handleError(error);
    }
}

export async function retryRetrieveAccount(accountId, retries = 10, delay = 120000) {
    for (let attempt = 1; attempt <= retries; attempt++) {
        try {
            const accountInfo = await unipileConnector.getAccountById(accountId);
            if (accountInfo && accountInfo?.object === "Account") {
                return accountInfo;
            }
            throw new Error("Invalid account information received");
        } catch (error) {
            if (attempt === retries) throw new Error("Failed to fetch account after multiple attempts");
            await new Promise((resolve) => setTimeout(resolve, delay));
        }
    }
}

export async function handleCreationSuccess(accountId, name) {
    try {
        const [userEmail, workspace_id, linkedinEmail] = name.split(" ");
        if (!userEmail || !workspace_id) {
            throw new Error("Invalid name format. Expected 'email workspace_id'");
        }

        const accountFound = await MultiChannel.findOne({ "account_obj.email": linkedinEmail });

        if (accountFound) {
            await unipileConnector.removeAccount(accountId);
            return;
        }

        const newAccount = new MultiChannel({
            email: userEmail,
            workspace_id,
            account_id: accountId,
            account_type: 'LINKEDIN',
            account_status: "OK",
            account_obj: {
                email: linkedinEmail,
            },
        });

        await newAccount.save();

        const linkedinLimits = {
            connectionRequests: { daily: 20, weekly: 100, monthly: 300 },
            messages: { daily: 50, weekly: 200, monthly: 800 },
            inMail: { daily: 10, weekly: 40, monthly: 160 }
        }

        // const userId = await User.findOne(
        //     { email: newAccount.email },
        //     { _id: 1 }                       
        // ).lean();

        const newLimits = new LinkedinLimits({ ...linkedinLimits, workspace_id , account_id: accountId });
        await newLimits.save();

        await deductLinkedinCredit(workspace_id, 1);

        (async () => {
            try {
                const accountInfo = await retryRetrieveAccount(accountId);
                const currentAccount = await MultiChannel.findOne({ account_id: accountId });
                const { connection_params, ...rest } = accountInfo;
                const { id: provider_id, ...restConnectionParams } = connection_params?.im;

                await MultiChannel.updateOne(
                    { account_id: accountId },
                    {
                        $set: {
                            account_type: accountInfo.type,
                            account_obj: {
                                ...currentAccount.account_obj,
                                ...rest,
                                provider_id,
                                ...restConnectionParams,
                            },
                        },
                    }
                );

                const { username, publicIdentifier: public_identifier } = restConnectionParams;
                const [first_name, last_name] = username.split(" ");

                await saveLinkedinUserInCache({
                    provider_id,
                    public_identifier,
                    first_name,
                    last_name,
                });
            } catch (error) {
                console.error(`Failed to retrieve account: ${error.message}`);
            }
        })();
    } catch (error) {
        throw new Error(error.message || "An unexpected error occurred");
    }
}

export async function handleReconnectedAccount(accountId) {
    try {
        const updatedAccount = await MultiChannel.findOneAndUpdate(
            { account_id: accountId },
            { account_status: "OK" },
            { new: true }
        );

        if (!updatedAccount) return;
    } catch (error) {
        handleError(error);
    }
}

export async function handleCredentialsIssue(accountId) {
    try {
        const updatedAccount = await MultiChannel.findOneAndUpdate(
            { account_id: accountId },
            { account_status: "DISCONNECTED" },
            { new: true }
        );

        if (!updatedAccount) return;
    } catch (error) {
        handleError(error);
    }
}

function handleError(error) {
    if (error.name === "ValidationError") {
        throw new Error(`Validation Error: ${error.message}`);
    } else if (error.name === "MongoError") {
        throw new Error(`Database Error: ${error.message}`);
    } else {
        throw new Error(error.message || "An unexpected error occurred");
    }
}
