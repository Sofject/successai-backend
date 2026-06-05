import axios from 'axios';
import Account from '../account/models/account.model.js';
import AccountStatus from '../account/enum/account-status.enum.js';
import Provider from '../account/enum/provider.enum.js';
import WarmupStatus from '../account/enum/warmup-status.enum.js';
import * as azureService from '../common/services/azure.service.js';
import logger from '../common/utils/logger.js';
import { isV2EnabledForAccount } from '../common/utils/constants.js';
import { markOutlookGraphSetupResult } from './inbound-mailbox-health.service.js';
import ErrorLog from '../campaigns/models/email-error-logs.model.js';
import { createLogs } from '../account/account.service.js';

function getErrorDetails(err) {
  return {
    status: Number(err?.response?.status || 0),
    message:
      err?.response?.data?.error?.message ||
      err?.response?.data?.message ||
      err?.message ||
      String(err),
  };
}

function shouldRecreateSubscription(err) {
  const status = Number(err?.response?.status || 0);
  return status === 401 || status === 404 || status === 410;
}

function isOAuthTokenError(err) {
  const status = Number(err?.response?.status || err?.statusCode || 0);
  const errCode = String(
    err?.response?.data?.error ||
    err?.details?.responseData?.error ||
    err?.response?.data?.error_description ||
    ''
  ).toLowerCase();
  return (
    err?.name === 'MicrosoftOAuthTokenError' ||
    (status === 400 && errCode.includes('invalid_grant')) ||
    errCode.includes('aadsts700082') ||
    errCode.includes('aadsts70008') ||
    errCode.includes('aadsts70011')
  );
}

async function markMicrosoftAccountOAuthBroken(account) {
  logger.warn(`[Outlook Graph] OAuth token invalid for ${account.email} — setting Reconnect`);
  await Account.findByIdAndUpdate(account._id, {
    $set: {
      status: AccountStatus.Reconnect,
      accountError: 'Microsoft OAuth token expired or revoked. Please reconnect your account.',
      'warmup.warmupDisable': true,
      'warmup.status': WarmupStatus.Paused,
    }
  });
  try {
    await ErrorLog.create({
      from: account.email,
      to: null,
      emailAccount: account._id,
      errorMessage: 'Microsoft OAuth token expired or revoked. Please reconnect your account.',
      type: 'OAuthFailure',
      emailType: 'warmup',
      errorMeta: {
        origin: 'sender',
        errorType: 'oauth_token_invalid',
        provider: 'Microsoft_OAuth',
        bounceType: 'Unknown',
      },
    });
    await createLogs({
      createdBy: account.createdBy,
      logMessage: 'Account warmup paused — Microsoft OAuth token expired or revoked. Please reconnect your account.',
      accountId: account._id,
    });
  } catch (logErr) {
    logger.warn(`[Outlook Graph] Failed to write OAuth broken logs for ${account.email}`, { error: logErr?.message });
  }
}

