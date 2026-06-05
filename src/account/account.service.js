import HttpErrors from 'http-errors';
import Account from './models/account.model.js';
import Provider from './enum/provider.enum.js';
import * as azureService from '../common/services/azure.service.js';
import * as googleService from '../common/services/google.service.js';
import * as campaignsService from "../campaigns/campaign.service.js";
import * as dnsService from '../dns/dns.service.js';
import WarmupStatus from "./enum/warmup-status.enum.js";
import {
  ImapFlow
} from 'imapflow';
import SMTPConnection from 'nodemailer/lib/smtp-connection/index.js';
import {
  flatObject
} from '../common/utils/utils.js';
import AccountStatus from './enum/account-status.enum.js';
import _ from 'lodash';
import AccountWarmupStats from './models/account_warmup_stats.js';
import WarmupEmail from '../warmup/models/warmup-email.model.js';
import moment from 'moment-timezone';
import logger from '../common/utils/logger.js';
import client from '../intercom/intercom-client.js';
import { checkEmailConfig } from '../../src/common/services/smtp.service.js'
import axios from 'axios';
import { v4 as uuidv4 } from 'uuid';
import { createAccountOnEmailEngine } from './migrationToEmailEngine.js'
import EmailEngine from './models/email_engine_instances.js';
import ErrorLog from '../campaigns/models/email-error-logs.model.js';
import Campaign from '../campaigns/models/campaign.model.js';
import { getDomainFromEmail } from '../common/utils/utils.js';
import { getSPFRecord, getDKIMRecord } from '../common/utils/dnsCheck.js';
import { processEmailDeletionQueue } from '../workers/leadQueues.js';
import QueueCampaign from '../campaigns/models/queue-campagin.model.js';
import LeadsCampaign from '../leads/models/leads-campaign.model.js';
import { pingSite24x7 } from '../common/utils/cronMonitorSite24x7.js';
import Constants, { isV2EnabledForAccount, isV2EnabledForUser } from '../common/utils/constants.js';
import publicDomains from './publicEmailDomainList.js';
import rollbar from '../common/utils/rollbar.js';
import ActivityLog from '../campaigns/models/activity-logs.model.js';
import { makeDeliveryTest } from '../common/utils/domainAuthenticationCheck.js';
import handleIncomingWebhook from '../common/utils/handleIncomingWebhook.js';
import EventOptions from '../integration/enum/webhook-inegration.enum.js'
import Event from '../integration/models/Intergration-webhook.model.js';
import SaveCsv from './models/saveCsv.model.js';
import Papa from 'papaparse';
import { tlsConfig } from './enum/imap-smtp-authentication.js';
import { getProxyForAccount } from '../common/services/proxy.service.js';
import eEngineStatus from './enum/eEngine-Status.js';
import CampaignActivity from '../campaigns/models/campaign-activity.model.js';
import User from '../user/models/user.model.js';
import WorkSpace from '../workSpaces/models/workSpace.model.js';
import CampaignActivityType from '../campaigns/enum/campaign-activity-type.enum.js';
import CampaignEmail from '../campaigns/models/campaign-email.model.js';
import mongoose from 'mongoose';
import { updateOnboardingAttributes } from '../common/utils/intercom.js';
import WorkspacePlan from '../billing/models/workspace-plan.model.js';
import { deleteImagesFromS3, uploadImage } from '../common/utils/uploadImg.js';
import freeEmailProviders from './enum/free-email-providers.js';
import GlobalBlocklist from '../warmup/models/global-blocklist.model.js';
import { validateAccountConnection } from './account-connect-validator.service.js';
import { usesNativeOrDirectHealth } from './account-health.service.js';

const GOOGLE_OAUTH_CONNECT_DEBUG = process.env.GOOGLE_OAUTH_CONNECT_DEBUG === 'true';
const WARMUP_PROVIDER_NATIVE_OAUTH_ENABLED =
  (process.env.WARMUP_PROVIDER_NATIVE_OAUTH_ENABLED || "false").toLowerCase() === "true";
const WARMUP_SMTP_LAMBDA_FIRST_ENABLED =
  (process.env.WARMUP_SMTP_LAMBDA_FIRST_ENABLED || "false").toLowerCase() === "true";
const CUSTOM_SMTP_DIRECT_CONNECT_ENABLED =
  (process.env.CUSTOM_SMTP_DIRECT_CONNECT_ENABLED || "true").toLowerCase() === "true";
async function shouldUseRouterModeForOauthUser(user) {
  if (!user?.email) return false;
  return isV2EnabledForUser(user.email);
}

function isRouterModeAccount(account) {
  return account?.sendRoute === 'router' || account?.sendRoute === 'v2';
}

function shouldUseNativeOauthMailboxFirst(dataForMongo) {
  return dataForMongo?.sendRoute === 'router' || dataForMongo?.sendRoute === 'v2';
}

function getMicrosoftOauthConfig() {
  return {
    clientId:
      process.env.V2_MICROSOFT_OAUTH_CLIENT_ID ||
      process.env.MICROSOFT_OAUTH_CLIENT_ID,
    clientSecret:
      process.env.V2_MICROSOFT_OAUTH_CLIENT_SECRET ||
      process.env.MICROSOFT_OAUTH_CLIENT_SECRET,
  };
}

function isOAuthProvider(provider) {
  return provider === Provider.Google_OAuth || provider === Provider.Microsoft_OAuth;
}

function isSmtpProvider(provider) {
  return (
    provider === Provider.Custom_Imap_Smtp ||
    provider === Provider.Google_Imap_Smtp
  );
}

function canBypassEmailEngineWarmupGate(account) {
  return usesNativeOrDirectHealth(account);
}

function hasDirectMailboxCredentials(account) {
  const smtp = account?.smtp || {};
  const imap = account?.imap || {};

  const smtpUser = smtp?.username || smtp?.auth?.user;
  const smtpPass = smtp?.password || smtp?.accessToken || smtp?.auth?.pass;
  const imapUser = imap?.username || imap?.auth?.user;
  const imapPass = imap?.password || imap?.accessToken || imap?.auth?.pass;

  return Boolean(
    smtp?.host && smtp?.port && smtpUser && smtpPass &&
    imap?.host && imap?.port && imapUser && imapPass
  );
}

function normalizeMailboxHost(host) {
  return String(host || "").trim().toLowerCase();
}

function isDirectGmailMailboxConfig(imap, smtp) {
  return (
    normalizeMailboxHost(imap?.host) === "imap.gmail.com" &&
    normalizeMailboxHost(smtp?.host) === "smtp.gmail.com"
  );
}

function shouldUseDirectCustomSmtpConnect(data, imap, smtp) {
  if (!hasDirectMailboxCredentials({ imap, smtp })) return false;
  if (data?.sendRoute === 'legacy') return false;
  if (isDirectGmailMailboxConfig(imap, smtp)) return true;
  return CUSTOM_SMTP_DIRECT_CONNECT_ENABLED;
}

export async function shouldUseDirectMailboxValidationForUser(user) {
  if (!user?.email) return false;
  return isV2EnabledForUser(user.email);
}

async function shouldUseDirectMailboxConnectForUser(user, data, imap, smtp) {
  if (!hasDirectMailboxCredentials({ imap, smtp })) return false;
  if (data?.sendRoute === 'legacy') return false;
  if (await shouldUseDirectMailboxValidationForUser(user)) return true;
  return shouldUseDirectCustomSmtpConnect(data, imap, smtp);
}

function assertProviderNativeOauthReady(account) {
  if (account?.provider === Provider.Google_OAuth && !account?.googleRefreshToken) {
    throw new HttpErrors.BadRequest(
      `Cannot enable warmup for ${account.email}. Google OAuth refresh token is missing.`
    );
  }
  if (account?.provider === Provider.Microsoft_OAuth && !account?.microsoftRefreshToken) {
    throw new HttpErrors.BadRequest(
      `Cannot enable warmup for ${account.email}. Microsoft OAuth refresh token is missing.`
    );
  }
}

function resetWarmupErrorState(account) {
  if (!account?.warmup) return;
  account.warmup.warmupRejectTotal = 0;
  account.warmup.error = null;
  if (account.warmup.warmupDisable) {
    account.warmup.warmupDisable = false;
    account.warmup.status = WarmupStatus.Enabled;
  }
}

export async function connectAccount(email, data) {
  const accountExistsInSameUser = await Account.findOne({
    email,
    createdBy: data.createdBy
  })
  if (accountExistsInSameUser) {
    if(accountExistsInSameUser.deleted){
      await Account.update({
        email,
        createdBy: data.createdBy
      }, {
        $set: {
          deleted: false
        }
      })
      return accountExistsInSameUser;
    }else {
      throw new HttpErrors.Conflict('Account already exists');
    }
  }
  const accountExistsInDifferentUser = await Account.findOne({ email });
  if (accountExistsInDifferentUser) {
    throw new HttpErrors.Conflict(`Account already exists in another workspace: ${email}`);
  }
  return Account.create(data);
}

export async function lastEmailEngineCredentials() {
  const emailEngine = await EmailEngine.findOne().sort({ createdAt: -1 });
  return emailEngine;
}


export async function connectMicrosoftAccount(code, reconnect, workspaceId, iframe, userAuth, isWhitelabelCustomSMTPMail = false, { redirectUri } = {}) {
  const {
    name,
    email,
    accessToken,
    refreshToken
  } = await azureService.getTokenByCode(code, { redirectUri });

  const isBusiness = await isBusinessEmail(email);
  if (!isBusiness) throw new HttpErrors.Conflict(`Personal or Free Accounts are not permitted.`);

  const [firstName, lastName] = name.split(' ');
  const isPartnerUser = userAuth.isPartner || userAuth.partnerAccountId
  let partnerAccountId = null; 
  if(isPartnerUser && isWhitelabelCustomSMTPMail){
    partnerAccountId = userAuth.isPartner ? userAuth._id : userAuth.partnerAccountId;
  }
  const domain = getDomainFromEmail(email);

  const workspace = await WorkSpace.findById({ _id: workspaceId });
  const user = await User.findById({ _id: workspace?.createdBy });
  const oauth2 = {
    accessToken,
    refreshToken,
    auth: { user: email }
  };

  updateOnboardingAttributes(userAuth.email, 'email_account_linked', true, isPartnerUser).catch(() => {});

  const commonData = {
    name: { first: firstName, last: lastName },
    email,
    domain,
    microsoftRefreshToken: refreshToken,
    sendRoute: await shouldUseRouterModeForOauthUser(user) ? 'router' : 'legacy',
    provider: Provider.Microsoft_OAuth,
    warmup: { filterTag: user?.warmupTag },
    createdBy: user,
    workspaceId: workspace?._id,
    iFrame: iframe,
    partnerAccountId
  };

  const connectValidationMs = await validateAccountConnection({ email, provider: Provider.Microsoft_OAuth }).catch(() => null);
  if (connectValidationMs?.warnings?.length) {
    commonData.accountError = connectValidationMs.warnings.join(' | ');
  }

  return reconnect
    ? reconnectRequestWithOauth('microsoft', reconnect, email, user, oauth2, getProxyForAccount(), commonData)
    : connectionRequestWithOauth('microsoft', name, email, oauth2, getProxyForAccount(), commonData);
}


