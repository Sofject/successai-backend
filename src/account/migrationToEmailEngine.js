import Account from "../account/models/account.model.js";
import Campaign from '../campaigns/models/campaign.model.js';
import AccountStatus from './enum/account-status.enum.js';
import axios from 'axios';
import { v4 as uuidv4 } from "uuid";
import Provider from "../account/enum/provider.enum.js";
import { decreaseTotalAccountsForId, deleteAccountFromEmailEngine, increaseTotalAccountsForId, lastEmailEngineCredentials, getMinTotalAccountsEmailEngineInstance, createLogs } from './account.service.js';
import { createActivity, setOptions } from '../campaigns/campaign.service.js';
import EmailEngine from "./models/email_engine_instances.js";
// import _ from "mongoose-paginate-v2";
import _ from 'lodash';
import {getSPFRecord, getDKIMRecord} from '../common/utils/dnsCheck.js';
import { pingSite24x7 } from "../common/utils/cronMonitorSite24x7.js";
import Constants from "../common/utils/constants.js";
import User from "../user/models/user.model.js";
import LeadsCampaign from "../leads/models/leads-campaign.model.js";
import WorkSpace from "../workSpaces/models/workSpace.model.js";
import { tlsConfig } from "./enum/imap-smtp-authentication.js";
import WarmupEmail from "../warmup/models/warmup-email.model.js";
import CampaignEmail from "../campaigns/models/campaign-email.model.js";
import CampaignActivity from "../campaigns/models/campaign-activity.model.js";
import CampaignActivityType from "../campaigns/enum/campaign-activity-type.enum.js";

function shouldBypassEmailEnginePause(account) {
  return (
    account?.provider === Provider.Google_OAuth ||
    account?.provider === Provider.Microsoft_OAuth
  );
}

function getEmailEngineDependentProviders() {
  // Only truly custom IMAP/SMTP providers need Email Engine
  // Gmail (OAuth or app password) and Microsoft OAuth use native APIs
  return [Provider.Custom_Imap_Smtp];
}

function isEmailEngineDependentAccount(account) {
  return getEmailEngineDependentProviders().includes(account?.provider);
}

export async function migrateData(){
  const {accessToken: ACCESS_TOKEN , microsoftProvider: EMAIL_ENGINE_MICROSOFT_PROVIDER, googleProvider: EMAIL_ENGINE_GOOGLE_PROVIDER , ip: EMAIL_ENGINE_URL} = await getMinTotalAccountsEmailEngineInstance();
  const accounts = await Account.find({ status: { $ne: 'paused' } });
    for (const account of accounts) {
      const name = account.name;
      const uniqueId = uuidv4();
      if (account.provider === Provider.Microsoft_OAuth) {
        console.log('Microsoft_OAuth');
        let data = {
          account: uniqueId,
          name: `${name?.first} ${name?.last}`,
          email: account.email,
          oauth2 : {
            provider: EMAIL_ENGINE_MICROSOFT_PROVIDER,
            refreshToken: account.microsoftRefreshToken,
            auth: {
              "user": account.email
            }
          }
        };
        const accessToken = ACCESS_TOKEN;
        const url = `${EMAIL_ENGINE_URL}/v1/account`;
        let config = {
          method: 'post',
          maxBodyLength: Infinity,
          url: url,
          headers: {
            'Authorization': `Bearer ${accessToken}`,
            'Content-Type': 'application/json',
          },
          data,
        };
    
        try {
            const res = await axios(config);
            await Account.updateOne({ _id: account._id }, { $set: { emailEngineAccountId: uniqueId,  migrated: true } });
        } catch(err){};

      }
      
      else if (account.provider === Provider.Google_OAuth) {
        console.log('Google_OAuth');
          let data = {
            account: uniqueId,
            name: `${name?.first} ${name?.last}`,
            email: account.email,
            oauth2 : {
              provider: EMAIL_ENGINE_GOOGLE_PROVIDER,
              refreshToken: account.googleRefreshToken,
              auth: {
                "user": account.email
              }
            }
          };
          const accessToken = ACCESS_TOKEN;
          const url = `${EMAIL_ENGINE_URL}/v1/account`;
          let config = {
            method: 'post',
            maxBodyLength: Infinity,
            url: url,
            headers: {
              'Authorization': `Bearer ${accessToken}`,
              'Content-Type': 'application/json',
            },
            data,
          };
          try{
          const res = await axios(config);
          await Account.updateOne({ _id: account._id }, { $set: { emailEngineAccountId: uniqueId,  migrated: true } });
        } catch(error){};
          
  
        }
       else if (account.provider == Provider.Google_Imap_Smtp){
        console.log('Google_Imap_Smtp');
          const imapForEmailEngine = {
            host: account.imap.host,
            port: account.imap.port,
            secure: account.imap.port == 993,
            disabled: false,
            auth: {
              user: account.imap.username,
              pass: account.imap.password
            }
          }
          const smtpForEmailEngine = {
            host: account.smtp.host,
            port: account.smtp.port,
            secure: account.smtp.port == 465 ? true : false,
            auth: {
              user: account.smtp.username,
              pass: account.smtp.password
            }
          }
          let data = {
            account: uniqueId,
            name: `${name?.first} ${name?.last}`,
            email: account.email,
            imap: imapForEmailEngine ,
            smtp: smtpForEmailEngine,
          };
          const apiKey = ACCESS_TOKEN;
          const url = `${EMAIL_ENGINE_URL}/v1/account`;
          let config = {
            method: 'post',
            maxBodyLength: Infinity,
            url: url,
            headers: {
              'Authorization': `Bearer ${apiKey}`,
              'Content-Type': 'application/json',
            },
            data,
          };
          try {
          const result = await axios(config);
          await Account.updateOne({ _id: account._id }, { $set: { emailEngineAccountId: uniqueId,  migrated: true } });
        } catch(err){}
      }  
      else if (account.provider == Provider.Custom_Imap_Smtp) {
        console.log('Custom_Imap_Smtp');
        const imapForEmailEngine = {
          host: account.imap.host,
          port: account.imap.port,
          secure: account.imap.port == 993,
          disabled: false,
          auth: {
            user: account.imap.username,
            pass: account.imap.password
          }
        }
        const smtpForEmailEngine = {
          host: account.smtp.host,
          port: account.smtp.port,
          secure: account.smtp.port == 465 ? true : false,
          auth: {
            user: account.smtp.username,
            pass: account.smtp.password
          }
        }
  
          let data = {
            account: uniqueId,
            name: `${name?.first} ${name?.last}`,
            email: account.email,
            imap: imapForEmailEngine,
            smtp: smtpForEmailEngine,
          };
          const apiKey = ACCESS_TOKEN;
          const url = `${EMAIL_ENGINE_URL}/v1/account`;
          let config = {
            method: 'post',
            maxBodyLength: Infinity,
            url: url,
            headers: {
              'Authorization': `Bearer ${apiKey}`,
              'Content-Type': 'application/json',
              'x-ee-timeout': '1000000'
            },
            data,
          };
          try{
          const result = await axios(config);
          await Account.updateOne({ _id: account._id }, { $set: { emailEngineAccountId: uniqueId,  migrated: true } });
            } catch(error) {}
      }
  
    }
  }