//  Create a Microsoft Graph subscription for an Outlook OAuth account.
export async function setupOutlookGraphSubscriptionForAccount(account) {
  try {
    if (!account || account.provider !== Provider.Microsoft_OAuth || !account.microsoftRefreshToken) {
      return { success: false, reason: 'not_microsoft_oauth_or_no_refresh_token' };
    }
    // Check if V2 is enabled for this account's OWNER (the user who created the account)
    const v2Enabled = await isV2EnabledForAccount(account);
    if (!v2Enabled) {
      logger.log(`[Outlook Graph] V2 not enabled for account owner of ${account.email}, skipping subscription`);
      return { success: false, reason: 'v2_not_enabled_for_user' };
    }
    const webhookBase = process.env.V2_BACKEND_URL;
    if (!webhookBase) {
      logger.warn('[Outlook Graph] V2_BACKEND_URL not configured, skipping subscription');
      return { success: false, reason: 'missing_backend_url' };
    }
    const notificationUrl = `${webhookBase.replace(/\/$/, '')}/api/campaigns/outlook-graph-webhook`;
    if (!notificationUrl.startsWith('https://')) {
      logger.warn('[Outlook Graph] Notification URL must be HTTPS. Skipping subscription setup.');
      return { success: false, reason: 'notification_url_not_https' };
    }
    const { accessToken } = await azureService.getTokenByRefreshToken(account.microsoftRefreshToken, account);
    const expirationDateTime = new Date(Date.now() + (3 * 24 * 60 * 60 * 1000)).toISOString(); // 3 days

    // Watch ALL messages (inbox, sent, etc.) to catch both replies AND bounce notifications
    // If bounce detection is disabled, only watch inbox
    const bounceDetectionEnabled = process.env.ENABLE_BOUNCE_DETECTION !== 'false'; // Default: true
    const resource = bounceDetectionEnabled
      ? '/me/messages' // All messages (includes inbox, sent, bounces)
      : '/me/mailFolders/inbox/messages'; // Only inbox (replies)

    const payload = {
      changeType: 'created',
      notificationUrl,
      resource: resource,
      expirationDateTime,
      clientState: String(account._id)
    };
    const resp = await axios.post(
      'https://graph.microsoft.com/v1.0/subscriptions',
      payload,
      { headers: { Authorization: `Bearer ${accessToken}`, 'Content-Type': 'application/json' } }
    );
    const subscription = resp.data;
    await Account.findByIdAndUpdate(account._id, {
      msGraphSubscriptionId: subscription.id,
      msGraphSubscriptionExpiresAt: new Date(subscription.expirationDateTime)
    });
    logger.log(`[Outlook Graph] Subscription created for ${account.email} (id=${subscription.id})`);
    await markOutlookGraphSetupResult(account, {
      success: true,
      email: account.email,
      subscriptionId: subscription.id,
      expiresAt: subscription.expirationDateTime,
    });
    return subscription;
  } catch (err) {
    const errData     = err?.response?.data || {};
    const suberror    = errData.suberror || null;
    const errorCode   = Number(err?.response?.status || 0);
    const errorMsg    = errData.error_description || errData.error?.message || err?.message || String(err);

    logger.error('[Outlook Graph] Failed to create subscription', errData || err?.message || err);

    if (isOAuthTokenError(err)) {
      await markMicrosoftAccountOAuthBroken(account);
    }

    await markOutlookGraphSetupResult(account, {
      success: false,
      email:   account?.email,
      reason:  isOAuthTokenError(err) ? 'ms_graph_oauth_failed' : 'ms_graph_subscription_failed',
      suberror,
      error:   errorMsg,
    });

    return {
      success:   false,
      reason:    isOAuthTokenError(err) ? 'ms_graph_oauth_failed' : 'ms_graph_subscription_failed',
      suberror,
      errorCode,
      error:     errorMsg,
    };
  }
}

//  Iterate all Microsoft OAuth accounts and ensure subscriptions exist.
export async function setupOutlookGraphWatchForAllAccounts() {
  const accounts = await Account.find({
    provider: Provider.Microsoft_OAuth,
    status: 'connected',
    microsoftRefreshToken: { $exists: true, $ne: null },
  });
  for (const acc of accounts) {
    try {
      // Create subscription if missing or expiring within 12 hours
      const expiresAt = acc.msGraphSubscriptionExpiresAt ? new Date(acc.msGraphSubscriptionExpiresAt).getTime() : 0;
      const twelveHoursFromNow = Date.now() + (12 * 60 * 60 * 1000);
      const isExpiringSoon = !acc.msGraphSubscriptionId || !expiresAt || expiresAt < twelveHoursFromNow;

      const isBroken = acc.inboundReplyHealth?.status === 'broken';
      const isConsentRequired = acc.inboundReplyHealth?.outlookGraph?.lastFailureReason === 'consent_required';

      if (isExpiringSoon || (isBroken && !isConsentRequired)) {
        await setupOutlookGraphSubscriptionForAccount(acc);
      }
    } catch (e) {
      logger.error(`[Outlook Graph] Setup failed for ${acc.email}`, e?.response?.data || e?.message || e);
    }
  }
}
  