export async function connectCustomImapSmtpAccount(data, user, reconnect, iframe) {
  const { email, name, imap, smtp, workspaceId } = data;

// remove comment after test.
  // const isBusiness = await isBusinessEmail(email);
  // if (!isBusiness) {
  //   throw new HttpErrors.Conflict(`Personal or Free Accounts are not permitted.`);
  // }
  const isPartnerUser = user.isPartner || user.partnerAccountId
  let partnerAccountId = null;
  if (isPartnerUser && data.isWhitelabelCustomSMTPMail) {
    partnerAccountId = user.isPartner ? user._id : user.partnerAccountId;
  }
  const proxy = getProxyForAccount();

  const customImap = {
    host: imap?.host,
    port: imap?.port,
    secure: imap?.port == 993,
    disabled: false,
    tls: tlsConfig,
    auth: {
      user: imap?.username,
      pass: imap?.password
    }
  }
  const customSmtp = {
    host: smtp?.host,
    port: smtp?.port,
    secure: smtp?.port == 465 ? true : false,
    tls: tlsConfig,
    auth: {
      user: smtp?.username,
      pass: smtp?.password
    }
  };
  const domain = getDomainFromEmail(email);

  // if (!publicDomains.includes(domain)) {
  //   const record = await testSpfAndDKim(domain);
  //   if(record.isNotValid){
  //     throw new HttpErrors.BadRequest(record.message);
  //   }
  // }
  (async () => {
    try {
      const isPartnerUser = user.isPartner || user.partnerAccountId
      await updateOnboardingAttributes(user.email, 'email_account_linked', true, isPartnerUser);
    } catch (error) {
      // console.error('Error updating onboarding attributes:', error);
    }
  })();

  const customValidation = await validateAccountConnection({
    email,
    provider: Provider.Custom_Imap_Smtp,
    smtp: { host: smtp?.host, port: smtp?.port },
  }).catch(() => null);
  if (customValidation?.errors?.length) {
    throw new HttpErrors.BadRequest(customValidation.errors[0]);
  }
  const customValidationWarning = customValidation?.warnings?.length ? customValidation.warnings.join(' | ') : '';

  if (await shouldUseDirectMailboxConnectForUser(user, data, customImap, customSmtp)) {
    const commonData = _.merge(data, {
      warmup: {
        filterTag: user.warmupTag
      },
      domain,
      sendRoute: 'router',
      provider: Provider.Custom_Imap_Smtp,
      createdBy: user,
      workspaceId: workspaceId,
      iFrame: iframe,
      partnerAccountId: partnerAccountId,
      ...(customValidationWarning && { accountError: customValidationWarning }),
    });

    return reconnect
      ? reconnectRequestWithImapSmtpDirect(reconnect, email, user, commonData)
      : connectionRequestWithImapSmtpDirect(email, commonData);
  }

  // EmailEngine path: verify credentials before registering.
  // The direct-mailbox path calls verifyDirectImapSmtpCredentials internally.
  // EmailEngine would otherwise accept the credentials silently and fail async,
  // leaving the account as status=connected in MongoDB despite broken auth.
  const engineVerify = await testSmtpImapThroughEmailEngine(customSmtp, customImap).catch(() => null);
  if (engineVerify?.data?.smtp?.success === false) {
    throw new HttpErrors.BadRequest('SMTP authentication failed. Please check your SMTP credentials and try again.');
  }
  if (engineVerify?.data?.imap?.success === false) {
    throw new HttpErrors.BadRequest('IMAP authentication failed. Please check your IMAP credentials and try again.');
  }

  if (reconnect) {
    return reconnectRequestWithImapSmtp(reconnect, email, customImap, customSmtp, proxy, user, {
      name,
      email,
      imap,
      smtp,
      provider: Provider.Custom_Imap_Smtp,
      createdBy: user,
      workspaceId: workspaceId,
      iFrame: iframe,
      partnerAccountId: partnerAccountId,
      ...(customValidationWarning && { accountError: customValidationWarning }),
    });
  } else {
    return connectionRequestWithImapSmtp(name, email, customImap, customSmtp, proxy, _.merge(data, {
      warmup: {
        filterTag: user.warmupTag
      },
      domain,
      provider: Provider.Custom_Imap_Smtp,
      createdBy: user,
      workspaceId: workspaceId,
      iFrame: iframe,
      partnerAccountId: partnerAccountId,
      ...(customValidationWarning && { accountError: customValidationWarning }),
    }));
  }
}

export async function connectGoogleAccount(code, reconnect, workspace, iframe, userAuth, isWhitelabelCustomSMTPMail = false, { redirectUri } = {}) {
  const isPartnerUser = userAuth?.partnerAccountId || userAuth?.isPartner;
  let partnerAccountId = null;

  let tokenPayload;
  try {
    tokenPayload = await googleService.getTokenByCode(code, { redirectUri });
  } catch (error) {
    if (GOOGLE_OAUTH_CONNECT_DEBUG) {
      logger.error('[Google OAuth Connect Debug] connectGoogleAccount token-exchange failed', {
        status: error?.response?.status,
        responseData: error?.response?.data,
        reconnect,
        workspaceId: workspace?._id,
        workspaceCreatedBy: workspace?.createdBy,
        iframe,
        userId: userAuth?._id,
      });
    }
    throw error;
  }

  const {
    name,
    email,
    accessToken,
    refreshToken
  } = tokenPayload;

  const isBusiness = await isBusinessEmail(email);
  if (!isBusiness) {
    throw new HttpErrors.Conflict(`Personal or Free Accounts are not permitted.`);
  }

  const [firstName, lastName] = name.split(' ');
  if (isPartnerUser && isWhitelabelCustomSMTPMail) {
    partnerAccountId = userAuth.isPartner ? userAuth._id : userAuth.partnerAccountId;
  }
  const domain = getDomainFromEmail(email);
  const user = await User.findById({ _id: workspace?.createdBy });

  const oauth2 = {
    accessToken,
    refreshToken,
    auth: { user: email }
  };

  // Fire and forget onboarding update
  updateOnboardingAttributes(userAuth.email, 'email_account_linked', true, isPartnerUser).catch(() => {});

  const commonData = {
    name: { first: firstName, last: lastName },
    email,
    domain,
    sendRoute: await shouldUseRouterModeForOauthUser(user) ? 'router' : 'legacy',
    provider: Provider.Google_OAuth,
    googleRefreshToken: refreshToken,
    warmup: { filterTag: user.warmupTag },
    createdBy: user,
    workspaceId: workspace?._id,
    iFrame: iframe,
    partnerAccountId
  };

  const connectValidation = await validateAccountConnection({ email, provider: Provider.Google_OAuth }).catch(() => null);
  if (connectValidation?.warnings?.length) {
    commonData.accountError = connectValidation.warnings.join(' | ');
  }

  if (reconnect) {
    const reconnectData = { ...commonData };
    delete reconnectData.warmup;
    return reconnectRequestWithOauth('google', reconnect, email, user, oauth2, getProxyForAccount(), reconnectData);
  } else {
    return connectionRequestWithOauth('google', name, email, oauth2, getProxyForAccount(), commonData);
  }

}




