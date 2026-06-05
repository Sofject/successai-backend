import axios from "axios";
import Setting from '../account/enum/warmup-setting-type.js';
import Provider from '../account/enum/provider.enum.js';
import Account from "../account/models/account.model.js";
import rollbar from "../common/utils/rollbar.js";

export async function apiRequestForSearchMesssag(accountId, mailBox, to, from,  subject, type, messageId = null) {
  try {
    const account = await Account.findOne({emailEngineAccountId: accountId}).populate('connectionWith');

    if (!account?.connectionWith) {
      // console.error(`[ERROR] apiRequestForSearchMesssag: No connection found for account ${accountId}`);
      return [];
    }

    const {ip: EMAIL_ENGINE_URL, accessToken} = account.connectionWith;

    const searchCriteria = {
      search: { from, to }
    };

    if (type === Setting.OPEN) searchCriteria.search.seen = "true";
    else if (type === Setting.IMPORTANT) searchCriteria.search.flagged = "true";

    if (messageId) {
      searchCriteria.search.header = { "Message-ID": messageId };
    }

    const apiKey = accessToken;
    const url = `${EMAIL_ENGINE_URL}/v1/account/${accountId}/search?path=${encodeURIComponent(mailBox)}&pageSize=1`;
    let config = {
      method: 'post',
      maxBodyLength: Infinity,
      url: url,
      headers: {
        'Authorization': `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
        'x-ee-timeout': 60000,
      },
      data: searchCriteria
    };

    const result = await axios(config);
    const messages = result?.data?.messages;

    return messages || [];
  } catch (err) {
    // const errorData = err?.response?.data || err?.message || 'Unknown error';
    // console.error(`[ERROR] apiRequestForSearchMesssag failed for MessageID ${messageId}:`, errorData);
    return [];
  }
}

  export async function apiRequestForSpamCount(accountId, mailBox, messageId) {
  try {
    const account = await Account.findOne({emailEngineAccountId: accountId}).populate('connectionWith');

    if (!account?.connectionWith) {
      return [];
    }

    const {ip: EMAIL_ENGINE_URL, accessToken} = account.connectionWith;

    const searchCriteria = {
      search: {
        header: {
          "Message-ID": messageId
        }
      }
    };

    const apiKey = accessToken;
    const url = `${EMAIL_ENGINE_URL}/v1/account/${accountId}/search?path=${encodeURIComponent(mailBox)}&pageSize=1`;
    let config = {
      method: 'post',
      maxBodyLength: Infinity,
      url: url,
      headers: {
        'Authorization': `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
        'x-ee-timeout': 60000,
      },
      data: searchCriteria
    };

    const result = await axios(config);
    const messages = result?.data?.messages;

    if (!messages || messages.length === 0) {
    } else {
    }

    return messages || [];
    } catch (err) {
      // const errorData = err?.response?.data || err?.message || 'Unknown error';
      // console.error(`[ERROR] apiRequestForSpamCount failed for MessageID ${messageId}:`, errorData);
      return [];
    }
  }

  export async function apiRequestForChangeFlag(accountId, mailBox, to, from,  subject, flag) {
    try {
      const account = await Account.findOne({emailEngineAccountId: accountId}).populate('connectionWith');

      if (!account?.connectionWith) {
        // console.error(`[ERROR] apiRequestForChangeFlag: No connection found for account ${accountId}`);
        return null;
      }

      const {ip: EMAIL_ENGINE_URL, accessToken} = account.connectionWith;

      let data = {
          search: {
            from,
            to,
            subject
          },
          update: {
            flags: {
              add: [
                `\\${flag}`
              ]
            }
          }
    }
    const apiKey = accessToken;
    const url = `${EMAIL_ENGINE_URL}/v1/account/${accountId}/messages?path=${encodeURIComponent(mailBox)}`;
      let config = {
        method: 'put',
        maxBodyLength: Infinity,
        url: url,
        headers: {
          'Authorization': `Bearer ${apiKey}`,
          'Content-Type': 'application/json',
          'x-ee-timeout': 60000,
        },
        data,
      };

      const result = await axios(config);
      const addFlag = result?.data?.flags?.add;

      return addFlag;
    } catch (err) {
      // const errorData = err?.response?.data || err?.message || 'Unknown error';
      // console.error(`[ERROR] apiRequestForChangeFlag failed:`, errorData);
      return null;
    }
  }
  
  export async function apiRequestForMoveToInbox(accountId, mailBox, to, from,  subject, messageId = null) {
    try {
      const account = await Account.findOne({emailEngineAccountId: accountId}).populate('connectionWith');

      if (!account?.connectionWith) {
        // console.error(`[ERROR] apiRequestForMoveToInbox: No connection found for account ${accountId}`);
        return null;
      }

      const {ip: EMAIL_ENGINE_URL, accessToken} = account.connectionWith;

      let data = {
          search: {
          },
      path: 'INBOX'
    }

    if (messageId) {
      data.search.header = { "Message-ID": messageId };
    }
    const apiKey = accessToken;
    const url = `${EMAIL_ENGINE_URL}/v1/account/${accountId}/messages/move?path=${encodeURIComponent(mailBox)}`;
      let config = {
        method: 'put',
        maxBodyLength: Infinity,
        url: url,
        headers: {
          'Authorization': `Bearer ${apiKey}`,
          'Content-Type': 'application/json',
          'x-ee-timeout': 60000,
        },
        data,
      };

      const result = await axios(config);
      const moveSpam = result?.data;

      return moveSpam;
    } catch (err) {
      // const errorData = err?.response?.data || err?.message || 'Unknown error';
      // console.error(`[ERROR] apiRequestForMoveToInbox failed for MessageID ${messageId}:`, errorData);
      return null;
    }
  }
  
  export async function apiRequestForMoveMessage(accountId, mailBox, to, from,  subject) {
    try {
      const account = await Account.findOne({emailEngineAccountId: accountId}).populate('connectionWith');

      if (!account?.connectionWith) {
        // console.error(`[ERROR] apiRequestForMoveMessage: No connection found for account ${accountId}`);
        return null;
      }

      const {ip: EMAIL_ENGINE_URL, accessToken} = account.connectionWith;

      let data = {
          search: {
            from,
            to,
            subject
          },
      path: Provider.WarmupLabel
    }
    const apiKey = accessToken;
    const url = `${EMAIL_ENGINE_URL}/v1/account/${accountId}/messages/move?path=${encodeURIComponent(mailBox)}`;
      let config = {
        method: 'put',
        maxBodyLength: Infinity,
        url: url,
        headers: {
          'Authorization': `Bearer ${apiKey}`,
          'Content-Type': 'application/json',
          'x-ee-timeout': 60000,
        },
        data,
      };

      const result = await axios(config);
      const move = result?.data;

      return move;
    } catch (err) {
      // const errorData = err?.response?.data || err?.message || 'Unknown error';
      // console.error(`[ERROR] apiRequestForMoveMessage failed:`, errorData);
      return null;
    }
  }
  
  export async function apiRequestForFolderCreation(accountId, folder){
    try {
      const account = await Account.findOne({emailEngineAccountId: accountId}).populate('connectionWith');

      if (!account?.connectionWith) {
        // console.error(`[ERROR] apiRequestForFolderCreation: No connection found for account ${accountId}`);
        return null;
      }

      const {ip: EMAIL_ENGINE_URL, accessToken} = account.connectionWith;

      const data = {
        path: [
          folder
        ]
      }

      const apiKey = accessToken;
      const url = `${EMAIL_ENGINE_URL}/v1/account/${accountId}/mailbox`;
      let config = {
        method: 'post',
        maxBodyLength: Infinity,
        url: url,
        headers: {
          'Authorization': `Bearer ${apiKey}`,
          'Content-Type': 'application/json',
          'x-ee-timeout': 60000,
        },
        data,
      };

      const result = await axios(config);

      return result?.data;
    } catch (err) {
      // const errorData = err?.response?.data || err?.message || 'Unknown error';
      // console.error(`[ERROR] apiRequestForFolderCreation failed for folder ${folder}:`, errorData);
      return null;
    }
  }
  
  export async function apiRequestForMesssagesInfo(accountId, messageId) {
    try {
      const account = await Account.findOne({emailEngineAccountId: accountId}).populate('connectionWith');

      if (!account?.connectionWith) {
        // console.error(`[ERROR] apiRequestForMesssagesInfo: No connection found for account ${accountId}`);
        return null;
      }

      const {ip: EMAIL_ENGINE_URL, accessToken} = account.connectionWith;

      const apiKey = accessToken;
      const url = `${EMAIL_ENGINE_URL}/v1/account/${accountId}/message/${messageId}`;
      let config = {
        method: 'get',
        maxBodyLength: Infinity,
        url: url,
        headers: {
          'Authorization': `Bearer ${apiKey}`,
          'Content-Type': 'application/json',
          'x-ee-timeout': 60000,
        }
      };

      const result = await axios(config);
      const message = result?.data;

      return message;
    } catch (err) {
      // const errorData = err?.response?.data || err?.message || 'Unknown error';
      // console.error(`[ERROR] apiRequestForMesssagesInfo failed for messageId ${messageId}:`, errorData);
      return null;
    }
  }

  export async function apiRequestForGetMailboxes(accountId) {
    try {
      const account = await Account.findOne({emailEngineAccountId: accountId}).populate('connectionWith');

      if (!account?.connectionWith) {
        // console.error(`[ERROR] apiRequestForGetMailboxes: No connection found for account ${accountId}`);
        return [];
      }

      const {ip: EMAIL_ENGINE_URL, accessToken} = account.connectionWith;

      const apiKey = accessToken;
      const url = `${EMAIL_ENGINE_URL}/v1/account/${accountId}/mailboxes`;
      let config = {
        method: 'get',
        maxBodyLength: Infinity,
        url: url,
        headers: {
        'Authorization': `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
        'x-ee-timeout': 60000,
        }
      };

      const result = await axios(config);
      const mailBoxes = result?.data?.mailboxes;

      return mailBoxes || [];
    } catch (err) {
      // const errorData = err?.response?.data || err?.message || 'Unknown error';
      // console.error(`[ERROR] apiRequestForGetMailboxes failed for account ${accountId}:`, errorData);
      return [];
    }
  }