export async function populateEmailEngineModel(){
  const instance = await EmailEngine.create({
    "name": "Engine 2",
    "ip": 'http://52.186.168.115:4000',
    "accessToken": "9cd9f70cac4c44c674170c5365bd202d46c613deb7e794b089143721aa43e301",
    "microsoftProvider": 'AAABjpntsnsAAAAC',
    'googleProvider': 'AAABjpnspGQAAAAB',
    'totalAccounts': 0
  });
  } 
  
  export async function referenceExistingRecords(){
    const emailEngine = await EmailEngine.findOne().select('_id');
    const result = await Account.updateMany({}, { $set: { connectionWith: emailEngine._id } });
    console.log(result);
  } 


export async function correctingRecords() {
  const accounts = await Account.find({
    provider: 'custom_imap_smtp',
    status: { "$ne": "paused" },
    emailEngineAccountId: { "$exists": true }
  }).populate('connectionWith');
  
  console.log(`count:`, accounts?.length);

  for (const account of accounts) {
      if(account?.emailEngineAccountId) { 
      console.log(`account:`, account.email);
      const data = {
        smtp: {
          host: account.smtp.host,
          port: account.smtp.port,
          secure: account.smtp.port == 465,
          tls: tlsConfig,
          auth: {
            user: account.smtp.username,
            pass: account.smtp.password,
          },
        },
        imap: {
          host: account.imap.host,
          port: account.imap.port,
          secure: account.imap.port == 993,
          disabled: false,
          tls: tlsConfig,
          auth: {
            user: account.imap.username,
            pass: account.imap.password,
          },
        }
      };
      console.log('account.connectionWith', account.connectionWith);
      const { accessToken: ACCESS_TOKEN, ip: EMAIL_ENGINE_URL } = account.connectionWith;
  
      const url = `${EMAIL_ENGINE_URL}/v1/account/${account.emailEngineAccountId}`;
      const config = {
        method: 'put',
        url: url,
        headers: {
          'Authorization': `Bearer ${ACCESS_TOKEN}`,
          'Content-Type': 'application/json',
        },
        data,
      };
  
      try {
        console.log('trying')
        const result = await axios(config);
        await Account.findByIdAndUpdate({_id: account._id}, { correctedTls: true }, { new: true });
        console.log(`result: done`);
      } catch (err) {
        console.log(`failed`);
        // Continue processing other accounts even if one fails, or throw an error to stop.
        continue; // Or consider removing this if you want to stop on error.
      }
      }
  }
}