export async function connectionRequestWithOauth(provider, name, email, oauth2, proxy, dataForMongo) {
  if (shouldUseNativeOauthMailboxFirst(dataForMongo)) {
    const directData = {
      ...dataForMongo,
      connectionWith: dataForMongo.connectionWith || await getCompatibilityConnectionForDirectAccount(),
      emailEngineAccountId: null,
      status: AccountStatus.Connected,
      eEngineStatus: eEngineStatus.Connected,
      accountError: '',
    };
    const connectedAccount = await connectOrCreateDirectOauthAccount(email, directData);

    if (provider === 'google' && connectedAccount.provider === Provider.Google_OAuth && isRouterModeAccount(connectedAccount) && await isV2EnabledForAccount(connectedAccount)) {
      import('../campaign-v2/gmail-watch-setup.service.js').then(module => {
        module.setupGmailWatchForAccount(connectedAccount).catch(err => {
          console.error(`[Account Connect] Failed to set up Gmail watch for ${connectedAccount.email}:`, err.message);
          rollbar.warning('Failed to set up Gmail watch during account connect', {
            accountId: connectedAccount._id,
            email: connectedAccount.email,
            error: err.message,
          });
        });
      }).catch(() => {});
    }

    if (provider === 'microsoft' && connectedAccount.provider === Provider.Microsoft_OAuth && isRouterModeAccount(connectedAccount) && await isV2EnabledForAccount(connectedAccount)) {
      try {
        const module = await import('../campaign-v2/outlook-graph-setup.service.js');
        await module.setupOutlookGraphSubscriptionForAccount(connectedAccount);
      } catch (err) {
        console.error(`[Account Connect] Failed to set up Outlook Graph subscription for ${connectedAccount.email}:`, err.message);
        rollbar.warning('Failed to set up Outlook Graph subscription during account connect', {
          accountId: connectedAccount._id,
          email: connectedAccount.email,
          error: err.message,
        });
      }
    }

    return connectedAccount;
  }

  const {
    accessToken,
    microsoftProvider,
    googleProvider,
    ip: EMAIL_ENGINE_URL,
    _id: emailEngineInstance
  } = await getMinTotalAccountsEmailEngineInstance();

  oauth2.provider = provider === 'microsoft' ? microsoftProvider : googleProvider;

  const existingAccount = await Account.findOne({
    email,
    createdBy: dataForMongo.createdBy
  });

  if (existingAccount) {
    if (existingAccount.deleted) {
      await Account.update(
        { email, createdBy: dataForMongo.createdBy },
        { $set: { deleted: false } }
      );
      return existingAccount;
    }
    throw new HttpErrors.Conflict(`Account already exists ${email}`);
  }

  const newAccountId = uuidv4();
  const config = {
    method: 'post',
    url: `${EMAIL_ENGINE_URL}/v1/account`,
    headers: {
      'Authorization': `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
    },
    data: {
      account: newAccountId,
      name,
      email,
      oauth2
    },
    maxBodyLength: Infinity,
  };

  try {
    const result = await axios(config);
    const emailEngineAccountIdData = {
      emailEngineAccountId: result?.data?.account,
      connectionWith: emailEngineInstance,
      eEngineStatus: eEngineStatus.Connected,
    };

    const credentials = {
      ip: EMAIL_ENGINE_URL,
      accessToken
    };

    const connectedAccount = await connectOrCreateAccount(email, dataForMongo, emailEngineAccountIdData, credentials);
    const testResult = await makeDeliveryTest(result?.data?.account, accessToken, EMAIL_ENGINE_URL);

    if (testResult.success) {
      await Account.findOneAndUpdate(
        { emailEngineAccountId: newAccountId },
        {
          'deliveryTest.deliveryTestId': testResult?.deliveryTest,
          'deliveryTest.timeStamp': new Date()
        },
        { new: true }
      );
    }

    return connectedAccount;
  } catch (err) {
    const message = err.response?.data?.message ?? err.message ?? '';
    if (/\bexists?\b/i.test(message)) {
      throw Object.assign(
        new HttpErrors.Conflict(`Already exist in another User ${email}`),
        {
          code: err.existingEmailEngineAccountId ?? err.response?.data?.existingAccount,
          connectionWith: err.existingConnectionWith ?? emailEngineInstance
        }
      );
    }

    throw new HttpErrors.BadRequest(`Error connecting account ${email} : ${err.message}`);
  }
}


export async function reconnectRequestWithOauth(provider, reconnect, email, user, oauth2, proxy, update) {
  if (reconnect.toLowerCase() !== email.toLowerCase()) {
    throw new HttpErrors.BadRequest('Invalid account');
  }

  let account = await Account.findOne({ email }).populate('connectionWith');
  if (!account) throw new HttpErrors.NotFound('Account not found');

  // For native OAuth accounts (Google/Microsoft OAuth), skip Email Engine entirely
  const isNativeOAuth =
    (account.provider === Provider.Google_OAuth || account.provider === Provider.Microsoft_OAuth) &&
    isRouterModeAccount(account);

  if (!isNativeOAuth) {
    // Only use Email Engine for IMAP/SMTP accounts
    if (!account.connectionWith) {
      const minServer = await getMinTotalAccountsEmailEngineInstance();
      account.connectionWith = minServer;
    }

    if (!account.connectionWith) {
      throw new HttpErrors.BadRequest('Email Engine instance not found for this account. Please contact support.');
    }
    const { accessToken, microsoftProvider, googleProvider, ip: EMAIL_ENGINE_URL } = account.connectionWith;
    oauth2.provider = provider === 'microsoft' ? microsoftProvider : googleProvider;

    try {
      if (!account.emailEngineAccountId) {
        // Account was removed from Email Engine (e.g. from a previous failed reconnect).
        // Re-create it using the NEW oauth2 tokens from the current flow.
        const newAccountId = uuidv4();
        await axios({
          method: 'post',
          url: `${EMAIL_ENGINE_URL}/v1/account`,
          headers: {
            'Authorization': `Bearer ${accessToken}`,
            'Content-Type': 'application/json',
          },
          data: {
            account: newAccountId,
            name: `${account.name?.first || ''} ${account.name?.last || ''}`.trim(),
            email: account.email,
            oauth2,
          },
          maxBodyLength: Infinity,
        });
        await Account.updateOne(
          { _id: account._id },
          { $set: { emailEngineAccountId: newAccountId, connectionWith: account.connectionWith._id } }
        );
        account.emailEngineAccountId = newAccountId;
      } else {
        // Account exists in Email Engine — update its OAuth tokens.
        await axios({
          method: 'put',
          url: `${EMAIL_ENGINE_URL}/v1/account/${account.emailEngineAccountId}`,
          headers: {
            'Authorization': `Bearer ${accessToken}`,
            'Content-Type': 'application/json',
          },
          data: { oauth2 },
          maxBodyLength: Infinity,
        });
      }
      const response = await makeDeliveryTest(account.emailEngineAccountId, accessToken, EMAIL_ENGINE_URL);

      account.set(update);
      account.status = AccountStatus.Connected;
      account.eEngineStatus = eEngineStatus.Connected;
      account.accountError = '';
      if (response.success) {
        account.deliveryTest = {
          deliveryTestId: response.deliveryTest,
          timeStamp: new Date()
        };
      }
      resetWarmupErrorState(account);

      const savedAccount = await account.save();

      // Fire-and-forget: re-run DNS validation after clearing accountError on reconnect.
      validateAccountConnection({ email: savedAccount.email, provider: savedAccount.provider, skipDnsbl: false, skipCert: true })
        .then(({ warnings }) => {
          if (warnings.length) {
            Account.findByIdAndUpdate(savedAccount._id, {
              $set: { accountError: warnings.join(' | ') }
            }).catch(() => {});
          }
        })
        .catch(() => {});

      // Set up Gmail watch for Pub/Sub if this is a Google OAuth account
      if (provider === 'google' && savedAccount.provider === Provider.Google_OAuth && isRouterModeAccount(savedAccount) && await isV2EnabledForAccount(savedAccount)) {
        import('../campaign-v2/gmail-watch-setup.service.js').then(module => {
          module.setupGmailWatchForAccount(savedAccount).catch(err => {
            console.error(`[Account Reconnection] Failed to set up Gmail watch for ${savedAccount.email}:`, err.message);
            rollbar.warning('Failed to set up Gmail watch during account reconnection', {
              accountId: savedAccount._id,
              email: savedAccount.email,
              error: err.message,
            });
          });
        }).catch(() => {
        });
      }
      // Set up Outlook Graph subscription if this is a Microsoft OAuth account if v2 is enabled
      if (provider === 'microsoft' && savedAccount.provider === Provider.Microsoft_OAuth && isRouterModeAccount(savedAccount) && await isV2EnabledForAccount(savedAccount)) {
        import('../campaign-v2/outlook-graph-setup.service.js').then(module => {
          module.setupOutlookGraphSubscriptionForAccount(savedAccount).catch(err => {
            console.error(`[Account Reconnection] Failed to set up Outlook Graph subscription for ${savedAccount.email}:`, err.message);
          });
        }).catch(() => {});
      }

      return savedAccount;
    } catch (err) {
      // Do NOT delete the account from Email Engine here — if the PUT failed, the account
      // still exists in Email Engine with its old tokens. Deleting it would cause a
      // permanent broken loop where the next reconnect attempt also fails.
      const reason = err?.response?.data?.message || err?.message || 'Unknown error';
      logger.error('[Reconnect] Email Engine OAuth reconnect failed', { email: account.email, provider, reason });
      throw new HttpErrors.BadRequest(`Error Reconnecting Account: ${reason}`);
    }
  } else {
    // Handle native OAuth accounts (Google_OAuth, Microsoft_OAuth)
    try {
      console.log(`[OAuth Reconnect] Reconnecting native OAuth account: ${account.email} (${account.provider})`);

      // Store the new OAuth tokens directly
      if (provider === 'microsoft') {
        account.microsoftRefreshToken = oauth2.refreshToken;
      } else if (provider === 'google') {
        account.googleRefreshToken = oauth2.refreshToken;
      }

      // Apply any additional updates
      account.set(update);
      account.status = AccountStatus.Connected;
      // Preserve DNS errors — they require registrar fixes unrelated to OAuth reconnect.
      // Auth/reconnect errors are cleared; the fire-and-forget DNS check below re-validates.
      const priorError = account?.accountError || '';
      account.accountError = priorError.includes('DNS check failed') ? priorError : '';
      resetWarmupErrorState(account);

      // Legacy Email Engine mailboxes require connectionWith; re-assign if the referenced instance was deleted.
      if (!account.connectionWith && account.emailEngineAccountId) {
        account.connectionWith = await getCompatibilityConnectionForDirectAccount();
      }

      // Clear legacy/stale reconnect state for native OAuth accounts.
      if (provider === 'microsoft') {
        account.msGraphSubscriptionId = null;
        account.msGraphSubscriptionExpiresAt = null;
        account.inboundReplyHealth = {
          ...(account.inboundReplyHealth?.toObject?.() || account.inboundReplyHealth || {}),
          mode: 'native',
          status: 'receiving',
          statusReason: null,
          lastFailureAt: null,
          lastFailureReason: null,
          lastFailureMessage: null,
          outlookGraph: {
            ...(account.inboundReplyHealth?.outlookGraph?.toObject?.() || account.inboundReplyHealth?.outlookGraph || {}),
            lastFailureAt: null,
            lastFailureReason: null,
            lastFailureMessage: null,
          },
        };
      }

      if (provider === 'google') {
        account.inboundReplyHealth = {
          ...(account.inboundReplyHealth?.toObject?.() || account.inboundReplyHealth || {}),
          mode: 'native',
          status: 'receiving',
          statusReason: null,
          lastFailureAt: null,
          lastFailureReason: null,
          lastFailureMessage: null,
          gmailWatch: {
            ...(account.inboundReplyHealth?.gmailWatch?.toObject?.() || account.inboundReplyHealth?.gmailWatch || {}),
            lastFailureAt: null,
            lastFailureReason: null,
            lastFailureMessage: null,
          },
        };
      }

      const savedAccount = await account.save();
      console.log(`[OAuth Reconnect] Successfully reconnected: ${savedAccount.email}`);

      // Fire-and-forget: re-run DNS validation after clearing accountError on reconnect.
      // Prevents a reconnect from silently hiding a DNS issue that was stored at first connect.
      validateAccountConnection({ email: savedAccount.email, provider: savedAccount.provider, skipDnsbl: false, skipCert: true })
        .then(({ warnings }) => {
          if (warnings.length) {
            Account.findByIdAndUpdate(savedAccount._id, {
              $set: { accountError: warnings.join(' | ') }
            }).catch(() => {});
          }
        })
        .catch(() => {});

      // Set up Gmail watch for Pub/Sub if this is a Google OAuth account
      if (provider === 'google' && savedAccount.provider === Provider.Google_OAuth && isRouterModeAccount(savedAccount) && await isV2EnabledForAccount(savedAccount)) {
        import('../campaign-v2/gmail-watch-setup.service.js').then(module => {
          module.setupGmailWatchForAccount(savedAccount).catch(err => {
            console.error(`[Account Reconnection] Failed to set up Gmail watch for ${savedAccount.email}:`, err.message);
            rollbar.warning('Failed to set up Gmail watch during account reconnection', {
              accountId: savedAccount._id,
              email: savedAccount.email,
              error: err.message,
            });
          });
        }).catch(() => {});
      }

      // Set up Outlook Graph subscription if this is a Microsoft OAuth account
      if (provider === 'microsoft' && savedAccount.provider === Provider.Microsoft_OAuth && isRouterModeAccount(savedAccount) && await isV2EnabledForAccount(savedAccount)) {
        try {
          const module = await import('../campaign-v2/outlook-graph-setup.service.js');
          await module.setupOutlookGraphSubscriptionForAccount(savedAccount);
        } catch (err) {
          console.error(`[Account Reconnection] Failed to set up Outlook Graph subscription for ${savedAccount.email}:`, err.message);
          rollbar.warning('Failed to set up Outlook Graph subscription during account reconnection', {
            accountId: savedAccount._id,
            email: savedAccount.email,
            error: err.message,
          });
        }
      }

      return savedAccount;
    } catch (err) {
      const reason = err?.message || 'Unknown error';
      logger.error('[Reconnect] Native OAuth reconnect failed', { email: account.email, provider: account.provider, reason });
      throw new HttpErrors.BadRequest(`Error Reconnecting Account: ${reason}`);
    }
  }
}





export async function connectGoogleImapSmtp(data, user, reconnect, iframe) {
  const { name, email, password, workspaceId } = data;

  const isBusiness = await isBusinessEmail(email);
  if (!isBusiness) {
    throw new HttpErrors.Conflict(`Personal or Free Accounts are not permitted.`);
  }

  const domain = getDomainFromEmail(email);
  const proxy = getProxyForAccount();

  const imap = {
    username: email,
    password,
    host: 'imap.gmail.com',
    port: 993
  };

  const smtp = {
    username: email,
    password,
    host: 'smtp.gmail.com',
    port: 587
  };

  const imapForEngine = {
    host: "imap.gmail.com",
    port: 993,
    secure: true,
    disabled: false,
    tls: tlsConfig,
    auth: { user: email, pass: password }
  };

  const smtpForEngine = {
    host: "smtp.gmail.com",
    port: 587,
    secure: false,
    tls: tlsConfig,
    auth: { user: email, pass: password }
  };

  updateOnboardingAttributes(user?.email, 'email_account_linked', user?.isPartner || user?.partnerAccountId)
    .catch(() => {});

  const commonData = {
    name,
    email,
    imap,
    smtp,
    domain,
    sendRoute: 'router',
    provider: Provider.Google_Imap_Smtp,
    warmup: { filterTag: user.warmupTag },
    createdBy: user,
    workspaceId,
    iFrame: iframe
  };

  if (await shouldUseDirectMailboxConnectForUser(user, data, imap, smtp)) {
    return reconnect
      ? reconnectRequestWithImapSmtpDirect(reconnect, email, user, commonData)
      : connectionRequestWithImapSmtpDirect(email, commonData);
  }

  const test = await testImapThroughEmailEngine(imapForEngine);
  if (!test?.data?.imap?.success) {
    throw new HttpErrors.BadRequest('Invalid credentials');
  }

  const gImapValidation = await validateAccountConnection({
    email,
    provider: Provider.Google_Imap_Smtp,
    smtp: { host: 'smtp.gmail.com', port: 587 },
  }).catch(() => null);
  if (gImapValidation?.warnings?.length) {
    commonData.accountError = gImapValidation.warnings.join(' | ');
  }

  return reconnect
    ? reconnectRequestWithImapSmtp(reconnect, email, imapForEngine, smtpForEngine, proxy, user, { ...commonData, warmup: undefined })
    : connectionRequestWithImapSmtp(name, email, imapForEngine, smtpForEngine, proxy, commonData);
}


async function checkRecords(domain) {
  try {
    const [spf_Record, DKIM_Record] = await Promise.all([getSPFRecord(domain), getDKIMRecord(domain)]);

    const hasSpfRecord = Array.isArray(spf_Record) && spf_Record.length > 0 && spf_Record.join("").includes("v=spf1");
    const dkimSelectorKnown = Array.isArray(DKIM_Record) && DKIM_Record[0]?.selectorKnown !== false;
    const hasDkimRecord = Array.isArray(DKIM_Record) &&
      DKIM_Record.length > 0 &&
      dkimSelectorKnown &&
      DKIM_Record[0].DkimRecord.length > 0;

    const isNotValid = !hasSpfRecord || (dkimSelectorKnown && !hasDkimRecord);

    let message;
    if (isNotValid) {
      if (!hasSpfRecord && dkimSelectorKnown && !hasDkimRecord) {
        message = 'SPF and DKIM not found';
      } else if (!hasSpfRecord) {
        message = 'SPF not found';
      } else if (dkimSelectorKnown && !hasDkimRecord) {
        message = 'DKIM not found';
      }

      await handleInvalidRecords(domain);
    }

    return { isNotValid, message };
  } catch (error) {
    throw error;
  }
}

async function handleInvalidRecords(domain) {
  try {
    const accounts = await Account.find({ domain }).populate('connectionWith');
    const jobsData = accounts.map(account => ({
      name: "accountDeletionJob",
      data: {
        account
      }
    }));

    await processEmailDeletionQueue.addBulk(jobsData, {
      attempts: 1,
      removeOnComplete: {
        age: 3600, // keep up to 1 hour
        count: 1000, // keep up to 1000 jobs
      },
      removeOnFail: {
        age: 24 * 3600, // keep up to 24 hours
      },
    });
  } catch (error) {
    throw error;
  }
}


export async function testSpfAndDKim(domain) {
  try {
    return await checkRecords(domain);
  } catch (error) {
    throw error;
  }
}


export async function testImapThroughEmailEngine(imap) {
  const { accessToken, ip: EMAIL_ENGINE_URL } = await getMinTotalAccountsEmailEngineInstance();
  let data = {
    imap
  };
  const apiKey = accessToken;
  const url = `${EMAIL_ENGINE_URL}/v1/verifyAccount`;
  let config = {
    method: 'post',
    maxBodyLength: Infinity,
    url: url,
    headers: {
      'Authorization': `Bearer ${apiKey}`,
      'Content-Type': 'application/json',
      'x-ee-timeout': 120000,
    },
    data,
  };

  return await axios(config);
}

export async function testSmtpThroughEmailEngine(smtp) {
  const { accessToken, ip: EMAIL_ENGINE_URL } = await getMinTotalAccountsEmailEngineInstance();

  let data = {
    smtp
  };
  const apiKey = accessToken;
  const url = `${EMAIL_ENGINE_URL}/v1/verifyAccount`;
  let config = {
    method: 'post',
    maxBodyLength: Infinity,
    url: url,
    headers: {
      'Authorization': `Bearer ${apiKey}`,
      'Content-Type': 'application/json',
      'x-ee-timeout': 120000,
    },
    data,
  };
  return await axios(config);
}

export async function testSmtpImapThroughEmailEngine(smtp, imap) {
  const { accessToken, ip: EMAIL_ENGINE_URL } = await getMinTotalAccountsEmailEngineInstance();

  let data = {
    smtp,
    imap
  };
  const apiKey = accessToken;
  const url = `${EMAIL_ENGINE_URL}/v1/verifyAccount`;
  let config = {
    method: 'post',
    maxBodyLength: Infinity,
    url: url,
    headers: {
      'Authorization': `Bearer ${apiKey}`,
      'Content-Type': 'application/json',
      'x-ee-timeout': 200000,
    },
    data,
  };
  try {
    return await axios(config);
  } catch (error) {
    if (GOOGLE_OAUTH_CONNECT_DEBUG) {
      logger.error('[Google OAuth Connect Debug] email-engine verifyAccount failed', {
        status: error?.response?.status,
        responseData: error?.response?.data,
        smtpUser: smtp?.auth?.user,
        smtpHost: smtp?.host,
        imapHost: imap?.host,
      });
    }
    throw error;
  }
}



export async function connectionRequestWithImapSmtp(name, email, imap, smtp, proxy, dataForMongo) {
  const createdByUser = dataForMongo?.createdBy;
  if (await shouldUseDirectMailboxConnectForUser(createdByUser, dataForMongo, imap, smtp)) {
    return connectionRequestWithImapSmtpDirect(email, {
      ...dataForMongo,
      name,
      email,
      imap: dataForMongo?.imap || {
        username: imap?.auth?.user,
        password: imap?.auth?.pass,
        host: imap?.host,
        port: imap?.port,
      },
      smtp: dataForMongo?.smtp || {
        username: smtp?.auth?.user,
        password: smtp?.auth?.pass,
        host: smtp?.host,
        port: smtp?.port,
      },
    });
  }

  const {
    accessToken,
    ip: EMAIL_ENGINE_URL,
    _id: emailEngineInstance
  } = await getMinTotalAccountsEmailEngineInstance();

  const existingAccount = await Account.findOne({
    email,
    createdBy: dataForMongo.createdBy
  });

  if (existingAccount) {
    if (existingAccount.deleted) {
      await Account.update({ email, createdBy: dataForMongo.createdBy }, {
        $set: { deleted: false }
      });
      return existingAccount;
    } else {
      throw new HttpErrors.Conflict(`Account already exists ${email}`);
    }
  }

  const newAccountId = uuidv4();
  const data = {
    account: newAccountId,
    name: `${name?.first ?? ''} ${name?.last ?? ''}`,
    email,
    imap,
    smtp
  };

  const config = {
    method: 'post',
    url: `${EMAIL_ENGINE_URL}/v1/account`,
    headers: {
      'Authorization': `Bearer ${accessToken}`,
      'Content-Type': 'application/json'
    },
    data,
    maxBodyLength: Infinity
  };

  try {
    const result = await axios(config);

    const emailEngineAccountIdData = {
      emailEngineAccountId: result?.data?.account,
      connectionWith: emailEngineInstance
    };

    const connectedAccount = await connectOrCreateAccount(email, dataForMongo, emailEngineAccountIdData);
    const testResult = await makeDeliveryTest(newAccountId, accessToken, EMAIL_ENGINE_URL);

    if (testResult.success) {
      await Account.findOneAndUpdate(
        { emailEngineAccountId: newAccountId },
        {
          'deliveryTest.deliveryTestId': testResult.deliveryTest,
          'deliveryTest.timeStamp': new Date()
        },
        { new: true }
      );
    }

    return connectedAccount;
  } catch (err) {
    const message = err.response?.data?.message ?? err.message ?? '';

    if (/\bexists?\b/i.test(message)) {
      throw new HttpErrors.Conflict(`Already exist in another User ${email}`);
    } else if (message === 'User not found on Intercom') {
      console.error('User not found on Intercom');
    }

    throw new HttpErrors.BadRequest(`Error connecting account ${email} : ${message}`);
  }
}

async function getCompatibilityConnectionForDirectAccount() {
  const minServer = await getMinTotalAccountsEmailEngineInstance();
  return minServer?._id || null;
}

async function connectOrCreateDirectImapSmtpAccount(email, dataForMongo) {
  let existedEmailAccount = await Account.findOneWithDeleted({ email }).exec();

  if (existedEmailAccount) {
    const { _id: idFromDataForMongo } = dataForMongo.createdBy;
    const idFromExistedEmailAccount = existedEmailAccount.createdBy;

    if (!idFromDataForMongo.equals(idFromExistedEmailAccount)) {
      throw new HttpErrors.BadRequest(`Already exist in another User ${email}`);
    }

    if (existedEmailAccount.emailEngineAccountId && existedEmailAccount.connectionWith) {
      try {
        await deleteAccountFromEmailEngine(
          existedEmailAccount.emailEngineAccountId,
          existedEmailAccount.connectionWith
        );
        await decreaseTotalAccountsForId(existedEmailAccount.connectionWith);
      } catch (error) {
        logger.warn('[Direct SMTP Connect] Failed to remove legacy Email Engine mailbox during direct connect', {
          email,
          accountId: existedEmailAccount._id,
          error: error?.message,
        });
      }
    }
  }

  const connectionWith = dataForMongo.connectionWith || await getCompatibilityConnectionForDirectAccount();
  const mergedData = {
    ...dataForMongo,
    sendRoute: dataForMongo.sendRoute || 'router',
    connectionWith,
    emailEngineAccountId: null,
    status: AccountStatus.Connected,
    eEngineStatus: eEngineStatus.Connected,
    accountError: '',
  };

  if (!existedEmailAccount) {
    return await Account.create(mergedData);
  }

  return await Account.findOneAndUpdateDeleted(
    { _id: existedEmailAccount?._id },
    {
      $set: {
        deleted: false,
        ...mergedData,
      },
    },
    { new: true }
  );
}

async function verifyDirectImapSmtpCredentials(imap, smtp) {
  const smtpResponse = await testSmtp(smtp, null);
  const imapResponse = await testImap(imap, null);

  if (smtpResponse.status_code !== 200 && imapResponse.status_code !== 200) {
    throw new HttpErrors.BadRequest('Both SMTP and IMAP tests failed.');
  }
  if (smtpResponse.status_code !== 200) {
    throw new HttpErrors.BadRequest('SMTP test failed');
  }
  if (imapResponse.status_code !== 200) {
    throw new HttpErrors.BadRequest('IMAP test failed');
  }
}

async function connectionRequestWithImapSmtpDirect(email, dataForMongo) {
  await verifyDirectImapSmtpCredentials(dataForMongo.imap, dataForMongo.smtp);
  return connectOrCreateDirectImapSmtpAccount(email, dataForMongo);
}

async function testNativeOauthAccount(account) {
  // DNS errors require registrar fixes — a passing OAuth token test must not clear them.
  const existingError = account?.accountError || '';
  const preservedError = existingError.includes('DNS check failed') ? existingError : '';

  if (account?.provider === Provider.Microsoft_OAuth) {
    if (!account?.microsoftRefreshToken) {
      throw new Error('Microsoft refresh token is missing');
    }
    await azureService.getTokenByRefreshToken(account.microsoftRefreshToken, account);
    return {
      responses: [
        { message: 'Microsoft authentication successful', status_code: 200 },
      ],
      account: await Account.findByIdAndUpdate(
        account._id,
        {
          $set: {
            status: AccountStatus.Connected,
            accountError: preservedError,
          },
        },
        { new: true }
      ).populate('connectionWith'),
    };
  }

  if (account?.provider === Provider.Google_OAuth) {
    if (!account?.googleRefreshToken) {
      throw new Error('Google refresh token is missing');
    }
    await googleService.getTokenByRefreshToken(account.googleRefreshToken);
    return {
      responses: [
        { message: 'Google authentication successful', status_code: 200 },
      ],
      account: await Account.findByIdAndUpdate(
        account._id,
        {
          $set: {
            status: AccountStatus.Connected,
            accountError: preservedError,
          },
        },
        { new: true }
      ).populate('connectionWith'),
    };
  }

  throw new Error('Unsupported native OAuth provider');
}


async function connectOrCreateAccount(email, dataForMongo, emailEngineAccountIdData, emailEngineAccountCredentials = null) {
  let existedEmailAccount = await Account.findOneWithDeleted({ email }).exec();
  const { emailEngineAccountId } = emailEngineAccountIdData;

  if (existedEmailAccount) {
    const { _id: idFromDataForMongo } = dataForMongo.createdBy;
    const idFromExistedEmailAccount = existedEmailAccount.createdBy;

    if (!idFromDataForMongo.equals(idFromExistedEmailAccount)) {
      if (!existedEmailAccount.emailEngineAccountId) {
        await Account.deleteOne({ _id: existedEmailAccount._id });
        existedEmailAccount = null;
      } else {
        await deleteAccountFromEmailEngine(emailEngineAccountId, emailEngineAccountCredentials);
        const conflictErr = new HttpErrors.BadRequest(`Already exist in another User ${email}`);
        conflictErr.existingEmailEngineAccountId = existedEmailAccount.emailEngineAccountId;
        conflictErr.existingConnectionWith = existedEmailAccount.connectionWith;
        throw conflictErr;
      }
    }
  }
  const mergedData = { ...dataForMongo, ...emailEngineAccountIdData };

  if (!existedEmailAccount) {
    return await Account.create(mergedData);
  } else {
    return await Account.findOneAndUpdateDeleted(
      { _id: existedEmailAccount?._id },
      {
        $set: {
          deleted: false,
          status: AccountStatus.Connected,
          emailEngineAccountIdData,
          ...mergedData,
        },
      },
      { new: true }
    );
  }
}

async function connectOrCreateDirectOauthAccount(email, dataForMongo) {
  let existedEmailAccount = await Account.findOneWithDeleted({ email }).exec();

  if (existedEmailAccount) {
    const { _id: idFromDataForMongo } = dataForMongo.createdBy;
    const idFromExistedEmailAccount = existedEmailAccount.createdBy;

    if (!idFromDataForMongo.equals(idFromExistedEmailAccount)) {
      throw new HttpErrors.BadRequest(`Already exist in another User ${email}`);
    }

    if (existedEmailAccount.emailEngineAccountId && existedEmailAccount.connectionWith) {
      try {
        await deleteAccountFromEmailEngine(
          existedEmailAccount.emailEngineAccountId,
          existedEmailAccount.connectionWith
        );
        await decreaseTotalAccountsForId(existedEmailAccount.connectionWith);
      } catch (error) {
        logger.warn('[Direct OAuth Connect] Failed to remove legacy Email Engine mailbox during direct connect', {
          email,
          accountId: existedEmailAccount._id,
          error: error?.message,
        });
      }
    }
  }

  const mergedData = {
    ...dataForMongo,
    connectionWith: dataForMongo.connectionWith || await getCompatibilityConnectionForDirectAccount(),
    emailEngineAccountId: null,
    status: AccountStatus.Connected,
    accountError: '',
    eEngineStatus: eEngineStatus.Connected,
  };

  if (!existedEmailAccount) {
    return await Account.create(mergedData);
  }

  return await Account.findOneAndUpdateDeleted(
    { _id: existedEmailAccount?._id },
    {
      $set: {
        deleted: false,
        ...mergedData,
      },
    },
    { new: true }
  );
}

async function reconnectRequestWithImapSmtpDirect(reconnect, email, user, update) {
  if (reconnect.toLowerCase() !== email.toLowerCase()) {
    throw new HttpErrors.BadRequest('Invalid account');
  }

  let account = await Account.findOne({ email }).populate('connectionWith');
  if (!account) throw new HttpErrors.NotFound('Account not found');

  if (account.emailEngineAccountId && account.connectionWith) {
    try {
      await deleteAccountFromEmailEngine(account.emailEngineAccountId, account.connectionWith);
      await decreaseTotalAccountsForId(account.connectionWith);
    } catch (error) {
      logger.warn('[Direct SMTP Reconnect] Failed to remove legacy Email Engine mailbox during direct reconnect', {
        email,
        accountId: account._id,
        error: error?.message,
      });
    }
  }

  const directData = {
    ...update,
    connectionWith: account.connectionWith?._id || account.connectionWith || await getCompatibilityConnectionForDirectAccount(),
    emailEngineAccountId: null,
  };

  await verifyDirectImapSmtpCredentials(directData.imap, directData.smtp);

  account.set(directData);
  account.status = AccountStatus.Connected;
  // Preserve DNS errors — they require registrar fixes unrelated to SMTP/IMAP reconnect.
  const priorError = account?.accountError || '';
  account.accountError = priorError.includes('DNS check failed') ? priorError : '';

  return await account.save();
}


export async function reconnectRequestWithImapSmtp(reconnect, email, imap, smtp, proxy, user, update) {
  if (await shouldUseDirectMailboxConnectForUser(user, update, imap, smtp)) {
    return reconnectRequestWithImapSmtpDirect(reconnect, email, user, {
      ...update,
      email,
      imap: update?.imap || {
        username: imap?.auth?.user,
        password: imap?.auth?.pass,
        host: imap?.host,
        port: imap?.port,
      },
      smtp: update?.smtp || {
        username: smtp?.auth?.user,
        password: smtp?.auth?.pass,
        host: smtp?.host,
        port: smtp?.port,
      },
    });
  }

  if (reconnect.toLowerCase() !== email.toLowerCase()) {
    throw new HttpErrors.BadRequest('Invalid account');
  }

  let account = await Account.findOne({ email }).populate('connectionWith');
  if (!account) throw new HttpErrors.NotFound('Account not found');

  if (!account.connectionWith) {
    const minServer = await getMinTotalAccountsEmailEngineInstance();
    account.connectionWith = minServer;
  }

  if (!account.connectionWith) {
    throw new HttpErrors.BadRequest('Email Engine instance not found for this account. Please contact support.');
  }

  const { accessToken, ip: EMAIL_ENGINE_URL } = account.connectionWith;

  try {
    if (!account.emailEngineAccountId) {
      // Account was removed from Email Engine (e.g. from a previous failed reconnect).
      // Re-create it using the current credentials.
      const newAccountId = uuidv4();
      await axios({
        method: 'post',
        url: `${EMAIL_ENGINE_URL}/v1/account`,
        headers: {
          'Authorization': `Bearer ${accessToken}`,
          'Content-Type': 'application/json',
        },
        data: {
          account: newAccountId,
          name: `${account?.name?.first ?? ''} ${account?.name?.last ?? ''}`,
          email,
          imap,
          smtp,
        },
        maxBodyLength: Infinity,
      });
      await Account.updateOne(
        { _id: account._id },
        { $set: { emailEngineAccountId: newAccountId, connectionWith: account.connectionWith._id } }
      );
      account.emailEngineAccountId = newAccountId;
    } else {
      // Account exists in Email Engine — update its credentials.
      await axios({
        method: 'put',
        url: `${EMAIL_ENGINE_URL}/v1/account/${account.emailEngineAccountId}`,
        headers: {
          'Authorization': `Bearer ${accessToken}`,
          'Content-Type': 'application/json',
        },
        data: {
          name: `${account?.name?.first ?? ''} ${account?.name?.last ?? ''}`,
          email,
          imap,
          smtp,
        },
        maxBodyLength: Infinity,
      });
    }

    const response = await makeDeliveryTest(account.emailEngineAccountId, accessToken, EMAIL_ENGINE_URL);
    account.set(update);
    account.status = AccountStatus.Connected;
    account.eEngineStatus = eEngineStatus.Connected;
    account.accountError = '';
    if (response.success) {
      account.deliveryTest = {
        deliveryTestId: response.deliveryTest,
        timeStamp: new Date()
      };
    }

    return await account.save();
  } catch (err) {
    // Do NOT delete the account from Email Engine here — if the request failed, the account
    // still exists in Email Engine with its old credentials. Deleting it would cause a
    // permanent broken loop where the next reconnect attempt also fails.
    const reason = err?.response?.data?.message || err?.message || 'Unknown error';
    logger.error('[Reconnect] IMAP/SMTP reconnect failed', { email: account.email, reason });
    throw new HttpErrors.BadRequest(`Error Reconnecting Account: ${reason}`);
  }
}


export async function getErrorLogs(data) {
  return await ErrorLog.find({ emailAccount: data._id }).sort({ timestamp: -1 }).limit(100);
}

export async function createLogs({ createdBy, logMessage, accountId }) {
  const log = await ActivityLog.create({
    createdBy,
    logMessage,
    accountId,
  });
  return log;
}

export async function getActivityLogs(query, options) {
  try {
    const logs = await ActivityLog.paginate(query, options);
    return logs;
  } catch (error) {
    console.error('Error fetching activity logs:', error);
    throw error;
  }
}

export function getPaginated(query, options) {
  return Account.paginate(query, options);
}

export function getAll(filter) {
  return Account.find(filter);
}

export function getAllAdmin(id) {
  return Account.find({ workspaceId: id });
}

export function findOne(filter) {
  return Account.findOne(filter);
}

export function findById(id) {
  return Account.findById(id);
}

export async function deleteOne(id) {
  const accountData = await Account.findById(id).populate('connectionWith');

  if (!accountData) {
    throw new HttpErrors.NotFound('Account not found');
  }

  let account = null;
  const status = "paused";
  try {
    account = await Account.deleteById({ _id: id });
  } catch (err) {
    console.error('Error deleting account:', err);
    rollbar.error('Error deleting account:', err);
  }

  const query = { workspaceId: accountData?.workspaceId };
  const campaigns = await campaignsService.getAllCampaignById(query, accountData.email);

  const promises = campaigns.map(async (item) => {
    const index = item.options.emailAccounts.indexOf(accountData.email);
    if (index !== -1) {
      item.options.emailAccounts.splice(index, 1);
      await campaignsService.setOptionsForAccounts(item._id, item.options);
    }
  });

  await Promise.all(promises);
  await updateWarmupEmails(id, status);
  return account;
}

async function removeFromEmailEngine(accountData) {
  if (accountData.emailEngineAccountId != null) {
    const e_account = await deleteAccountFromEmailEngine(accountData.emailEngineAccountId, accountData.connectionWith);
    if (e_account?.data?.deleted === true ?? e_account?.response?.data?.statusCode == 404) {
      await Account.updateOne({ _id: accountData._id }, { $set: { status: AccountStatus.Paused, 'warmup.status': WarmupStatus.Paused, emailEngineAccountId: null } });
    }
  }
}



export async function deleteAccountFromEmailEngine(id, connectionWith) {
  try {
    const { ip: EMAIL_ENGINE_URL, accessToken } = connectionWith;
    const apiKey = accessToken;
    const url = `${EMAIL_ENGINE_URL}/v1/account/${id}`;

    const config = {
      method: 'delete',
      url,
      headers: {
        'Authorization': `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
      },
    };

    return await axios(config);
  } catch(err){
    console.error(err);
    return err;
  }
}