//  Renew expiring Microsoft Graph subscriptions (PATCH new expiration)
export async function renewExpiringOutlookGraphSubscriptions() {
  const twelveHoursFromNow = Date.now() + (12 * 60 * 60 * 1000);
  const accounts = await Account.find({
    provider: Provider.Microsoft_OAuth,
    status: 'connected',
    microsoftRefreshToken: { $exists: true, $ne: null },
    msGraphSubscriptionId: { $exists: true, $ne: null },
    msGraphSubscriptionExpiresAt: { $exists: true, $ne: null }
  });
  for (const acc of accounts) {
    try {
      const expiresAt = new Date(acc.msGraphSubscriptionExpiresAt).getTime();
      if (isNaN(expiresAt) || expiresAt >= twelveHoursFromNow) continue;
      const { accessToken } = await azureService.getTokenByRefreshToken(acc.microsoftRefreshToken, acc);
      const newExpiration = new Date(Date.now() + (3 * 24 * 60 * 60 * 1000)).toISOString();
      await axios.patch(
        `https://graph.microsoft.com/v1.0/subscriptions/${acc.msGraphSubscriptionId}`,
        { expirationDateTime: newExpiration },
        { headers: { Authorization: `Bearer ${accessToken}`, 'Content-Type': 'application/json' } }
      );
      await Account.findByIdAndUpdate(acc._id, { msGraphSubscriptionExpiresAt: new Date(newExpiration) });
      logger.log(`[Outlook Graph] Renewed subscription for ${acc.email}`);
      await markOutlookGraphSetupResult(acc, {
        success: true,
        email: acc.email,
        subscriptionId: acc.msGraphSubscriptionId,
        expiresAt: newExpiration,
      });
    } catch (e) {
      const errorDetails = getErrorDetails(e);
      logger.error(`[Outlook Graph] Renewal failed for ${acc.email}`, e?.response?.data || e?.message || e);

      if (isOAuthTokenError(e)) {
        await markMicrosoftAccountOAuthBroken(acc);
        await markOutlookGraphSetupResult(acc, {
          success: false,
          email: acc.email,
          reason: 'ms_graph_oauth_failed',
          error: errorDetails.message,
        });
        continue;
      }

      if (shouldRecreateSubscription(e)) {
        logger.warn(`[Outlook Graph] Renewal failed with recoverable status for ${acc.email}, recreating subscription`, {
          status: errorDetails.status,
          message: errorDetails.message,
        });

        await Account.findByIdAndUpdate(acc._id, {
          $unset: {
            msGraphSubscriptionId: "",
            msGraphSubscriptionExpiresAt: "",
          },
        });

        const accountPayload = typeof acc?.toObject === 'function' ? acc.toObject() : acc;
        await setupOutlookGraphSubscriptionForAccount({
          ...accountPayload,
          msGraphSubscriptionId: null,
          msGraphSubscriptionExpiresAt: null,
        });
        continue;
      }

      await markOutlookGraphSetupResult(acc, {
        success: false,
        email: acc.email,
        reason: 'ms_graph_subscription_failed',
        error: errorDetails.message,
      });
    }
  }

  const sixHoursAgo = new Date(Date.now() - 6 * 60 * 60 * 1000);
  const brokenAccounts = await Account.find({
    provider: Provider.Microsoft_OAuth,
    status: 'connected',
    microsoftRefreshToken: { $exists: true, $ne: null },
    'inboundReplyHealth.status': 'broken',
    'inboundReplyHealth.outlookGraph.lastFailureReason': { $ne: 'consent_required' },
    $or: [
      { 'inboundReplyHealth.outlookGraph.lastFailureAt': { $exists: false } },
      { 'inboundReplyHealth.outlookGraph.lastFailureAt': { $lt: sixHoursAgo } },
    ],
  });
  for (const acc of brokenAccounts) {
    try {
      logger.log(`[Outlook Graph] Healing broken subscription for ${acc.email}`);
      await Account.findByIdAndUpdate(acc._id, {
        $unset: { msGraphSubscriptionId: '', msGraphSubscriptionExpiresAt: '' },
      });
      const accountPayload = typeof acc?.toObject === 'function' ? acc.toObject() : acc;
      await setupOutlookGraphSubscriptionForAccount({
        ...accountPayload,
        msGraphSubscriptionId: null,
        msGraphSubscriptionExpiresAt: null,
      });
    } catch (e) {
      logger.error(`[Outlook Graph] Healing failed for ${acc.email}`, e?.response?.data || e?.message || e);
    }
  }
}