export async function createAccountOnEmailEngine(id, connectionWith){
  const account = await Account.findById({ _id: id }).populate('connectionWith');

  // Skip Email Engine registration for native OAuth accounts (they use Graph API directly)
  if (!isEmailEngineDependentAccount(account)) {
    console.log(`[EmailEngineBypass] Skipping Email Engine creation for native OAuth account: ${account.email} (${account.provider})`);
    return;
  }

  const {accessToken: ACCESS_TOKEN , microsoftProvider: EMAIL_ENGINE_MICROSOFT_PROVIDER, googleProvider: EMAIL_ENGINE_GOOGLE_PROVIDER , ip: EMAIL_ENGINE_URL} = connectionWith;
    const name = account.name;
    const uniqueId = uuidv4();
    if (account.provider === Provider.Microsoft_OAuth) {
      console.log('Microsoft_OAuth');
      let data = {
        account: uniqueId,
        name: `${name?.first} ${name?.last}`,
        email: account.email,
        oauth2 : {
          provider: EMAIL_ENGINE_MICROSOFT_PROVIDER,
          refreshToken: account.microsoftRefreshToken,
          auth: {
            "user": account.email
          }
        }
      };
      const accessToken = ACCESS_TOKEN;
      const url = `${EMAIL_ENGINE_URL}/v1/account`;
      let config = {
        method: 'post',
        maxBodyLength: Infinity,
        url: url,
        headers: {
          'Authorization': `Bearer ${accessToken}`,
          'Content-Type': 'application/json',
        },
        data,
      };
  
      try {
          const res = await axios(config);
          const record = await Account.updateOne({ _id: account._id }, { $set: { emailEngineAccountId: uniqueId,  migrated: true, connectionWith: connectionWith._id } });
          await increaseTotalAccountsForId(account.connectionWith);
      } catch(err){console.log(err)};

    }
    
    else if (account.provider === Provider.Google_OAuth) {
      console.log('Google_OAuth');
        let data = {
          account: uniqueId,
          name: `${name?.first} ${name?.last}`,
          email: account.email,
          oauth2 : {
            provider: EMAIL_ENGINE_GOOGLE_PROVIDER,
            refreshToken: account.googleRefreshToken,
            auth: {
              "user": account.email
            }
          }
        };
        const accessToken = ACCESS_TOKEN;
        const url = `${EMAIL_ENGINE_URL}/v1/account`;
        let config = {
          method: 'post',
          maxBodyLength: Infinity,
          url: url,
          headers: {
            'Authorization': `Bearer ${accessToken}`,
            'Content-Type': 'application/json',
          },
          data,
        };
        try{
        const res = await axios(config);
        const record = await Account.updateOne({ _id: account._id }, { $set: { emailEngineAccountId: uniqueId,  migrated: true, connectionWith: connectionWith._id  } });
        await increaseTotalAccountsForId(account.connectionWith);
      } catch(error){console.log('err', error)};
        

      }
     else if (account.provider == Provider.Google_Imap_Smtp){
      console.log('Google_Imap_Smtp');
        const imapForEmailEngine = {
          host: account.imap.host,
          port: account.imap.port,
          secure: account.imap.port == 993,
          disabled: false,
          tls: tlsConfig,
          auth: {
            user: account.imap.username,
            pass: account.imap.password
          }
        }
        const smtpForEmailEngine = {
          host: account.smtp.host,
          port: account.smtp.port,
          secure: account.smtp.port == 465 ? true : false,
          tls: tlsConfig,
          auth: {
            user: account.smtp.username,
            pass: account.smtp.password
          }
        }
        let data = {
          account: uniqueId,
          name: `${name?.first} ${name?.last}`,
          email: account.email,
          imap: imapForEmailEngine ,
          smtp: smtpForEmailEngine,
        };
        const apiKey = ACCESS_TOKEN;
        const url = `${EMAIL_ENGINE_URL}/v1/account`;
        let config = {
          method: 'post',
          maxBodyLength: Infinity,
          url: url,
          headers: {
            'Authorization': `Bearer ${apiKey}`,
            'Content-Type': 'application/json',
          },
          data,
        };
        try {
        const result = await axios(config);
        const record = await Account.updateOne({ _id: account._id }, { $set: { emailEngineAccountId: uniqueId,  migrated: true, connectionWith: connectionWith._id  } });
        await increaseTotalAccountsForId(account.connectionWith);
      } catch(err){console.log(err)}
    }  
    else if (account.provider == Provider.Custom_Imap_Smtp) {
      console.log('Custom_Imap_Smtp');
      const imapForEmailEngine = {
        host: account.imap.host,
        port: account.imap.port,
        secure: account.imap.port == 993,
        disabled: false,
        tls: tlsConfig,
        auth: {
          user: account.imap.username,
          pass: account.imap.password
        }
      }
      const smtpForEmailEngine = {
        host: account.smtp.host,
        port: account.smtp.port,
        secure: account.smtp.port == 465 ? true : false,
        tls: tlsConfig,
        auth: {
          user: account.smtp.username,
          pass: account.smtp.password
        }
      }

        let data = {
          account: uniqueId,
          name: `${name?.first} ${name?.last}`,
          email: account.email,
          imap: imapForEmailEngine,
          smtp: smtpForEmailEngine,
        };
        const apiKey = ACCESS_TOKEN;
        const url = `${EMAIL_ENGINE_URL}/v1/account`;
        let config = {
          method: 'post',
          maxBodyLength: Infinity,
          url: url,
          headers: {
            'Authorization': `Bearer ${apiKey}`,
            'Content-Type': 'application/json',
            'x-ee-timeout': '1000000'
          },
          data,
        };
        try{
        const result = await axios(config);
        const record = await Account.updateOne({ _id: account._id }, { $set: { emailEngineAccountId: uniqueId,  migrated: true, connectionWith: connectionWith._id  } });
        await increaseTotalAccountsForId(account.connectionWith);
      } catch(error) {console.log(error)}
    }
}

export async function removePausedEmailAccounts() {
  try {
    const accounts = await Account.find({ status: "paused" }).populate('connectionWith');
    await Promise.all(accounts.map(async (account) => {
      console.log('account', account);
      try {
        const e_account = await deleteAccountFromEmailEngine(account.emailEngineAccountId, account.connectionWith);
        console.log(`deleted`, e_account.data.deleted);

        if (e_account.data.deleted) {
          await Account.updateOne({ _id: account._id }, { $set: { emailEngineAccountId: null } });
          await decreaseTotalAccountsForId(account.connectionWith);
          const campaigns = await Campaign.find({ 'options.emailAccounts': account.email });

          const promises = campaigns.map(async (item) => {
            const index = item.options.emailAccounts.findIndex((email) => email === account.email);
            if (index !== -1) {
              item.options.emailAccounts.splice(index, 1);
              await setOptions(item._id, item.options);
            }
          });

          await Promise.all(promises);
        }
      } catch (error) {
        console.error("Error processing account:", error?.response?.data);
      }
    }));
  } catch (error) {
    console.error("Error fetching accounts:", error?.response?.data);
  }
}