export async function deleteMany(filter) {
  const accounts = await Account.find(filter).populate('connectionWith');
  const emails = accounts.map((account) => account.email);

  for (const account of accounts) {
    try {
      await decreaseTotalAccountsForId(account.connectionWith);

      const campaigns = await campaignsService.getAllCampaignById({ workspaceId: filter?.workspaceId }, account.email);
      const promises = campaigns.map(async (item) => {
        const index = item.options.emailAccounts.indexOf(account.email);
        if (index !== -1) {
          item.options.emailAccounts.splice(index, 1);
          await campaignsService.setOptionsForAccounts(item._id, item.options);
        }
      });
      await Promise.all(promises);
    } catch (error) {
      console.error("Error occurred for account:", account._id, error);
      rollbar.error("Error occurred for account:", account._id, error);
      continue;
    }
  }

  try {
    const status = "paused";
    await Promise.all([
      await Account.delete({ _id: { $in: accounts.map(account => account._id) } }),
      AccountWarmupStats.deleteMany({ email: { $in: emails } }),
      ...accounts.map(account => updateWarmupEmails(account._id, status))
    ]);
  } catch (error) {
    console.error("Error occurred during bulk deletion:", error);
    rollbar.error("Error occurred during bulk deletion:", error);
    throw new HttpErrors.InternalServerError('Error occurred during bulk deletion');
  }
}

