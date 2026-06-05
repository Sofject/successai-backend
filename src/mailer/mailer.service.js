import { EmailClient } from '@azure/communication-email';
import path from 'path';
import HttpErrors from "http-errors";
import logger from '../common/utils/logger.js';
import fs from 'fs/promises';
import Handlebars from 'handlebars';
import { fileURLToPath } from 'url';
import * as tokenService from '../token/token.service.js';
import { Resend } from 'resend';
import rollbar from '../common/utils/rollbar.js';
import { getPartnerDetailsByUserId } from '../whitelabel/partners/details/service.js';
import User from '../user/models/user.model.js';
import { sendEmailEngineMail } from '../common/utils/emailEngineMail.js';
import Account from '../account/models/account.model.js';
import smtp from '../whitelabel/smtp/model.js'
import moment from 'moment';
import Bottleneck from 'bottleneck';

const resend = new Resend(process.env.RESEND_API_KEY);

const limiter = new Bottleneck({
  maxConcurrent: 1,
  minTime: 1000,
  reservoir: 2,
  reservoirRefreshAmount: 2,
  reservoirRefreshInterval: 1000,
});

const MAIL_MAX_RETRIES = 3;
const MAIL_RETRY_BASE_DELAY = 1000;

async function sendMail({ to, subject, template, context }, htmlContent = null) {
  for (let attempt = 0; attempt < MAIL_MAX_RETRIES; attempt++) {
    try {
      return await limiter.schedule(async () => {
        const data = await resend.emails.send({
          from: process.env.RESEND_FROM,
          to: [to],
          subject,
          html: htmlContent ? Handlebars.compile(htmlContent)(context) : await renderTemplate(template, context),
        });
      
        if (!data || data.error) {
          const errorMessage = data?.error?.message || 'Unknown email sending error';
          if (data?.error?.name === 'validation_error') {
            throw new HttpErrors.InternalServerError(errorMessage);
          } else {
            throw new HttpErrors.ServiceUnavailable(errorMessage);
          }
        }
      
        return data;
      });
    } catch (error) {
      const isTransient = HttpErrors.isHttpError(error) && error.status === 503;
      const hasRetriesLeft = attempt < MAIL_MAX_RETRIES - 1;

      if (isTransient && hasRetriesLeft) {
        const delay = MAIL_RETRY_BASE_DELAY * Math.pow(2, attempt) + Math.random() * 500;
        logger.warn(`sendMail attempt ${attempt + 1} failed (ServiceUnavailable). Retrying in ${Math.round(delay)}ms...`);
        await new Promise((resolve) => setTimeout(resolve, delay));
        continue;
      }

      throw new HttpErrors.ServiceUnavailable(error.message || 'Failed to send email');
    }
  }
}

// async function sendMail({ to, subject, template, context }) {
//   const emailClient = new EmailClient(process.env.SMTP_CONNECTION_STRING);

//   const htmlContent = await renderTemplate(template, context);

//   const message = {
//     senderAddress: process.env.SMTP_FROM,
//     content: {
//       subject,
//       html: htmlContent,
//     },
//     recipients: {
//       to: [
//         {
//           address: to,
//         },
//       ],
//     },
//   };

//   const poller = await emailClient.beginSend(message);
//   const info = await poller.pollUntilDone();

//   return info;
// }

async function renderTemplate(template, context) {
  const __filename = fileURLToPath(import.meta.url);
  const __dirname = path.dirname(__filename);
  const templatePath = path.join(__dirname, 'templates', `${template}.hbs`);
  const content = await fs.readFile(templatePath, 'utf-8');
  const htmlContent = Handlebars.compile(content)(context);
  return htmlContent;
}

function normalizeUrl(url) {
  if (!url) return '';
  url = url.trim();
  if (!/^https?:\/\//i.test(url)) {
    url = `https://${url}`;
  }
  return url;
}