export async function removeConnectedEmailAccounts() {
  try {
    const accounts = await Account.find({ status: "connected", 'warmup.status': { $in: ["paused", "pause"] } }).populate('connectionWith');
    console.log(`accounts`, accounts.length);

    for (const account of accounts) {
      try {
        const campaigns = await Campaign.find({ 'options.emailAccounts': account.email });

        if (campaigns.length === 0) {
          const e_account = await deleteAccountFromEmailEngine(account.emailEngineAccountId, account.connectionWith);
          console.log(`deleted`, e_account.data.deleted);
          if (e_account.data.deleted) {
            await Account.findByIdAndUpdate({ _id: account._id }, { status: AccountStatus.Paused, emailEngineAccountId: null });
            await decreaseTotalAccountsForId(account.connectionWith);
          }
        }
      } catch (error) {
        console.error("Error processing account:", error?.response?.data);
      }
    }
  } catch (error) {
    console.error("Error fetching accounts:", error?.response?.data);
  }
}



export async function redistribute_accounts(servers) {
  let maxServer = _.maxBy(servers, function(s) { return s.totalAccounts});
  let minServer = _.minBy(servers, function(s) { return s.totalAccounts});
  let account = await Account.findOne({connectionWith: maxServer, emailEngineAccountId: { "$nin": [ null, "" ] } } ).limit(1);
  console.log("****************************")
  console.log("maxServer=====", maxServer.totalAccounts);
  console.log("minServer=====", minServer.totalAccounts);
  console.log("account email====== ", account.email);
  
  const resp = await deleteAccountFromEmailEngine(account.emailEngineAccountId, maxServer)
  // console.log(resp); 
  if (resp.data.deleted == true) {
    console.log("AAAAAA")
    maxServer.totalAccounts -= 1
    await decreaseTotalAccountsForId(maxServer);
    await createAccountOnEmailEngine(account.id, minServer);
    minServer.totalAccounts += 1
    await increaseTotalAccountsForId(minServer);
  }
  return servers;
}
export async function divideAccounts() {
  // console.log('calling')
  var servers = await EmailEngine.find({  });
  while (true) {
    let maxServer = _.maxBy(servers, function(s) { return s.totalAccounts});
    let minServer = _.minBy(servers, function(s) { return s.totalAccounts});
    // console.log(maxServer);
    // console.log(minServer);
    if (maxServer.totalAccounts - minServer.totalAccounts <= 50) {
      break;
    }
    servers = await redistribute_accounts(servers);
    // console.log("servers", servers);
  }
}

export async function removeErrorEmailAccounts() {
  await pingSite24x7('removeErrorEmailAccounts', Constants.CRON_START);
  try {
    const accounts = await Account.find({
      provider: { $in: getEmailEngineDependentProviders() },
      eEngineStatus: { $in: ['authenticationError', 'connectError'] },
      emailEngineAccountId: { $ne: null }
    }).populate('connectionWith');
    console.log(`accounts`, accounts.length);

    for (const account of accounts) {
      try {
          if (!isEmailEngineDependentAccount(account) || shouldBypassEmailEnginePause(account)) {
            console.log(`[EmailEnginePauseBypass] Skipping native account pause for ${account.email}`);
            continue;
          }
          const e_account = await deleteAccountFromEmailEngine(account.emailEngineAccountId, account.connectionWith);
          console.log(`deleted`, e_account.data.deleted);
          if (e_account.data.deleted) {
            await Account.findByIdAndUpdate({ _id: account._id }, { status: AccountStatus.Paused, emailEngineAccountId: null ,'warmup.status': AccountStatus.Paused });
            await createLogs({
              createdBy: account?.createdBy,
              logMessage: 'Account status changed to paused by system.',
              accountId: account?._id,
            });
          }
      } catch (error) {
        console.error("Error processing account:", error?.response?.data);
      }
    }
  } catch (error) {
    console.error("Error fetching accounts:", error?.response?.data);
  }
  await pingSite24x7('removeErrorEmailAccounts', Constants.CRON_END);
}

export async function deleteAll() {
  const accounts = await Account.find().populate('connectionWith');
  accounts.map(async(account) => {
    if (account.emailEngineAccountId !== null) {
      const e_account = await deleteAccountFromEmailEngine(account.emailEngineAccountId, account.connectionWith);
      if (e_account.data.deleted) {
        await decreaseTotalAccountsForId(account.connectionWith);
      }
    }
  })
}

export async function deleteAccountFromEmailEngineById(id, eEngineStatusId) {
  const emailEngine = await EmailEngine.findOne({_id: eEngineStatusId});
  const apiKey = emailEngine?.accessToken;
  const url = `${emailEngine.ip}/v1/account/${id}`;
  let config = {
    method: 'delete',
    url: url,
    headers: {
      'Authorization': `Bearer ${apiKey}`,
      'Content-Type': 'application/json',
    },
  };

  return await axios(config);
}

export async function deleteDuplicateAccountFromEmailEngineById(id, eEngineStatusId) {
  const emailEngine = await EmailEngine.findOne({_id: id});
  const apiKey = emailEngine?.accessToken;
  const url = `${emailEngine.ip}/v1/account/${eEngineStatusId}`;
  let config = {
    method: 'delete',
    url: url,
    headers: {
      'Authorization': `Bearer ${apiKey}`,
      'Content-Type': 'application/json',
    },
  };

  return await axios(config);
}