export async function decreaseTotalAccountsForId(connectionWith) {
  await EmailEngine.updateOne({ _id: connectionWith }, { $inc: { totalAccounts: -1 } });
}

export async function increaseTotalAccountsForId(connectionWith) {
  await EmailEngine.updateOne({ _id: connectionWith }, { $inc: { totalAccounts: 1 } });
}

export async function getMinTotalAccountsEmailEngineInstance() {
  const servers = await EmailEngine.find({});
  const minServer = _.minBy(servers, function (s) { return s.totalAccounts });
  return minServer;
}

export async function updateActivityLogs(oldAccount, accountData, requesterId) {
  try {
    if (!oldAccount) throw new HttpErrors.NotFound('Account not found');
    const changes = [];

    if (oldAccount?.name && accountData?.name) {
      if (oldAccount.name.first !== accountData.name.first) {
        changes.push(`• Account first name changed from ${oldAccount.name.first} to ${accountData.name.first}`);
      }
      if (oldAccount.name.last !== accountData.name.last) {
        changes.push(`• Account last name changed from ${oldAccount.name.last} to ${accountData.name.last}`);
      }
    }

    if (oldAccount?.campaign && accountData?.campaign) {
      if (oldAccount.campaign.dailyLimit !== accountData.campaign.dailyLimit) {
        changes.push(`• Campaign daily limit changed from ${oldAccount.campaign.dailyLimit} to ${accountData.campaign.dailyLimit}`);
      }
      if (oldAccount.campaign.waitTime !== accountData.campaign.waitTime) {
        changes.push(`• Campaign wait time changed from ${oldAccount.campaign.waitTime} to ${accountData.campaign.waitTime}`);
      }
    }

    if (oldAccount?.warmup?.basicSetting && accountData?.warmup?.basicSetting) {
      if (oldAccount.warmup.basicSetting.limitPerDay !== accountData.warmup.basicSetting.limitPerDay) {
        changes.push(`• Warmup limit per day changed from ${oldAccount.warmup.basicSetting.limitPerDay} to ${accountData.warmup.basicSetting.limitPerDay}`);
      }
      if (oldAccount.warmup.basicSetting.increasePerDay !== accountData.warmup.basicSetting.increasePerDay) {
        changes.push(`• Warmup increase per day changed from ${oldAccount.warmup.basicSetting.increasePerDay} to ${accountData.warmup.basicSetting.increasePerDay}`);
      }
    }

    if (changes.length > 0) {
      const logMessage = changes.join(', ');
      await createLogs({ createdBy: requesterId || oldAccount?.createdBy, accountId: oldAccount?._id, logMessage });
    }
  } catch (error) {
    console.error('Error updating activity logs:', error);
    throw new HttpErrors.InternalServerError('An error occurred while updating activity logs');
  }
}

export async function update(id, accountData, workspaceId, requesterId) {
  const filter = workspaceId ? { _id: id, workspaceId } : { _id: id };
  const oldAccount = await Account.findOne(filter);

  if (accountData['warmup.status'] === 'enabled') {
    assertProviderNativeOauthReady(oldAccount);

    if (oldAccount.warmup?.warmupDisable === true) {
      throw new HttpErrors.BadRequest(
        `Cannot enable warmup for ${oldAccount.email}. Account has been permanently disabled due to bounce errors.`
      );
    }

    const isGlobalBlocked = await GlobalBlocklist.findOne({
      email: oldAccount.email,
      listType: 'warmup_bounce'
    });

    if (isGlobalBlocked) {
      throw new HttpErrors.BadRequest(
        `Cannot enable warmup for ${oldAccount.email}. Account has been suspended by email provider.`
      );
    }
  }

  if (accountData?.customDomain?.isEnable && accountData?.customDomain?.name !== "") {
    await dnsService.checkDns(accountData.customDomain.name)
    await dnsService.checkSSL(accountData.customDomain.name)
  }

  if (accountData?.signature) {
    const imagesToBeDeleted = campaignsService.compareBodies(oldAccount?.signature, accountData.signature);
    if (imagesToBeDeleted.length > 0) {
      await deleteImagesFromS3(imagesToBeDeleted);
    }
  }

  const base64ImageRegex = /data:image\/\w+;base64,([A-Za-z0-9+/=]+)/g;
  const matches = accountData?.signature ? [...accountData.signature.matchAll(base64ImageRegex)] : [];
  if (matches.length > 0 && accountData) {
    const updatedSignature = await uploadImage(matches, accountData?.signature);
    accountData.signature = updatedSignature;
  }

  let account;
  account = await Account.findOneAndUpdate(filter, flatObject(accountData), {
    new: true,
  }).populate('connectionWith');

  if (!account) throw new HttpErrors.NotFound('Account not found');
  await updateActivityLogs(oldAccount, accountData, requesterId)
  if (accountData['warmup.status']) {
    const warmupStatus = accountData['warmup.status'];
    await updateWarmupEmails(id, warmupStatus);
  }
  return account;
}

export async function updateAccounts(ids, updateData, options, query, requesterId) {
  const workspaceId = query?.workspaceId?._id || query?.workspaceId;

  const ownedAccounts = await Account.find({
    _id: { $in: ids },
    workspaceId: workspaceId,
  }).select('_id').lean();

  const ownedIds = new Set(ownedAccounts.map(a => a._id.toString()));
  const unauthorizedIds = ids.filter(id => !ownedIds.has(id.toString()));

  if (unauthorizedIds.length > 0) {
    throw new HttpErrors.Forbidden('Unauthorized: one or more accounts do not belong to your workspace');
  }

  const updateResults = await Promise.allSettled(ids.map(async (id) => {
    try {
      const oldAccount = await Account.findById(id);

      if (updateData['warmup.status'] === 'enabled') {
        assertProviderNativeOauthReady(oldAccount);

        if (oldAccount.warmup?.warmupDisable === true) {
          throw new HttpErrors.BadRequest(
            `Cannot enable warmup for ${oldAccount.email}. Account has been permanently disabled due to bounce errors.`
          );
        }
        const isGlobalBlocked = await GlobalBlocklist.findOne({
          email: oldAccount.email,
          listType: 'warmup_bounce'
        });
        if (isGlobalBlocked) {
          throw new HttpErrors.BadRequest(
            `Cannot enable warmup for ${oldAccount.email}. Account has been suspended by email provider.`
          );
        }
      }

      if (updateData?.customDomain?.isEnable && updateData?.customDomain?.name) {
        await dnsService.checkDns(updateData.customDomain.name);
        await dnsService.checkSSL(updateData.customDomain.name);
      }

      let account = await Account.findByIdAndUpdate(id, flatObject(updateData), {
        new: true,
      }).populate('connectionWith');

      if (!account) throw new HttpErrors.NotFound(`Account with ID ${id} not found after update`);


      await updateActivityLogs(oldAccount, updateData, requesterId);

      if (updateData['warmup.status']) {
        const warmupStatus = updateData['warmup.status'];
        await updateWarmupEmails(id, warmupStatus);
      }

      return { status: 'fulfilled', account };
    } catch (error) {
      return { status: 'rejected', id, reason: error.message };
    }
  }));
  // const successfulUpdates = updateResults.filter(result => result?.status === 'fulfilled').map(result => result?.value?.account);

  const accounts = await getPaginated(query, options);
  return accounts?.docs;
}

const updateWarmupEmails = async (id, warmupStatus = '') => {
  try {
    const objectId = new mongoose.Types.ObjectId(id);
    if (warmupStatus === 'enabled') {
      await WarmupEmail.updateMany(
        {
          from: objectId,
          isRemove: true,
          isReplied: false
        },
        {
          $set: {
            isRemove: false
          }
        }
      );
    } else if (warmupStatus === 'paused') {
      await WarmupEmail.updateMany(
        {
          from: objectId,
          isRemove: false,
          isReplied: false
        },
        {
          $set: {
            isRemove: true
          }
        }
      );
    }
  } catch (error) {
    console.log(`error`, error)
  }
};

