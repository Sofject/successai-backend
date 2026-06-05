import crypto from 'crypto';
import _ from 'lodash';
import * as accountService from "../account/account.service.js";
import nodemailer from 'nodemailer';
import * as azureService from '../common/services/azure.service.js';
import * as googleService from '../common/services/google.service.js';
import * as openaiService from '../common/services/openai.service.js';
import * as smtpService from '../common/services/smtp.service.js';
import * as utils from '../common/utils/utils.js';
import * as emailEngineApi from "./warmupEmailEngineApis.js"
import { getAccountImapSettings, accountStatFindOneAndUpdate } from '../account/account.service.js';
import { getMailboxList, getEmailsCount } from "../common/services/imap.service.js";
import {
  addWarmupFlags,
  countWarmupMessages,
  ensureWarmupMailbox,
  getWarmupDkimSelectors,
  moveWarmupMessage,
  resolveMailboxPath,
  searchWarmupMessage,
  supportsDirectWarmupMailbox,
} from "./warmup-mailbox-adapter.service.js";
import Domain from './models/domain-dkim.modal.js';
import Account from '../account/models/account.model.js';
import WarmupStatus from '../account/enum/warmup-status.enum.js';
import Provider from '../account/enum/provider.enum.js';
import Setting from '../account/enum/warmup-setting-type.js';
import emailSubjects from './data/email-subjects.json' with { type: 'json' };
import emailGreeting from './data/email-greeting.json' with { type: 'json' };
import AccountStatus from '../account/enum/account-status.enum.js';
import WarmupEmail from './models/warmup-email.model.js';
import warmupEmailTamplates from './models/Warmup-email-tamplates.model.js';
import moment from 'moment';
import logger from '../common/utils/logger.js';
import Handlebars from 'handlebars';
import { ImapFlow } from 'imapflow';
import { Readable } from 'stream';
import AccountWarmupStats from '../account/models/account_warmup_stats.js';
import WarmupBlocklist from './models/warmup-blocklist.model.js';
import mongoose from 'mongoose';
import Joi from 'joi';
import blocklistImportType from './enum/blocklist-import-type.enum.js';
import fetch from 'node-fetch';
import { getDomainFromEmail, removeStringBetweenPlusAndAt } from '../common/utils/utils.js';
import HttpErrors from 'http-errors';
import momentTZ from "moment-timezone"
// import User from "../user/models/user.model.js";
import { warmupSettings } from '../account/warmup.settings.js';
import { sendSmtpDirect } from '../mailer/provider-router/providers/smtp.handler.js';
import { addOrUpdateEmailAnalytics } from '../monitor/monitor.service.js';
import QueuedWarmup from './models/queued-warmup-email.model.js';
// import { generateIntercomEvent } from '../common/utils/intercom.js';
// import Constants from '../common/utils/constants.js';
import { PromisePool } from '@supercharge/promise-pool'
import { subjectList } from './subjectList.js';
import axios from 'axios';
import EmailEngine from '../account/models/email_engine_instances.js';
import QueueCampaign from '../campaigns/models/queue-campagin.model.js';
import LeadsCampaign from '../leads/models/leads-campaign.model.js';
import GlobalBlocklist from './models/global-blocklist.model.js';
import { pingSite24x7 } from '../common/utils/cronMonitorSite24x7.js';
import Constants from '../common/utils/constants.js';
import rollbar from '../common/utils/rollbar.js';
import eEngineStatus from '../account/enum/eEngine-Status.js';
import ActivityLog from '../campaigns/models/activity-logs.model.js';
import ErrorLog from '../campaigns/models/email-error-logs.model.js';
import WorkspacePlan from '../billing/models/workspace-plan.model.js';
import { normalizeDomain } from '../common/services/blocklist.service.js';
import { recordWarmupLifecycle, recordWarmupSendRoute } from './warmup-ops-metrics.service.js';
import { getAccountArchitectureHealthSnapshot } from '../account/account-architecture-health.service.js';

const SMTP_PROVIDERS = [Provider.Custom_Imap_Smtp, Provider.Google_Imap_Smtp];
const LAMBDA_URLS = [
  process.env.V2_LAMBDA_URL_US_EAST_1,
  process.env.V2_LAMBDA_URL_US_WEST_2,
  process.env.V2_LAMBDA_URL_EU_WEST_1,
  process.env.V2_LAMBDA_URL_AP_SOUTHEAST_1,
  process.env.V2_LAMBDA_EMAIL_SENDER_URL,
].filter(Boolean);
const LAMBDA_API_KEY = process.env.V2_LAMBDA_API_KEY;
const WARMUP_SMTP_LAMBDA_FIRST_ENABLED =
  (process.env.WARMUP_SMTP_LAMBDA_FIRST_ENABLED || 'false').toLowerCase() === 'true';
const WARMUP_SMTP_LAMBDA_FALLBACK_ENABLED =
  (process.env.WARMUP_SMTP_LAMBDA_FALLBACK_ENABLED || 'true').toLowerCase() === 'true';
const WARMUP_SMTP_LAMBDA_FALLBACK_TRANSIENT_ONLY =
  (process.env.WARMUP_SMTP_LAMBDA_FALLBACK_TRANSIENT_ONLY || 'true').toLowerCase() === 'true';
const WARMUP_SMTP_LAMBDA_TIMEOUT_MS = Math.max(
  1000,
  Number.parseInt(process.env.WARMUP_SMTP_LAMBDA_TIMEOUT_MS || '30000', 10) || 30000
);
const WARMUP_WINDOW_START_HHMM = process.env.WARMUP_WINDOW_START_HHMM || "05:00";
const WARMUP_WINDOW_END_HHMM = process.env.WARMUP_WINDOW_END_HHMM || "19:30";
const WARMUP_ALLOW_CROSS_PROVIDER =
  (process.env.WARMUP_ALLOW_CROSS_PROVIDER || 'true').toLowerCase() === 'true';
const WARMUP_ACCOUNT_PROCESS_CONCURRENCY = Math.max(
  1,
  Number.parseInt(process.env.WARMUP_ACCOUNT_PROCESS_CONCURRENCY || '25', 10) || 25
);
const WARMUP_MAX_SENDS_PER_ACCOUNT_PER_RUN = Math.max(
  1,
  Number.parseInt(process.env.WARMUP_MAX_SENDS_PER_ACCOUNT_PER_RUN || '1', 10) || 1
);
const WARMUP_MAX_REPLIES_PER_ACCOUNT_PER_RUN = Math.max(
  1,
  Number.parseInt(process.env.WARMUP_MAX_REPLIES_PER_ACCOUNT_PER_RUN || '1', 10) || 1
);
const WARMUP_MIN_SEND_GAP_MS = Math.max(
  5000,
  Number.parseInt(process.env.WARMUP_MIN_SEND_GAP_MS || '60000', 10) || 60000
);

function isWarmupNativeOauthProvider(provider) {
  return provider === Provider.Google_OAuth || provider === Provider.Microsoft_OAuth;
}

function getWarmupProviderLabel(provider) {
  if (provider === Provider.Google_OAuth) return "google_oauth";
  if (provider === Provider.Microsoft_OAuth) return "microsoft_oauth";
  if (SMTP_PROVIDERS.includes(provider)) return "smtp";
  return "unknown";
}
let warmupLambdaUrlIndex = 0;

function getWarmupDebugAccountEmail() {
  const value = String(process.env.WARMUP_DEBUG_ACCOUNT_EMAIL || "").trim().toLowerCase();
  return value || null;
}

function shouldLogWarmupDebug(accountOrEmail) {
  const target = getWarmupDebugAccountEmail();
  if (!target) return false;
  const email =
    typeof accountOrEmail === "string"
      ? accountOrEmail
      : accountOrEmail?.email;
  return String(email || "").trim().toLowerCase() === target;
}

function logWarmupDebug(accountOrEmail, message, extra = {}) {
  if (!shouldLogWarmupDebug(accountOrEmail)) return;
  logger.info(`[WarmupDebug] ${message}`, {
    accountEmail:
      typeof accountOrEmail === "string" ? accountOrEmail : accountOrEmail?.email,
    ...extra,
  });
}

function parseWarmupWindowTime(value, fallbackHour, fallbackMinute) {
  const raw = String(value || "").trim();
  const match = /^([01]?\d|2[0-3]):([0-5]\d)$/.exec(raw);
  if (!match) {
    return { hour: fallbackHour, minute: fallbackMinute };
  }
  return {
    hour: Number.parseInt(match[1], 10),
    minute: Number.parseInt(match[2], 10),
  };
}

function getNextWarmupLambdaUrl() {
  if (!LAMBDA_URLS.length) {
    const err = new Error('No Lambda URLs configured for warmup SMTP send');
    err.name = 'LambdaConnectionError';
    err.statusCode = 503;
    throw err;
  }
  const selected = LAMBDA_URLS[warmupLambdaUrlIndex];
  warmupLambdaUrlIndex = (warmupLambdaUrlIndex + 1) % LAMBDA_URLS.length;
  return selected;
}

function isTransientWarmupLambdaError(error = {}) {
  const statusCode = Number(error?.statusCode || error?.response?.status || 0);
  if (error?.name === 'LambdaTimeoutError' || error?.name === 'LambdaConnectionError') {
    return true;
  }
  if (error?.name === 'LambdaAuthError' && statusCode === 403) {
    return true;
  }
  if (statusCode >= 500 && statusCode < 600) {
    return true;
  }
  return false;
}

function classifyWarmupLambdaFallbackReason(error = {}) {
  const statusCode = Number(error?.statusCode || error?.response?.status || 0);
  const message = String(error?.message || '').toLowerCase();
  if (statusCode === 403 || message.includes('forbidden')) return 'lambda_auth_403';
  if (statusCode >= 500 && statusCode < 600) return 'provider_5xx';
  if (error?.name === 'LambdaTimeoutError' || message.includes('timeout')) return 'lambda_timeout';
  if (error?.name === 'LambdaConnectionError') return 'lambda_connection';
  if (
    message.includes('network') ||
    message.includes('socket') ||
    message.includes('econn') ||
    message.includes('enotfound')
  ) {
    return 'lambda_connection';
  }
  return 'unknown';
}

function shouldUseWarmupSmtpLambda(sender = {}) {
  return WARMUP_SMTP_LAMBDA_FIRST_ENABLED && SMTP_PROVIDERS.includes(sender?.provider);
}

function shouldFallbackToEmailEngineOnWarmupLambdaError(error = {}) {
  if (!WARMUP_SMTP_LAMBDA_FALLBACK_ENABLED) return false;
  if (!WARMUP_SMTP_LAMBDA_FALLBACK_TRANSIENT_ONLY) return true;
  return isTransientWarmupLambdaError(error);
}

async function sendWarmupSmtpViaLambda(sender, data) {
  const lambdaUrl = getNextWarmupLambdaUrl();
  const fullName = `${sender?.name?.first || ''} ${sender?.name?.last || ''}`.trim();
  const payload = {
    accountConfig: {
      type: sender.provider,
      email: sender.email,
      smtp: {
        host: sender?.smtp?.host,
        port: sender?.smtp?.port,
        secure: Number(sender?.smtp?.port) === 465,
        username: sender?.smtp?.username,
        password: sender?.smtp?.password,
      },
    },
    from: `${fullName} <${sender.email}>`,
    to: data?.to,
    subject: data?.subject,
    html: data?.html,
    text: data?.text,
    attachments: [],
    headers:
      data?.inReplyTo || data?.references
        ? {
            ...(data?.inReplyTo ? { "In-Reply-To": data.inReplyTo } : {}),
            ...(data?.references ? { References: data.references } : {}),
          }
        : {},
    replyTo: null,
    cc: data?.cc,
    bcc: data?.bcc,
    messageId: data?.messageId || null,
    inReplyTo: data?.inReplyTo || null,
    references: data?.references || null,
  };

  try {
    const response = await axios.request({
      method: 'post',
      url: lambdaUrl,
      headers: {
        'Content-Type': 'application/json',
        ...(LAMBDA_API_KEY && { 'X-API-Key': LAMBDA_API_KEY }),
      },
      data: payload,
      timeout: WARMUP_SMTP_LAMBDA_TIMEOUT_MS,
    });

    if (response?.data?.messageId) {
      return { messageId: response.data.messageId };
    }
    if (response?.data?.error) {
      const generic = new Error(response.data.error);
      generic.name = 'LambdaError';
      generic.statusCode = response.status;
      throw generic;
    }
    return response?.data || {};
  } catch (error) {
    if (error.code === 'ECONNABORTED' || error.code === 'ETIMEDOUT') {
      const timeoutError = new Error('Lambda request timeout');
      timeoutError.name = 'LambdaTimeoutError';
      timeoutError.statusCode = 504;
      throw timeoutError;
    }
    if (error.code === 'ECONNREFUSED' || error.code === 'ENOTFOUND') {
      const connError = new Error('Lambda connection failed');
      connError.name = 'LambdaConnectionError';
      connError.statusCode = 503;
      throw connError;
    }
    if (error?.response?.status === 403) {
      const authError = new Error(
        error?.response?.data?.error ||
          error?.response?.data?.Message ||
          'Lambda authorization failed (403 Forbidden)'
      );
      authError.name = 'LambdaAuthError';
      authError.statusCode = 403;
      throw authError;
    }
    const genericError = new Error(
      error?.response?.data?.error || error?.message || 'Lambda email sending failed'
    );
    genericError.name = 'LambdaError';
    genericError.statusCode = error?.response?.status || 500;
    throw genericError;
  }
}

function shouldPersistWarmupDirectly(route = "") {
  return ["native_oauth", "lambda", "smtp_direct", "smtp_direct_fallback"].includes(route);
}

async function sendWarmupViaSMTPDirect(sender, data) {
  const firstName = sender.name?.first || '';
  const lastName = sender.name?.last || '';
  const displayName = `${firstName} ${lastName}`.trim();
  const from = displayName ? `${displayName} <${sender.email}>` : sender.email;
  return sendSmtpDirect(sender, {
    from,
    to: data.to,
    subject: data.subject,
    html: data.html,
    text: data.text,
    inReplyTo: data.inReplyTo,
    references: data.references,
    messageId: data.messageId,
  });
}

function buildWarmupGeneratedMessageId(email = "success.ai") {
  const domain = String(email || "success.ai").split("@")[1] || "success.ai";
  return `<warmup-${Date.now()}-${crypto.randomBytes(6).toString("hex")}@${domain}>`;
}