export async function syncEmailEngineAccountStatus() {
  await pingSite24x7('syncEmailEngineAccountStatus', Constants.CRON_START);
  try {
    const accounts = await getAccountsInformation();
    console.log(`Total accounts obtained:`, accounts.length);
    
    const dbAccounts = await Account.find({
      provider: { $in: getEmailEngineDependentProviders() },
      status: "connected",
      emailEngineAccountId: { $ne: null }
    });
    
    const dbEmails = new Set(dbAccounts.map(account => account.email));
    for (const account of accounts) {   
      if (!dbEmails.has(account.email)) {
        const dbAccount = await Account.findOne({
          email: account.email,
          provider: { $in: getEmailEngineDependentProviders() }
        });
        if (!dbAccount) {
          console.log(`[EmailEngineSyncBypass] Skipping non-EE-dependent account ${account.email}`);
          continue;
        }
        console.log(`Deleting account:`, account.email);
        await deleteAccountFromEmailEngineById(account?.account, account?.emailEngineInstance);
        await Account.updateOne(
          {
            email: account.email,
            provider: { $in: getEmailEngineDependentProviders() }
          },
          { $set: { status: 'paused', 'warmup.status': AccountStatus.Paused, emailEngineAccountId: null} }
        );
      }
    }  
    console.log(`All accounts updated successfully.`);
  } catch (error) {
    console.error(`Error updating accounts:`, error);
  }
  await pingSite24x7('syncEmailEngineAccountStatus', Constants.CRON_END);
}

export async function syncEmailEngineAccountToRemoveDuplicate(id) {
  try {
    const accounts = await getAccountsInformation(id);
    console.log(`Total accounts obtained:`, accounts.length);
    for (const account of accounts) {
      const acc = await Account.findOne({email: account.email});
      if (acc?.emailEngineAccountId != account?.account) {
        await deleteAccountFromEmailEngineById(account?.account, account?.emailEngineInstance);
      }
    }  
    console.log(`All accounts updated successfully.`);
  } catch (error) {
    console.error(`Error updating accounts:`, error);
  }
}

export async function removeDuplicateAccountFromEmailEngine() {
  try {
    const accounts = await getAccountsInformation();
    console.log('Total accounts obtained:', accounts.length);

    const accountGroups = accounts.reduce((acc, account) => {
      if (!acc[account.email]) {
        acc[account.email] = [];
      }
      acc[account.email].push(account);
      return acc;
    }, {});

    // Filter out groups that have only one account
    const duplicateAccounts = Object.values(accountGroups).filter(group => group.length > 1);
    console.log(`Duplicate account groups: ${duplicateAccounts.length}`);
    // Flatten the array of arrays
    const duplicatesFlattened = duplicateAccounts.flat();
    console.log(`Duplicate accounts flattened: ${duplicatesFlattened.length}`);

    const emails = [...new Set(duplicatesFlattened.map(account => account.email))];
    console.log(`Unique emails from duplicates: ${emails.length}`);
    // Find accounts in the database with the emails from duplicatesFlattened
    const dbAccounts = await Account.find({ email: { $in: emails } });
    console.log(`Accounts found in the database:`, dbAccounts.length);

    // Map dbAccounts by email for quick lookup
    const dbAccountsMap = dbAccounts.reduce((acc, dbAccount) => {
      acc[dbAccount.email] = dbAccount;
      return acc;
    }, {});

    // Filter duplicatesFlattened to keep only those accounts whose account ID does not match emailEngineAccountId in dbAccounts
    const filteredAccounts = await Promise.all(duplicatesFlattened.map(async (dupAccount) => {
      const dbAccount = dbAccountsMap[dupAccount.email];
      if (!dbAccount) {
        console.log(`No corresponding dbAccount found for email: ${dupAccount.email}`);
        return null; // No matching dbAccount, skip this duplicate account
      }
      const isMismatch = dbAccount.emailEngineAccountId !== dupAccount.account;
      if (isMismatch) {
        console.log(`Checking account: ${dupAccount.account}, dbAccount emailEngineAccountId: ${dbAccount.emailEngineAccountId}, mismatch: ${isMismatch}`);
        // await deleteDuplicateAccountFromEmailEngineById(dupAccount?.emailEngineInstance, dupAccount?.account);
      }
      return isMismatch ? dupAccount : null;
    }));

    const filteredAccountsCleaned = filteredAccounts.filter(account => account !== null);
    console.log(`Filtered accounts: ${filteredAccountsCleaned.length}`);

  } catch (error) {
    console.log('Deleting Accounts from Email Engine Error', error);
  }
}


export async function getAccountsInformation(id = null) {
  try {
    const query = id ? { _id: id } : {};
    const emailEngineInstances = await EmailEngine.find(query);
    const accounts = [];
    
    for (const instance of emailEngineInstances) {
      let page = 0;
      let hasNextPage = true;
      
      while (hasNextPage) {
        const accessToken = instance?.accessToken;
        const url = `${instance?.ip}/v1/accounts?page=${page}&pageSize=1000`;
        const config = {
          method: 'get',
          maxBodyLength: Infinity,
          url: url,
          headers: {
            'Authorization': `Bearer ${accessToken}`,
            'Content-Type': 'application/json',
            'x-ee-timeout': 60000,
          }
        };
        
        const response = await axios(config);
        const data = response?.data;
        const accountsWithInstance = data?.accounts.map(account => ({
          ...account,
          emailEngineInstance: instance._id
        }));
        
        accounts.push(...accountsWithInstance);
        
        hasNextPage = data?.page < data?.pages;
        
        page++;
      }
    }
    return accounts;
  } catch (error) {
    console.error(`Error fetching account information:`, error.response.data);
    throw error;
  }
}

