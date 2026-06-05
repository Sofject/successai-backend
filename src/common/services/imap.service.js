import { ImapFlow } from 'imapflow';
import { MAILBOXES } from '../../constants/index.js';
import { apiRequestForSpamCount, apiRequestForGetMailboxes } from "../../warmup/warmupEmailEngineApis.js"

export const getMailboxList = async ({ emailEngineAccountId, mailbox }) => {
	try {
		const mailboxList = await apiRequestForGetMailboxes(emailEngineAccountId);
		const mailboxMapping = MAILBOXES[mailbox?.toLowerCase()];
		if (!mailboxMapping) {
			throw new Error('No Mapping for corresponding mailbox');
		}
		let mailBoxPath = '';
		for (const iterator of mailboxList) {
			const mailboxName = iterator.name;
			if (mailboxMapping.includes(mailboxName.toLowerCase())) {
				mailBoxPath = iterator.path;
			}
		}
		if (!mailBoxPath) {
			throw new Error('No mailbox found for the account');
		}
		return mailBoxPath;
	} catch (err) {
		// console.error('[ERROR] Error in getMailboxList:', err);
		throw err;
	}
};


// export const getMailboxList = async ({ client, mailbox }) => {
// 	try {
// 		const mailboxList = await client.list();
// 		const mailboxMapping = MAILBOXES[mailbox?.toLowerCase()];
// 		if (!mailboxMapping) {
// 			throw new Error('No Mapping for corresponding mailbox');
// 		}
// 		let mailBoxPath = '';
// 		for (const iterator of mailboxList) {
// 			const mailboxName = iterator.name;
// 			if (mailboxMapping.includes(mailboxName.toLowerCase())) {
// 				mailBoxPath = iterator.path;
// 			}
// 		}
// 		if (!mailBoxPath) {
// 			throw new Error('No mailbox found for the account');
// 		}
// 		return mailBoxPath;
// 	} catch (err) {
// 		// logger.error('Error:', err);
// 	}
// };

export const getEmailsCount = async ({ emailEngineAccountId, messageId, mailBox }) => {
	try {
		let searchEmailCount = 0;
		const messages = await apiRequestForSpamCount(emailEngineAccountId, mailBox, messageId);

		if (Array.isArray(messages) && messages.length > 0) {
			searchEmailCount = 1;
		} else {
		}

		return searchEmailCount;
	} catch (err) {
		// console.error('[ERROR] Error in getEmailsCount:', err);
		return 0;
	}
};

// export const getEmailsCount = async ({ client, searchParam, mailBox }) => {
//   let lock = await client.getMailboxLock(mailBox);
//   try {
// 		let searchEamilCount = 0;
// 		if (searchParam?.or?.length) {
// 			for (const iterator of searchParam?.or) {
// 				const uids = await client.search(iterator, { uid: true });
// 				if (uids?.length > 0) {
// 					searchEamilCount = uids.length;
// 					break;
// 				}
// 			}
// 		} else {
// 			const uids = await client.search(searchParam, { uid: true });
// 			searchEamilCount = uids.length;
// 		}
// 		return searchEamilCount;
//   } catch (err) {
//     // logger.error('Error:', err);
//   } finally {
//     lock.release();
//   }
// };