async function getCompanyThemeDetails(user) {
  const userId = user?.partnerAccountId ?? user?._id;
  let partnerDetails = null
  if (user?.partnerAccountId || user?.isPartner) {
    partnerDetails = await getPartnerDetailsByUserId(userId);
  }
  const customDomainName = partnerDetails?.customDomain?.name?.trim();

  const finalUrl = normalizeUrl(customDomainName) || process.env.FRONTEND_URL
  const path = user?.isPartner || user?.partnerAccountId ? 'w-reset-password' : 'reset-password';
  const token = user?.passwordResetToken || (user?.isPartner || !user?.partnerAccountId ? user?.id : user?.partnerAccountId);
  const link = `${finalUrl}/${path}?token=${token}`
  const verifyReplyEmailUrl = normalizeUrl(customDomainName) || process.env.BASE_URL
  
  const isPartnerDarkLogoFound = partnerDetails?.theme?.logoDark?.split('/').pop() !== 'null'
  const parnerLogo = isPartnerDarkLogoFound ? partnerDetails?.theme?.logoDark : partnerDetails?.theme?.logo
  const emailTemplate = partnerDetails?.emailTemplate
  return {
    companyName: partnerDetails?.theme?.companyName || 'Success.ai',
    companyLogo: parnerLogo || 'https://res.cloudinary.com/dbxskvrgs/image/upload/v1695622925/Success.ai/Screenshot_2023-09-25_115143_brsubd.png',
    supportEmail: partnerDetails?.theme?.supportEmail || 'support@success.ai',
    mainColor: partnerDetails?.theme?.colors?.main || "#216fed",
    contrastTextColor: partnerDetails?.theme?.colors?.contrastText || "#FFFFFF",
    primaryTextColor: partnerDetails?.theme?.colors?.primaryText || "#28287B",
    link: link,
    domain: finalUrl,
    verifyReplyEmailUrl: verifyReplyEmailUrl,
    emailTemplate:emailTemplate
  };
}

export async function sendEmailVerificationMail(user) {
  const token = tokenService.generateLoginToken(user._id);
  const { companyName, companyLogo, supportEmail, mainColor, contrastTextColor, primaryTextColor } = await getCompanyThemeDetails(user);
  const link = `${process.env.CLIENT_APP_VERIFY_AUTH_URL}?token=${token}&skipUpdate=true`;

  const template = 'email-verification'
  const subject = `Verify your ${companyName} account`
  const context = {
    link,
    companyName,
    companyLogo,
    supportEmail,
    mainColor,
    primaryTextColor,
    contrastTextColor
  }

  if (user.isPartner || user.partnerAccountId) {
    const whiteLabelPartnerId = user.isPartner ? user._id : user.partnerAccountId;
    await sendCustomSMTPMail(whiteLabelPartnerId, user.email, template, context, subject);
  } else {
    await sendMail({
      to: user.email,
      subject: subject,
      template: template,
      context: context,
    });
  }

  logger.info(`Email verification mail sent to ${user.email}`);
}

export async function sendErrorsCampaignStatsMail(user, body, userCampaigns = null) {
  const { companyName, companyLogo, supportEmail, mainColor } = await getCompanyThemeDetails(user);
  const context = {
    companyName,
    companyLogo,
    supportEmail,
    mainColor,
    body
  }
  const template = 'camp-error-stats'
  const subject = 'Campaign Error Notification'
  if (user.isPartner || user.partnerAccountId) {
    const whiteLabelPartnerId = user.isPartner ? user._id : user.partnerAccountId;
    await sendCustomSMTPMail(whiteLabelPartnerId, user.email, template, context, subject);
  } else {
    await sendMail({
      to: user.email,
      subject: subject,
      template: template,
      context: context,
    });
  }

  for (let campaign of userCampaigns) {
    campaign.campainErrorEmailSent = true;
    campaign.save();
  }
  logger.info(`Campaign error notification mail sent to ${user.email}`);
}

export async function sendForgotPasswordMail(user) {
  const { companyName, companyLogo, supportEmail, mainColor, contrastTextColor, primaryTextColor, link } = await getCompanyThemeDetails(user);

  const template = "reset-password"
  const subject = `Reset your ${companyName} Password`
  const context = {
    link,
    companyName,
    companyLogo,
    supportEmail,
    mainColor,
    primaryTextColor,
    contrastTextColor
  }

  if (user.isPartner || user.partnerAccountId) {
    const whiteLabelPartnerId = user.isPartner ? user._id : user.partnerAccountId;
    await sendCustomSMTPMail(whiteLabelPartnerId, user.email, template, context, subject);
  } else {
    await sendMail({
      to: user.email,
      subject: subject,
      template: template,
      context: context,
    });
  }

  logger.info(`Reset Password mail sent to ${user.email}`);
}