export async function addDomainToAccounts() {
  try {
    let skip = 0;
    let limit = 1000;
    const totalAccounts = await Account.countDocuments();
    console.log(`total`, totalAccounts)
    while(skip < totalAccounts){
    const accounts = await Account.find({ domain: { $exists: false } }).limit(limit).skip(skip);
    console.log(`Processing users from ${skip} to ${skip + accounts.length}`); 

    await Promise.all(accounts.map(async (account) => {
      try {
        const domain = await getDomainFromEmail(account.email);
        await Account.findByIdAndUpdate({_id: account._id}, { domain: domain }, { new: true });
      } catch (error) {
        console.error("Error updating unread counts for account:", account?._id, error);
      }
    }));
    skip += limit;
  }
  } catch (error) {
    console.error('Error updating accounts:', error);
  }
};

async function getDomainFromEmail(email) {
  const domain = email.split('@')[1];
  return domain;
}

export const updateExistingAccounts = async () => {
  await Account.updateMany(
    { isVerified: { $exists: false } },
    { $set: { isVerified: false } }
  );
  // console.log("Existing accounts updated with isVerified field");
};

export const updateExistingAccountsForSoftDeletion = async () => {
  await Account.updateMany(
    { deleted: { $exists: false } },
    { $set: { deleted: false } }
  );
  console.log("Existing accounts updated with deleted field set to false");
};

export async function testAllSpfAndDKim() {
  try {
    const BATCH_SIZE = 1000;
    let skip = 0;
    const totalAccounts = await Account.countDocuments({ isVerified: false });
    console.log(`Total accounts: ${totalAccounts}`);

    while (skip < totalAccounts) {
      const accounts = await Account.find({ isVerified: false }).limit(BATCH_SIZE).skip(skip);
      console.log(`Processing users from ${skip} to ${skip + accounts.length}`);

      const processAccountPromises = accounts.map(processAccount);
      await Promise.allSettled(processAccountPromises);

      skip += BATCH_SIZE;
    }
  } catch (error) {
    console.error('Error in testAllSpfAndDKim:', error);
  }
}

async function processAccount(account) {
  try {
    const domain = await getDomainFromEmail(account.email);
    const spfRecord = await getSPFRecord(domain);
    const dkimRecord = await getDKIMRecord(domain);
    const hasSpfRecord = Array.isArray(spfRecord) && spfRecord.length > 0 && spfRecord.join("").includes("v=spf1");
    const dkimSelectorKnown = Array.isArray(dkimRecord) && dkimRecord[0]?.selectorKnown !== false;
    const hasDkimRecord = Array.isArray(dkimRecord) && dkimRecord.length > 0 && dkimSelectorKnown && dkimRecord[0].DkimRecord.length > 0;

    const isNotValid = !hasSpfRecord || (dkimSelectorKnown && !hasDkimRecord);
    console.log(`Account ${account._id} isNotValid:`, isNotValid);

    if (isNotValid) {
      const message = getErrorMessage(spfRecord, dkimRecord);
      await handleInvalidAccount(domain, message);
    }
  } catch (error) {
    console.error(`Error processing account ${account._id}:`, error);
  }
}

function getErrorMessage(spfRecord, dkimRecord) {
  const hasSpfRecord = Array.isArray(spfRecord) && spfRecord.length > 0;
  const dkimSelectorKnown = Array.isArray(dkimRecord) && dkimRecord[0]?.selectorKnown !== false;
  const hasDkimRecord = Array.isArray(dkimRecord) && dkimRecord.length > 0 && dkimSelectorKnown && dkimRecord[0].DkimRecord.length > 0;

  if (!hasSpfRecord && dkimSelectorKnown && !hasDkimRecord) {
    return 'SPF and DKIM not found';
  } else if (!hasSpfRecord) {
    return 'SPF not found';
  } else if (dkimSelectorKnown && !hasDkimRecord) {
    return 'DKIM not found';
  }
}

async function handleInvalidAccount(domain, message) {
  const sameDomainAccounts = await Account.find({ domain }).populate('connectionWith');
  const updatePromises = sameDomainAccounts.map(async (sameDomainAccount) => {
    if (sameDomainAccount.emailEngineAccountId) {
      try {
        const emailEngineResponse = await deleteAccountFromEmailEngine(sameDomainAccount.emailEngineAccountId, sameDomainAccount.connectionWith);
        if (emailEngineResponse.data.deleted) {
          await Account.updateOne(
            { _id: sameDomainAccount._id },
            {
              $set: {
                accountError: message,
                status: AccountStatus.Paused,
                'warmup.status': AccountStatus.Paused,
                emailEngineAccountId: null,
                isVerified: true
              }
            }
          );
          await decreaseTotalAccountsForId(sameDomainAccount.connectionWith);
        }
      } catch (error) {
        console.error(`Error processing same domain account ${sameDomainAccount._id}:`, error);
      }
    }
  });

  await Promise.allSettled(updatePromises);
}
export async function updateEmailEngineAccountName() {
  try {
    const accounts = await getAccountsInformation();
    for (const account of accounts) {
      if (account?.name?.includes("undefined")) {
        const dbAccount = await Account.findOne({ email: account?.email}).populate('connectionWith');
        if (dbAccount) {
          await updateEmailEngineAccount(dbAccount);
        }
      }
    }
  } catch (error) {
    console.log("error", error);
  }
}