export async function updatePausedAccounts() {
  await Account.updateMany({ status: 'paused' }, { $set: { emailEngineAccountId: null } });
}

export async function markNativeDailyLimitReached(accountId) {
  await Account.updateOne(
    { _id: accountId },
    { $set: { nativeSendingLimitReachedAt: new Date() } }
  );
}

export async function clearExpiredNativeDailyLimits() {
  const cutoff = new Date(Date.now() - 24 * 60 * 60 * 1000);
  await Account.updateMany(
    { nativeSendingLimitReachedAt: { $lte: cutoff } },
    { $set: { nativeSendingLimitReachedAt: null } }
  );
}

export async function assignTagsToAccount(ids, newTag, workspaceId, user, search) {
  try {
    const tagObject = { label: newTag };

    const accounts = await Account.find({ _id: { $in: ids } });

    const accountsWithTag = accounts.filter(account =>
      account.tags.some(tag => tag.label === newTag)
    );
    const accountsWithoutTag = accounts.filter(account =>
      !account.tags.some(tag => tag.label === newTag)
    );

    if (accountsWithTag.length === 0) {
      await Account.updateMany(
        { _id: { $in: ids } },
        { $addToSet: { tags: tagObject } }
      );
    } else if (accountsWithTag.length > 0) {
      await Account.updateMany(
        { _id: { $in: accountsWithTag.map(account => account._id) } },
        { $pull: { tags: { label: newTag } } }
      );
    }

    const query = {
      email: new RegExp(search?.replace(/[^a-zA-Z0-9]/g, "\\$&"), "i"),
      workspaceId: workspaceId,
    };

    const updatedAccounts = await Account.find(query);
    return updatedAccounts;
  } catch (error) {
    console.error('Error toggling tag on accounts:', error);
    rollbar.error('Error toggling tag on accounts:', error);
    throw error;
  }
}


export async function getWarmupStats(emails, timezone) {
  const accounts = await Account.find({ _id: { $in: emails } }).select("_id email").lean();
  const emailById = new Map(
    accounts.map((account) => [String(account._id), account.email])
  );
  const stats = await AccountWarmupStats.aggregate([{
    $match: {
      emailId: { $in: emails },
      createdAt: {
        $gte: moment().tz(timezone).startOf('day').subtract(6, 'days').toDate(),
        $lte: moment().tz(timezone).endOf('day').toDate(),
      },
    },
  },
  {
    $group: {
      _id: '$email',
      sent_count: {
        $sum: '$sent_count'
      },
      reply_count: {
        $sum: '$reply_count'
      },
      inbox_count: {
        $sum: '$inbox_count'
      },
      spam_count: {
        $sum: '$spam_count'
      },
      spam_rescued_count: {
        $sum: '$spam_rescued_count'
      },
      received_count: {
        $sum: '$received_count'
      },
      last7Days: {
        $push: {
          k: { $dateToString: { format: '%m/%d/%Y', date: '$createdAt' } },
          v: {
            spam_count: '$spam_count',
            inbox_count: '$inbox_count',
            sent_count: '$sent_count',
            reply_count: '$reply_count'
          }
        }
      },
    },
  },
  {
    $addFields: {
      last7Days: {
        $arrayToObject: '$last7Days'
      }
    }
  },
  ]);

  const startDate = moment().tz(timezone).startOf('day').subtract(6, 'days').toDate();
  const endDate = moment().tz(timezone).endOf('day').toDate();
  const spamRescuedStats = await WarmupEmail.aggregate([
    {
      $match: {
        to: { $in: emails },
        isSpamRescued: true,
        spamRescuedAt: {
          $gte: startDate,
          $lte: endDate,
        },
      },
    },
    {
      $group: {
        _id: '$to',
        spam_rescued_count: { $sum: 1 },
      },
    },
  ]);

  const rescuedByEmail = new Map(
    spamRescuedStats
      .map((stat) => {
        const email = emailById.get(String(stat._id));
        return email ? [email, stat.spam_rescued_count] : null;
      })
      .filter(Boolean)
  );

  stats.forEach((stat) => {
    stat.health_score = stat.sent_count > 0
      ? parseInt((stat.inbox_count * 100) / stat.sent_count)
      : 0;
    stat.spam_rescued_count = rescuedByEmail.get(stat._id) || stat.spam_rescued_count || 0;
  });

  return stats;
}

export async function getCampaignStats(ids, timezone) {
  return await CampaignActivity.aggregate([
    {
      $match: {
        account_id: { $in: ids },
        createdAt: {
          $gte: moment.tz(timezone).startOf("day").toDate(),
        },
      },
    },
    {
      $group: {
        _id: "$account_id",
        sent: {
          $sum: { $cond: { if: { $eq: ["$type", "sent"] }, then: 1, else: 0 } },
        },
        open: {
          $sum: { $cond: { if: { $eq: ["$type", "open"] }, then: 1, else: 0 } },
        },
        uniqueOpen: {
          $sum: { $cond: { if: { $eq: ["$type", "unique_open"] }, then: 1, else: 0 } },
        },
        reply: {
          $sum: { $cond: { if: { $eq: ["$type", "reply"] }, then: 1, else: 0 } },
        },
        click: {
          $sum: { $cond: { if: { $eq: ["$type", "click"] }, then: 1, else: 0 } },
        },
        uniqueClick: {
          $sum: { $cond: { if: { $eq: ["$type", "unique_click"] }, then: 1, else: 0 } },
        },
      },
    },
  ]);
}

export async function getErrorStats(emails) {
  const errorStats = await ErrorLog.aggregate([
    { $match: { from: { $in: emails } } },
    { $sort: { timestamp: -1 } },
    {
      $group: {
        _id: "$from",
        latestError: { $first: "$$ROOT" }
      }
    },
    {
      $project: {
        _id: 0,
        from: "$latestError.from",
        errorMessage: "$latestError.errorMessage",
        timestamp: "$latestError.timestamp"
      }
    }
  ]);

  return errorStats;
}

export async function testImap(imapCredentials, account) {
  const {
    username,
    password,
    host,
    port
  } = imapCredentials;

  const imap = new ImapFlow({
    auth: {
      user: username,
      pass: password
    },
    host,
    port,
    secure: Number(port) === 993,
    tls: { rejectUnauthorized: false, minVersion: 'TLSv1.2' },
    logger: false,
    disableAutoIdle: true,
    connectionTimeout: 15000,
    greetingTimeout: 15000,
  });
  const onImapError = () => {};
  imap.on("error", onImapError);

  try {
    await imap.connect();
    imap.close();
    return { message: 'Successful Imap Connection', status_code: 200 };
  } catch (error) {
    if (account && !usesNativeOrDirectHealth(account)) {
      await updateAccount(account.emailEngineAccountId, true, account);
    }
    return { message: 'Imap Failed', status_code: 422 };
  } finally {
    try {
      imap.removeListener("error", onImapError);
      imap.close();
    } catch {}
  }
}

export async function testSmtp(smtpCredentials, account) {
  const {
    username,
    password,
    host,
    port
  } = smtpCredentials;

  const connection = new SMTPConnection({
    host,
    port,
    secure: Number(port) === 465,
    tls: { rejectUnauthorized: false, minVersion: 'TLSv1.2' },
    connectionTimeout: 15000,
    socketTimeout: 15000,
  });

  const connect = () =>
    new Promise((resolve, reject) => {
      connection.connect(function (err) {
        if (err) reject(err);
        resolve();
      });
      connection.on('error', reject);
    });

  const login = (auth) =>
    new Promise((resolve, reject) => {
      connection.login(auth, function (err) {
        if (err) reject(err);
        resolve();
      });
      connection.on('error', reject);
    });

  try {
    await connect();
    await login({
      user: username,
      pass: password,
    });
    connection.close();
    return { message: 'Successful SMTP connection', status_code: 200 };
  } catch (error) {
    if (account && !usesNativeOrDirectHealth(account)) {
      await updateAccount(account?.emailEngineAccountId, true, account);
    }
    return { message: 'SMTP Failed', status_code: 422 };
  }
}

export async function testSmtpImap(id) {
  let smtp_response;
  let imap_response;
  let account;
  account = await Account.findById({ _id: id }).populate('connectionWith');

  if (usesNativeOrDirectHealth(account) && isOAuthProvider(account?.provider)) {
    try {
      return await testNativeOauthAccount(account);
    } catch (error) {
      const providerLabel =
        account?.provider === Provider.Microsoft_OAuth ? 'Microsoft' : 'Google';
      const updatedAccount = await Account.findByIdAndUpdate(
        account._id,
        {
          $set: {
            status: AccountStatus.Reconnect,
            accountError: `${providerLabel} authentication failed. Please reconnect your account.`,
          },
        },
        { new: true }
      ).populate('connectionWith');

      return {
        responses: [
          {
            message: `${providerLabel} authentication failed`,
            status_code: 422,
          },
        ],
        account: updatedAccount,
      };
    }
  }

  if (!account?.smtp || !account?.imap) {
    const IMAP = await getAccountImapSettings({ email: account.email });
    const SMTP = await getAccountSmtpSettings({ email: account.email });

    if (SMTP.error) {
      smtp_response = { message: `${SMTP.error}`, status_code: 422 };
      imap_response = { message: "Failed imap", status_code: 422 };
      await removeAccountOnEmailEngine(account.emailEngineAccountId, account);
      return {
        responses: [smtp_response, imap_response],
        account
      };
    }
    const { host: smtpHost, port: smtpPort, auth: smtpauth } = SMTP;
    const { host: imapHost, port: imapPort, auth: imapauth } = IMAP;
    // console.log("testing.....", account.email);
    const result = await testSmtpImapThroughEmailEngine({
      host: smtpHost,
      port: smtpPort,
      secure: smtpPort == 465 ? true : false,
      tls: tlsConfig,
      auth: {
        user: smtpauth.user,
        accessToken: smtpauth.accessToken
      },
    }, {
      host: imapHost,
      port: imapPort,
      secure: imapPort == 993,
      auth: imapauth,
      tls: tlsConfig,
    });

    if (result.data.smtp.success) {
      // console.log("success...");
      smtp_response = { message: "Successfull smtp connection", status_code: 200 };
    } else {
      // console.log("fail....")
      smtp_response = { message: "Failed smtp connection", status_code: 422 };

    }

    if (result?.data.imap.success) {
      imap_response = { message: "Successfull imap connection", status_code: 200 };
    } else {
      imap_response = { message: "Failed imap connection", status_code: 422 };

    }
    if (imap_response.status_code == 422 || smtp_response.status_code == 422) {
      await updateAccount(account?.emailEngineAccountId, true, account)
      await removeAccountOnEmailEngine(account?.emailEngineAccountId, account)
    } else if (imap_response.status_code == 200 && smtp_response.status_code == 200) {
      if (account.emailEngineAccountId === null) {
        const minServer = await getMinTotalAccountsEmailEngineInstance();
        await createAccountOnEmailEngine(id, minServer);
      }
      account = await Account.findById({ _id: id }).populate('connectionWith');
      await updateAccount(account.emailEngineAccountId, false, account);
    }
    return {
      responses: [smtp_response, imap_response],
      account
    };
  } else {
    if (usesNativeOrDirectHealth(account)) {
      smtp_response = await testSmtp(account.smtp, account);
      imap_response = await testImap(account.imap, account);

      // DNS errors require registrar fixes — a passing SMTP/IMAP test must not clear them.
      const existingError = account?.accountError || '';
      const preservedError = existingError.includes('DNS check failed') ? existingError : '';

      if (imap_response.status_code === 422 || smtp_response.status_code === 422) {
        await Account.updateOne(
          { _id: account._id },
          {
            $set: {
              status: AccountStatus.Reconnect,
              accountError: 'SMTP/IMAP authentication failed. Please reconnect your account.',
            },
          }
        );
      } else {
        await Account.updateOne(
          { _id: account._id },
          {
            $set: {
              status: AccountStatus.Connected,
              accountError: preservedError,
            },
          }
        );
      }

      account = await Account.findById({ _id: id }).populate('connectionWith');
      return {
        responses: [smtp_response, imap_response],
        account
      };
    }

    const { host: smtpHost, port: smtpPort, username: smtpUsername, password: smtpPassword } = account.smtp;
    const { host: imapHost, port: imapPort, username: imapUsername, password: imapPassword } = account.imap;

    const result = await testSmtpImapThroughEmailEngine({
      host: smtpHost,
      port: smtpPort,
      secure: smtpPort == 465 ? true : false,
      tls: tlsConfig,
      auth: {
        user: smtpUsername,
        pass: smtpPassword
      }
    }, {
      host: imapHost,
      port: imapPort,
      secure: imapPort == 993,
      tls: tlsConfig,
      auth: {
        user: imapUsername,
        pass: imapPassword
      }
    });

    if (result.data.smtp.success) {
      // console.log("success...");
      smtp_response = { message: "Successfull smtp connection", status_code: 200 };
    } else {
      // console.log("fail....")
      smtp_response = { message: "Failed smtp connection", status_code: 422 };

    }

    if (result.data.imap.success) {
      imap_response = { message: "Successfull imap connection", status_code: 200 };
    } else {
      imap_response = { message: "Failed imap connection", status_code: 422 };

    }

    if (imap_response.status_code == 422 || smtp_response.status_code == 422) {
      await updateAccount(account.emailEngineAccountId, true, account)
      await removeAccountOnEmailEngine(account.emailEngineAccountId, account)
    } else if (imap_response.status_code == 200 && smtp_response.status_code == 200) {
      if (account.emailEngineAccountId === null) {
        const minServer = await getMinTotalAccountsEmailEngineInstance();
        await createAccountOnEmailEngine(id, minServer);
      }
      account = await Account.findById({ _id: id }).populate('connectionWith');
      await updateAccount(account.emailEngineAccountId, false, account);
    }
    return {
      responses: [smtp_response, imap_response],
      account
    };
  }
}

