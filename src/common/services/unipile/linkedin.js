import { PROVIDERS } from "../../../constants/unipile.js";
import UnipileConnector from "./common.js";

const unipileConnector = new UnipileConnector();

const getMyClient = async () => {
    return await unipileConnector.getClient();
};

class Linkedin {
    async getAllChat(payload) {
        const { accountId, before, after, limit, cursor, unread = false } = payload;

        if (!accountId) {
            throw new Error("account_id is required");
        }

        let params = {
            before: before ?? '',
            after: after ?? '',
            limit: limit ?? 0,
            account_type: PROVIDERS.LINKEDIN.toUpperCase(),
            account_id: accountId ?? '',
            cursor: cursor ?? '',
            unread: unread ?? false,
        };

        const client = await getMyClient();
        return await client.messaging.getAllChats(params);
    }

    async getAllExistingChats(payload) {
        try {
            const { attendee_id, account_id } = payload
            const client = await getMyClient();
            const respObj = await client.messaging.getAllChatsFromAttendee({attendee_id, account_id});
            return respObj;
        } catch (error) {
            // Handle 404 - attendee not found means no existing chat
            if (error.body?.status === 404) {
                return {
                    object: 'ChatList',
                    items: []
                };
            }
            throw new Error(error);
        }
    }

    async getUserProfile(payload) {
        try {
            const { accountId, identifier } = payload;
            const client = await getMyClient();

            if (!accountId) {
                throw new Error("account_id is required");
            }
            if (!identifier) {
                throw new Error("identifier is required");
            }

            let params = {
                identifier: identifier ?? '',
                account_id: accountId ?? '',
                notify: payload?.notify ?? false,
            };

            if (payload.linkedInApi) params.linkedin_api = payload.linkedInApi;
            if (payload.linkedInSection) params.linkedin_section = payload.linkedInSection;
            return await client.users.getProfile(params);
        } catch (error) {
            console.error("Error in getUserProfile:", error);
            throw error;
        }
    }

    async getOwnProfile(payload) {
        const { accountId } = payload;
        const client = await getMyClient();

        if (!accountId) {
            throw new Error("account_id is required");
        }

        return await client.users.getOwnProfile(accountId);
    }

    async sendInvitation(payload) {
        const { accountId, providerId, message } = payload;
        const client = await getMyClient();

        if (!accountId) {
            throw new Error("account_id is required");
        }
        if (!providerId) {
            throw new Error("provider_id is required");
        }

        let params = {
            account_id: accountId ?? '',
            provider_id: providerId ?? '',
            message: message ?? '',
        };

        return await client.users.sendInvitation(params);
    }

    async getAllInvitationsSent(payload) {
        const { accountId, cursor, limit } = payload;
        const client = await getMyClient();

        if (!accountId) {
            throw new Error("account_id is required");
        }

        let params = {
            account_id: accountId,
            cursor: cursor ?? '',
            limit: limit ?? 0,
        };

        return await client.users.getAllInvitationsSent(params);
    }

    async cancelInvitation(payload) {
        const { accountId, invitationId } = payload;
        const client = await getMyClient();

        if (!accountId) {
            throw new Error("account_id is required");
        }
        if (!invitationId) {
            throw new Error("invitation_id is required");
        }

        let params = {
            account_id: accountId,
            invitation_id: invitationId,
        };

        return await client.users.cancelInvitationSent(params);
    }

    async startNewChat(payload) {
        try {
        const { accountId, message, subject, attachments, options, linkedInSection, voiceMessage, attendeesIds ,inMail} = payload;
        const client = await getMyClient();

        if (!accountId) {
            throw new Error("account_id is required");
        }
        if (!attendeesIds) {
            throw new Error("attendees_ids is required");
        }
        if (!message) {
            throw new Error("text is required");
        }

        let params = {
            account_id: accountId,
            attendees_ids: attendeesIds,
            subject: subject ?? '',
            attachments: attachments ?? [],
            options: options ?? {},
            text: message,
        };

        if (linkedInSection) params.options.linkedin = linkedInSection;
        if (voiceMessage) params.voice_message = voiceMessage;

        return await client.messaging.startNewChat(params);
          } catch (error) {
            console.error("Error in startNewChat:", error);
            throw error;
        }
    }

    async sendMessage(payload) {
        try {
        const { chatId, message, subject, attachments, options, linkedInSection, voiceMessage, threadId, accountId } = payload;
        const client = await getMyClient();

        if (!chatId) {
            throw new Error("chat_id is required");
        }
        if (!message) {
            throw new Error("text is required");
        }

        let params = {
            account_id: accountId,
            chat_id: chatId,
            subject: subject ?? '',
            attachments: attachments ?? [],
            options: options ?? {},
            thread_id: threadId ?? '',
            text: message,
        };

        if (linkedInSection) params.linkedin = linkedInSection;
        if (voiceMessage) params.voice_message = voiceMessage;

        return await client.messaging.sendMessage(params);
         } catch (error) {
            console.error("Error in sendMessage:", error);
            throw error;
        }
    }

    async getChatById(payload) {
        const { chatId, cursor, limit, before, after, senderId } = payload;
        const client = await getMyClient();

        if (!chatId) {
            throw new Error("chat_id is required");
        }

        let params = {
            chat_id: chatId ?? '',
            cursor: cursor ?? '',
            limit: limit ?? 0,
            before: before ?? '',
            after: after ?? '',
            sender_id: senderId ?? '',
        };

        return await client.messaging.getAllMessagesFromChat(params);
    }

    async getAttachments(payload) {
        const { attachmentId, messageId } = payload;
        const client = await getMyClient();

        if (!attachmentId) {
            throw new Error("attachment_id is required");
        }
        if (!messageId) {
            throw new Error("message_id is required");
        }

        let params = {
            attachment_id: attachmentId ?? '',
            message_id: messageId ?? '',
        };

        return await client.messaging.getMessageAttachment(params);
    }

    async getInMailCredit(accountId) {
        try {
              const options = {
            method: 'GET',
            headers: {
                accept: 'application/json',
                'X-API-KEY': process.env.UNIPILE_ACCESS_TOKEN,
            },
        };

        return await fetch(`${process.env.UNIPILE_DSN}/api/v1/linkedin/inmail_balance?account_id=${accountId}`, options)
            .then(response => response.json())
            .then(response => response)
            .catch(err => {
                console.log("Error in getInMailCredit:", err);
            });
        } catch (error) {
            console.error("Error in getInMailCredit:", error);
            throw error;
            
        }
    }
      
}

export default Linkedin;