export async function updateEmailEngineAccount(account) {
  try {
    const {accessToken, microsoftProvider, googleProvider, ip: EMAIL_ENGINE_URL} = account.connectionWith;
    let data = {
      name: `${account?.name?.first} ${account?.name?.last}`
    };
    const url = `${EMAIL_ENGINE_URL}/v1/account/${account.emailEngineAccountId}`;
    let config = {
      method: 'put',
      maxBodyLength: Infinity,
      url: url,
      headers: {
        'Authorization': `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
      },
      data,
    };
    const res = await axios(config);
    console.log("response data", res.data);
  } catch (error) {
    console.log("error", error);
  }
}

export async function removeDanglingAccounts() {
  try{
    const accounts = await Account.find();
    for (const account of accounts) {
      const user = await User.findOne({_id: account.createdBy});
      if(!user) {
        console.log(`No user found for the email Account "${account.email}"`);
        await Account.deleteOne({ _id: account._id });
      }
    }
  }catch(err) {
    console.error('Error occurred while removing dangling accounts:', err);
  }
}

export async function makeIsReadFalse() {
  const twoHoursAgo = new Date(Date.now() - 2 * 60 * 60 * 1000);
  const result = await LeadsCampaign.updateMany(
    {
      isRead: true,
      updatedAt: { $lte: twoHoursAgo }
    },
    { $set: { isRead: false } }
  );
  // console.log(`result`, result);
}

export const updateAllFieldsForApis = async () => {
  await WorkSpace.updateMany(
    {
      $or: [
        { warmup: { $exists: false } },
        { campaign: { $exists: false } },
        { enterprise: { $exists: false } },
        { analytics: { $exists: false } }
      ]
    },
    {
      $set: {
        'warmup.warmupPlan': false,
        'warmup.uiForWarmup': false,
        'campaign.campaignPlan': false,
        'campaign.uiForCampaign': false,
        'enterprise': false,
        'analytics.uiForAnalytics': false,
        'analytics.uiForUnibox': false
      }
    }
  );
  console.log('All specified fields updated for existing records');
};

export const updateExistingAccountsForApis = async () => {
  await Account.updateMany(
    { iFrame: { $exists: false } },
    { $set: { iFrame: false } }
  );
  console.log("Existing accounts updated with iFrame field");
};

export const updateExistingCampaigns = async () => {
  await Campaign.updateMany(
    { isCampaignTimezone: { $exists: false } },
    { $set: { isCampaignTimezone: false } }
  );
  console.log("Existing campaigns updated with isCampaignTimezone field");
};

export const updateExistingEmails = async () => {
  await WarmupEmail.updateMany(
    { isRemove: { $exists: false } },
    { $set: { isRemove: false } }
  );
  console.log("Existing emails updated with isRemove field");
};

export const createCampaignAnalytics = async () => {
  const batchSize = 1000;

  const now = new Date();
  const last36Hours = new Date(now.getTime() - 36 * 60 * 60 * 1000);
  const totalEmails = await CampaignEmail.countDocuments({
    createdAt: {
      $gte: last36Hours,
    },
  });
  console.log(`totalEmails`, totalEmails)
  const totalBatches = Math.ceil(totalEmails / batchSize);
  console.log(`totalBatches`, totalBatches)
  for (let i = 0; i < totalEmails; i += batchSize) {
    const campaignEmailsBatch = await CampaignEmail.find({
      createdAt: {
        $gte: last36Hours,
      },
    })
      .skip(i)
      .limit(batchSize);

    await Promise.allSettled(campaignEmailsBatch.map(processCampaignEmail));
    console.log(`Batch ${i / batchSize + 1} of ${totalBatches} completed successfully.`);
    console.log(`${totalBatches - (i / batchSize + 1)} batches left.`);
  }
};

const processCampaignEmail = async (campaignEmail) => {
  const activityExists = await CampaignActivity.findOne({
    campaign_email_id: campaignEmail?._id,
    type: CampaignActivityType?.Sent,
    sequence_step: campaignEmail?.sequence_step,
  });

  if (!activityExists) {
    await createActivity({
      campaign_id: campaignEmail?.campaign_id,
      sequence_id: campaignEmail?.sequence_id,
      lead_id: campaignEmail?.lead_id,
      type: CampaignActivityType?.Sent,
      account_id: campaignEmail?.from,
      sequence_step: campaignEmail?.sequence_step,
      campaign_email_id: campaignEmail?._id,
      variant_id: campaignEmail?.variant_id,
      createdAt: campaignEmail?.createdAt
    });

    if (campaignEmail?.email_replied) {
      await Promise.allSettled([
        createActivity({
          campaign_id: campaignEmail?.campaign_id,
          sequence_id: campaignEmail?.sequence_id,
          lead_id: campaignEmail?.lead_id,
          type: CampaignActivityType?.Reply,
          account_id: campaignEmail?.from,
          sequence_step: campaignEmail?.sequence_step,
          campaign_email_id: campaignEmail?._id,
          variant_id: campaignEmail?.variant_id,
          createdAt: campaignEmail?.createdAt
        }),
        createActivity({
          campaign_id: campaignEmail?.campaign_id,
          sequence_id: campaignEmail?.sequence_id,
          lead_id: campaignEmail?.lead_id,
          type: CampaignActivityType?.Opened,
          account_id: campaignEmail?.from,
          sequence_step: campaignEmail?.sequence_step,
          campaign_email_id: campaignEmail?._id,
          variant_id: campaignEmail?.variant_id,
          createdAt: campaignEmail?.createdAt
        }),
      ]);
    }

    if (campaignEmail?.email_bounced) {
      await createActivity({
        campaign_id: campaignEmail?.campaign_id,
        sequence_id: campaignEmail?.sequence_id,
        lead_id: campaignEmail?.lead_id,
        type: CampaignActivityType?.Bounce,
        account_id: campaignEmail?.from,
        sequence_step: campaignEmail?.sequence_step,
        campaign_email_id: campaignEmail?._id,
        variant_id: campaignEmail?.variant_id,
        createdAt: campaignEmail?.createdAt
      });
    }
  }
};

export const createCampaignActivity = async () => {
  const batchSize = 1000;

  const now = new Date();
  const last36Hours = new Date(now.getTime() - 36 * 60 * 60 * 1000);
  const totalEmails = await CampaignActivity.countDocuments({
    type: CampaignActivityType?.Bounce,
    createdAt: {
      $gte: last36Hours,
    },
  });
  console.log(`totalEmails`, totalEmails)
  const totalBatches = Math.ceil(totalEmails / batchSize);
  console.log(`totalBatches`, totalBatches)
  for (let i = 0; i < totalEmails; i += batchSize) {
    const campaignActivityBatch = await CampaignActivity.find({
      type: CampaignActivityType?.Bounce,
      createdAt: {
        $gte: last36Hours,
      },
    })
      .skip(i)
      .limit(batchSize);

    await Promise.allSettled(campaignActivityBatch.map(processCampaignActivity));
    console.log(`Batch ${i / batchSize + 1} of ${totalBatches} completed successfully.`);
    console.log(`${totalBatches - (i / batchSize + 1)} batches left.`);
  }
};

const processCampaignActivity = async (campaignActivity) => {
  await LeadsCampaign.findOneAndUpdate(
    {
      _id: campaignActivity?.lead_id,
    },
    {
      status: "bounced"
    }
  );
};

export const createCampaignAnalyticsForEmailClick = async () => {
  const batchSize = 1000;

  const now = new Date();
  const last36Hours = new Date(now.getTime() - 36 * 60 * 60 * 1000);
  const totalEmails = await CampaignEmail.countDocuments({
    email_clicked: true,
    createdAt: {
      $gte: last36Hours,
    },
  });
  console.log(`totalEmails`, totalEmails)
  const totalBatches = Math.ceil(totalEmails / batchSize);
  console.log(`totalBatches`, totalBatches)
  for (let i = 0; i < totalEmails; i += batchSize) {
    const campaignEmailsBatch = await CampaignEmail.find({
      email_clicked: true,
      createdAt: {
        $gte: last36Hours,
      },
    })
      .skip(i)
      .limit(batchSize);

    await Promise.allSettled(campaignEmailsBatch.map(processCampaignEmailCLick));
    console.log(`Batch ${i / batchSize + 1} of ${totalBatches} completed successfully.`);
    console.log(`${totalBatches - (i / batchSize + 1)} batches left.`);
  }
};

const processCampaignEmailCLick = async (campaignEmail) => {
  const activityExists = await CampaignActivity.findOne({
    campaign_email_id: campaignEmail?._id,
    type: CampaignActivityType?.Click,
    sequence_step: campaignEmail?.sequence_step,
  });

  if (!activityExists) {
    await createActivity({
      campaign_id: campaignEmail?.campaign_id,
      sequence_id: campaignEmail?.sequence_id,
      lead_id: campaignEmail?.lead_id,
      type: CampaignActivityType?.Click,
      account_id: campaignEmail?.from,
      sequence_step: campaignEmail?.sequence_step,
      campaign_email_id: campaignEmail?._id,
      variant_id: campaignEmail?.variant_id,
      createdAt: campaignEmail?.createdAt
    });
  }
};

export const createCampaignActivityForOpen = async () => {
  const batchSize = 1000;

  const now = new Date();
  const last36Hours = new Date(now.getTime() - 36 * 60 * 60 * 1000);
  const totalEmails = await CampaignActivity.countDocuments({
    type: CampaignActivityType?.Opened,
    createdAt: {
      $gte: last36Hours,
    },
  });
  console.log(`totalEmails`, totalEmails)
  const totalBatches = Math.ceil(totalEmails / batchSize);
  console.log(`totalBatches`, totalBatches)
  for (let i = 0; i < totalEmails; i += batchSize) {
    const campaignActivityBatch = await CampaignActivity.find({
      type: CampaignActivityType?.Opened,
      createdAt: {
        $gte: last36Hours,
      },
    })
      .skip(i)
      .limit(batchSize);

    await Promise.allSettled(campaignActivityBatch.map(processCampaignEmailOpen));
    console.log(`Batch ${i / batchSize + 1} of ${totalBatches} completed successfully.`);
    console.log(`${totalBatches - (i / batchSize + 1)} batches left.`);
  }
};

const processCampaignEmailOpen = async (campaignActivity) => {
  await CampaignEmail.findOneAndUpdate(
    {
      _id: campaignActivity?.campaign_email_id,
    },
    {
      email_opened: true
    }
  );
};

export const updatetotalAccountsOnWorkspace = async () => {
  try {
    const workspaces = await WorkSpace.find({});

    for (const workspace of workspaces) {
      const count = await Account.countDocuments({ workspaceId: workspace._id });

      await WorkSpace.findByIdAndUpdate(workspace._id, { totalAccounts: count });
    }

    console.log("Total accounts updated for all workspaces.");
  } catch (error) {
    console.error("Error updating total accounts:", error);
  }
};