export async function sendCodeMail(email, code) {

  const user = await User.findOne({ email: email }).lean();
  const { companyName, companyLogo, supportEmail, mainColor } = await getCompanyThemeDetails(user);
  const context = {
    companyName,
    companyLogo,
    supportEmail,
    mainColor,
    code
  }
  const subject = `Your ${companyName} verification Code`
  const template = 'verification-code'
  if (user.isPartner || user.partnerAccountId) {
    const whiteLabelPartnerId = user.isPartner ? user._id : user.partnerAccountId;
    await sendCustomSMTPMail(whiteLabelPartnerId, user.email, template, context, subject);
  } else {
    await sendMail({
      to: user.email,
      subject: subject,
      template: template,
      context: context,
    });
  }

  logger.info(`Verification Code mail sent to ${email}`);
}

export async function sendVerifyReplyEmail(email, code) {

  const user = await User.findOne({ email: email }).lean();
  const { companyName, companyLogo, supportEmail, mainColor, verifyReplyEmailUrl } = await getCompanyThemeDetails(user);
  const context = {
    companyName,
    companyLogo,
    supportEmail,
    mainColor,
    link: `${verifyReplyEmailUrl}/verifyReplyEmail?code=${code}`,
    code
  }

  const subject = `Verify your ${companyName} Compaign Email`
  const template = 'email-verification'
  if (user.isPartner || user.partnerAccountId) {
    const whiteLabelPartnerId = user.isPartner ? user._id : user.partnerAccountId;
    await sendCustomSMTPMail(whiteLabelPartnerId, user.email, template, context, subject);
  } else {
    await sendMail({
      to: email,
      subject: subject,
      template: template,
      context: context,
    });
  }

  logger.info(`Email verification mail sent to ${user.email}`);
}

export async function sendInvitationEmail(email, id, token) {

  const link = `${process.env.FRONTEND_URL}/invitation?email=${email}&token=${token}&id=${id}`;
  await sendMail({
    to: email,
    subject: 'You have been invited to join an success.ai organization',
    template: 'invitation-link',
    context: {
      link,
    },
  });

  logger.info(`Email invitation mail sent to ${email}`);
}

export async function inviteWhiteLabelTeamMember(email, token, user) {
  const whiteLabelPartnerId = user.isPartner ? user._id : user.partnerAccountId;
  const { companyName, companyLogo, supportEmail, mainColor, contrastTextColor, primaryTextColor, domain } = await getCompanyThemeDetails(user);
  const link = `${domain}/wl-invitation?email=${email}&token=${token}&wlPartnerId=${whiteLabelPartnerId}`;

  const subject = `You have been invited to join an ${companyName} organization`;

  const template = 'invitation-link'
  const context = {
    link,
    companyName,
    companyLogo,
    supportEmail,
    mainColor,
    primaryTextColor,
    contrastTextColor
  }
  await sendCustomSMTPMail(whiteLabelPartnerId, email, template, context, subject);
  logger.info(`Email invitation mail sent to ${email}`);
}

const sendCustomSMTPMail = async (whiteLabelPartnerId, email, template, context, subject, htmlContent = null) => {
  try {
    // email sending logic
    let data = {
      to: [{ address: email }],
      subject: subject,
      html: htmlContent ? Handlebars.compile(htmlContent)(context) :  await renderTemplate(template, context),
    };

    const sendingEmail = await smtp.findOne({ whiteLabelPartner: whiteLabelPartnerId })

    let account = null;
    let info = null;

    if (sendingEmail && sendingEmail.accountId) {
      account = await Account.findOne(
        { _id: sendingEmail.accountId, partnerAccountId: whiteLabelPartnerId },
        { emailEngineAccountId: 1 }
      );
    }
    if (account) {
      info = await sendEmailEngineMail(account.emailEngineAccountId, data)
      if (info.messageId) {
        await QueuedWarmup.create({
          from: sender,
          to: recipient,
          subject,
          body,
          messageId: info.messageId,
        });
      }
      console.log("info", { info });
    } else {
      await sendMail({
        to: email,
        subject: subject,
        template: template,
        context: context,
      });
    }
  } catch (error) {
    rollbar.error("sendMail", error);
    return { error };
  }
}

