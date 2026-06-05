import { google } from "googleapis";
import Account from "../account/models/account.model.js";
import AccountStatus from "../account/enum/account-status.enum.js";
import Provider from "../account/enum/provider.enum.js";
import WarmupStatus from "../account/enum/warmup-status.enum.js";
import * as googleService from "../common/services/google.service.js";
import rollbar from "../common/utils/rollbar.js";
import logger from "../common/utils/logger.js";
import { isV2EnabledForAccount } from "../common/utils/constants.js";
import { markGmailWatchSetupResult } from "./inbound-mailbox-health.service.js";
import ErrorLog from "../campaigns/models/email-error-logs.model.js";
import { createLogs } from "../account/account.service.js";

function buildTopicNameFromProject(projectId) {
  if (!projectId) return null;
  return `projects/${projectId}/topics/gmail-notifications`;
}

function getConfiguredTopicName() {
  return (
    process.env.V2_PUBSUB_TOPIC_NAME ||
    process.env.GOOGLE_PUBSUB_TOPIC_NAME ||
    buildTopicNameFromProject(process.env.GOOGLE_CLOUD_PROJECT_ID) ||
    "projects/instantx/topics/gmail-notifications"
  );
}

//  Set up Gmail watch for a Google OAuth account
export async function setupGmailWatchForAccount(account) {
  try {
    if (account.provider !== Provider.Google_OAuth) {
      return { success: false, reason: 'not_google_oauth' };
    }

    if (!account.googleRefreshToken) {
      return { success: false, reason: 'no_refresh_token' };
    }

    // Check if V2 is enabled for this account's OWNER (the user who created the account)
    const v2Enabled = await isV2EnabledForAccount(account);
    if (!v2Enabled) {
      console.log(`[Gmail Watch] V2 not enabled for account owner of ${account.email}, skipping watch setup`);
      return { success: false, reason: 'v2_not_enabled_for_user' };
    }

    // Get access token
    const { accessToken, oauthConfig } = await googleService.getTokenByRefreshToken(
      account.googleRefreshToken
    );

    // Create Gmail API client
    const oauth2Client = new google.auth.OAuth2(
      oauthConfig?.clientId,
      oauthConfig?.clientSecret,
      oauthConfig?.redirectUri || 'http://localhost:8080'
    );

    oauth2Client.setCredentials({
      access_token: accessToken,
      refresh_token: account.googleRefreshToken,
    });

    const gmail = google.gmail({ version: 'v1', auth: oauth2Client });

    // Standardize Gmail watches onto one configured topic instead of splitting
    // by OAuth lineage or previous mailbox state.
    const topicName = getConfiguredTopicName();
    const webhookUrl = process.env.V2_PUBSUB_WEBHOOK_URL || `${process.env.V2_BASE_URL || 'https://your-domain.com'}/api/campaigns/pubsub-email-reply-webhook`;

    // Set up Gmail watch
    // Watch INBOX (replies) and ALL MAIL (includes bounces in Sent/other folders)
    // If bounce detection is disabled, only watch INBOX
    const bounceDetectionEnabled = process.env.ENABLE_BOUNCE_DETECTION !== 'false'; // Default: true
    const labelIds = bounceDetectionEnabled
      ? undefined // Watch ALL labels (includes INBOX, SENT, etc.) to catch bounces
      : ['INBOX']; // Only INBOX for replies

    const watchResponse = await gmail.users.watch({
      userId: 'me',
      requestBody: {
        topicName,
        labelIds: labelIds, // undefined = all labels, or ['INBOX'] for replies only
      },
    });

    const expirationMs = Number(watchResponse?.data?.expiration);
    if (!Number.isFinite(expirationMs)) {
      throw new Error(`Invalid Gmail watch expiration: ${watchResponse?.data?.expiration}`);
    }

    // Store the expiration date (Gmail watch expires after 7 days, needs renewal)
    await Account.findByIdAndUpdate(account._id, {
      $set: {
        gmailWatchCreatedAt: new Date(),
        gmailWatchExpiration: new Date(expirationMs),
        gmailHistoryId: watchResponse?.data?.historyId || null,
        gmailWatchStatus: 'active',
        pubsubTopicName: topicName,
        pubsubSubscriptionName: process.env.V2_PUBSUB_SUBSCRIPTION_NAME || null,
      }
    });

    const result = {
      success: true,
      email: account.email,
      expiration: watchResponse.data.expiration,
      historyId: watchResponse.data.historyId,
      topicName,
    };
    await markGmailWatchSetupResult(account, result);
    return result;

  } catch (error) {
    const errCode = error?.code || error?.response?.status || error?.status || null;
    const errMsg  = error?.message || error?.response?.data?.error?.message || JSON.stringify(error) || 'unknown';
    logger.error(`[Gmail Watch] Failed for ${account.email} — code: ${errCode} | ${errMsg}`);
    rollbar.error('Gmail watch setup failed', {
      accountId: account._id,
      email: account.email,
      code: errCode,
      error: errMsg,
      stack: error?.stack,
    });

    const isOAuthFailure = errCode === 401 || errCode === 400 ||
      String(errMsg).toLowerCase().includes('invalid_grant') ||
      String(errMsg).toLowerCase().includes('unauthorized');

    if (isOAuthFailure) {
      logger.warn(`[Gmail Watch] OAuth token invalid for ${account.email} — setting Reconnect`);
      await Account.findByIdAndUpdate(account._id, {
        $set: {
          status: AccountStatus.Reconnect,
          accountError: 'Google OAuth token expired or revoked. Please reconnect your account.',
          'warmup.warmupDisable': true,
          'warmup.status': WarmupStatus.Paused,
          gmailWatchStatus: 'broken',
        }
      });
      try {
        await ErrorLog.create({
          from: account.email,
          to: null,
          emailAccount: account._id,
          errorMessage: 'Google OAuth token expired or revoked. Please reconnect your account.',
          type: 'OAuthFailure',
          emailType: 'warmup',
          errorMeta: {
            origin: 'sender',
            errorType: 'oauth_token_invalid',
            provider: 'Google_OAuth',
            bounceType: 'Unknown',
          },
        });
        await createLogs({
          createdBy: account.createdBy,
          logMessage: 'Account warmup paused — Google OAuth token expired or revoked. Please reconnect your account.',
          accountId: account._id,
        });
      } catch (logErr) {
        logger.warn(`[Gmail Watch] Failed to write OAuth broken logs for ${account.email}`, { error: logErr?.message });
      }
    } else {
      await Account.findByIdAndUpdate(account._id, {
        $set: {
          gmailWatchStatus: 'broken',
          pubsubTopicName: account?.pubsubTopicName || null,
          pubsubSubscriptionName: process.env.V2_PUBSUB_SUBSCRIPTION_NAME || null,
        }
      });
    }

    const result = {
      success: false,
      email: account.email,
      degraded: true,
      reason: isOAuthFailure
        ? 'gmail_watch_oauth_failed'
        : errCode === 403
          ? 'gmail_watch_permission_denied'
          : errCode === 404
            ? 'gmail_watch_topic_not_found'
            : 'gmail_watch_failed',
      error: errMsg,
    };
    await markGmailWatchSetupResult(account, result);
    return result;
  }
}

