import MultiChannel from "./models/multichannel.model.js";
import { deductLinkedinCredit } from "../leads/helper/creditDeduction.js";
import mongoose from "mongoose";
import CampaignActivity from "../campaigns/models/campaign-activity.model.js";
import CampaignActivityType from "../campaigns/enum/campaign-activity-type.enum.js";
import HttpErrors from 'http-errors';
import redisConnection from "../common/utils/config.js";
import * as McWebhookService from './mcWebhook.service.js'
import LinkedinLimits from "./models/linkedinLimits.model.js";
import LinkedinUserCache from "./models/linkedinUserCache.model.js";
import UnipileConnector from "../common/services/unipile/common.js";

const unipileConnector = new UnipileConnector();

export const checkLinkedInAccountAlreadyExists = async (req, res) => {
    const { email } = req.params;
    const account = await MultiChannel.findOne({ "account_obj.email": email });
    if (account) {
        return res.send({ exists: true });
    }
    return res.send({ exists: false });
}

export const retrieveAnAccount = async (account_id) => {
    const options = {
        method: 'GET',
        headers: {
            accept: 'application/json',
            'X-API-KEY': process.env.UNIPILE_ACCESS_TOKEN
        }
    }
    const response = await fetch(
        `${process.env.UNIPILE_DSN}/api/v1/users/me?account_id=${account_id}`,
        options
    )
    const data = await response.json()
    return { account_id, ...data }
}

export const saveLinkedinUserInCache = async ({ first_name, last_name, provider_id, public_identifier }) => {
    try {
        const existingUser = await LinkedinUserCache.findOne({ publicIdentifier: public_identifier });
        if (!existingUser) {
            await LinkedinUserCache.create({
                firstName: first_name,
                lastName: last_name,
                providerId: provider_id,
                publicIdentifier: public_identifier,
            });
        }
    } catch (error) {
        throw new Error(error.message || "An unexpected error occurred");
    }
};




const getAccount = async (accountId) => {
    const options = {
        method: 'GET',
        headers: {
            accept: 'application/json',
            'X-API-KEY': process.env.UNIPILE_ACCESS_TOKEN
        }
    };
    const fetchedAccount = await fetch(`${process.env.UNIPILE_DSN}/api/v1/accounts/${accountId}`, options)
    const account = await fetchedAccount.json();
    return account;
}

async function getTodayActivityCount(account_id, enumType) {
    return 0;
}

const getPastWeekActivityCount = async (account_id, enumType) => {
    return 0;
}

const updateAccountConnectionStatus = async (account) => {
    try {
        const fetchedAccount = await getAccount(account.account_id);
        const newAccountObj = { ...account.account_obj, sources: fetchedAccount.sources };
        await MultiChannel.findOneAndUpdate({ account_id: account.account_id }, { account_obj: newAccountObj });
    } catch (error) {
        throw error;
    }
}

// export async function getLinkedAccounts(req, res) {
//     try {
//         const { email, workspace_id, filter } = await req.body;
//         let objToFind = { email, workspace_id };
//         if (filter) {
//             objToFind.account_type = filter;
//         }
//         const accounts = await MultiChannel.find(objToFind);

//         let finalAccounts = [];
//         for (let account of accounts) {
//             let linkedInRequestSentToday = 0;
//             let linkedInMessageSentToday = 0;
//             let linkedInMessageSentPastWeek = 0;
//             let linkedInRequestSentPastWeek = 0;
//             let bouncedMessagePastWeek = 0;
//             try {
//                 linkedInRequestSentToday = await getTodayActivityCount(account._id, CampaignActivityType.linkedinInviteSent);
//                 linkedInMessageSentToday = await getTodayActivityCount(account._id, CampaignActivityType.linkedinMessageSent);
//                 linkedInMessageSentPastWeek = await getPastWeekActivityCount(account._id, CampaignActivityType.linkedinMessageSent);
//                 linkedInRequestSentPastWeek = await getPastWeekActivityCount(account._id, CampaignActivityType.linkedinInviteSent);
//                 bouncedMessagePastWeek = await getPastWeekActivityCount(account._id, CampaignActivityType.linkedinMessageBounce);
//             } catch (error) {
//                 throw new HttpErrors.InternalServerError("Unable to fetch activity counts");
//             }

//             finalAccounts.push({
//                 ...account._doc,
//                 linkedInRequestSentToday,
//                 linkedInMessageSentToday,
//                 linkedInMessageSentPastWeek,
//                 linkedInRequestSentPastWeek,
//                 bouncedMessagePastWeek,
//             });
//         }