export async function removeFailedSmtpAccounts() {
  try {
    const accounts = await Account.find({ status: { $ne: 'paused' } });
    // console.log(`total accounts`, accounts.length)
    for (const account of accounts) {
      await testSmtpImap(account?._id);
    }
  } catch (error) {
    console.error("An error occurred:", error);
    rollbar.error("removeFailedSmtpAccounts", error);
  }
}

export async function removeAccountOnEmailEngine(id, account) {
  try {
    const { emailEngineAccountId, connectionWith, _id } = account;
    const updateData = {
      status: AccountStatus.Paused,
      'warmup.status': WarmupStatus.Paused,
      emailEngineAccountId: null
    };

    if (emailEngineAccountId !== null) {
      const eAccount = await deleteAccountFromEmailEngine(id, connectionWith);
      // console.log('deleted', eAccount.data.deleted);

      if (eAccount.data.deleted) {
        updateData.eEngineDeletion = true;
        await decreaseTotalAccountsForId(connectionWith);
      }
    }

    const updatedAccount = await Account.findOneAndUpdate({ _id }, { $set: updateData });
    if (updatedAccount) {
      await createLogs({
        createdBy: updatedAccount?.createdBy,
        logMessage: `Account and Warmup status paused due to account removal from email engine.`,
        accountId: _id,
      });
    }

  } catch (error) {
    const { _id } = account;
    await Account.updateOne(
      { _id },
      { $set: { status: AccountStatus.Paused, 'warmup.status': WarmupStatus.Paused, emailEngineAccountId: null, eEngineDeletion: true } }
    );
    await createLogs({
      createdBy: account?.createdBy,
      logMessage: `Account and Warmup status paused due to an error during removal from email engine.`,
      accountId: _id,
    });
    console.error('Error updating account:', error);
    rollbar.error('Error updating account:', error);
  }
}

export async function updateAccount(id, value, account) {
  try {
    let updatedAccount;
    let message = '';
    const searchQuery = id ? { emailEngineAccountId: id } : { _id: account?._id };
    if (searchQuery) {
      const existingAccount = await Account.findOne(searchQuery);
      if (!existingAccount) {
        return null;
      }

      if (!value) {
        updatedAccount = await Account.findOneAndUpdate(
          searchQuery,
          { status: AccountStatus.Connected, accountError: "", eEngineStatus: eEngineStatus.Connected },
          { new: true }
        );
      } else {
        // In provider-native mode, do not force account status changes from Email Engine auth events.
        if (canBypassEmailEngineWarmupGate(existingAccount)) {
          updatedAccount = existingAccount;
          return updatedAccount;
        }

        updatedAccount = await Account.findOneAndUpdate(
          searchQuery,
          { status: AccountStatus.Reconnect, eEngineStatus: eEngineStatus.Disconnected },
          { new: true }
        );
        message = 'Account status changed to reconnect by system.'
        if (!account) {
          await createLogs({
            createdBy: updatedAccount?.createdBy,
            logMessage: message,
            accountId: updatedAccount?._id,
          });
        }
      }
    }
    if (!updatedAccount) {
      // console.log(`Account with ID ${id} not found`);
      return null;
    }

    return updatedAccount;
  } catch (error) {
    console.error('Error updating account:', error.message);
    rollbar.error('Error updating account:', error.message);
    throw error;
  }
}

export async function messageDeliveryError(res) {
  try {
    const limitReached = await checkDailyLimitReach(res);
    //    const receiverSideIssue = await checkReceiverSideIssues(res);

    if (limitReached) {
      return;
    }
    if ((!res?.data?.job?.nextAttempt || res?.data?.job?.attemptsMade >= 2) && ![556, 550, 552].includes(res?.data?.smtpResponseCode)) {
      const currentAccount = await Account.findOne({ emailEngineAccountId: res?.account });
      if (currentAccount && canBypassEmailEngineWarmupGate(currentAccount)) {
        return;
      }

      const account = await Account.findOneAndUpdate(
        { emailEngineAccountId: res?.account },
        { status: AccountStatus.Reconnect, eEngineStatus: eEngineStatus.Disconnected },
        { new: true }
      );
      await createLogs({
        createdBy: account?.createdBy,
        logMessage: 'Account status changed to reconnect by system.',
        accountId: account?._id,
      });
      if (!account) {
        return;
      }

      const queueCampaign = await QueueCampaign.findOne({ message_id: res?.data?.messageId }, { lead_id: 1 });
      if (!queueCampaign) {
        return;
      }

      await LeadsCampaign.findByIdAndUpdate(queueCampaign?.lead_id, {
        isRead: false
      });

      const campaignEventObj = await campaignsService.getCampaignEvent(queueCampaign?.campaign_id, EventOptions?.Error);
      if (campaignEventObj?.event && campaignEventObj?.campaign) {
        try {
          await handleIncomingWebhook(campaignEventObj.campaign, campaignEventObj.event, queueCampaign);
        } catch (webhookError) {
          console.error('Webhook failed:', webhookError.message);
        }
      }

      const campaigns = await Campaign.find({ createdBy: account.createdBy });
      for (const campaign of campaigns) {
        const index = campaign?.options?.emailAccounts.findIndex(acc => acc === account?.email);
        if (index !== -1) {
          campaign?.options?.emailAccounts.splice(index, 1);
          await campaignsService.setOptionsForAccounts(campaign?._id, campaign?.options);
        }
      }
    }
    return;
  } catch (err) {
    rollbar.error('messageDeliveryError', err);
    throw err;
  }
}

export async function createLabel(account) {

  const {
    provider,
    googleRefreshToken,
    imap,
    microsoftRefreshToken,
    email,
  } = account;

  let client;
  try {
    if (provider === Provider.Google_OAuth) {
      const {
        accessToken
      } = await googleService.getTokenByRefreshToken(
        googleRefreshToken
      );

      client = new ImapFlow({
        host: 'imap.gmail.com',
        port: 993,
        auth: {
          user: email,
          accessToken,
        },
        secure: true,
        logger: false,
        disableAutoIdle: true,
      });
    } else if (provider === Provider.Microsoft_OAuth) {
      // Pass account parameter so new refresh token can be saved to database
      const tokenResult = await azureService.getTokenByRefreshToken(
        microsoftRefreshToken,
        account
      );
      const accessToken = tokenResult.accessToken;

      client = new ImapFlow({
        host: 'outlook.office365.com',
        port: 993,
        auth: {
          user: email,
          accessToken,
        },
        secure: true,
        logger: false,
        disableAutoIdle: true,
      });
    } else {
      client = new ImapFlow({
        host: imap.host,
        port: imap.port,
        auth: {
          user: imap.username,
          pass: imap.password,
        },
        secure: true,
        logger: false,
        disableAutoIdle: true,
      });
    }
    const onClientError = () => {};
    client.on("error", onClientError);

    await client.connect();
    try {
      const mailBox = await client.mailboxOpen(Provider.WarmupLabel)
      if (!mailBox.exists)
        await client.mailboxCreate(Provider.WarmupLabel);
    } catch (error) {
      await client.mailboxCreate(Provider.WarmupLabel);
    }

    client.removeListener("error", onClientError);
    client.close();

  } catch (error) {
    return false;
  } finally {
    try {
      client?.close();
    } catch {}
  }
}

export async function accountStatFindOneAndUpdate(query, update) {
  try {
    const data = await AccountWarmupStats.findOneAndUpdate(
      query,
      update,
      { upsert: true }
    );
    return data;
  } catch (e) {
    // logger.error(key, error);
  }
}

export async function getAccountImapSettings({ email }) {
  try {
    const imapConfig = {};
    const account = await Account.findOne({ email: email });
    if (account?.provider === Provider.Custom_Imap_Smtp) {
      imapConfig.auth = { user: email, pass: account.imap.password };
      imapConfig.host = account.imap.host;
      imapConfig.port = account.imap.port;
      imapConfig.secure = account.imap.port == 993;
      // continue;
    } else if (account?.provider === Provider.Microsoft_OAuth) {
        const tokenResult = await azureService.getTokenByRefreshToken(
          account.microsoftRefreshToken,
          account
        );
        imapConfig.auth = { user: email, accessToken: tokenResult.accessToken };
        imapConfig.host = 'outlook.office365.com'; // IMAP server hostname
        imapConfig.port = 993; // IMAP server port (usually 993 for SSL/TLS)
        imapConfig.secure = true;
    } else if (account?.provider === Provider.Google_OAuth) {
      const { accessToken } = await googleService.getTokenByRefreshToken(account.googleRefreshToken);
      imapConfig.auth = { user: email, accessToken: accessToken };
      imapConfig.host = 'imap.gmail.com'; // IMAP server hostname
      imapConfig.port = 993; // IMAP server port (usually 993 for SSL/TLS)
      imapConfig.secure = true;
      // continue;
    } else if (account?.provider === Provider.Google_Imap_Smtp) {
      imapConfig.auth = { user: email, pass: account.imap.password };
      imapConfig.host = account.imap.host;
      imapConfig.port = account.imap.port;
      imapConfig.secure = account.imap.port == 993;
      // continue;
    } else {
      // logger.log('no account.provider', account?.provider, email);
      return false;
    }
    return imapConfig;
  } catch(error){
      return false;
  }
}

export async function findCustomDomain(emailAccounts) {

  if (emailAccounts.length) throw new HttpErrors.BadRequest('Account not found');
  const account = Account.find({
    email: {
      $in: emailAccounts
    }
  })
}

export async function getAccountSmtpSettings({ email }) {
  let smtpConfig = null;
  const microsoftOauth = getMicrosoftOauthConfig();
  // console.log("email......", email);
  try {
    const account = await Account.findOne({ email: email });
    // console.log("account......", account.name);
    if (account.provider === Provider.Microsoft_OAuth) {
      const refresh_token = account.microsoftRefreshToken;
      // console.log("refresh token....", refresh_token);
      const tokenResult = await azureService.getTokenByRefreshToken(refresh_token, account);
      // Use new refresh token if returned, otherwise fall back to stored one
      const currentRefreshToken = tokenResult.refreshToken || refresh_token;
      // console.log("got access token....", tokenResult.accessToken);
      smtpConfig = {
        service: 'hotmail',
        host: "smtp.office365.com",
        port: 587,
        auth: {
          type: 'OAuth2',
          user: account.email,
          accessToken: tokenResult.accessToken,
          refreshToken: currentRefreshToken,
          clientId: microsoftOauth.clientId,
          clientSecret: microsoftOauth.clientSecret,
        },
        tls: tlsConfig,
      }
      // console.log("smtp config found....", smtpConfig);
    } else if (account.provider === Provider.Google_OAuth) {
      const refreshToken = account.googleRefreshToken;
      const { accessToken } = await googleService.getTokenByRefreshToken(refreshToken);
      smtpConfig = {
        service: 'gmail',
        host: 'smtp.gmail.com',
        port: 587,
        auth: {
          type: 'OAuth2',
          user: account.email,
          accessToken,
          refreshToken,
          clientId: process.env.GOOGLE_OAUTH_CLIENT_ID,
          clientSecret: process.env.GOOGLE_OAUTH_CLIENT_SECRET,
        },
        tls: tlsConfig,
      }
    } else {
      smtpConfig = {
        host: account.smtp.host,
        port: account.smtp.port,
        auth: {
          user: account.smtp.username,
          pass: account.smtp.password,
        },
        tls: tlsConfig,
      }
    }
    return smtpConfig;
  } catch (e) {
    // Fix: Safe error handling - check if e.response exists before accessing nested properties
    const errorMessage = e?.response?.data?.error_description || e?.message || 'Token request failed';
    return smtpConfig = {
      error: errorMessage
    };
  }
}