export const sendRegMailToUserAndPartner = async (user) => {
  const { companyName, companyLogo, supportEmail, mainColor, domain, emailTemplate } = await getCompanyThemeDetails(user);
  const userTemplate = 'welcomsubuser'
  let partner;
  const userSubject = `Welcome to ${companyName}!`
  const htmlContent = emailTemplate?.body ? emailTemplate?.body : null
  if (user.isPartner || user.partnerAccountId) {
    const whiteLabelPartnerId = user.isPartner ? user._id : user.partnerAccountId;
    partner = await User.findById(user?._doc?.partnerAccountId).select('email name').lean();
    const context = {
      companyName,
      companyLogo,
      supportEmail,
      mainColor,
      userName : `${user?.name?.first} ${user?.name.last}`,
      partnerName: `${partner?.name?.first} ${partner?.name.last}`,
      email: user?.email,
      domain,
      registeredDate: moment().format('DD MMM YYYY HH:mm:ss')
    }

    // User welcome mail
    await sendCustomSMTPMail(whiteLabelPartnerId, user?._doc?.email, userTemplate, context, userSubject, htmlContent);
    
    // Partner acknowledge mail
    await sendMail({
      to: partner?.email,
      subject: 'Acknowledge Mail',
      template:'partner-acknowledge',
      context: context,
    });
  }
  logger.info(`User registration acknowledgement email sent to partner ${partner?.email}`);
}

export const sendPurchaseDomainAckMailToUser = async (user, orderDetails = {}) => {
  const { companyName, companyLogo, supportEmail, mainColor, contrastTextColor, primaryTextColor } = await getCompanyThemeDetailsDfy();
  const template = 'domain-purchase-acknowledge';
  const subject = 'Domain Purchase Acknowledge';

  const userName = typeof user?.name === 'string' ? user.name : [user?.name?.first, user?.name?.last].filter(Boolean).join(' ') || '';
  const userEmail = user?.email ?? user?._doc?.email;

  if (!user.isPartner && !user.partnerAccountId) return;

  const whiteLabelPartnerId = user.isPartner ? user._id : user.partnerAccountId;
  const partner = user.isPartner
    ? await User.findById(user._id).select('email name').lean()
    : await User.findById(user.partnerAccountId).select('email name').lean();

  const partnerName = typeof partner?.name === 'string' ? partner?.name : [partner?.name?.first, partner?.name?.last].filter(Boolean).join(' ') || '';

  const rawAmount = orderDetails.amount ?? 0;
  const amount = typeof rawAmount === 'number' ? Number(rawAmount).toFixed(2) : String(rawAmount);

  // Build domains list with mailbox data for the email template
  const domainsData = orderDetails.domainsData || [];
  const domainsList = domainsData.length > 0
    ? domainsData.map((d) => ({
        domainName: d.domain || '—',
        mailboxes: (d.contactDetails || []).map((c) => ({
          email: c.email || '—',
          firstName: c.firstName || '',
          lastName: c.lastName || ''
        }))
      }))
    : [];

  const context = {
    companyName,
    companyLogo,
    supportEmail,
    mainColor,
    contrastTextColor: contrastTextColor,
    primaryTextColor: primaryTextColor,
    userName,
    userEmail,
    partnerName,
    domainName: orderDetails.domainName ?? orderDetails.domains?.join(', ') ?? '—',
    purchaseDate: orderDetails.purchaseDate ?? moment().format('DD MMM YYYY HH:mm:ss'),
    billingCycle: orderDetails.billingCycle ?? '1 Year',
    amount,
    currency: orderDetails.currency ?? 'USD',
    domainsList
  };

  // send mail to partner
  const toEmail = partner?.email ?? (user.isPartner ? (user?.email ?? user?._doc?.email) : null);
  if (toEmail) {
    await sendCustomSMTPMail(whiteLabelPartnerId, toEmail, template, context, subject);
  }
  logger.info(`Domain purchase acknowledgement email sent to partner ${toEmail}`);
}

async function getCompanyThemeDetailsDfy() {
  return {
    companyName: 'Success.ai',
    companyLogo: 'https://res.cloudinary.com/dbxskvrgs/image/upload/v1695622925/Success.ai/Screenshot_2023-09-25_115143_brsubd.png',
    supportEmail: 'support@success.ai',
    mainColor: "#216fed",
    contrastTextColor: "#FFFFFF",
    primaryTextColor: "#28287B",
  };
}

export async function sendDfyDomainCancelMail(domainsData=[]) {

  const { companyName, companyLogo, supportEmail, mainColor, contrastTextColor, primaryTextColor } = await getCompanyThemeDetailsDfy();
  const template = 'dyf-domain-cancelled'
  const subject = `DFY Domain Cancellation Notice`
  const recipientEmail = process.env.DFY_NOTIFICATION_EMAIL;

  const context = {
    companyName,
    companyLogo,
    supportEmail,
    mainColor,
    primaryTextColor,
    contrastTextColor,
    domains: domainsData
  }

  await sendMail({
      to: recipientEmail,
      subject: subject,
      template: template,
      context: context,
    });

  logger.info(`DFY domain cancellation email sent to ${recipientEmail} for ${domainsData.length} domain(s)`);
}