//         return res.send({ accounts: finalAccounts, success: true });
//     } catch (error) {
//         throw new HttpErrors.InternalServerError(error.message);
//     }
// }
export async function getLinkedAccounts(req, res) {
    try {
        // const email = req.user.email;
        const workspace_id = req.workspace._id;
        const { filter, search, offset = 0, limit = 10 } = req.body; // Default offset and limit
        // let objToFind = { email, workspace_id };
        let objToFind = { workspace_id };


        if (filter) {
            objToFind.account_type = filter;
        }

        if (search) {
            objToFind["account_obj.email"] = { $regex: search, $options: "i" }; // Case-insensitive search
        }

        // Fetch accounts with pagination
        const accounts = await MultiChannel.find(objToFind)
            .skip(parseInt(offset)) // Skip the first `offset` records
            .limit(parseInt(limit)); // Limit the number of results to `limit`

        // Count total records for pagination metadata
        const total = await MultiChannel.countDocuments(objToFind);

        let finalAccounts = [];
        for (let account of accounts) {
            let linkedInRequestSentToday = 0;
            let linkedInMessageSentToday = 0;
            let linkedInMessageSentPastWeek = 0;
            let linkedInRequestSentPastWeek = 0;
            let bouncedMessagePastWeek = 0;
            try {
                linkedInRequestSentToday = await getTodayActivityCount(account._id, CampaignActivityType.linkedinInviteSent);
                linkedInMessageSentToday = await getTodayActivityCount(account._id, CampaignActivityType.linkedinMessageSent);
                linkedInMessageSentPastWeek = await getPastWeekActivityCount(account._id, CampaignActivityType.linkedinMessageSent);
                linkedInRequestSentPastWeek = await getPastWeekActivityCount(account._id, CampaignActivityType.linkedinInviteSent);
                bouncedMessagePastWeek = await getPastWeekActivityCount(account._id, CampaignActivityType.linkedinMessageBounce);
            } catch (error) {
                throw new HttpErrors.InternalServerError("Unable to fetch activity counts");
            }

            finalAccounts.push({
                ...account._doc,
                linkedInRequestSentToday,
                linkedInMessageSentToday,
                linkedInMessageSentPastWeek,
                linkedInRequestSentPastWeek,
                bouncedMessagePastWeek,
            });
        }

        // Include pagination metadata
        return res.send({
            accounts: finalAccounts,
            total,
            offset: parseInt(offset),
            limit: parseInt(limit),
            success: true,
        });
    } catch (error) {
        res.status(error.status || 500).send({ error: error.message || "Internal Server Error", success: false });
    }
}

export async function deleteLinkedAccount(req, res) {
    try {
        const { id } = await req.params;
        const response = await unipileConnector.removeAccount(id);
         await MultiChannel.findOneAndDelete({ account_id: id });
         await LinkedinLimits.findOneAndDelete({ account_id: id });
        if (response.error || response.detail) {
            return res.status(400).send({ error: response.error || response.detail, success: false });
        }
        return res.send({ success: true });
    } catch (error) {
        throw new HttpErrors.InternalServerError(error.message);
    }
}

export async function storeWorkSpaceId(req, res) {
    const { email, workspace_id, userEmail } = req.body;
    if (!workspace_id || !userEmail) {
        return res.status(400).send('workspaceId, Email and userEmail are required');
    }
    await redisConnection.set(email, JSON.stringify({ workspace_id, userEmail }), 'EX', 3600);
    return res.send({ success: true });
}

export async function updateLinkedinLimits(req, res) {
    try {
        // const user_id = req.user?._id;
        const workspace_id = req.workspace?._id;
        const { linkedinLimits , account_id  } = req.body;

        if (!linkedinLimits) {
            return res.status(400).send({ error: 'linkedinLimits is required', success: false });
        }

        const existingLimits = await LinkedinLimits.findOne({ workspace_id, account_id });
        if (existingLimits) {
            await LinkedinLimits.findOneAndUpdate({workspace_id, account_id }, { ...linkedinLimits });
        } else {
            const newLimits = new LinkedinLimits({ ...linkedinLimits, workspace_id, account_id });
            await newLimits.save();
        }

        return res.send({ success: true });
    } catch (error) {
        if (error.name === "ValidationError") {
            return res.status(400).send({ error: error.message, success: false });
        } else if (error.name === "MongoError") {
            return res.status(500).send({ error: "Database error occurred", success: false });
        } else {
            return res.status(500).send({ error: error.message || "An unexpected error occurred", success: false });
        }
    }
}