let email_data = [
    {"id": 1, "subject": "Assistance Needed", "body": "I need your assistance with this task.\n\nYour expertise will be greatly appreciated.\n\nWith thanks."},
    {"id": 2, "subject": "Lunch Arrangement", "body": "Thank you for arranging lunch on Friday, July 9 at 12:30 pm.\n\nI am looking forward to our meeting.\n\nLet me know if there are any specific topics you would like to discuss.\n\nWith thanks."},
    {"id": 3, "subject": "Seeking Input", "body": "I would greatly appreciate your input on the matter.\n\nLooking forward to hearing from you.\n\nWith thanks"},
    {"id": 4, "subject": "Urgent Discussion Needed", "body": "I need to discuss a few urgent matters.\n\nPlease give me a call at your earliest convenience.\n\nWith thanks."},
    {"id": 5, "subject": "Raising Capital Assistance", "body": "I am reaching out regarding your interest in raising capital for your business.\n\nOur team of experts is ready to assist you every step of the way.\n\nPlease let us know how we can help.\n\nWith thanks."},
    {"id": 6, "subject": "Performance Review Discussion", "body": "I am available on Thursday at 2:00 PM for the Performance Review Discussion.\n\nPlease confirm your availability.\n\nWith thanks."},
    {"id": 7, "subject": "Feedback on Leads", "body": "I hope all is well.\n\nHow are you finding leads? Your feedback is valuable.\n\nWith thanks."},
    {"id": 8, "subject": "Acknowledgement", "body": "Received your email.\n\nAppreciate the update.\n\nWill review and get back to you shortly.\n\nBest regards."},
    {"id": 9, "subject": "Suggested Strategy", "body": "I suggest beginning by researching competitors and target audience.\n\nDeveloping a strong brand identity and unique selling proposition is key.\n\nConsistent messaging across all platforms is essential.\n\nUtilize analytics to measure success and adjust strategies accordingly.\n\nWith thanks."},
    {"id": 10, "subject": "Feedback Needed", "body": "I am reaching out to gather your feedback on the Aurora Int Taste Challenge.\n\nYour thoughts are valuable to us.\n\nWith thanks."},
    {"id": 11, "subject": "Capital Raising Assistance", "body": "I hope you are well! I am reaching out for your assistance in raising capital for our project.\n\nYour expertise in this area would be greatly appreciated.\n\nWith thanks."},
    {"id": 12, "subject": "Invoice Verification Status", "body": "Thank you for your recent inquiry regarding the status of your invoice verification and payment.\n\nWe have confirmed that your invoice has been successfully verified and payment has been processed.\n\nPlease let us know if you require any further information.\n\nWith thanks."},
    {"id": 13, "subject": "Team Building Event", "body": "Thank you for scheduling the team building event.\n\nI appreciate the details provided.\n\nLooking forward to participating on the date specified.\n\nWith thanks."},
    {"id": 14, "subject": "Request for Information", "body": "I would appreciate additional information on the services offered.\n\nThank you.\n\nWith thanks."},
    {"id": 15, "subject": "Follow-up on Inquiry", "body": "I am following up on your inquiry about our products and services.\n\nPlease feel free to reach out with any further questions or requests for information.\n\nWith thanks"},
    {"id": 16, "subject": "Issue Acknowledgement", "body": "I appreciate you informing me about the issue.\n\nI will look into it and get back to you soon.\n\nWith thanks."},
    {"id": 17, "subject": "Project Timeline Query", "body": "I have a quick question regarding the recent update on Faith's project timeline.\n\nCould you clarify if the deadline has been extended? With thanks."}
]


async function isEmailBlocked(email) {
  const blocked = await GlobalBlocklist.findOne({ 
    email,
    // Keep `email` as backward-compat while historical rows are migrated.
    listType: { $in: ['warmup_bounce', 'email'] }
  }).select('_id').lean();
  return !!blocked;
}

function isWarmupOperationalAccount(account, { includeReadEmulation = false } = {}) {
  if (!account) return false;

  const health = getAccountArchitectureHealthSnapshot(account);
  if (!health.isOperationalForWarmup) return false;

  if (includeReadEmulation) {
    return account.sendRoute !== 'router' && account.sendRoute !== 'v2';
  }

  return true;
}

async function findWarmupMailboxActionAccount(accountId) {
  if (!accountId) return null;
  const account = await Account.findOne({
    _id: accountId,
    status: AccountStatus.Connected,
    'warmup.status': WarmupStatus.Enabled,
    'warmup.warmupDisable': { $ne: true },
    'warmup.warmupInvalid': { $ne: true },
  });
  return isWarmupOperationalAccount(account) ? account : null;
}

function buildWarmupAccountFilter({
  providerMode = "all",
  includeReadEmulation = false,
  excludeWarmupInvalid = false,
  sendRouteMode = "all",
} = {}) {
  const filter = {
    status: AccountStatus.Connected,
    'warmup.status': WarmupStatus.Enabled,
    'warmup.warmupDisable': { $ne: true },
  };

  if (excludeWarmupInvalid) {
    filter['warmup.warmupInvalid'] = { $ne: true };
  }

  if (includeReadEmulation) {
    filter['warmup.advanceSetting.readEmulation'] = true;
  }

  if (providerMode === "smtp_only") {
    filter.provider = { $in: SMTP_PROVIDERS };
  } else if (providerMode === "non_smtp_only") {
    filter.provider = { $nin: SMTP_PROVIDERS };
  }

  if (sendRouteMode === "legacy_only") {
    filter.$or = [
      { sendRoute: { $exists: false } },
      { sendRoute: null },
      { sendRoute: { $nin: ["router", "v2"] } },
    ];
  } else if (sendRouteMode === "router_only") {
    filter.sendRoute = { $in: ["router", "v2"] };
  }

  return filter;
}

export async function startWarmup(options = {}) {
  const providerMode = options?.providerMode || "all";
  const filter = buildWarmupAccountFilter({
    providerMode,
    excludeWarmupInvalid: true,
    sendRouteMode: options?.sendRouteMode || "all",
  });
  const targetAccountEmail = String(options?.targetAccountEmail || '').trim().toLowerCase();

  if (targetAccountEmail) {
    filter.email = targetAccountEmail;
  }

  const day = moment().format('dddd');
  if (day === 'Saturday' || day === 'Sunday') {
    filter['warmup.advanceSetting.weekdayOnly'] = { $ne: true };
  }

  // let skip = 0;
  // let limit = 100;
  // let total = await Account.countDocuments(filter);
  // while (skip < total) {
    // const accounts = await Account.find(filter).skip(skip).limit(limit);
    const allAccounts = await Account.find(filter).populate('workspaceId', 'timezone');
    const accounts = allAccounts.filter((account) =>
      isWarmupOperationalAccount(account)
    );
    const debugTarget = getWarmupDebugAccountEmail();
    const providerCounts = accounts.reduce((acc, account) => {
      const provider = getWarmupProviderLabel(account?.provider);
      acc[provider] = (acc[provider] || 0) + 1;
      return acc;
    }, {});
    Object.entries(providerCounts).forEach(([provider, count]) => {
      recordWarmupLifecycle({
        action: "selected",
        provider,
        reason: String(count),
      });
    });
    if (debugTarget) {
      logger.info("[WarmupDebug] startWarmup account selection", {
        providerMode,
        matchedAccounts: accounts.length,
        containsDebugAccount: accounts.some((account) => shouldLogWarmupDebug(account)),
      });
    }
    // for (let i = 0 ; i < accounts.length; i++) {
    //   if(accounts[i].email == 'mwaleed.khan.createex@gmail.com'){
    //     console.log('...warmup_waleed_prepMail...')
    //   }
    //   warmupAccount(accounts[i]);
    // }

    await PromisePool.withConcurrency(WARMUP_ACCOUNT_PROCESS_CONCURRENCY).for(accounts).process(async (account) => {
    const isBlocked = await isEmailBlocked(account.email);
    if (!isBlocked) {
      await warmupAccount(account);
    } else {
      logWarmupDebug(account, "account skipped due to global blocklist");
    }
  });
    // const responses = accounts.map(warmupAccount);

  //   const userSums = {};

  //   responses.forEach(response => {
  //     const { status, value } = response || {};
  //     if (status === "fulfilled" && value?.type === 'Warmup') {
  //       const { userId, warmupMailSent } = value;
  //       const userIdString = String(userId);

  //       if (!userSums[userIdString]) {
  //         userSums[userIdString] = 0;
  //       }
  //       userSums[userIdString] += warmupMailSent;
  //     }
  //   });

  // const userSumsArray = Object.entries(userSums).map(([userId, sum]) => ({
  //   userId: userId,
  //   sum: sum
  // }));
  // const promises = userSumsArray.map(async ({ userId, sum }) => {
  //   const result = await addOrUpdateEmailAnalytics({_id: userId}, sum, "Warmup");
  //   return result;
  // });
  // await Promise.all(promises);
  //   skip += accounts.length;
  // }
  
  // return total;
}

export async function startWarmupforWaleed() {
    const account = await Account.findOne({email: 'mwaleed.khan.createex@gmail.com'}).populate('workspaceId', 'timezone');
    await warmupAccount(account);
}

export async function generateAndSaveEmail() {
  await pingSite24x7('generateAndSaveEmail', Constants.CRON_START);
  const subjects = subjectList;
  try {
    for (const item of subjects) {
      const generatedReply = await openaiService.generateWarmupEmailTemplate(item.subject);
      
      await warmupEmailTamplates.create({
        subject: item.subject,
        body: generatedReply.body,
        createdAt: new Date(),
      });
    }
  } catch (error) {
    console.error('Error generating or saving emails:', error);
  }
  await pingSite24x7('generateAndSaveEmail', Constants.CRON_END);
}


export async function fetchRandomTemplate() {
  try {
    const totalCount = await warmupEmailTamplates.countDocuments();
    
    const randomIndex = Math.floor(Math.random() * totalCount);
    const randomTemplate = await warmupEmailTamplates.findOne().sort({createdAt: -1}).skip(randomIndex);
    return randomTemplate;
  } catch (error) {
    console.error('Error fetching random template:', error);
    rollbar.error('Error fetching random template:', error);
    return null;
  }
}

function buildFallbackWarmupBody({ recipientName = "there" } = {}) {
  return [
    `Hi ${recipientName},`,
    ``,
    `Checking in with a quick note to keep our inbox conversation active.`,
    `Hope your day is going smoothly.`,
    ``,
    `Best,`,
  ].join('\n');
}

function decodeWarmupEntities(value = "") {
  return String(value)
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&#39;/gi, "'")
    .replace(/&quot;/gi, '"');
}

function normalizeWarmupPlainText(value = "") {
  return decodeWarmupEntities(
    String(value || "")
      .replace(/<\s*br\s*\/?>/gi, "\n")
      .replace(/<\/\s*(p|div|li|tr|h[1-6])\s*>/gi, "\n")
      .replace(/<li[^>]*>/gi, "- ")
      .replace(/<[^>]+>/g, " ")
  )
    .replace(/\r/g, "")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .replace(/[ \t]{2,}/g, " ")
    .trim();
}