export async function sendDfyDomainPurchaseMail(domainsData=[], userEmail) {

  const { companyName, companyLogo, supportEmail, mainColor, contrastTextColor, primaryTextColor } = await getCompanyThemeDetailsDfy();
  const template = 'dyf-domain-purchased'
  const subject = `New DFY Domain Purchase`
  const recipientEmail = process.env.DFY_NOTIFICATION_EMAIL;

  const context = {
    companyName,
    companyLogo,
    supportEmail,
    mainColor,
    primaryTextColor,
    contrastTextColor,
    domains: domainsData,
    userEmail
  }

  await sendMail({
      to: recipientEmail,
      subject: subject,
      template: template,
      context: context,
    });

  logger.info(`DFY domain purchase email sent to ${recipientEmail} for ${domainsData.length} domain(s) by user ${userEmail}`);
}

export async function sendPaymentFailedMail(user) {
  try {
    const { companyName, companyLogo, supportEmail, mainColor, contrastTextColor, primaryTextColor, domain } = await getCompanyThemeDetails(user);
    const template = 'payment-failed';
    const subject = `Payment Failed - Action Required`;
    const redirectUrl = `${domain}/settingsUpdated/planusage`;
    const context = {
      companyName,
      companyLogo,
      supportEmail,
      mainColor,
      contrastTextColor,
      primaryTextColor,
      redirectUrl,
    };

    if (user.isPartner || user.partnerAccountId) {
      const whiteLabelPartnerId = user.isPartner ? user._id : user.partnerAccountId;
      await sendCustomSMTPMail(whiteLabelPartnerId, user.email, template, context, subject);
    } else {
      await sendMail({
        to: user.email,
        subject,
        template,
        context,
      });
    }
    logger.info(`Payment failed email sent to ${user.email}`);
  } catch (error) {
    logger.error(`Failed to send payment failed email to ${user?.email}: ${error.message}`);
  }
}

export async function sendPaymentSuccessMail(user) {
  try {
    const { companyName, companyLogo, supportEmail, mainColor, contrastTextColor, primaryTextColor, domain } = await getCompanyThemeDetails(user);
    const template = 'payment-success';
    const subject = `Payment Confirmed`;
    const redirectUrl = `${domain}/settingsUpdated/planusage`;
    const context = {
      companyName,
      companyLogo,
      supportEmail,
      mainColor,
      contrastTextColor,
      primaryTextColor,
      redirectUrl,
    };

    if (user.isPartner || user.partnerAccountId) {
      const whiteLabelPartnerId = user.isPartner ? user._id : user.partnerAccountId;
      await sendCustomSMTPMail(whiteLabelPartnerId, user.email, template, context, subject);
    } else {
      await sendMail({
        to: user.email,
        subject,
        template,
        context,
      });
    }
    logger.info(`Payment success email sent to ${user.email}`);
  } catch (error) {
    logger.error(`Failed to send payment success email to ${user?.email}: ${error.message}`);
  }
}

export async function sendCreditsExpiringMail(user) {
  try {
    const { companyName, companyLogo, supportEmail, mainColor, contrastTextColor, primaryTextColor, domain } = await getCompanyThemeDetails(user);
    const template = 'credits-expiring';
    const subject = `Your Subscription Expires Today`;
    const redirectUrl = `${domain}/settingsUpdated/planusage`;
    const context = {
      companyName,
      companyLogo,
      supportEmail,
      mainColor,
      contrastTextColor,
      primaryTextColor,
      redirectUrl,
    };

    if (user.isPartner || user.partnerAccountId) {
      const whiteLabelPartnerId = user.isPartner ? user._id : user.partnerAccountId;
      await sendCustomSMTPMail(whiteLabelPartnerId, user.email, template, context, subject);
    } else {
      await sendMail({
        to: user.email,
        subject,
        template,
        context,
      });
    }
    logger.info(`Credits expiring email sent to ${user.email}`);
  } catch (error) {
    logger.error(`Failed to send credits expiring email to ${user?.email}: ${error.message}`);
  }
}