export async function getLinkedinLimits(req, res) {
    try {
        // const user_id = req.user?._id;
        const workspace_id = req.workspace?._id;
        const account_id = req.query.account_id;

        if (!workspace_id || !account_id) {
            return res.status(400).send({ error: "Invalid workspace or account Id", success: false });
        }

        const limits = await LinkedinLimits.findOne({ workspace_id, account_id }).select('-_id -__v -workspace_id -account_id');
        const usages = await MultiChannel.findOne({ workspace_id, account_id }).select('usage');

        if (!limits) {
            return res.status(404).send({ error: "LinkedIn limits not found", success: false });
        }

        if (!usages) {
            return res.status(404).send({ error: "LinkedIn usages not found", success: false });
        }

        return res.send({ limits, usages: usages.usage, success: true });
    } catch (error) {
        return res.status(error.status || 500).send({ error: error.message || "Internal Server Error", success: false });
    }
}

export async function returnUnipileHostedAuthUrl(req, res) {
    try {
        const { provider, linkedInEmail, type, accountId } = req.body;
        const response = await unipileConnector.connectWithHostedAuth({ provider, userId: req.user.email, workspaceId: req.workspace._id, linkedInEmail, type, accountId })
        res.status(200).send(response);
    } catch (error) {
        res.status(error.status || 500).send({ error: error.message || "Internal Server Error", success: false });
    }    
}

export async function linkedinAccountConnectionWebhook(req, res) {
    try {
        const { account_id: accountId, name, status } = req.body;

        if (!accountId || !status) {
            return res.status(400).json({ error: "Missing required fields", success: false });
        }

        if (status === "CREATION_SUCCESS") {
            await McWebhookService.handleCreationSuccess(accountId, name);
        } else if (status === "RECONNECTED") {
            await McWebhookService.handleReconnectedAccount(accountId);
        }

        res.status(200).json({ message: "Webhook processed successfully", success: true });
    } catch (error) {
        res.status(500).json({
            error: error.message || "Internal Server Error",
            success: false,
        });
    }
}

export async function accountStatusWebhook(req, res) {
    const payload = req.body;
    try {
        if (payload?.AccountStatus) {
            const accountStatus = payload.AccountStatus;
            const accountId = accountStatus.account_id;
            const accountType = accountStatus.account_type;
            const message = accountStatus.message;

            console.log(`Account ID: ${accountId}, Type: ${accountType}, Status: ${message}`);

            // Handle different statuses
            switch (message) {
                case "OK":
                    await McWebhookService.handleStatusOK(accountId);
                    break;
                case "ERROR":
                case "STOPPED":
                    await McWebhookService.handleErrorStatus(accountId);
                    break;
                case "CONNECTING":
                    await McWebhookService.handleConnectingStatus(accountId);
                    break;
                case "DELETED":
                    await McWebhookService.handleDeletedAccount(accountId);
                    break;
                case "CREDENTIALS":
                    await McWebhookService.handleCredentialsIssue(accountId);
                    break;
                default:
                    break;
            }

            res.status(200).send("Webhook processed");
        }
    } catch (error) {
        res.status(error.status || 500).send({ error: error.message || "Internal Server Error", success: false });
    }
}

export async function messageStatusWebhook(req, res) {
    const payload = req.body;
    if (payload.event !== 'message_received') {
        return res.status(200).send("Webhook processed");
    }
    const accountId = payload.account_id;
    const unipileAccountUserId = payload.account_info?.user_id;
    const senderProviderId = payload.sender?.attendee_provider_id;
    const recieverProviderId = payload.attendees[0]?.attendee_provider_id;

    const amITheSender = unipileAccountUserId === senderProviderId;

    const message = payload.message;

    // const accountId = payload.account_id;
    // const messageId = payload.message_id;
    // const messageStatus = payload.message_status;
    // const message = payload.message;
    // console.log(`Account ID: ${accountId}, Message ID: ${messageId}, Status: ${messageStatus}, Message: ${message}`);

    // Handle different statuses
    // switch (messageStatus) {
    //     case "SENT":
    //         await McWebhookService.handleSentMessage(accountId, messageId);
    //         break;
    //     case "DELIVERED":
    //         await McWebhookService.handleDeliveredMessage(accountId, messageId);
    //         break;
    //     case "BOUNCED":
    //         await McWebhookService.handleBouncedMessage(accountId, messageId);
    //         break;
    //     case "ERROR":
    //         await McWebhookService.handleErrorMessage(accountId, messageId);
    //         break;
    //     default:
    //         console.log("Unknown status:", messageStatus);
    // }

    res.status(200).send("Webhook processed");
}