/**
 * Set up Gmail watch for all Google OAuth accounts
 */
export async function setupGmailWatchForAllAccounts() {
  try {
    const accounts = await Account.find({
      provider: Provider.Google_OAuth,
      status: 'connected',
      googleRefreshToken: { $exists: true, $ne: null },
    });

    const results = [];
    for (const account of accounts) {
      const result = await setupGmailWatchForAccount(account);
      results.push(result);
      
      await new Promise(resolve => setTimeout(resolve, 1000));
    }

    const successful = results.filter(r => r.success).length;
    const failed = results.filter(r => !r.success).length;

    return {
      total: accounts.length,
      successful,
      failed,
      results,
    };

  } catch (error) {
    rollbar.error('Error setting up Gmail watch for all accounts', {
      error: error.message,
      stack: error.stack,
    });
    throw error;
  }
}

//  Renew Gmail watch for accounts that are about to expire
export async function renewExpiringGmailWatches() {
  try {
    const sevenDaysFromNow = new Date();
    sevenDaysFromNow.setDate(sevenDaysFromNow.getDate() + 7);

    const accounts = await Account.find({
      provider: Provider.Google_OAuth,
      status: 'connected',
      googleRefreshToken: { $exists: true, $ne: null },
      $or: [
        { gmailWatchExpiration: { $exists: false } },
        { gmailWatchExpiration: { $lt: sevenDaysFromNow } },
        { gmailWatchStatus: 'broken' },
      ],
    });

    const results = [];
    for (const account of accounts) {
      const result = await setupGmailWatchForAccount(account);
      results.push(result);
      
      await new Promise(resolve => setTimeout(resolve, 1000));
    }

    return {
      total: accounts.length,
      results,
    };

  } catch (error) {
      rollbar.error('Error renewing expiring Gmail watches', {
      error: error.message,
      stack: error.stack,
    });
    throw error;
  }
}