export async function updateEmailEngineAccountStatus() {
  await pingSite24x7('updateEmailEngineAccountStatus', Constants.CRON_START);
  try {
    const accounts = await getAccountsInformation();
    const accountIds = accounts
      .map((acc) => acc?.account)
      .filter(Boolean);
    const mappedAccounts = await Account.find({
      emailEngineAccountId: { $in: accountIds },
    })
      .select(['emailEngineAccountId', 'provider'])
      .lean();
    const dbByEmailEngineId = new Map(
      mappedAccounts.map((acc) => [String(acc.emailEngineAccountId), acc])
    );

    // console.log(`Total accounts obtained:`, accounts.length);


    for (const account of accounts) {
      const dbAccount = dbByEmailEngineId.get(String(account?.account));
      const updateData = {
        eEngineStatus: account?.state
      };

      // Set status based on EmailEngine state
      if (account?.state === 'connected') {
        updateData.status = AccountStatus.Connected;
      } else if (['authenticationError', 'connectError', 'disconnected'].includes(account?.state)) {
        // In provider-native mode, keep account status independent from Email Engine auth state.
        if (!canBypassEmailEngineWarmupGate(dbAccount)) {
          updateData.status = AccountStatus.Disconnected;
        }
      }

      await Account.updateOne(
        { emailEngineAccountId: account?.account },
        { $set: updateData }
      );
    }
    // console.log(`All accounts updated successfully.`);
  } catch (error) {
    console.error(`Error updating accounts:`, error);
  }
  await pingSite24x7('updateEmailEngineAccountStatus', Constants.CRON_END);
}

export async function getAccountsInformation() {
  try {
    const emailEngineInstances = await EmailEngine.find();
    const accounts = [];

    for (const instance of emailEngineInstances) {
      let page = 0;
      let hasNextPage = true;
      let actualCount = 0;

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
        actualCount = actualCount + (data.accounts?.length ?? 0);
        accounts.push(...data?.accounts);

        hasNextPage = data?.page < data?.pages;

        page++;
      }

      await EmailEngine.findOneAndUpdate({ _id: instance._id }, { totalAccounts: actualCount });
    }
    return accounts;
  } catch (error) {
    console.error(`Error fetching account information:`, error.response.data);
    rollbar.error(`Error fetching account information:`, error.response.data);
    throw error;
  }
}

async function reconnectOnExistingCrendentials(id) {
  let data = {
    reconnect: true,
  };

  const accessToken = process.env.ACCESS_TOKEN;
  const url = `${process.env.EMAIL_ENGINE_URL}/v1/account/${id}/reconnect`;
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
  const resut = await axios(config);
}

export async function updateEmailAccounts(data) {
  const { accountInfo } = data;
  const account = await Account.findByIdAndUpdate(accountInfo?._id, accountInfo, {
    new: true,
  });
  if (!account) throw new HttpErrors.NotFound('Account not found');
  return account;
}

export async function getEmailAccountAutofill(id) {
  const account = await Account.findById(id)
    .select({
      email: 1,
      status: 1,
      "name.first": 1,
      "name.last": 1,
      "warmup.status": 1,
      "warmup.basicSetting.increasePerDay": 1,
      "warmup.basicSetting.slowWarmupDisabled": 1,
      "warmup.basicSetting.limitPerDay": 1,
      "warmup.basicSetting.replyRate": 1,
      "warmup.basicSetting.alertBlock": 1,
      "warmup.advanceSetting.weekdayOnly": 1,
      "warmup.advanceSetting.readEmulation": 1,
      "warmup.advanceSetting.customTrackingDomain": 1,
      "warmup.advanceSetting.openRate": 1,
      "warmup.advanceSetting.spamProtectionRate": 1,
      "warmup.advanceSetting.markImportantRate": 1,
      "customDomain.isEnable": 1,
    })
    .lean();

  if (!account) throw new HttpErrors.NotFound("Account not found");

  return {
    ...account,
    id: account._id.toString(),
  };
}

export async function getAccountAnalytics(userId, search, start, end) {
  const pipeline = [
    {
      $lookup: {
        from: "users",
        localField: "createdBy",
        foreignField: "_id",
        as: "createdBy"
      }
    },
    {
      $unwind: "$createdBy"
    }
  ];

  if (start && end) {
    const startDate = new Date(parseInt(start));
    const endDate = new Date(parseInt(end));
    startDate.setHours(0, 0, 0, 0);
    endDate.setHours(23, 59, 59, 999);

    pipeline.push({
      $match: {
        createdAt: {
          $gte: startDate,
          $lte: endDate
        }
      }
    });
  }

  if (userId || search) {
    const matchStage = {};

    if (userId) {
      matchStage["createdBy._id"] = mongoose.Types.ObjectId(userId);
    }

    if (search) {
      const regexString = search.replace(/[^a-zA-Z0-9]/g, "\\$&");
      const searchRegex = new RegExp(regexString, "i");

      matchStage.$or = [
        { email: searchRegex },
        { "createdBy.email": searchRegex }
      ];
    }

    pipeline.push({ $match: matchStage });
  }

  pipeline.push({
    $group: {
      _id: null,
      totalCount: { $sum: 1 },
      countPaused: {
        $sum: {
          $cond: { if: { $eq: ["$status", AccountStatus.Paused] }, then: 1, else: 0 }
        }
      },
      countHasErrors: {
        $sum: {
          $cond: {
            if: { $in: ["$status", [AccountStatus.Reconnect, AccountStatus.Disconnected]] },
            then: 1,
            else: 0
          }
        }
      },
      countNoCustomTrackingDomain: {
        $sum: {
          $cond: { if: { $eq: ["$customDomain.isEnable", false] }, then: 1, else: 0 }
        }
      },
      countWarmupActive: {
        $sum: {
          $cond: { if: { $eq: ["$warmup.status", WarmupStatus.Enabled] }, then: 1, else: 0 }
        }
      },
      countWarmupPaused: {
        $sum: {
          $cond: { if: { $eq: ["$warmup.status", WarmupStatus.Paused] }, then: 1, else: 0 }
        }
      },
      countWarmupHasErrors: {
        $sum: {
          $cond: { if: { $eq: ["$warmup.status", WarmupStatus.Disabled] }, then: 1, else: 0 }
        }
      }
    }
  });

  const accountsCount = await Account.aggregate(pipeline);
  if (accountsCount?.length > 0) {
    return accountsCount[0];
  }
  return {};
}

export async function getExportAccounts(query) {
  return await Account.find(query);
}

export async function getDKIMDataofAccount(data) {
  const { email } = data;
  const options = {
    method: 'POST',
    url: process.env.RAPID_API_URL,
    headers: {
      'content-type': 'application/json',
      'X-RapidAPI-Key': process.env.RAPID_API_KEY,
      'X-RapidAPI-Host': 'email-records-mx-dkim-spf-dmarc-txt-smtp.p.rapidapi.com'
    },
    data: {
      email: email,
    }
  };

  try {
    const response = await axios.request(options);
    return response?.data;
  } catch (error) {
    console.error(error);
    rollbar.error('getDKIMDataofAccount', error);
  }
}

export async function getAccountSmtpSettingsForTest({ email }) {
  let smtpConfig = null;
  const microsoftOauth = getMicrosoftOauthConfig();
  // console.log("email......", email);
  try {
    const account = await Account.findOne({ email: email });
    // console.log("account......", account.name);
    if (account.provider === Provider.Microsoft_OAuth) {
      const refresh_token = account.microsoftRefreshToken;
      // console.log("refresh token....", refresh_token);
      const tokenResult = await azureService.getTokenByRefreshToken(refresh_token, account);
      // Use new refresh token if returned, otherwise fall back to stored one
      const currentRefreshToken = tokenResult.refreshToken || refresh_token;
      // console.log("got access token....", tokenResult.accessToken);
      smtpConfig = {
        service: 'hotmail',
        auth: {
          type: 'OAuth2',
          user: account.email,
          accessToken: tokenResult.accessToken,
          refreshToken: currentRefreshToken,
          clientId: microsoftOauth.clientId,
          clientSecret: microsoftOauth.clientSecret,
        },
        tls: tlsConfig,
      }
      // console.log("smtp config found....", smtpConfig);
    } else if (account.provider === Provider.Google_OAuth) {
      const refreshToken = account.googleRefreshToken;
      const { accessToken } = await googleService.getTokenByRefreshToken(refreshToken);
      smtpConfig = {
        service: 'gmail',
        auth: {
          type: 'OAuth2',
          user: account.email,
          accessToken,
          refreshToken,
          clientId: process.env.GOOGLE_OAUTH_CLIENT_ID,
          clientSecret: process.env.GOOGLE_OAUTH_CLIENT_SECRET,
        },
        tls: tlsConfig,
      }
    } else {
      smtpConfig = {
        host: account.smtp.host,
        port: account.smtp.port,
        auth: {
          user: account.smtp.username,
          pass: account.smtp.password,
        },
        tls: tlsConfig,
      }
    }
    return smtpConfig;
  } catch (e) {
    // console.log("exception......", e)
    // console.log("exception2......", e.stack);
    // console.log("inside catch....", email)
    rollbar.error("getAccountSmtpSettingsForTest", e);
    // logger.error('error in provider details', email)
    // logger.error('error in provider details', e)
    // Fix: Return error object for consistent error handling
    return smtpConfig = {
      error: e?.response?.data?.error_description || e?.message || 'Token request failed'
    };
  }
}

export async function downloadCsv(csvData, name, user) {
  try {
    const records = Papa.parse(csvData, {
      header: true,
      skipEmptyLines: true,
      dynamicTyping: true,
      transformHeader: header => header.trim(),
      transform: (value, field) => value.trim()
    });

    await SaveCsv.create({
      name: name,
      data: records?.data,
      createdBY: user,
    });
  } catch (error) {
    rollbar.error("saveAccountsCsv", error);
    throw error;
  }
}


async function checkDailyLimitReach(res) {
  if (res?.data?.smtpResponseCode === 550 && res?.data?.smtpResponse.includes('limit exceeded')) {
    await Account.findOneAndUpdate(
      { emailEngineAccountId: res?.account },
      { status: AccountStatus.limitReached, eEngineStatus: eEngineStatus.limitReached },
      { new: true }
    );

    const queueCampaign = await QueueCampaign.findOne({ message_id: res?.data?.messageId }, { lead_id: 1 });
    if (queueCampaign) {
      await LeadsCampaign.findByIdAndUpdate(queueCampaign?.lead_id, {
        isRead: false
      });
    };
    return true;
  }
  return false;
}

async function checkReceiverSideIssues(res) {
  const queueCampaign = await QueueCampaign.findOne({ message_id: res?.data?.messageId });
  if (queueCampaign) {

    if (res?.data?.smtpResponseCode === 550 || res?.data?.smtpResponseCode === 451 || res?.data?.smtpResponseCode === 450) {
      const campaignEmail = await CampaignEmail.findOne({ message_id: res?.data?.messageId });

      const existingActivity = await CampaignActivity.findOne({
        campaign_id: queueCampaign?.campaign_id,
        sequence_id: queueCampaign?.sequence_id,
        lead_id: queueCampaign?.lead_id,
        type: CampaignActivityType?.Bounce,
        account_id: queueCampaign?.from,
        sequence_step: queueCampaign?.sequence_step,
        campaign_email_id: campaignEmail?._id,
      });

      if (!existingActivity) {
        await campaignsService.createActivity({
          campaign_id: queueCampaign?.campaign_id,
          sequence_id: queueCampaign?.sequence_id,
          lead_id: queueCampaign?.lead_id,
          type: CampaignActivityType?.Bounce,
          account_id: queueCampaign?.from,
          sequence_step: queueCampaign?.sequence_step,
          campaign_email_id: campaignEmail?._id,
          variant_id: campaignEmail?.variant_id,
        });
      }

      return true;
    }
  };
  return false;
}

export async function getWorkspaceIssueSummary(workspaceId) {
  // Only DNS errors belong in the banner — OAuth/reconnect errors are handled per-card
  const accounts = await Account.find(
    { workspaceId, deleted: false, accountError: { $regex: 'DNS check failed', $options: 'i' } },
    { email: 1, accountError: 1 }
  ).lean()

  const domainsMap = new Map()
  for (const acc of accounts) {
    const domain = acc.email?.split('@')[1]
    if (!domain) continue
    const current = domainsMap.get(domain) || { domain, accountCount: 0, dns: true, health: false, accounts: [], reasons: [] }
    current.accountCount += 1
    current.accounts.push({ id: acc._id, email: acc.email, accountError: acc.accountError })
    if (acc.accountError && !current.reasons.includes(acc.accountError)) {
      current.reasons.push(acc.accountError)
    }
    domainsMap.set(domain, current)
  }

  const domains = Array.from(domainsMap.values()).sort((a, b) => b.accountCount - a.accountCount || a.domain.localeCompare(b.domain))

  return {
    totalIssueAccounts: accounts.length,
    domains,
    accounts: accounts.map((acc) => ({
      id: acc._id,
      email: acc.email,
      domain: acc.email?.split('@')[1] || '',
      accountError: acc.accountError,
    })),
  }
}

export async function getAllAccountsLengthFromWorkspace(workspaceId) {
  const wsId = workspaceId?.workspaceId || workspaceId;
  const workspaceObjectId = typeof wsId === 'string' ? new mongoose.Types.ObjectId(wsId) : wsId;
  
  const accountsCount = await Account.countDocuments({
    workspaceId: workspaceObjectId,
    deleted: false,
  });

  const workspaceUsage = await WorkspacePlan.findOne(
    { workspace: workspaceObjectId },
    { planUsage: 1 }
  );

  const usage = workspaceUsage?.planUsage?.emailAccountsLimit;

  return { total: accountsCount, emailAccountUsage: usage };
}

async function isBusinessEmail(email) {
  const domain = email.split("@")[1]?.toLowerCase();
  return domain ? domain && !freeEmailProviders.has(domain) : true;
}; 