function escapeWarmupHtml(value = "") {
  return String(value || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

export function buildWarmupMessageBodies({ greeting = "", templateBody = "", signature = "", tags = "" } = {}) {
  const parts = [
    normalizeWarmupPlainText(greeting),
    normalizeWarmupPlainText(templateBody),
    normalizeWarmupPlainText(signature),
    normalizeWarmupPlainText(tags),
  ].filter(Boolean);

  const text = parts.join("\n\n").trim();
  return {
    text,
    html: `${escapeWarmupHtml(text).replace(/\n/g, "<br>")}`,
  };
}

export async function startWarmupReplyForWaleed() {
  const account = await Account.findOne({email: 'mwaleed.khan.createex@gmail.com'}).populate('workspaceId', 'timezone');
  await replyEmail(account);
}

async function warmupAccount(account) {
  const { totalSend } = await getTotalSendAnyReplyCount(account);
  if (totalSend < 1) {
    recordWarmupLifecycle({
      action: "skipped",
      provider: getWarmupProviderLabel(account?.provider),
      reason: "zero_send_capacity",
    });
    logWarmupDebug(account, "warmupAccount skipped due to zero send capacity");
    return;
  }
  const sendBudgetForRun = Math.min(totalSend, WARMUP_MAX_SENDS_PER_ACCOUNT_PER_RUN);

  const recipientMatch = {
    status: AccountStatus.Connected,
    'warmup.status': WarmupStatus.Enabled,
    'warmup.warmupDisable': { $ne: true },
    'warmup.filterTag': { $ne: account.warmup.filterTag },
    _id: { $ne: account._id },
  };

  // Provider filtering: allow cross-provider warmup if enabled
  if (!WARMUP_ALLOW_CROSS_PROVIDER) {
    if (SMTP_PROVIDERS.includes(account.provider)) {
      recipientMatch.provider = { $in: SMTP_PROVIDERS };
    } else {
      recipientMatch.provider = { $nin: SMTP_PROVIDERS };
    }
  }
  // If WARMUP_ALLOW_CROSS_PROVIDER is true, no provider filtering - all can send to all

  const recipientCandidates = (await Account.find(recipientMatch))
    .filter((candidate) => isWarmupOperationalAccount(candidate));
  const unblockedRecipients = [];
  for (const candidate of recipientCandidates) {
    const isBlocked = await isEmailBlocked(candidate.email);
    if (!isBlocked) {
      unblockedRecipients.push(candidate);
    }
  }
  const recipients = _.sampleSize(unblockedRecipients, sendBudgetForRun);
  const recipientsForRun = recipients.slice(0, sendBudgetForRun);

  if (!recipientsForRun.length) {
    recordWarmupLifecycle({
      action: "skipped",
      provider: getWarmupProviderLabel(account?.provider),
      reason: "no_recipients",
    });
    logWarmupDebug(account, "warmupAccount resolved zero recipients", {
      totalSend,
      sendBudgetForRun,
      provider: account?.provider,
    });
    return;
  }
  logWarmupDebug(account, "warmupAccount recipients resolved", {
    recipientCount: recipientsForRun.length,
    totalSend,
    sendBudgetForRun,
    provider: account?.provider,
    recipientEmails: recipientsForRun.slice(0, 10).map((recipient) => recipient?.email),
  });
  // const user = await User.findById(account.createdBy);
  // if (user){
  //   await generateIntercomEvent(
  //     user.email,
  //     Constants.WARMUP_INITIATED,
  //     {},
  //     user._id
  //   );
  // }
  const res = await sendMail(account, recipientsForRun);
  recordWarmupLifecycle({
    action: "completed",
    provider: getWarmupProviderLabel(account?.provider),
    reason: res?.warmupMailSent > 0 ? "sent" : "no_send",
  });
  logWarmupDebug(account, "warmupAccount sendMail completed", {
    warmupMailSent: res?.warmupMailSent || 0,
  });
  // if (user){
  //   await generateIntercomEvent(
  //     user.email,
  //     Constants.WARMUP_SUCCESSFUL,
  //     {},
  //     user._id
  //   );
  // }
  // return res;
}

async function getTotalSendAnyReplyCount(account) {
  const { increasePerDay, limitPerDay, replyRate, slowWarmupDisabled } =
    account.warmup.basicSetting;
  const lastDaySentQueued = await getLastDaySentEmailCountQueue(account)
  const lastDaySentNormal = await getLastDaySentEmailCount(account)
  const lastDaySent = lastDaySentQueued + lastDaySentNormal;
  const todayAlreadyRepliedQueued = await getTodayAlreadyRepliedEmailCountQueue(account);
  const todayAlreadyRepliedNormal = await getTodayAlreadyRepliedEmailCount(account);
  const todayAlreadyReplied = todayAlreadyRepliedQueued + todayAlreadyRepliedNormal;

  const todayAlreadySent = ((await getTodayAlreadySentEmailCount(account)) + (await getTodayAlreadySentEmailCountQueue(account))) - todayAlreadyReplied;
  const sendLimit = slowWarmupDisabled
    ? limitPerDay
    : lastDaySent + increasePerDay;

  const todaySendLimit = limitPerDay > sendLimit ? sendLimit : limitPerDay;

  const replyLimit = Math.round((todaySendLimit * replyRate) / 100);

  const received_count = await getTodaysReceived(account);

  const todayReplyLimit = (received_count > replyLimit) ? replyLimit : received_count
  const totalSend = todaySendLimit - todayReplyLimit;  

  const processTime = await processWarmup(
    todaySendLimit,
    Math.min(todayAlreadySent, Math.max(todaySendLimit - 1, 0)),
    account
  );

  // Warmup Insights
  // console.log(`[Warmup] ${account.email} | Limit: ${todaySendLimit} | Sent: ${todayAlreadySent} | Remaining: ${totalSend - todayAlreadySent} | ProcessTime: ${processTime}`);

  if (!processTime) return {
    totalSend: 0,
    totalReply: Math.max(0, todayReplyLimit - todayAlreadyReplied),
  };

  if (todayAlreadySent >= totalSend && todayAlreadyReplied >= todayReplyLimit)
    return {
      totalSend: 0,
      totalReply: 0,
    };

  return {
    totalSend: Math.max(0, totalSend - todayAlreadySent),
    totalReply: Math.max(0, todayReplyLimit - todayAlreadyReplied),
  };
}

async function getTodaysReceived(account) {

  const data = await AccountWarmupStats.findOne({
    emailId: account._id,
    createdAt: { $gte: moment().startOf("day") }
  })

  if (!data)
    return 0
  else
    return data.received_count

}


const accountLastSendTime = new Map();

async function sendMail(sender, recipients) {
  // if(sender.email == 'mwaleed.khan.createex@gmail.com'){
  //   console.log('...warmup_waleed_sendMail...')
  // }
  let warmupMailSent = 0;

  // Start sending
  // console.log(`[Warmup] ${sender.email} | Sending to ${recipients.length} recipients`);

  for (const recipient of recipients) {
    logWarmupDebug(sender, "warmup recipient loop start", {
      recipientEmail: recipient?.email,
      recipientProvider: recipient?.provider,
    });
    // if (sender.email == "mwaleed.khan.createex@gmail.com") {
      // }


    // Check blocklist per recipient
    const isBlocked = await isEmailBlocked(recipient.email);
    if (isBlocked) {
      logWarmupDebug(sender, "recipient skipped due to global blocklist", {
        recipientEmail: recipient.email,
      });
      continue;
    }

    // Check if recipient account is disabled/paused
    const recipientAccount = await Account.findById(recipient._id)
      .select('warmup.warmupDisable warmup.status status');
    if (recipientAccount?.warmup?.warmupDisable || 
        recipientAccount?.warmup?.status === WarmupStatus.Paused ||
        recipientAccount?.status !== AccountStatus.Connected) {
      logWarmupDebug(sender, "recipient skipped due to recipient state", {
        recipientEmail: recipient.email,
        recipientWarmupStatus: recipientAccount?.warmup?.status,
        recipientAccountStatus: recipientAccount?.status,
      });
      continue;
    }

    // Check workspace blocklist
    if (sender?.warmup?.basicSetting?.alertBlock) {
      const isWorkspaceBlocked = await searchEmailInBlocklist(recipient.email, sender?.workspaceId);
      if (isWorkspaceBlocked) {
        logWarmupDebug(sender, "recipient skipped due to workspace blocklist", {
          recipientEmail: recipient.email,
        });
        continue;
      }
    }
    // if (sender.email == "mwaleed.khan.createex@gmail.com") {
      // }

    // Rate limiting
    const senderRateLimitKey = sender?.emailEngineAccountId || String(sender?._id || sender?.email || '');
    const lastSend = accountLastSendTime.get(senderRateLimitKey);
    if (lastSend) {
      const elapsed = Date.now() - lastSend;
      if (elapsed < WARMUP_MIN_SEND_GAP_MS) {
        await new Promise(resolve => setTimeout(resolve, WARMUP_MIN_SEND_GAP_MS - elapsed));
      }
    }
    accountLastSendTime.set(senderRateLimitKey, Date.now());

    let subject = getRandomSubject({ name: recipient.name.first });

    // if (sender.email == "mwaleed.khan.createex@gmail.com") {
    //   console.log("...warmup_waleed_sendMail..3.");
    // }
    let emailGreet = getRandomGreeting({ name: recipient.name.first }) + '\n\n'
    

    
    // let { body } = await openaiService.generateWarmupEmail(subject)
    // const randomIndex = Math.floor(Math.random() * email_data.length);
    // let body =  email_data[randomIndex].body;

    
    const randomTemplate = await fetchRandomTemplate();
    logWarmupDebug(sender, "warmup template resolved", {
      recipientEmail: recipient.email,
      hasTemplate: Boolean(randomTemplate?.body),
      subject,
    });
    const templateBody = randomTemplate?.body || buildFallbackWarmupBody({ name: recipient.name.first, recipientName: recipient.name.first });
    const signature = `${sender.name.first} ${sender.name.last}`;
    const tags = `${sender.warmup.filterTag}-${recipient.warmup.filterTag}`;
    subject += ' | ' + tags;
    const { text: body, html: warmupHtml } = buildWarmupMessageBodies({
      greeting: emailGreet,
      templateBody,
      signature,
      tags,
    });
    let htmlBody = warmupHtml;
    // if (sender.email == "mwaleed.khan.createex@gmail.com") {
    //   console.log("...warmup_waleed_sendMail..5.");
    // }
    //condition for warmup custom domain 
    if (sender.customDomain.isEnable && sender.warmup.advanceSetting.customTrackingDomain && sender.customDomain.name !== "") {
      const url = await utils.ensureHttpsUrl(sender.customDomain.name)
      htmlBody += `<br><br><img src="${url}" width="1" height="1" border="0" alt="" />`;
    }

    // if (sender.email == "mwaleed.khan.createex@gmail.com") {
    //   console.log("...warmup_waleed_sendMail..6.");
    // }

    let info;

    // console.log(sender.email, recipient.email, subject, htmlBody);

    let data = {
      to: [
        {
          name: recipient.name.first,
          address: recipient.email,
        },
      ],
      subject: subject,
      text: body,
      html: htmlBody,
    };
    // if(sender.email == 'mwaleed.khan.createex@gmail.com'){
    //   console.log('...warmup_waleed_sending...')
    // }
    try {
      let deliveryRoute = 'smtp_direct';
      if (isWarmupNativeOauthProvider(sender?.provider)) {
        logWarmupDebug(sender, "native oauth warmup send start", {
          recipientEmail: recipient.email,
          provider: sender?.provider,
          subject,
        });
        const fromAddress = `${sender.name.first} ${sender.name.last} <${sender.email}>`;
        if (sender.provider === Provider.Google_OAuth) {
          info = await googleService.sendMail(
            fromAddress,
            recipient.email,
            sender.googleRefreshToken,
            { subject, body }
          );
        } else {
          info = await azureService.sendMailViaGraphAPI(sender, {
            to: recipient.email,
            subject,
            text: body,
          });
        }
        logWarmupDebug(sender, "native oauth warmup send finished", {
          recipientEmail: recipient.email,
          provider: sender?.provider,
          messageId: info?.messageId || null,
          accepted: Array.isArray(info?.accepted) ? info.accepted.length : undefined,
          response: info?.response || null,
        });
        recordWarmupSendRoute({
          stage: 'send',
          provider: getWarmupProviderLabel(sender?.provider),
          route: 'native_oauth',
          status: info?.messageId ? 'success' : 'failed',
        });
        deliveryRoute = 'native_oauth';
      } else if (shouldUseWarmupSmtpLambda(sender)) {
        try {
          info = await sendWarmupSmtpViaLambda(sender, data);
          recordWarmupSendRoute({
            stage: 'send',
            provider: 'smtp',
            route: 'lambda',
            status: 'success',
          });
          deliveryRoute = 'lambda';
        } catch (lambdaError) {
          const fallbackReason = classifyWarmupLambdaFallbackReason(lambdaError);
          recordWarmupSendRoute({
            stage: 'send',
            provider: 'smtp',
            route: 'lambda',
            status: 'failed',
            fallbackReason,
          });

          const canFallback = shouldFallbackToEmailEngineOnWarmupLambdaError(lambdaError);

          if (!canFallback) {
            throw lambdaError;
          }

          try {
            info = await sendWarmupViaSMTPDirect(sender, data);
            if (info?.messageId) {
              recordWarmupSendRoute({
                stage: 'send',
                provider: 'smtp',
                route: 'smtp_direct_fallback',
                status: 'success',
                fallbackReason,
              });
              deliveryRoute = 'smtp_direct_fallback';
            } else {
              recordWarmupSendRoute({
                stage: 'send',
                provider: 'smtp',
                route: 'smtp_direct_fallback',
                status: 'failed',
                fallbackReason,
              });
            }
          } catch (fallbackError) {
            recordWarmupSendRoute({
              stage: 'send',
              provider: 'smtp',
              route: 'smtp_direct_fallback',
              status: 'failed',
              fallbackReason,
            });
            throw fallbackError;
          }
        }
      } else {
        info = await sendWarmupViaSMTPDirect(sender, data);
        if (info?.messageId) {
          recordWarmupSendRoute({
            stage: 'send',
            provider: 'smtp',
            route: 'smtp_direct',
            status: 'success',
          });
          deliveryRoute = 'smtp_direct';
        } else {
          recordWarmupSendRoute({
            stage: 'send',
            provider: 'smtp',
            route: 'smtp_direct',
            status: 'failed',
          });
        }
      }

      if(info?.messageId) {
        warmupMailSent = warmupMailSent + 1;
        if ((sender.warmup?.warmupRejectTotal || 0) !== 0 || sender.warmup?.error) {
          sender.warmup.warmupRejectTotal = 0;
          sender.warmup.error = null;
          await sender.save();
        }
        logWarmupDebug(sender, "warmup send succeeded", {
          recipientEmail: recipient.email,
          messageId: info.messageId,
          route: deliveryRoute,
        });
        if (shouldPersistWarmupDirectly(deliveryRoute)) {
          await WarmupEmail.create({
            from: sender._id,
            to: recipient._id,
            subject,
            body,
            messageId: info.messageId,
          });
          logWarmupDebug(sender, "warmup finalized directly", {
            recipientEmail: recipient.email,
            messageId: info.messageId,
            route: deliveryRoute,
          });
        } else {
          await QueuedWarmup.create({
            from: sender,
            to: recipient,
            subject,
            body,
            messageId: info.messageId,
          });
          logWarmupDebug(sender, "warmup queued persisted", {
            recipientEmail: recipient.email,
            messageId: info.messageId,
            route: deliveryRoute,
          });
        }
      }
    } catch (error) {
      logWarmupDebug(sender, "warmup send failed", {
        recipientEmail: recipient.email,
        error: error?.message || String(error),
      });
      if(error.message.indexOf(502) > -1 || error.message.indexOf(500) > -1){
        return
      }
      if(error?.response?.data?.error?.message) {
        sender.warmup.error = error?.response?.data?.error?.message 
      } else if(error?.response?.statusText) {
        sender.warmup.error = error?.response?.statusText
      } else {
        sender.warmup.error = error?.response?.status
      }
      // const user = await User.findById(sender.createdBy);
      // if(user){
      //   await generateIntercomEvent(
      //     user.email,
      //     Constants.WARMUP_STOP,
      //     {error: sender.warmup.error},
      //     user._id
      //   );
      // }
      sender.warmup.warmupRejectTotal += 1;
      await sender.save();
      // if (account.warmup.warmupRejectTotal >= warmupSettings.sendingErrorCount) {
      //   account.warmup.status = WarmupStatus.Paused;
      //   account.status = AccountStatus.Disconnected;
      //   await account.save();
      //   await WarmupEmail.deleteMany({ to: account._id, stats_loaded: false });
      // }
      // logger.error(account.email, error);
    
      const errMsg = (error?.response?.data?.error?.message || error?.message || '').toString().toLowerCase();
      if (errMsg.includes('daily limit') || errMsg.includes('quota exceeded') || errMsg.includes('5.4.5') || errMsg.includes('activitylimitreached') || error?.response?.status === 429) {
        accountService.markNativeDailyLimitReached(sender._id).catch(() => {});
        return { userId: sender?.createdBy, warmupMailSent, type: "Warmup" };
      }
      if (errMsg.includes('too many auth') || errMsg.includes('450 4.7.1')) {
        await new Promise((resolve) => setTimeout(resolve, 120000));
        return {userId: sender?.createdBy, warmupMailSent, type: "Warmup"};
      }
    }
    
    await new Promise((resolve) => setTimeout(resolve, 2000));
    // if (sender.provider === Provider.Microsoft_OAuth) {
    //   console.log(`microsft`);
    //   info = await azureService.sendMail(
    //     sender.name.first + " " + sender.name.last + " <" + sender.email + ">",
    //     recipient.email,
    //     sender.microsoftRefreshToken,
    //     { subject, body }
    //   );
    // } else if (sender.provider === Provider.Google_OAuth) {
    //   console.log(`google`);
    //   info = await googleService.sendMail(
    //     sender.name.first + " " + sender.name.last + " <" + sender.email + ">",
    //     recipient.email,
    //     sender.googleRefreshToken,
    //     { subject, body }
    //   );
    // } else {
    //   console.log(`smtp`);
    //   info = await smtpService.sendMail(
    //     sender.name.first + " " + sender.name.last + " <" + sender.email + ">",
    //     recipient.email,
    //     sender.smtp,
    //     { subject, body }
    //   );
    // }
  }

  logWarmupDebug(sender, "warmup send loop completed", {
    recipientsAttempted: recipients.length,
    warmupMailSent,
  });
  return {userId: sender?.createdBy, warmupMailSent, type: "Warmup"}
}

export async function emailSending_webhook(outLookData) {
  try {
    let queuedWarmup;
    const messageIdToSearch = outLookData?.originalMessageId || outLookData?.messageId;
    queuedWarmup = await QueuedWarmup.findOne({ messageId: messageIdToSearch });
    if(queuedWarmup) {
      await Account.findOneAndUpdate({_id: queuedWarmup?.from}, {status: AccountStatus.Connected, eEngineStatus: eEngineStatus.Connected});
      // const { totalSend, totalReply } = await getTotalSendAnyReplyCount(acc);
      // if(totalSend >= 1 || totalReply >= 1){
        if(queuedWarmup?.inReplyTo){
          await WarmupEmail.create({
            from: queuedWarmup.from,
            to: queuedWarmup.to,
            subject: queuedWarmup.subject,
            body: queuedWarmup.body,
            inReplyTo: queuedWarmup.inReplyTo,
            messageId: queuedWarmup.messageId,
          });
          await WarmupEmail.findByIdAndUpdate(queuedWarmup.inReplyTo, { isReplied: true });
        } else {
          await WarmupEmail.create({
            from: queuedWarmup.from,
            to: queuedWarmup.to,
            subject: queuedWarmup.subject,
            body: queuedWarmup.body,
            messageId: queuedWarmup.messageId,
          });
        }
        await QueuedWarmup.deleteOne({ _id: queuedWarmup._id });
      // }
    }
  } catch (error) {
      console.error('Error updating email in webhook:', error);
      rollbar.error('Error updating email in webhook:', error);
      throw error;
  }
}

function getRandomSubject(data) {
  const subject = emailSubjects[crypto.randomInt(emailSubjects.length)];
  const template = Handlebars.compile(subject);
  return template(data);
}

function getRandomGreeting(data) {
  const start = emailGreeting[crypto.randomInt(emailGreeting.length)];
  const template = Handlebars.compile(start);
  return template(data);
}

function getTodayAlreadySentEmailCount(account) {
  return WarmupEmail.countDocuments({
    from: account,
    sentAt: {
      $gt: moment().startOf('day'),
      $lt: moment().endOf('day'),
    },
  });
}

function getTodayAlreadySentEmailCountQueue(account) {
  return QueuedWarmup.countDocuments({
    from: account,
    sentAt: {
      $gt: moment().startOf('day'),
      $lt: moment().endOf('day'),
    },
  });
}

function getTodayAlreadyRepliedEmailCount(account) {
  return WarmupEmail.countDocuments({
    from: account,
    inReplyTo: { $exists: true },
    sentAt: {
      $gt: moment().startOf('day'),
      $lt: moment().endOf('day'),
    },
  });
}

function getTodayAlreadyRepliedEmailCountQueue(account) {
  return QueuedWarmup.countDocuments({
    from: account,
    inReplyTo: { $exists: true },
    sentAt: {
      $gt: moment().startOf('day'),
      $lt: moment().endOf('day'),
    },
  });
}

function getLastDaySentEmailCount(account) {
  const day = moment().format('dddd');

  let subtractDays = 1;

  if (account.warmup.advanceSetting.weekdayOnly && day === 'Monday')
    subtractDays = 3;

  return WarmupEmail.countDocuments({
    from: account,
    sentAt: {
      $gt: moment().startOf('day').subtract(subtractDays, 'day'),
      $lt: moment()
        .startOf('day')
        .subtract(subtractDays - 1, 'day'),
    },
  });
}

function getLastDaySentEmailCountQueue(account) {
  const day = moment().format('dddd');

  let subtractDays = 1;

  if (account.warmup.advanceSetting.weekdayOnly && day === 'Monday')
    subtractDays = 3;

  return QueuedWarmup.countDocuments({
    from: account,
    sentAt: {
      $gt: moment().startOf('day').subtract(subtractDays, 'day'),
      $lt: moment()
        .startOf('day')
        .subtract(subtractDays - 1, 'day'),
    },
  });
}

export async function startWarmupReply(options = {}) {
  const providerMode = options?.providerMode || "all";
  const filter = buildWarmupAccountFilter({
    providerMode,
    sendRouteMode: options?.sendRouteMode || "all",
  });
  const targetAccountEmail = String(options?.targetAccountEmail || '').trim().toLowerCase();

  if (targetAccountEmail) {
    filter.email = targetAccountEmail;
  }

  const day = moment().format('dddd');
  if (day === 'Saturday' || day === 'Sunday') {
    filter['warmup.advanceSetting.weekdayOnly'] = { $ne: true };
  }


  const allAccounts = await Account.find(filter).populate('workspaceId', 'timezone');
  const accounts = allAccounts.filter((account) =>
    isWarmupOperationalAccount(account)
  );
  const debugTarget = getWarmupDebugAccountEmail();
  if (debugTarget) {
    logger.info("[WarmupDebug] startWarmupReply account selection", {
      providerMode,
      matchedAccounts: accounts.length,
      containsDebugAccount: accounts.some((account) => shouldLogWarmupDebug(account)),
    });
  }
  
  // Check blocklist per account
  for (const account of accounts) {
    const isBlocked = await isEmailBlocked(account.email);
    if (!isBlocked) {
      await replyEmail(account);
    } else {
      logWarmupDebug(account, "reply account skipped due to global blocklist");
    }
  }

  
  // return total;
}

async function replyEmail(account) {
  const { totalReply } = await getTotalSendAnyReplyCount(account);
  if (totalReply < 1) {
    recordWarmupLifecycle({
      action: "reply_skipped",
      provider: getWarmupProviderLabel(account?.provider),
      reason: "zero_reply_capacity",
    });
    return;
  }
  const replyBudgetForRun = Math.min(totalReply, WARMUP_MAX_REPLIES_PER_ACCOUNT_PER_RUN);

  let warmupEmails = await WarmupEmail.aggregate([
    {
      $match: {
        to: account._id,
        messageId: { $exists: true },
        isReplied: false,
        isRemove: false
      },
    },
    {
      $sample: { size: replyBudgetForRun },
    },
    {
      $lookup: {
        as: 'from',
        from: 'accounts',
        localField: 'from',
        foreignField: '_id',
      },
    },
    {
      $unwind: '$from',
    },
    {
      $match: {
        'from.status': AccountStatus.Connected,
        'from.warmup.status': WarmupStatus.Enabled,
        'from.warmup.warmupDisable': { $ne: true },
        ...(!WARMUP_ALLOW_CROSS_PROVIDER
          ? (SMTP_PROVIDERS.includes(account.provider)
              ? { 'from.provider': { $in: SMTP_PROVIDERS } }
              : { 'from.provider': { $nin: SMTP_PROVIDERS } })
          : {}),
      },
    },
    {
      $lookup: {
        from: 'global_blocklist',
        let: { email: '$from.email' },
        pipeline: [
          {
            $match: {
              $expr: { $eq: ['$email', '$$email'] },
              listType: 'warmup_bounce'
            }
          }
        ],
        as: 'blocked'
      }
    },
    {
      $match: {
        'blocked': { $size: 0 }
      }
    },
  ]);
  warmupEmails = warmupEmails.filter((mail) => isWarmupOperationalAccount(mail?.from));

  if (!warmupEmails.length) {
    recordWarmupLifecycle({
      action: "reply_skipped",
      provider: getWarmupProviderLabel(account?.provider),
      reason: "no_reply_candidates",
    });
    return;
  }

  await sendReplyMail(account, warmupEmails);
  recordWarmupLifecycle({
    action: "reply_completed",
    provider: getWarmupProviderLabel(account?.provider),
    reason: "processed",
  });
}
// export async function sendReplyMail(sender, mails) {
//   const mydata = [];


//   for (const mail of mails) {

//     const recipient = mail.from;
//     if (sender?.warmup?.basicSetting?.alertBlock) {
//       const isBlocked = await searchEmailInBlocklist(recipient.email);
//       if (isBlocked)
//         continue;
//     }

//     //condition for warmup custom domain 
//     if (sender.warmup.customDomain.isEnable && sender.warmup.customDomain.name !== "") {
//       const url = await utils.ensureHttpsUrl(sender.warmup.customDomain.name);
//     }
//     let emailGreet = getRandomGreeting({ name: mail.from.name.first }) + '\n\n'
//     let { body } = await openaiService.generateWarmupEmailReply(mail.body);

//     const tags = `tags`;
//     body = body + '\n\n' + tags;

//     const subject = mail.subject;
//     const inReplyTo = mail.messageId;

//     let info;
//     console.log(body);
//     mydata.push(body);
//   }
//   return mydata;
// }


async function sendReplyMail(sender, mails, blockedEmailList) {
  for (const mail of mails) {
    const recipient = mail.from;

    // Check blocklist per recipient
    const isBlocked = await isEmailBlocked(recipient.email);
    if (isBlocked) {
      logWarmupDebug(sender, "warmup reply skipped due to global blocklist", {
        recipientEmail: recipient.email,
      });
      continue;
    }

    // Check if recipient account is disabled/paused
    const recipientAccount = await Account.findOne({ email: recipient.email })
      .select('warmup.warmupDisable warmup.status status');
    if (recipientAccount?.warmup?.warmupDisable || 
        recipientAccount?.warmup?.status === WarmupStatus.Paused ||
        recipientAccount?.status !== AccountStatus.Connected) {
      logWarmupDebug(sender, "warmup reply skipped due to recipient account state", {
        recipientEmail: recipient.email,
        recipientStatus: recipientAccount?.status,
        recipientWarmupStatus: recipientAccount?.warmup?.status,
        recipientWarmupDisabled: recipientAccount?.warmup?.warmupDisable,
      });
      continue;
    }

    // Check provider match
    const senderIsSmtp = SMTP_PROVIDERS.includes(sender?.provider);
    const recipientIsSmtp = SMTP_PROVIDERS.includes(recipient?.provider);
    if (!WARMUP_ALLOW_CROSS_PROVIDER && senderIsSmtp !== recipientIsSmtp) {
      logWarmupDebug(sender, "warmup reply skipped due to provider mismatch", {
        recipientEmail: recipient.email,
        senderProvider: sender?.provider,
        recipientProvider: recipient?.provider,
      });
      continue;
    }

    // Check workspace blocklist (user's personal blocklist)
    if (sender?.warmup?.basicSetting?.alertBlock) {
      const isWorkspaceBlocked = await searchEmailInBlocklist(recipient.email, sender?.workspaceId);
      if (isWorkspaceBlocked) {
        logWarmupDebug(sender, "warmup reply skipped due to workspace blocklist", {
          recipientEmail: recipient.email,
        });
        continue;
      }
    }
    let emailGreet = getRandomGreeting({ name: recipient.name.first }) + '\n\n'
    // let { body } = await openaiService.generateWarmupEmailReply(mail.body);
    // const randomIndex = Math.floor(Math.random() * email_data.length);
    // let body = email_data[randomIndex].body;
    // let htmlBody = body;
    const randomTemplate = await fetchRandomTemplate();
    const templateBody = randomTemplate?.body || buildFallbackWarmupBody({ recipientName: recipient.name.first });
    const signature = `${sender.name.first} ${sender.name.last}`;
    const tags = `${sender.warmup.filterTag}-${recipient.warmup.filterTag}`;
    const { text: replyBody, html: replyHtml } = buildWarmupMessageBodies({
      greeting: emailGreet,
      templateBody,
      signature,
      tags,
    });
    const subject = mail.subject;
    const inReplyTo = mail.messageId;

    let info;
    try{
      logWarmupDebug(sender, "warmup reply attempt started", {
        recipientEmail: recipient.email,
        senderProvider: sender?.provider,
        recipientProvider: recipient?.provider,
        inReplyTo,
        subject,
      });
      let deliveryRoute = isWarmupNativeOauthProvider(sender?.provider)
        ? 'native_oauth'
        : 'smtp_direct';
      let data = {
        to: [
          {
            name: recipient.name.first,
            address: recipient.email,
          },
        ],
        replyTo: [
          {
            name: recipient.name.first,
            address: recipient.email,
          },
        ],
        messageId: buildWarmupGeneratedMessageId(sender.email),
        subject: subject,
        text: replyBody,
        html: replyHtml,
        inReplyTo,
        references: inReplyTo,
      };
      if (isWarmupNativeOauthProvider(sender?.provider)) {
        logWarmupDebug(sender, "native oauth warmup reply start", {
          recipientEmail: recipient.email,
          provider: sender?.provider,
          inReplyTo,
          subject,
        });
        const fromAddress = `${sender.name.first} ${sender.name.last} <${sender.email}>`;
        if (sender.provider === Provider.Google_OAuth) {
          info = await googleService.sendMail(
            fromAddress,
            recipient.email,
            sender.googleRefreshToken,
            { subject, body: replyBody, inReplyTo }
          );
        } else {
          info = await azureService.sendReplyViaGraphAPI(sender, {
            internetMessageId: inReplyTo,
            text: replyBody,
          });
        }
        logWarmupDebug(sender, "native oauth warmup reply finished", {
          recipientEmail: recipient.email,
          provider: sender?.provider,
          messageId: info?.messageId || null,
          accepted: Array.isArray(info?.accepted) ? info.accepted.length : undefined,
          response: info?.response || null,
        });
      } else {
        if (shouldUseWarmupSmtpLambda(sender)) {
          try {
            info = await sendWarmupSmtpViaLambda(sender, data);
            deliveryRoute = 'lambda';
            recordWarmupSendRoute({
              stage: 'reply',
              provider: 'smtp',
              route: 'lambda',
              status: info?.messageId ? 'success' : 'failed',
            });
          } catch (lambdaError) {
            const fallbackReason = classifyWarmupLambdaFallbackReason(lambdaError);
            recordWarmupSendRoute({
              stage: 'reply',
              provider: 'smtp',
              route: 'lambda',
              status: 'failed',
              fallbackReason,
            });
            const canFallback = shouldFallbackToEmailEngineOnWarmupLambdaError(lambdaError);
            if (!canFallback) {
              throw lambdaError;
            }
            info = await sendWarmupViaSMTPDirect(sender, data);
            deliveryRoute = 'smtp_direct_fallback';
          }
        } else {
          info = await sendWarmupViaSMTPDirect(sender, data);
        }
      }
      if(info.messageId) {
        if (shouldPersistWarmupDirectly(deliveryRoute)) {
          await WarmupEmail.create({
            from: sender._id,
            to: recipient._id,
            subject,
            body: replyBody,
            inReplyTo: mail._id,
            messageId: info.messageId,
          });
          await WarmupEmail.findByIdAndUpdate(mail._id, { isReplied: true });
          logWarmupDebug(sender, "warmup reply finalized directly", {
            recipientEmail: recipient.email,
            messageId: info.messageId,
            route: deliveryRoute,
          });
        } else {
          await QueuedWarmup.create({
            from: sender,
            to: recipient,
            subject,
            body: replyBody,
            inReplyTo: mail,
            messageId: info.messageId,
          });
          logWarmupDebug(sender, "warmup reply queued persisted", {
            recipientEmail: recipient.email,
            messageId: info.messageId,
            route: deliveryRoute,
          });
        }
        recordWarmupSendRoute({
          stage: 'reply',
          provider: getWarmupProviderLabel(sender?.provider),
          route: deliveryRoute,
          status: 'success',
        });
      }
    } catch(error){
      logWarmupDebug(sender, "warmup reply failed", {
        recipientEmail: recipient.email,
        senderProvider: sender?.provider,
        recipientProvider: recipient?.provider,
        error: error?.message || String(error),
        stack: error?.stack || null,
      });
      rollbar.error("[Warmup Reply] Send failed", {
        sender: sender?.email,
        recipient: recipient?.email,
        senderProvider: sender?.provider,
        recipientProvider: recipient?.provider,
        error: error?.message || String(error),
      });
      recordWarmupSendRoute({
        stage: 'reply',
        provider: getWarmupProviderLabel(sender?.provider),
        route: isWarmupNativeOauthProvider(sender?.provider) ? 'native_oauth' : 'smtp_direct',
        status: 'failed',
      });
      // console.log(`WarmUp Email not sent`);
    }

    // if (sender.provider === Provider.Microsoft_OAuth) {
    //   info = await azureService.sendMail(
    //     sender.name.first + " " + sender.name.last + " <" + sender.email + ">",
    //     recipient.email,
    //     sender.microsoftRefreshToken,
    //     { subject, body, inReplyTo }
    //   );
    // } else if (sender.provider === Provider.Google_OAuth) {
    //   info = await googleService.sendMail(
    //     sender.name.first + " " + sender.name.last + " <" + sender.email + ">",
    //     recipient.email,
    //     sender.googleRefreshToken,
    //     { subject, body, inReplyTo }
    //   );
    // } else {
    //   info = await smtpService.sendMail(
    //     sender.name.first + " " + sender.name.last + " <" + sender.email + ">",
    //     recipient.email,
    //     sender.smtp,
    //     { subject, body, inReplyTo }
    //   );
    // }
  }
}

export async function startReadEmulation() {
  await pingSite24x7('startReadEmulation', Constants.CRON_START);
  const filter = buildWarmupAccountFilter({ includeReadEmulation: true });

  let skip = 0;
  let limit = 10;
  let total = await Account.countDocuments(filter);

  while (skip < total) {
    const fetchedAccounts = await Account.find(filter).skip(skip).limit(limit);
    if (fetchedAccounts.length === 0) {
      break;
    }

    const accounts = fetchedAccounts.filter((account) =>
      isWarmupOperationalAccount(account, { includeReadEmulation: true })
    );
    await Promise.all(accounts.map(readEmulation));
    skip += fetchedAccounts.length;
  }

  await pingSite24x7('startReadEmulation', Constants.CRON_END);
  return total;
}

// async function readEmulation(account) {
//   const sentMails = await WarmupEmail.find({ from: account }).populate('to');

//   for (const sentMail of sentMails) {
//     const { email, provider, googleRefreshToken, microsoftRefreshToken, imap } =
//       account;

//     let client;

//     if (provider === Provider.Google_OAuth) {
//       const { accessToken } = await googleService.getTokenByRefreshToken(
//         googleRefreshToken
//       );

//       client = new ImapFlow({
//         host: 'imap.gmail.com',
//         port: 993,
//         auth: {
//           user: email,
//           accessToken,
//         },
//         secure: true,
//         logger: false,
//       });
//     } else if (provider === Provider.Microsoft_OAuth) {
//       const { accessToken } = await azureService.getTokenByRefreshToken(
//         microsoftRefreshToken
//       );

//       client = new ImapFlow({
//         host: 'outlook.office365.com',
//         port: 993,
//         auth: {
//           user: email,
//           accessToken,
//         },
//         secure: true,
//         logger: false,
//       });
//     } else {
//       client = new ImapFlow({
//         host: imap.host,
//         port: imap.port,
//         auth: {
//           user: imap.username,
//           pass: imap.password,
//         },
//         secure: true,
//         logger: false,
//       });
//     }

//     await client.connect();

//     let lock = await client.getMailboxLock('INBOX');
//     try {
//       const messages = client.fetch(
//         { subject: sentMail.subject },
//         { bodyParts: ['TEXT'] }
//       );
//       for await (const message of messages) {
//         const stream = Readable.from(message.bodyParts.get('text'));
//         stream.on('data', (data) => { });
//       }
//     } finally {
//       lock.release();
//     }

//     await client.logout();
//   }
// }

async function readEmulation(account) {
  const sentMails = await WarmupEmail.find({ from: account }).populate('to');

  for (const sentMail of sentMails) {
    const from = account?.email;
    const to = sentMail?.to?.email;
    const subject = sentMail?.subject;
    const recipientAccount = sentMail?.to;
    try {
      if (supportsDirectWarmupMailbox(recipientAccount)) {
        const inboxMailBox = await resolveMailboxPath(recipientAccount, 'Inbox');
        let spamMailBox = null;
        try {
          spamMailBox = await resolveMailboxPath(recipientAccount, 'Spam');
        } catch {}

        let message = await addWarmupFlags(
          recipientAccount,
          inboxMailBox,
          { to, from, subject },
          ['\\Seen']
        );
        if (!message && spamMailBox) {
          await addWarmupFlags(
            recipientAccount,
            spamMailBox,
            { to, from, subject },
            ['\\Seen']
          );
        }
      }
    } catch(err){
      rollbar.error(`readEmulation`, err);
    }
  }
}

export async function updateUserInboxSpamCount() {
try {
  const today = new Date();
  const warmUpSendToday = await WarmupEmail.aggregate([
    {
      $match: {
        $or: [
          { stats_loaded: { $exists: false } },
          { stats_loaded: false }
        ],
        $expr: {
          $and: [
            {
              $eq: [
                {
                  $dateToString: {
                    date: '$sentAt',
                    format: '%d-%m-%Y',
                  },
                },
                {
                  $dateToString: {
                    format: '%d-%m-%Y',
                    date: today,
                  },
                },
              ],
            },
          ],
        },
      },
    },
    {
      $project: {
        from: 1,
        to: 1,
        _id: 1,
        subject: 1,
        messageId: 1
      },
    },
    {
      $lookup: {
        from: 'accounts',
        let: { toId: '$to' },
        pipeline: [
          {
            $match: {
              $expr: { $eq: ['$_id', '$$toId'] },
            },
          },
          {
            $project: {
              email: 1,
              _id: 0,
              warmup: 1,
            },
          },
        ],
        as: 'toAccount',
      },
    },
    {
      $unwind: {
        path: '$toAccount',
      },
    },
    {
      $lookup: {
        from: 'accounts',
        let: { fromId: '$from' },
        pipeline: [
          {
            $match: {
              $expr: { $eq: ['$_id', '$$fromId'] },
            },
          },
          {
            $project: {
              warmup: 1,
              email: 1,
              _id: 0,
            },
          },
        ],
        as: 'fromAccount',
      },
    },
    {
      $unwind: {
        path: '$fromAccount',
      },
    },
  ]);
  if (warmUpSendToday.length === 0) {
    return;
  }
  const idValues = warmUpSendToday.map(obj => obj._id);
  await getFromAccountEmailCount({ warmUpSendToday, today, category: 'spam' });
  await WarmupEmail.updateMany({ _id: { $in: idValues } }, { $set: { stats_loaded: true } });
} catch (err) {
  // console.error(`[ERROR] updateUserInboxSpamCount failed:`, err);
}
}

async function getFromAccountEmailCount({ warmUpSendToday, today, category }) {
  const userSent = new Map();
  let totalProcessed = 0;
  let totalSpamFound = 0;

  for (const warmupEmail of warmUpSendToday) {
    const account = await Account.findOne({
      email: warmupEmail?.toAccount?.email,
    });

    if (!isWarmupOperationalAccount(account)) {
      continue;
    }

    const count = (await getEmailCountFormUserSpam({
      account,
      messageId: warmupEmail?.messageId,
    }))?.spamCount || 0;

    const key = warmupEmail?.fromAccount?.email;
    userSent.set(key, (userSent.get(key) || 0) + count);
  }

  const startDate = new Date(today);
  startDate.setHours(0, 0, 0, 0);
  const endDate = new Date(today);
  endDate.setHours(23, 59, 59, 999);
  for (let [key, value] of userSent) {
    const account = await Account.findOne({ email: key });
    if (account) {
      const query = { email: key, emailId: account._id, createdAt: { $gte: startDate, $lte: endDate } };
      const update = { $inc: { [`${category}_count`]: value } };
      await accountStatFindOneAndUpdate(query, update);
    }
  }
}

// async function getEmailReceivedInAccountCount({ warmUpSendToday, today }) {
//   const userSent = new Map();
//   for (const iterator of warmUpSendToday) {
//     let toEmail = iterator.toAccount.email;
//     let fromEmail = iterator.fromAccount.email;
//     const toAccountTag = iterator.toAccount.warmup.filterTag;

//     if (fromEmail.indexOf('+') > -1) {
//       fromEmail = removeStringBetweenPlusAndAt(fromEmail);
//     }
//     if (toEmail.indexOf('+') > -1) {
//       toEmail = removeStringBetweenPlusAndAt(toEmail);
//     }
//     // const subject = iterator.subject;
//     const imapConfig = await getAccountImapSettings({
//       email: iterator.toAccount.email,
//     });
//     let spamCount = 0;
//     let messageId = iterator.messageId.replace('<','').replace('>','');
//     if (imapConfig) {
//       const data = await getEmailCountFormUserReceived({
//         imapConfig,
//         searchParam: {
//           or: [
//             {
//               subject: toAccountTag,
//               on: today,
//             },
//             {header : {"Message-ID" : messageId}},
//             {
//               subject: toAccountTag,
//               on: moment(today).format('YYYY-MM-DD')
//             },
//             {
//               subject: toAccountTag,
//               on: moment(today).format('MM-DD-YYYY')
//             },
//           ]
//         },
//       });
//       spamCount = data?.total;
//     }
//     const key = iterator.toAccount.email;
//     userSent.set(key, spamCount);
//   }
//   const startDate = new Date(today);
//   startDate.setHours(0, 0, 0, 0);
//   const endDate = new Date(today);
//   endDate.setHours(23, 59, 59, 999);
//   console.log('received_count',userSent);
//   for (let [key, value] of userSent) {
//     const account = await Account.findOne({ email: key });
//     const query = { email: key, emailId: account._id, createdAt: { $gte: startDate, $lte: endDate } };
//     const update = { $set: { received_count: value } };
//     await accountStatFindOneAndUpdate(query, update);
//   }
// }

export async function advanceSettingShowMore() {
  const filter = buildWarmupAccountFilter({ excludeWarmupInvalid: true });
  let skip = 0;
  let limit = 1000;
  let total = await Account.countDocuments(filter);

  while (skip < total) {
    const accounts = await Account.find(filter).skip(skip).limit(limit);
    if (accounts.length === 0) {
      break;
    }

    for await (let element of accounts) {
      await warmupAdvanceAccount(element);
    }
    skip += accounts.length;
  }
  return total;
}

export async function warmupLabelMove() {
  await pingSite24x7('warmupLabelMove', Constants.CRON_START);
  const filter = buildWarmupAccountFilter({ excludeWarmupInvalid: true });
  let skip = 0;
  let limit = 1000;
  let total = await Account.countDocuments(filter);

  while (skip < total) {
    const accounts = await Account.find(filter).skip(skip).limit(limit);
    if (accounts.length === 0) {
      break;
    }

    for await (let element of accounts) {
      await movetolabelfolder(element._id)
    }
    skip += accounts.length;
  }
  await pingSite24x7('warmupLabelMove', Constants.CRON_END);
  return total;
}


export async function warmupAdvanceAccount(account) {
  const { openRate, spamProtectionRate, markImportantRate } =
    account.warmup.advanceSetting;
  const { _id } = account;

  await markNotSpam(spamProtectionRate, _id);
  await markOpen(openRate, _id);
  await markAsImportant(markImportantRate, _id);
}

// export async function markOpen(openRate, _id) {
//   const notOpen = await WarmupEmail.find({
//     from: _id,
//     isOpen: false,
//   });

//   if (notOpen.length <= 0) {
//     return;
//   }

//   const totalOpen = Math.round((notOpen.length * openRate) / 100)

//   if (totalOpen === 0)
//     return

//   let currentCount = 0;

//   for await (let element of notOpen) {
//     const account = await Account.findOne({
//       _id: element.to,
//     });

//     if (!account) {
//       continue;
//     }

//     let messageId = element.messageId
//     let subject = element.subject

//     subject = subject.replaceAll('Re:', '')
//     messageId = messageId.replace('<', '').replace('>', '');

//     const status = await changeFlag(account, messageId, subject, Setting.OPEN);

//     if (status)
//       await WarmupEmail.findByIdAndUpdate(element._id, { isOpen: true });

//     currentCount++;

//     if (currentCount === totalOpen) return;
//   }
// }

export async function markOpen(openRate, _id) {
  const notOpen = await WarmupEmail.find({
    from: _id,
    isOpen: false,
  });

  if (notOpen.length <= 0) {
    return;
  }
  
  const totalOpen = Math.round((notOpen.length * openRate) / 100)

  if (totalOpen === 0)
    return

  let currentCount = 0;

  for await (let element of notOpen) {
    const account = await findWarmupMailboxActionAccount(element.to);

    if (!account) {
      continue;
    }

    let from = element.from;
    let subject = element.subject
    subject = subject.replaceAll('Re:', '')

    const status = await changeFlag(account, from , subject, Setting.OPEN);

    if (status)
      await WarmupEmail.findByIdAndUpdate(element._id, { isOpen: true });

    currentCount++;

    if (currentCount === totalOpen) return;
  }
}

// export async function movetolabelfolder(_id) {

//   const notMoved = await WarmupEmail.find({
//     from: _id,
//     isMoved: false,
//   }).sort({ sentAt: -1 });

//   if (notMoved.length <= 0) {
//     return;
//   }
//   // console.log("count", notMoved.length)
//   for await (let element of notMoved) {
//     // console.log(element.to)
//     const account = await Account.findOne({
//       _id: element.to,
//     });

//     if (!account) {
//       continue;
//     }
//     // console.log("email", account.email)
//     let messageId = element.messageId
//     let subject = element.subject

//     subject = subject.replaceAll('Re:', '')
//     messageId = messageId.replace('<', '').replace('>', '');

//     const status = await changeFlag(account, messageId, subject, Setting.Move);

//     if (status)
//       await WarmupEmail.findByIdAndUpdate(element._id, { isMoved: true });

//   }
// }

// export async function markNotSpam(spamProtectionRate, _id) {
//   const inSpam = await WarmupEmail.find({
//     from: _id,
//     isSpamProtect: false,
//   });

//   if (inSpam.length <= 0) {
//     return;
//   }

//   const totalSpam = Math.round((inSpam.length * spamProtectionRate) / 100)
//   if (totalSpam === 0)
//     return

//   let currentCount = 0;
//   // console.log("count", inSpam.length)
//   for await (let element of inSpam) {

//     const account = await Account.findOne({
//       _id: element.to,
//     });

//     if (!account) {
//       continue;
//     }

//     let messageId = element.messageId
//     let subject = element.subject

//     subject = subject.replaceAll('Re:', '')
//     messageId = messageId.replace('<', '').replace('>', '');

//     const status = await changeFlag(account, messageId, subject, Setting.SPAM);

//     if (status.status)
//       await WarmupEmail.findByIdAndUpdate(element._id, { isSpamProtect: true });

//     currentCount += status.count;

//     if (currentCount === totalSpam) return;
//   }
// }

// export async function markAsImportant(markImportantRate, _id) {
//   const markImportant = await WarmupEmail.find({
//     from: _id,
//     isMarkImportant: false,
//   });

//   if (markImportant.length <= 0) {
//     return;
//   }

//   const totalImportant = Math.round((markImportant.length * markImportantRate) / 100
//   );

//   if (totalImportant === 0)
//     return

//   let currentCount = 0;

//   for await (let element of markImportant) {
//     const account = await Account.findOne({
//       _id: element.to,
//     });

//     if (!account) {
//       continue;
//     }

//     let messageId = element.messageId
//     let subject = element.subject

//     subject = subject.replaceAll('Re:', '')
//     messageId = messageId.replace('<', '').replace('>', '');

//     const status = await changeFlag(account, messageId, subject, Setting.IMPORTANT);
//     if (status) {
//       await WarmupEmail.findByIdAndUpdate(element._id, {
//         isMarkImportant: true,
//       });
//     }

//     currentCount++;

//     if (currentCount === totalImportant) return;
//   }
// }

// export async function changeFlag(account, messageId, subject, type) {

//   const {
//     provider,
//     googleRefreshToken,
//     imap,
//     microsoftRefreshToken,
//     _id,
//     email,
//   } = account;

//   let client;
//   let markSeen;
//   let markImportant;
//   let markNotSpam;
//   let moveToFolder;
//   try {
//     if (provider === Provider.Google_OAuth) {
//       const { accessToken } = await googleService.getTokenByRefreshToken(
//         googleRefreshToken
//       );

//       client = new ImapFlow({
//         host: 'imap.gmail.com',
//         port: 993,
//         auth: {
//           user: email,
//           accessToken,
//         },
//         secure: true,
//         logger: false,
//       });
//     } else if (provider === Provider.Microsoft_OAuth) {
//       const { accessToken } = await azureService.getTokenByRefreshToken(
//         microsoftRefreshToken
//       );

//       client = new ImapFlow({
//         host: 'outlook.office365.com',
//         port: 993,
//         auth: {
//           user: email,
//           accessToken,
//         },
//         secure: true,
//         logger: false,
//       });
//     } else {
//       client = new ImapFlow({
//         host: imap.host,
//         port: imap.port,
//         auth: {
//           user: imap.username,
//           pass: imap.password,
//         },
//         secure: true,
//         logger: false,
//       });
//     }

//     await client.connect();
//   } catch (error) {
//     return true;
//   }

//   // console.log("Login account " + account.email)

//   try {

//     if (type === Setting.OPEN) {

//       let lock = await client.mailboxOpen('INBOX');

//       let search = await client.search({
//         seen: true,
//         or: [
//           { header: { "Message-ID": messageId } }
//         ]
//       })

//       if (search.length > 0) {
//         // console.log("Already seen : inbox")
//         await client.logout();
//         return true;
//       }

//       markSeen = await client.messageFlagsAdd({ subject }, ['\\Seen']);

//       // console.log("Move to open : " + markSeen)

//       await client.logout();
//       return markSeen;
//     } else if (type === Setting.IMPORTANT) {
//       let lock = await client.mailboxOpen('INBOX');

//       let search = await client.search({
//         flagged: true,
//         or: [
//           { header: { "Message-ID": messageId } }
//         ]
//       })

//       if (search.length > 0) {
//         // console.log("Already flagged : inbox")
//         await client.logout();
//         return true;
//       }

//       markImportant = await client.messageFlagsAdd({ subject }, ['\\Flagged']);

//       // console.log("Move to important : " + markImportant)
//       await client.logout();
//       return markImportant;
//     } else if (type === Setting.SPAM) {

//       const inbox = await getMailboxList({ client, mailbox: 'Inbox' });
//       const path = await getMailboxList({ client, mailbox: 'Spam' });
//       const label = Provider.WarmupLabel
//       let lock;
//       let search;

//       //Check inbox
//       lock = await client.mailboxOpen(inbox);
//       search = await client.search({
//         or: [
//           { header: { "Message-ID": messageId } }
//         ]
//       })
//       if (search.length > 0) {
//         // console.log("Already exist : inbox")
//         await client.logout();
//         return { status: true, count: 0 };
//       }
//       await client.mailboxClose();

//       lock = await client.mailboxOpen(path);
//       markNotSpam = await client.messageMove({
//         or: [
//           { header: { "Message-ID": messageId } }
//         ]
//       }, inbox);
//       // console.log("Move to spam : " + markNotSpam)
//       await client.logout();
//       return { status: markNotSpam, count: 1 };
//     } else if (type === Setting.Move) {

//       let mailbox
//       const path = await getMailboxList({ client, mailbox: 'Inbox' });
//       try {
//         mailbox = await client.mailboxOpen(Provider.WarmupLabel)
//       } catch (error) {
//         await client.mailboxCreate(Provider.WarmupLabel);
//         mailbox = await client.mailboxOpen(Provider.WarmupLabel);
//       }

//       const search = await client.search({
//         or: [
//           { header: { "Message-ID": messageId } }
//         ]
//       })
//       if (search.length > 0) {
//         await client.logout();
//         return true;
//       }
//       await client.mailboxClose();

//       let lock = await client.mailboxOpen(path);
//       moveToFolder = await client.messageCopy({
//         or: [
//           { header: { "Message-ID": messageId } },
//           {
//             subject,
//           }
//         ]
//       }, Provider.WarmupLabel);
//       // console.log("Moved to " + moveToFolder)
//       await client.logout();
//       if (moveToFolder)
//         return true;
//       else
//         return false;
//     }
//   } catch (err) {
//     return true;
//   }
// }

export async function movetolabelfolder(_id) {

  const notMoved = await WarmupEmail.find({
    from: _id,
    isMoved: false,
  }).sort({ sentAt: -1 });

  if (notMoved.length <= 0) {
    return;
  }
  // console.log("count", notMoved.length)
  for await (let element of notMoved) {
    const account = await findWarmupMailboxActionAccount(element.to);

    if (!account) {
      continue;
    }
    // console.log("email", account.email)
    let from = element.from;
    let subject = element.subject

    subject = subject.replaceAll('Re:', '')

    const status = await changeFlag(account, from, subject, Setting.Move);

    if (status)
      await WarmupEmail.findByIdAndUpdate(element._id, { isMoved: true });

  }
}

export async function markNotSpam(spamProtectionRate, _id) {
  const inSpam = await WarmupEmail.find({
    from: _id,
    isSpamProtect: false,
  });

  if (inSpam.length <= 0) {
    return;
  }

  const totalSpam = Math.round((inSpam.length * spamProtectionRate) / 100)
  if (totalSpam === 0)
    return

  let currentCount = 0;
  // console.log("count", inSpam.length)
  for await (let element of inSpam) {
    const account = await findWarmupMailboxActionAccount(element.to);

    if (!account) {
      continue;
    }

    let from = element.from;
    let subject = element.subject

    subject = subject.replaceAll('Re:', '')
    const status = await changeFlag(account, from , subject, Setting.SPAM, element.messageId);

    if (status.status) {
      await WarmupEmail.findByIdAndUpdate(element._id, {
        isSpamProtect: true,
        isSpamRescued: true,
        spamRescuedAt: new Date(),
      });
    }

    currentCount += status.count;

    if (currentCount === totalSpam) return;
  }
}

export async function markAsImportant(markImportantRate, _id) {
  const markImportant = await WarmupEmail.find({
    from: _id,
    isMarkImportant: false,
  });

  if (markImportant.length <= 0) {
    return;
  }

  const totalImportant = Math.round((markImportant.length * markImportantRate) / 100
  );

  if (totalImportant === 0)
    return

  let currentCount = 0;

  for await (let element of markImportant) {
    const account = await findWarmupMailboxActionAccount(element.to);

    if (!account) {
      continue;
    }

    let from = element.from;
    let subject = element.subject

    subject = subject.replaceAll('Re:', '')

    const status = await changeFlag(account, from , subject, Setting.IMPORTANT);
    if (status) {
      await WarmupEmail.findByIdAndUpdate(element._id, {
        isMarkImportant: true,
      });
    }

    currentCount++;

    if (currentCount === totalImportant) return;
  }
}

export async function changeFlag(account, from,  subject, type, messageId = null) {

  const to = account?.email;
  if (!supportsDirectWarmupMailbox(account)) {
    return;
  }
  const fromEmail = await Account.findById({_id: from}, {email: 1})

  try {
    if (supportsDirectWarmupMailbox(account)) {
      if (type === Setting.OPEN) {
        const inboxPath = await resolveMailboxPath(account, "Inbox");
        const search = await searchWarmupMessage(account, inboxPath, {
          to,
          from: fromEmail?.email,
          subject,
          type: "open",
          messageId,
        });
        if (search.length > 0) return true;
        return addWarmupFlags(account, inboxPath, { to, from: fromEmail?.email, subject, messageId }, ['\\Seen']);
      } else if (type === Setting.IMPORTANT) {
        const inboxPath = await resolveMailboxPath(account, "Inbox");
        const search = await searchWarmupMessage(account, inboxPath, {
          to,
          from: fromEmail?.email,
          subject,
          type: "important",
          messageId,
        });
        if (search.length > 0) return true;
        return addWarmupFlags(account, inboxPath, { to, from: fromEmail?.email, subject, messageId }, ['\\Flagged']);
      } else if (type === Setting.SPAM) {
        const inboxPath = await resolveMailboxPath(account, "Inbox");
        const spamPath = await resolveMailboxPath(account, "Spam");
        const search = await searchWarmupMessage(account, spamPath, {
          to,
          from: fromEmail?.email,
          subject,
          messageId,
        });
        if (search.length > 0) {
          await moveWarmupMessage(account, spamPath, inboxPath, {
            to,
            from: fromEmail?.email,
            subject,
            messageId,
          });
          return { status: true, count: 0 };
        }
        return { status: false, count: 1 };
      } else if (type === Setting.Move) {
        const inboxPath = await resolveMailboxPath(account, "Inbox");
        await ensureWarmupMailbox(account, Provider.WarmupLabel);
        const search = await searchWarmupMessage(account, Provider.WarmupLabel, {
          to,
          from: fromEmail?.email,
          subject,
          messageId,
        });
        if (search.length > 0) return true;
        moveToFolder = await moveWarmupMessage(account, inboxPath, Provider.WarmupLabel, {
          to,
          from: fromEmail?.email,
          subject,
          messageId,
        });
        if (moveToFolder) return true;
      }
      return false;
    }
  } catch (err) {
    if (type === Setting.SPAM) {
      return { status: false, count: 0 };
    }
    return false;
  }
}

const getEmailCountFormUserSpam = async ({ account, emailEngineAccountId, messageId }) => {
  try {
    if (!messageId) return;

    if (account && supportsDirectWarmupMailbox(account)) {
      const sentmailBox = await resolveMailboxPath(account, 'Spam');
      const spamCount = await countWarmupMessages(account, sentmailBox, { messageId });
      return { spamCount };
    }
  } catch (err) {
    // console.error(`[ERROR] getEmailCountFormUserSpam failed for MessageID ${messageId}:`, err);
    return { spamCount: 0 };
  }
};

// const getEmailCountFormUserReceived = async ({
//   imapConfig = {},
//   searchParam,
// }) => {
//   imapConfig.logger = false;
//   const client = new ImapFlow(imapConfig);

//   try {
//     await client.connect();
//     const sentmailBoxI = await getMailboxList({ client, mailbox: 'INBOX' });
//     const inboxCount = await getEmailsCount({
//       client,
//       searchParam,
//       mailBox: sentmailBoxI,
//     });
//     const sentmailBoxS = await getMailboxList({ client, mailbox: 'Spam' });
//     const spamCount = await getEmailsCount({
//       client,
//       searchParam,
//       mailBox: sentmailBoxS,
//     });
//     return {
//       inboxCount,
//       spamCount,
//       total: inboxCount + spamCount,
//     };
//   } catch (err) {
//     console.error(`Error with account : ${imapConfig.auth.user}`, err);
//     return {};
//   } finally {
//     client.logout();
//   }
// };

// export async function updateDkimSelector() {
//   const today = new Date();
//   const warmUpSendToday = await WarmupEmail.aggregate([
//     {
//       $match: {
//         $expr: {
//           $and: [
//             {
//               $eq: [
//                 {
//                   $dateToString: {
//                     date: '$sentAt',
//                     format: '%d-%m-%Y',
//                   },
//                 },
//                 {
//                   $dateToString: {
//                     format: '%d-%m-%Y',
//                     date: today,
//                   },
//                 },
//               ],
//             },
//           ],
//         },
//       },
//     },
//     {
//       $project: {
//         from: 1,
//         to: 1,
//         _id: 0,
//         subject: 1,
//       },
//     },
//     {
//       $lookup: {
//         from: 'accounts',
//         let: { toId: '$to' },
//         pipeline: [
//           {
//             $match: {
//               $expr: { $eq: ['$_id', '$$toId'] },
//             },
//           },
//           {
//             $project: {
//               email: 1,
//               _id: 0,
//               warmup: 1,
//             },
//           },
//         ],
//         as: 'toAccount',
//       },
//     },
//     {
//       $unwind: {
//         path: '$toAccount',
//       },
//     },
//     {
//       $lookup: {
//         from: 'accounts',
//         let: { fromId: '$from' },
//         pipeline: [
//           {
//             $match: {
//               $expr: { $eq: ['$_id', '$$fromId'] },
//             },
//           },
//           {
//             $project: {
//               warmup: 1,
//               email: 1,
//               _id: 0,
//             },
//           },
//         ],
//         as: 'fromAccount',
//       },
//     },
//     {
//       $unwind: {
//         path: '$fromAccount',
//       },
//     },
//     {
//       $group: {
//         _id: '$fromAccount.email',
//         subject: {
//           $last: '$subject',
//         },
//         toAccount: {
//           $last: '$toAccount',
//         },
//         fromAccount: {
//           $last: '$fromAccount',
//         },
//       },
//     },
//   ]);
//   for (const iterator of warmUpSendToday) {
//     let toEmail = iterator.toAccount.email;
//     let fromEmail = iterator.fromAccount.email;

//     if (fromEmail.indexOf('+') > -1) {
//       fromEmail = removeStringBetweenPlusAndAt(fromEmail);
//     }
//     if (toEmail.indexOf('+') > -1) {
//       toEmail = removeStringBetweenPlusAndAt(toEmail);
//     }
//     const subject = iterator.subject;
//     const imapConfig = await getAccountImapSettings({
//       email: iterator.toAccount.email,
//     });
//     if (imapConfig) {
//       const data = await getDKIMSelectorFromEmail({
//         imapConfig,
//         searchParam: {
//           subject,
//           on: today,
//           from: fromEmail,
//           to: toEmail,
//         },
//       });
//       if (data?.length) {
//         const uniqArray = _.uniqBy(data, 'domain');
//         for (const iterator of uniqArray) {
//           Domain.findOneAndUpdate(
//             { domain: iterator.domain },
//             { $addToSet: { dkimSelector: iterator.selector } },
//             { upsert: true }
//           ).then((res) => {
//             // console.log(res);
//           });
//         }
//       }
//     }
//   }
// }

export async function updateDkimSelector() {
  await pingSite24x7('updateDkimSelector', Constants.CRON_START);
  const today = new Date();
  const warmUpSendToday = await WarmupEmail.aggregate([
    {
      $match: {
        $expr: {
          $and: [
            {
              $eq: [
                {
                  $dateToString: {
                    date: '$sentAt',
                    format: '%d-%m-%Y',
                  },
                },
                {
                  $dateToString: {
                    format: '%d-%m-%Y',
                    date: today,
                  },
                },
              ],
            },
          ],
        },
      },
    },
    {
      $project: {
        from: 1,
        to: 1,
        _id: 0,
        subject: 1,
      },
    },
    {
      $lookup: {
        from: 'accounts',
        let: { toId: '$to' },
        pipeline: [
          {
            $match: {
              $expr: { $eq: ['$_id', '$$toId'] },
            },
          },
          {
            $project: {
              email: 1,
              _id: 0,
              warmup: 1,
            },
          },
        ],
        as: 'toAccount',
      },
    },
    {
      $unwind: {
        path: '$toAccount',
      },
    },
    {
      $lookup: {
        from: 'accounts',
        let: { fromId: '$from' },
        pipeline: [
          {
            $match: {
              $expr: { $eq: ['$_id', '$$fromId'] },
            },
          },
          {
            $project: {
              warmup: 1,
              email: 1,
              _id: 0,
            },
          },
        ],
        as: 'fromAccount',
      },
    },
    {
      $unwind: {
        path: '$fromAccount',
      },
    },
    {
      $group: {
        _id: '$fromAccount.email',
        subject: {
          $last: '$subject',
        },
        toAccount: {
          $last: '$toAccount',
        },
        fromAccount: {
          $last: '$fromAccount',
        },
      },
    },
  ]);
  for (const iterator of warmUpSendToday) {
    let toEmail = iterator.toAccount.email;
    let fromEmail = iterator.fromAccount.email;
    
    if (fromEmail.indexOf('+') > -1) {
      fromEmail = removeStringBetweenPlusAndAt(fromEmail);
    }
    if (toEmail.indexOf('+') > -1) {
      toEmail = removeStringBetweenPlusAndAt(toEmail);
    }
    const subject = iterator.subject;

    const email = iterator.toAccount.email;
    const account = await Account.findOne({ email });

    if(!isWarmupOperationalAccount(account)){ 
      continue;
    }
    const data = await getDKIMSelectorFromEmail({
        account,
        searchParam: {
          subject,
          on: today,
          from: fromEmail,
          to: toEmail,
        },
      });
    if (data?.length) {
      const uniqArray = _.uniqBy(data, 'domain');
      for (const iterator of uniqArray) {
        Domain.findOneAndUpdate(
          { domain: iterator.domain },
          { $addToSet: { dkimSelector: iterator.selector } },
          { upsert: true }
        ).then((res) => {
          // console.log(`final`,res);
        });
      }
    }
  }
  await pingSite24x7('updateDkimSelector', Constants.CRON_END);
}

// const getDKIMSelectorFromEmail = async ({ imapConfig = {}, searchParam }) => {
//   imapConfig.logger = false;
//   const client = new ImapFlow(imapConfig);

//   try {
//     await client.connect();
//     const inboxMailBox = await getMailboxList({ client, mailbox: 'INBOX' });
//     const spamMailBox = await getMailboxList({ client, mailbox: 'Spam' });
//     let getDkimData = await getEmailDKIMData({
//       client,
//       searchParam,
//       mailBox: inboxMailBox,
//     });
//     if (!getDkimData.length) {
//       getDkimData = await getEmailDKIMData({
//         client,
//         searchParam,
//         mailBox: spamMailBox,
//       });
//     }
//     return getDkimData;
//   } catch (err) {
//     // console.error(`Error with account : ${imapConfig.auth.user}`, err);
//     return {};
//   } finally {
//     await client.logout();
//   }
// };


const getDKIMSelectorFromEmail = async ({ account, emailEngineAccountId, searchParam }) => {
  try {
    if (account && supportsDirectWarmupMailbox(account)) {
      return getWarmupDkimSelectors(account, searchParam);
    }
    return [];
  } catch (err) {
    rollbar.error(`Error with account warmup DKIM lookup`, err);
    return {};
  } 
};

// const getEmailDKIMData = async function ({ client, searchParam, mailBox }) {
//   let lock = await client.getMailboxLock(mailBox);
//   try {
//     let dkimSelector = [];
//     const uids = await client.search(searchParam);
//     for (const uid of uids) {
//       const message = await client.fetchOne(uid, {
//         envelope: true,
//         headers: true,
//       });
//       const headerString = message.headers?.toString('utf-8');
//       console.log(`header`, headerString)
//       //get dkim signature
//       const dkimSelectorPattern = /DKIM-Signature:[\s\S]*?s=([^;\s]+)/i;

//       // Match the selector using the pattern
//       const match = headerString.match(dkimSelectorPattern);
//       console.log(`match`, match)
//       const sValue = match ? match[1].trim() : null;
//       console.log(`sv`, sValue)
//       const domain = getDomainFromEmail(message.envelope.from[0].address);
//       const data = {
//         domain: domain,
//         selector: sValue,
//       };
//       console.log(`data`, data)
//       dkimSelector.push(data);
//     }

//     return dkimSelector;
//   } catch (err) {
//     // console.error('Error:', err);
//   } finally {
//     lock.release();
//   }
// };

const getEmailDKIMData = async function ({ emailEngineAccountId, searchParam, mailBox }) {
  try {
    let dkimSelector = [];
    const {subject, from, to} = searchParam
    const uids = await emailEngineApi.apiRequestForSearchMesssag(emailEngineAccountId, mailBox, to, from,  subject)
    for (const uid of uids) {
      const textId = uid?.text?.id
      const message = await emailEngineApi.apiRequestForMesssagesInfo(emailEngineAccountId, textId);

      const dkimSignatureHeader = message?.headers['dkim-signature'][0];

      const dkimSignatureMatch = dkimSignatureHeader.match(/d=([^\s;]+)/);
      const domain = dkimSignatureMatch ? dkimSignatureMatch[1] : null;
      
      const dkimSignatureSMatch = dkimSignatureHeader.match(/s=([^\s;]+)/);
      const sValue = dkimSignatureSMatch ? dkimSignatureSMatch[1] : null;

      const data = {
        domain: domain,
        selector: sValue,
      };
      dkimSelector.push(data);
    }
    return dkimSelector;
  } catch (err) {
    console.error('Error:', err);
    rollbar.error('getEmailDKIMData:', err);
  } 
};

export const updateSentReceivedCountStat = async () => {
  await pingSite24x7('updateSentReceivedCountStat', Constants.CRON_START);
  // console.log("starting warmup stats crunching");
  const startDate = new Date();
  startDate.setHours(0, 0, 0, 0);
  const endDate = new Date();
  endDate.setHours(23, 59, 59, 999);

  try {
    const getCount = await WarmupEmail.aggregate([
      {
        $match: { sentAt: { $gt: startDate, $lt: endDate } },
      },
      {
        $facet: {
          sentArray: [
            {
              $match: { inReplyTo: { $exists: false } },
            },
            {
              $group: {
                _id: "$from",
                count: { $sum: 1 }
              }
            }
          ],
          replyArray: [
            {
              $match: { inReplyTo: { $exists: true, $ne: null } },
            },
            {
              $group: {
                _id: "$from",
                count: { $sum: 1 }
              }
            }
          ],
          receivedArray: [
            {
              $match: {
                $or: [
                  { isMoved: true },
                  { isOpen: true },
                  { isSpamProtect: true },
                  { isMarkImportant: true },
                  { isSpamRescued: true },
                ],
              },
            },
            {
              $group: {
                _id: "$to",
                count: { $sum: 1 }
              }
            }
          ],
          spamRescuedArray: [
            { $match: { isSpamRescued: true } },
            {
              $group: {
                _id: "$to",
                count: { $sum: 1 }
              }
            }
          ]
        }
      }
    ])
    if (getCount.length) {
      const sentArray = getCount[0].sentArray;
      const replyArray = getCount[0].replyArray;
      const ReceivedArray = getCount[0].receivedArray;
      const spamRescuedArray = getCount[0].spamRescuedArray;

      await Promise.all([
        updateCountStats(sentArray, 'sent_count', startDate, endDate),
        updateCountStats(replyArray, 'reply_count', startDate, endDate),
        updateCountStats(ReceivedArray, 'received_count', startDate, endDate),
        updateCountStats(spamRescuedArray, 'spam_count', startDate, endDate),
        updateCountStats(spamRescuedArray, 'spam_rescued_count', startDate, endDate),
      ]);


      // const [sentArray, receivedArray] = getCount[0];

      // for (let sent of sentArray) {
      //   const account = await Account.findOne({ _id: sent._id }).select('email');
      //   if (account) {
      //     const query = { email: account.email, emailId: sent._id, createdAt: { $gte: startDate, $lte: endDate } };
      //     // console.log("warmup stats crunching::::update sent count:::222222");
      //     const update = { $set: { [`sent_count`]: sent.count } };  // change to inc before deployment
      //     await accountStatFindOneAndUpdate(query, update);
      //   }
      // }
      // for (let received of ReceivedArray) {
      //   const account = await Account.findOne({ _id: received._id }).select('email');
      //   if (account) {
      //     const query = { email: account.email, emailId: received._id, createdAt: { $gte: startDate, $lte: endDate } };
      //     // console.log("warmup stats crunching::::update received count:::33333");
      //     const update = { $set: { [`received_count`]: received.count } };
      //     await accountStatFindOneAndUpdate(query, update);
      //   }
      // }

    }

    const setGetStats = await AccountWarmupStats.find({ createdAt: { $gt: startDate, $lt: endDate } })
        .select(["_id", "sent_count", "spam_count"])
        .exec();

      await Promise.all(setGetStats.map(async iterator => {
        const inboxCount = iterator.sent_count - iterator.spam_count;
        if (inboxCount > 0) {
          await accountStatFindOneAndUpdate({ _id: iterator._id }, { $set: { inbox_count: inboxCount } });
        }
      }));
  
    // const setGetStats = await AccountWarmupStats.find({ createdAt: { $gt: startDate, $lt: endDate } }).select(["sent_count", "spam_count"]).exec();

    // for (const iterator of setGetStats) {
    //   const query = { _id: iterator._id, };
    //   const inboxCount = iterator.sent_count - iterator.spam_count;
    //   if (inboxCount > 0) {
    //     // console.log("warmup stats crunching::::update inbox count:::44444");
    //     const update = { $set: { [`inbox_count`]: inboxCount } };
    //     await accountStatFindOneAndUpdate(query, update);
    //   }
    // }
  } catch (error) {
    console.error("Error in updateSentReceivedCountStat:", error);
    // Handle or log the error appropriately
  }
  await pingSite24x7('updateSentReceivedCountStat', Constants.CRON_END);
}

async function updateCountStats(array, fieldName, startDate, endDate) {
  await Promise.all(array.map(async item => {
    const account = await Account.findOne({ _id: item._id }).select('email');
    if (account) {
      const query = {
        email: account.email,
        emailId: item._id,
        createdAt: { $gte: startDate, $lte: endDate }
      };
      const update = { $set: { [fieldName]: item.count } };
      await accountStatFindOneAndUpdate(query, update);
    }
  }));
}


export async function addtoBlocklist(docs = []) {
  try {
    if (!docs.length) return 0;

    const ops = docs.map((doc) => {
      const filter = { workspaceId: doc.workspaceId };
      if (doc.listType === 'email') {
        filter.email = doc.email;
        filter.listType = 'email';
      } else {
        filter.domain = doc.domain;
        filter.listType = 'domain';
      }

      return {
        updateOne: {
          filter,
          update: { $setOnInsert: doc },
          upsert: true,
        },
      };
    });

    const result = await WarmupBlocklist.bulkWrite(ops, { ordered: false });
    return result.upsertedCount;
  } catch (error) {
    return false;
  }
}

export async function fetchExistingBlocklistEmails(userId){
  try {
    const blocklistRecords = await WarmupBlocklist.findAll({
      createdBy: userId,
      listType: "email"
    });

    return blocklistRecords.map(record => record.email);
  } catch (error) {
    console.error("Error fetching existing blocklist emails:", error);
    rollbar.error("Error fetching existing blocklist emails:", error);
    throw new Error('Error fetching existing blocklist emails');
  }
}

export async function fetchExistingBlocklistDomains(userId){
  try {
    const blocklistRecords = await WarmupBlocklist.find({
       createdBy: userId,
       listType: "domain"
    });

    return blocklistRecords.map(record => record.email);
  } catch (error) {
    console.error("Error fetching existing blocklist domains:", error);
    rollbar.error("Error fetching existing blocklist domains:", error);
    throw new Error('Error fetching existing blocklist domains');
  }
}

export async function fetchGoogleSheet(link) {
  try {
    const url = new URL(link);
    url.hash = "";
    url.pathname = url.pathname.replace("edit", "gviz/tq");
    const response = await fetch(url.toString());
    const responseText = await response.text();

    const responseJSON = JSON.parse(
      responseText.replace("/*O_o*/\ngoogle.visualization.Query.setResponse(", "").replace(");", "")
    );

    const rows = [];
    responseJSON.table.rows.forEach(function (row) {
      const rowArray = [];
      row.c.forEach(function (prop) {
        prop?.v && rowArray.push(prop.v);
      });
      rows.push(rowArray[0]);
    });

    return rows;
  } catch (error) {
    // console.log(error);
    rollbar.error(error);
    return false;
  }
}

export async function getBlockList(query, options) {
  return WarmupBlocklist.paginate(query, options);
}

export async function getGlobalBlockList(query, options) {
  return GlobalBlocklist.paginate(query, options);
}

export async function getBlockListEmailByUser(workspaceId) {
  try {
    const blockLeads = await WarmupBlocklist.aggregate([
      {
        $match: { 
          workspaceId: new mongoose.Types.ObjectId(workspaceId),
          listType: 'email' 
        }
      },
      {
        $group: {
          _id: null,
          emails: { $push: '$email' }
        }
      },
      {
        $project: {
          _id: 0,
          emails: 1
        }
      }
    ]);

    return blockLeads.length > 0 ? blockLeads[0].emails : [];
  } catch (error) {
    console.error('Error retrieving blocked emails:', error);
    rollbar.error('Error retrieving blocked emails:', error);
  }
}

export async function getBlockedEmails(workspaceId, emailList) {
  try {
    const blockedEmails = await WarmupBlocklist.find({
      workspaceId: new mongoose.Types.ObjectId(workspaceId),
      listType: 'email',
      email: { $in: emailList },
    }).select('email -_id');

    return blockedEmails.map((doc) => doc.email);
  } catch (error) {
    console.error('Error retrieving blocked emails:', error);
    return [];
  }
}

export async function getBlockedDomains(workspaceId, domainList) {
  try {
    // Normalize all domains in the input list for comparison
    const normalizedDomainList = domainList.map(domain => normalizeDomain(domain));
    
    // Get all blocked domains for this workspace
    const allBlockedDomains = await WarmupBlocklist.find({
      workspaceId: new mongoose.Types.ObjectId(workspaceId),
      listType: 'domain',
    }).select('domain -_id');
    
    // Normalize stored domains and check if any match the normalized input list
    const blockedDomains = allBlockedDomains.filter(doc => {
      const normalizedStored = normalizeDomain(doc.domain);
      return normalizedDomainList.includes(normalizedStored);
    });
    
    return blockedDomains.map((doc) => doc.domain);
  } catch (error) {
    console.error('Error retrieving global blocked domains:', error);
    return [];
  }
}

export async function getBlockedGlobalEmails(emailList) {
  try {
    const blockedEmails = await GlobalBlocklist.find({
      email: { $in: emailList },
      listType: 'email',
    }).select('email -_id');

    return blockedEmails.map((doc) => doc.email);
  } catch (error) {
    console.error('Error retrieving global blocked emails:', error);
    return [];
  }
}

export async function getBlockedGlobalDomains(domainList) {
  try {
    // Normalize all domains in the input list for comparison
    const normalizedDomainList = domainList.map(domain => normalizeDomain(domain));
    
    // Get all global blocked domains
    const allBlockedDomains = await GlobalBlocklist.find({
      listType: 'domain',
    }).select('domain -_id');
    
    // Normalize stored domains and check if any match the normalized input list
    const blockedDomains = allBlockedDomains.filter(doc => {
      const normalizedStored = normalizeDomain(doc.domain);
      return normalizedDomainList.includes(normalizedStored);
    });

    return blockedDomains.map((doc) => doc.domain);
  } catch (error) {
    console.error('Error retrieving global blocked domains:', error);
    return [];
  }
}

export async function getBlockListDomainByUser(workspaceId) {
  try {
    const blockDomains = await WarmupBlocklist.aggregate([
      {
        $match: { 
          workspaceId: new mongoose.Types.ObjectId(workspaceId),
          listType: 'domain' 
        }
      },
      {
        $group: {
          _id: null,
          domains: { $push: '$domain' }
        }
      },
      {
        $project: {
          _id: 0,
          domains: 1
        }
      }
    ]);

    // Normalize all domains to ensure www and non-www versions are treated the same
    const domains = blockDomains.length > 0 ? blockDomains[0].domains : [];
    return domains.map(domain => normalizeDomain(domain));
  } catch (error) {
    console.error('Error retrieving blocked domains:', error);
    rollbar.error('Error retrieving blocked domains:', error);
    throw error;
  }
}

export async function getGlobalBlockListData() {
  try {
    const blockLeads = await GlobalBlocklist.aggregate([
      {
        $match: {
          $or: [
            { email: { $exists: true, $ne: null } },
            { domain: { $exists: true, $ne: null } }
          ]
        }
      },
      {
        $group: {
          _id: null,
          emails: { $push: '$email' },
          domains: { $push: '$domain' }
        }
      },
      {
        $project: {
          _id: 0,
          emails: {
            $filter: {
              input: '$emails',
              as: 'email',
              cond: { $ne: ['$$email', null] }
            }
          },
          domains: {
            $filter: {
              input: '$domains',
              as: 'domain',
              cond: { $ne: ['$$domain', null] }
            }
          }
        }
      }
    ]);

    if (blockLeads.length > 0) {
      // Normalize all domains to ensure www and non-www versions are treated the same
      const normalizedDomains = blockLeads[0].domains.map(domain => normalizeDomain(domain));
      return {
        emails: blockLeads[0].emails,
        domains: normalizedDomains
      };
    } else {
      return { emails: [], domains: [] };
    }
  } catch (error) {
    console.error('Error retrieving blocked data:', error);
    rollbar.error('Error retrieving blocked data:', error);
    return { emails: [], domains: [] };
  }
}

export async function deleteBlockList({ list, deleteAll, listType, workspaceId }) {
  const query = deleteAll
    ? { workspaceId, ...(listType && { listType }), ...(list?.length && { _id: { $nin: list } }) }
    : { _id: { $in: list }, workspaceId };

  return WarmupBlocklist.deleteMany(query);
}

export async function searchEmailInBlocklist(email, workspaceId) {
  const normalizedWorkspaceId =
    workspaceId && typeof workspaceId === "object"
      ? workspaceId._id || (typeof workspaceId.id === "string" ? workspaceId.id : workspaceId?.toString?.())
      : workspaceId;

  if (!email || !normalizedWorkspaceId) return false;

  const docCount = await WarmupBlocklist.countDocuments(
    {
      email,
      workspaceId: normalizedWorkspaceId
    }
  );
  if (docCount > 0)
    return true
  else
    return false;
}



// export async function processWarmup(warmupLimit, totalEmailSent) {

//   const startTime = "05:00:00";
//   const endTime = "20:00:00";

//   // Calculate the time difference in seconds between startTime and endTime
//   const start = new Date();
//   start.setHours(parseInt(startTime.split(":")[0], 10));
//   start.setMinutes(parseInt(startTime.split(":")[1], 10));
//   start.setSeconds(parseInt(startTime.split(":")[2], 10));

//   const end = new Date();
//   end.setHours(parseInt(endTime.split(":")[0], 10));
//   end.setMinutes(parseInt(endTime.split(":")[1], 10));
//   end.setSeconds(parseInt(endTime.split(":")[2], 10));

//   const timeDifferenceInSeconds = (end - start) / 1000; // Convert milliseconds to seconds

//   // Calculate the time interval between each number
//   const timeInterval = timeDifferenceInSeconds / warmupLimit;

//   const processTime = [];

//   // Print numbers evenly distributed within the specified time range
//   for (let i = 0; i < warmupLimit; i++) {
//     const currentTime = new Date(start.getTime() + i * timeInterval * 1000); // Convert seconds back to milliseconds
//     const hours = currentTime.getHours();
//     const minutes = currentTime.getMinutes();
//     const seconds = currentTime.getSeconds();
//     const formattedTime = `${hours.toString().padStart(2, '0')}:${minutes.toString().padStart(2, '0')}:${seconds.toString().padStart(2, '0')}`;
//     processTime.push(currentTime.toISOString())
//   }

//   if (new Date() >= new Date(processTime[totalEmailSent])) {
//     return true;
//   } else {
//     return false;
//   }
// }

export async function processWarmup(warmupLimit, totalEmailSent, account) {
  const rawTimezone = account.workspaceId?.timezone || 'UTC';
  const userTimezone = rawTimezone.split(' ')[0];
  const startConfig = parseWarmupWindowTime(WARMUP_WINDOW_START_HHMM, 5, 0);
  const endConfig = parseWarmupWindowTime(WARMUP_WINDOW_END_HHMM, 19, 30);

  const now = momentTZ().tz(userTimezone);
  const startTime = now
    .clone()
    .set({ hour: startConfig.hour, minute: startConfig.minute, second: 0, millisecond: 0 });
  const endTime = now
    .clone()
    .set({ hour: endConfig.hour, minute: endConfig.minute, second: 0, millisecond: 0 });

  if (now.isBefore(startTime) || now.isAfter(endTime)) {
    // Outside warmup hours
    // console.log(`[Warmup] ${account.email} | Outside warmup hours | Time: ${now.format('HH:mm')} | Window: 05:00-19:30 ${userTimezone}`);
    return false;
  }

  const timeDifferenceInSeconds = endTime.diff(startTime, 'seconds');
  const timeInterval = timeDifferenceInSeconds / (warmupLimit * 1.1);

  const processTime = [];

  for (let i = 0; i < warmupLimit; i++) {
    const currentTime = startTime.clone().add(i * timeInterval, 'seconds');
    processTime.push(currentTime);
  }

  const nextEmailTime = processTime[totalEmailSent];
  const isReady = now.isSameOrAfter(nextEmailTime);

  // Schedule Info
  // console.log(`[Warmup] ${account.email} | TZ: ${userTimezone} | Now: ${now.format('HH:mm')} | Next: ${nextEmailTime?.format('HH:mm') || 'Done'} | Ready: ${isReady}`);

  if (isReady) {
    return true;
  } else {
    return false;
  }
}

export async function createBlocklist(email, user, workspace) {
  return WarmupBlocklist.create({ email, type: blocklistImportType.Manual, createdBy: user, workspaceId: workspace, listType: 'email' })
}

export async function createGlobalBlocklist(email, reason = "Multiple delivery failures") {
  try {
    const existing = await GlobalBlocklist.findOne({ email });
    
    if (existing) {
      return existing;
    }

    const blocklist = await GlobalBlocklist.create({
      email: email,
      type: blocklistImportType.Manual,
      listType: 'email'
    });

    const account = await Account.findOne({ email }).select('createdBy _id').lean();
    
    if (account) {
      await ActivityLog.create({
        createdBy: account.createdBy,
        accountId: account._id,
        logMessage: `Email ${email} added to global blocklist: ${reason}`,
        timestamp: new Date()
      });
    }
    
    return blocklist;
    
  } catch (error) {
    console.error(`Error adding to global blocklist: ${email}`, error);
    rollbar.error(`Error adding ${email} to global blocklist`, error);
    throw error;
  }
}

export async function createWarmupBounceGlobalBlocklist(
  email,
  reason = "Warmup hard bounce - invalid recipient"
) {
  try {
    const existing = await GlobalBlocklist.findOne({
      email,
      listType: 'warmup_bounce',
    });

    if (existing) {
      return existing;
    }

    const blocklist = await GlobalBlocklist.create({
      email,
      type: blocklistImportType.Manual,
      listType: 'warmup_bounce',
    });

    const account = await Account.findOne({ email }).select('createdBy _id').lean();

    if (account) {
      await ActivityLog.create({
        createdBy: account.createdBy,
        accountId: account._id,
        logMessage: `Email ${email} added to warmup bounce blocklist: ${reason}`,
        timestamp: new Date(),
      });
    }

    return blocklist;
  } catch (error) {
    console.error(`Error adding to warmup bounce blocklist: ${email}`, error);
    rollbar.error(`Error adding ${email} to warmup bounce blocklist`, error);
    throw error;
  }
}

export async function manuallyDisableWarmupAccount(email, reason) {
  try {
    const account = await Account.findOne({ email })
      .select('_id email createdBy warmup');
    
    if (!account) {
      return { success: false, message: 'Account not found' };
    }

    await Account.updateOne(
      { email: email },
      { 
        $set: { 
          "warmup.warmupDisable": true,
          "warmup.status": WarmupStatus.Paused,
          "warmup.error": reason
        }
      }
    );

    await createWarmupBounceGlobalBlocklist(email, reason);

    await ActivityLog.create({
      createdBy: account.createdBy,
      accountId: account._id,
      logMessage: `Warmup manually disabled for ${email}: ${reason}`,
      timestamp: new Date()
    });

    return { success: true, message: 'Warmup disabled successfully' };
    
  } catch (error) {
    console.error(`Error manually disabling warmup for ${email}:`, error);
    rollbar.error(`Error manually disabling warmup for ${email}`, error);
    throw error;
  }
}

export async function bulkDisableProblematicWarmupAccounts() {
  try {
    const problematicRecipients = await ErrorLog.aggregate([
      { 
        $match: { 
          type: "Bounce",
          timestamp: { $gte: moment().subtract(14, 'days').toDate() }
        }
      },
      { 
        $group: { 
          _id: "$to", 
          bounceCount: { $sum: 1 },
          lastBounce: { $max: "$timestamp" },
          errorMessages: { $push: "$errorMessage" }
        }
      },
      { $match: { bounceCount: { $gte: 5 } }},
      { $sort: { bounceCount: -1 }}
    ]);

    let successCount = 0;
    let skipCount = 0;
    let errorCount = 0;

    for (const recipient of problematicRecipients) {
      const email = recipient._id;
      const bounceCount = recipient.bounceCount;
      
      try {
        const account = await Account.findOne({ email })
          .select('_id email createdBy warmup');
        
        if (!account) {
          skipCount++;
          continue;
        }

        if (account.warmup?.warmupDisable) {
          skipCount++;
          continue;
        }

        const reason = `Auto-disabled: ${bounceCount} bounces in 14 days`;

        await Account.updateOne(
          { email: email },
          { 
            $set: { 
              "warmup.warmupDisable": true,
              "warmup.status": WarmupStatus.Paused,
              "warmup.error": reason
            }
          }
        );

        await createWarmupBounceGlobalBlocklist(email, reason);

        await ActivityLog.create({
          createdBy: account.createdBy,
          accountId: account._id,
          logMessage: `Warmup auto-disabled for ${email} due to ${bounceCount} bounces in 14 days`,
          timestamp: new Date()
        });

        successCount++;

      } catch (error) {
        rollbar.error(`Error disabling ${email}`, error);
        errorCount++;
      }
    }

    return {
      totalProcessed: problematicRecipients.length,
      successCount,
      skipCount,
      errorCount,
      timestamp: new Date()
    };

  } catch (error) {
    console.error('❌ Error in bulk disable:', error);
    rollbar.error('Bulk disable failed', error);
    throw error;
  }
}

export async function warmupStop() {
  await pingSite24x7('warmupStop', Constants.CRON_START);
  const users = await WorkspacePlan.find({
    freeTrialExpiresAt: { $lt: moment().toDate() },
    "subscription.sendingWarmup": null
  }).select('user')

  const ids = users.map((user) => user.user._id)

  const data = await Account.updateMany({
    createdBy: { $in: ids }
  }, {
    status: AccountStatus.Paused,
    "warmup.status": WarmupStatus.Paused
  }, { new: true })
  // users.forEach(async (user) => {
  //   await generateIntercomEvent(
  //     user.email,
  //     Constants.WARMUP_STOP,
  //     {},
  //     user._id
  //   );
  // });
  await pingSite24x7('warmupStop', Constants.CRON_END);
  return true
}

export async function fetchEmailEngineQueue() {
  try {
    const emailEngineInstances = await EmailEngine.find();
    const jobs = [];
    for (const instance of emailEngineInstances) {
      const accessToken = instance?.accessToken;
      const url = `${instance?.ip}/v1/settings/queue/submit`;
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
      const data = response?.data?.jobs;
      jobs.push(data);
    }
    return jobs;
  } catch (error) {
    throw new Error(`Failed to fetch data: ${error.message}`);
  }
}

export async function removeQueuedEmails() {
  await pingSite24x7('removeQueuedEmails', Constants.CRON_START);
  try{
    const emailEngineQueues = await fetchEmailEngineQueue();
    const sum = emailEngineQueues.reduce((acc, queue) => {
      return acc + (queue?.delayed || 0) + (queue?.waiting || 0) + (queue?.active || 0);
    }, 0);
      
    if(sum < 200) {
      try {
        try{
          await removeQueuedWarmup();
        } catch(error){
         throw error;
        }
        try{
          await removeQueuedCampaigns();
        } catch(error){
         throw error;
        }
      } catch (error) {
        console.error("Error while retrieving  data:", error);
        rollbar.error("Error while retrieving  data:", error);
        throw error;
      }
    }
  } catch(error){
    throw error;
  }
  await pingSite24x7('removeQueuedEmails', Constants.CRON_END);
}

export async function removeQueuedWarmup() {
  try{
      const currentDate = new Date();
      const sixtyMinutesAgo = new Date(currentDate - 60 * 60 * 1000);
      // const startOfDay = new Date(currentDate.getFullYear(), currentDate.getMonth(), currentDate.getDate());
        const queuedWarmupEntries = await QueuedWarmup.find({
          sentAt: {
            $lt: sixtyMinutesAgo,
            // $gte: startOfDay
          }
        }).sort({ sentAt: -1 });
        // console.log("QueuedWarmup data for the current date with time more than 60 minutes ago:", queuedWarmupEntries.length);
         await QueuedWarmup.deleteMany({
          _id: { $in: queuedWarmupEntries.map(entry => entry._id) }
        });
      } catch (error) {
        console.error("Error while retrieving QueuedWarmup data:", error);
        rollbar.error("Error while retrieving QueuedWarmup data:", error);
        throw error;
      }
}

export async function removeQueuedCampaigns() {
  try {
    const currentDate = new Date();
    // 1 hour ago
    const oneHourAgo = new Date(currentDate - 60 * 60 * 1000);
    // 3 months ago
    const threeMonthsAgo = new Date();
    threeMonthsAgo.setMonth(threeMonthsAgo.getMonth() - 3);

    const BATCH_SIZE = 500;
    const MAX_ITERATIONS = 1000; // Safety limit
    let iterations = 0;

    while (iterations < MAX_ITERATIONS) {
      const queuedCampaignEntries = await QueueCampaign.find(
        {
          createdAt: {
            $lt: oneHourAgo,
            $gte: threeMonthsAgo
          }
        },
        { _id: 1, lead_id: 1 } // Project only needed fields
      )
        .sort({ createdAt: 1 })
        .limit(BATCH_SIZE)
        .lean(); // Use lean() for faster read-only queries

      if (queuedCampaignEntries.length === 0) {
        break;
      }

      const leadIds = [...new Set(queuedCampaignEntries.map(c => c.lead_id))];
      const campaignIds = queuedCampaignEntries.map(c => c._id);

      await LeadsCampaign.updateMany(
        { _id: { $in: leadIds } },
        { $set: { isRead: false } }
      );

      const deleteResult = await QueueCampaign.deleteMany({ _id: { $in: campaignIds } });

      // If nothing was deleted, break to avoid infinite loop
      if (!deleteResult || deleteResult.deletedCount === 0) {
        console.error("removeQueuedCampaigns: No records deleted, breaking to avoid infinite loop.");
        break;
      }

      iterations++;
    }

    if (iterations === MAX_ITERATIONS) {
      console.error("removeQueuedCampaigns: Reached max iterations, possible stuck state.");
      rollbar.error("removeQueuedCampaigns: Reached max iterations, possible stuck state.");
    }

  } catch (error) {
    console.error("Error while retrieving QueuedCampaign data:", error);
    rollbar.error("Error while retrieving QueuedCampaign data:", error);
    throw error;
  }
}

export async function removeWarmupEmails() {
  try {
    const batchSize = 1000;
    let skip = 0;
    const TenDaysAgo = new Date();
    TenDaysAgo.setDate(TenDaysAgo.getDate() - 10);
    let hasMoreAccounts = true;

    while (hasMoreAccounts) {
      const accounts = await Account.find({
        status: { $ne: 'connected' }
      })
      .skip(skip)
      .limit(batchSize);

      if (accounts.length === 0) {
        hasMoreAccounts = false;
        break;
      }

      console.log(`Processing batch of accounts, count:`, accounts.length);

      const results = await Promise.allSettled(
        accounts.map(async (account) => {
          const latestEmail = await WarmupEmail.findOne({
            from: account._id,
          }).sort({ sentAt: -1 });

          if (latestEmail && latestEmail.sentAt <= TenDaysAgo) {
            await WarmupEmail.deleteMany({
              from: account._id,
            });
            console.log(`Warmup emails deleted for account ${account._id}`);
          } 
        })
      );

      console.log('Batch promises settled:', results.length);
      skip += batchSize;
    }
    console.log('All batches processed');
  } catch (error) {
    console.error("Error while retrieving Warmup data:", error);
    throw error;
  }
}

