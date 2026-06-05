import nodemailer from "nodemailer";
import axios from "axios";
import { sendEmailEngineMail } from "../utils/emailEngineMail.js";
import { lastEmailEngineCredentials } from "../../account/account.service.js";
import Account from "../../account/models/account.model.js";
import rollbar from "../utils/rollbar.js";
import { tlsConfig } from "../../account/enum/imap-smtp-authentication.js";
import { isSharedSenderEnabledFor } from "../../mailer/provider-router/route.service.js";
import { sendSharedEmail } from "../../mailer/provider-router/send.service.js";
// Import from V1 and V2, use feature flag to select
import { createLead as createLeadV1 } from "../../campaigns/campaign.service.js";
import { createLead as createLeadV2 } from "../../campaign-v2/campaign-v2.service.js";
const USE_CAMPAIGN_V2 = process.env.USE_CAMPAIGN_V2 === 'true';
const createLead = USE_CAMPAIGN_V2 ? createLeadV2 : createLeadV1;
import {
  replacePTags,
  inlineQuillClassesToStyles,
  convertToPlainText,
} from "../../mailer/provider-router/payload-builder.service.js";


export function sendMail(from, to, smtp, { subject, body, inReplyTo }) {
  const transport = nodemailer.createTransport({
    host: smtp.host,
    port: smtp.port,
    auth: {
      user: smtp.username,
      pass: smtp.password,
    },
  });

  const isHtml = /<\/?[a-z][\s\S]*>/i.test(body);
  return transport.sendMail({
    from,
    to,
    subject,
    [isHtml ? 'html' : 'text']: body,
    inReplyTo,
    headers: {
      'Content-Type': `${isHtml ? 'text/html' : 'text/plain'}; charset=UTF-8`,
    },
  });
}

export async function sendFailedStripePayment({user, userEmail}) {
  const attachments     = [];
  const plainText       = null;

  const from = user?.first + " " + user?.last + " <" + "noReply" + "@gmail.com>";
  const to = userEmail;
  const subject = "Payment Failed Notification"
  let body = "Hi there, We encountered an issue processing your recent payment. Please update your payment details or try again to avoid service interruption.";
  
  const smtpConfig = await accountService.getAccountSmtpSettings({
    email: userEmail
  })
  if (!smtpConfig) {
    throw new HttpErrors.NotFound(`SMTP config not found for ${userEmail}`)
  }

  const isConfigValid = await checkEmailConfig(smtpConfig)
  if (!isConfigValid) {
    throw new HttpErrors.BadRequest(`SMTP config not valid for ${userEmail}`)
  }
  const transport = nodemailer.createTransport({...smtpConfig});

  const mailData = {
    from,
    to,
    subject,
    text: plainText,
    html: body,
    attachments: attachments
  };

  return transport.sendMail(mailData);
}

export async function sendCampaignEmail({ emailData = {}, emailEngineAccountId, messageText, previousMessage }) {
  const sharedSenderEnabled = isSharedSenderEnabledFor("unibox");
  if (sharedSenderEnabled) {
    const account =
      (emailEngineAccountId
        ? await Account.findOne({ emailEngineAccountId })
        : null) ||
      (emailData?.fromEmail
        ? await Account.findOne({ email: emailData.fromEmail })
        : null);

    const sharedResult = await sendSharedEmail({
      account,
      emailData,
      context: { module: "unibox" },
      previousMessage,
      messageText,
      allowFallback: true,
      featureSource: "unibox",
      traceId: emailData?.unique_id || emailData?.messageId || null,
    });

    if (sharedResult?.messageId) {
      return { messageId: sharedResult.messageId };
    }

    return {
      error: sharedResult?.errorMessage,
      errorType: sharedResult?.errorType,
      statusCode: sharedResult?.providerResponseCode,
      ...sharedResult,
    };
  }

  const name = emailData?.name;
  const textType = emailData?.type;
  let replyToData;
  let from =
    name?.first + " " + name?.last + " " + "<" + emailData?.fromEmail + ">";
  if (from.includes("undefined")) {
    from = emailData?.senderName + " " + "<" + emailData?.fromEmail + ">";
  }
  const to = emailData?.to;
  const subject = emailData?.subject;
  let body = inlineQuillClassesToStyles(emailData?.body);
  const inReplyTo = emailData?.inReplyTo;
  const replyTo = emailData?.replyTo;
  const envelope = {
    from: emailData?.fromEmail,
    to,
  };
  const base64ImageRegex = /data:image\/\w+;base64,([A-Za-z0-9+/=]+)/g;
  const reference = {
    message: messageText,
    action: 'reply',
    inline: true,
  }
  const mailData = { from, to, subject, inReplyTo };
  body = replacePTags(body)
  if (textType === "html") {
    mailData.html = body;
  }
  if(replyTo){
    replyToData = createLead(replyTo);
  }

  let attachments = [];
  let imageIndex = 1;

  const matches = [...body.matchAll(base64ImageRegex)];
  for (const match of matches) {
    const base64Image = match[1];
    const cid = `embedded-image-${imageIndex}@nodemailer.com`;
    body = body.replace(match[0], `cid:${cid}`);

    attachments.push({
      filename: `image${imageIndex}.png`,
      content: base64Image,
      encoding: 'base64',
      cid: cid
    });

    imageIndex++;
  }

  const plainTextBeforeDiv = convertToPlainText(body);
  body += `<!-- campaign-token:${emailData?.unique_id} -->`;

  const data = {
    to: [{ address: emailData?.to }],
    subject: subject,
    text: plainTextBeforeDiv,
    html: textType === "html" ? body : null,
    attachments: attachments,
    cc: emailData?.cc,
    bcc: emailData?.bcc,
  };

  if (replyToData) {
    const fullName = `${replyToData?.firstName}${replyToData?.lastName ? ' ' + replyToData?.lastName : ''}`;
    data["replyTo"] = [{
      name: fullName,
      address: replyToData?.email
    }];
  }

  if (messageText) {
    data.reference = reference;
  }

  // Initialize headers
  data.headers = {};

  // Add List-Unsubscribe header for campaign emails (Gmail bulk sender requirement since Feb 2024)
  if (emailData?.unique_id && process.env.TRACKING_LINK) {
    const unsubUrl = `${process.env.TRACKING_LINK}/api/campaigns/track/unsubscribe/${emailData.unique_id}`;
    data.headers['List-Unsubscribe'] = `<${unsubUrl}>`;
    data.headers['List-Unsubscribe-Post'] = 'List-Unsubscribe=One-Click';
  }

  // Add threading headers for proper email conversation threading
  if (inReplyTo) {
    data.headers['In-Reply-To'] = inReplyTo;
  }
  if (previousMessage) {
    data.headers['References'] = previousMessage;
  }
  return await sendEmailEngineMail(emailEngineAccountId, data);
}

export async function checkEmailConfig(smtpConfig = {}) {
  try {
    let smtp;
    if(smtpConfig?.auth?.pass){
      smtp = {
        auth: {
          user: smtpConfig?.auth?.user,
          pass: smtpConfig?.auth?.pass,
        },
        tls: tlsConfig,
        host: smtpConfig?.host,
        port: smtpConfig?.port,
        secure: smtpConfig?.port == 465,
      }
    } else{ 
     smtp = {
      auth: {
        user: smtpConfig?.auth?.user,
        accessToken: smtpConfig?.auth?.accessToken,
      },
      tls: tlsConfig,
      host: smtpConfig?.host,
      port: smtpConfig?.port,
      secure: smtpConfig?.port == 465,
    }
  }
  let data = {
    smtp
  };
  const {accessToken , ip: EMAIL_ENGINE_URL} = await lastEmailEngineCredentials();
  let config = {
    method: "post",
    maxBodyLength: Infinity,
    url: `${EMAIL_ENGINE_URL}/v1/verifyAccount?access_token=${accessToken}`,
    headers: {
      accept: "application/json",
      "Content-Type": "application/json",
      'x-ee-timeout': 200000,
    },
    data: data,
  };

  const response = await axios.request(config);
  const isSucceed = response.data.smtp.success;
  return isSucceed;

  // const transporter = nodemailer.createTransport(smtpConfig);
  // await transporter.verify();
  // return true; // Configuration is valid
  } catch (error) {
    console.error('Error verifying email configuration:', error?.response?.data);
    rollbar.error('Error verifying email configuration:', error?.response?.data);
    // return false; // Configuration is not valid
  }
} 

export function sendTestEmail({ smtpConfig = {}, emailData = {}}) {
  const transport = nodemailer.createTransport({...smtpConfig});
  const from = `"${emailData?.senderName?.first} ${emailData?.senderName?.last}" <${emailData?.from[0]}>`;
  const to = emailData?.to;
  const subject = emailData?.subject;
  const text = emailData?.text;
  let body = inlineQuillClassesToStyles(emailData?.body);
  body = replacePTags(body)
  let plainText = null;

  if (text) {
    plainText = convertToPlainText(body);
  }
  const base64ImageRegex = /data:image\/\w+;base64,([A-Za-z0-9+/=]+)/g;
  let attachments = [];
  let imageIndex = 1;
  
  const matches = [...body.matchAll(base64ImageRegex)];
  
  for (const match of matches) {
    const base64Image = match[1]; 
    const cid = `embedded-image-${imageIndex}@nodemailer.com`;
    body = body.replace(match[0], `cid:${cid}`);
  
    attachments.push({
      filename: `image${imageIndex}.png`,
      content: base64Image,
      encoding: 'base64',
      cid: cid
    });
  
    imageIndex++;
  }
  
  const mailData = { 
    from, 
    to, 
    subject,
    text: plainText,
    html: body,
    attachments: attachments,
  };

  return transport.sendMail(mailData);
}


/**
 * Downloads an image from S3 URL via HTTP and converts it to base64
 * @param {string} s3Url - The S3 URL of the image (should be public)
 * @returns {Promise<{base64: string, contentType: string}>} - Base64 string and content type
 */
async function downloadImageFromS3(s3Url) {
  try {
    // Fetch the image via HTTP (assuming S3 URLs are public)
    const response = await axios.get(s3Url, {
      responseType: 'arraybuffer',
      timeout: 10000,
      headers: {
        'Accept': 'image/*'
      }
    });
    
    const base64 = Buffer.from(response.data, 'binary').toString('base64');
    const contentType = response.headers['content-type'] || 'image/png';
    
    return {
      base64,
      contentType
    };
  } catch (error) {
    console.error('Error downloading image from S3 URL:', error.message);
    rollbar.error('Error downloading image from S3 URL', { s3Url, error: error.message });
    throw error;
  }
}

/**
 * Processes images in email body (both base64 and S3 URLs) and converts them to CID attachments
 * @param {string} body - The email body HTML
 * @returns {Promise<{body: string, attachments: Array}>} - Updated body with CID references and attachments
 */
async function processImagesInBody(body) {
  let processedBody = body;
  const attachments = [];
  let imageIndex = 1;

  // First, handle base64 images in img tags: <img src="data:image/..." ...>
  // Also handle cases where src might have spaces or different quote styles
  // Match: <img src="data:image/png;base64,..." /> or <img src="data: image/png; base64, ..." /> (with spaces)
  // The regex needs to handle spaces in "data: image/png; base64, ..." format
  const base64ImgTagRegex = /<img([^>]*?)\s+src\s*=\s*["']?\s*data:\s*image\/(\w+)\s*;\s*base64\s*,\s*([A-Za-z0-9+/=\s]+)\s*["']?([^>]*?)>/gi;
  const base64ImgMatches = [...body.matchAll(base64ImgTagRegex)];
  
  for (const match of base64ImgMatches) {
    const [fullMatch, beforeSrc, imageType, base64Image, afterSrc] = match;
    const cid = `embedded-image-${imageIndex}@nodemailer.com`;
    
    // Clean up base64 string (remove any whitespace)
    const cleanBase64 = base64Image.replace(/\s+/g, '');
    
    // Replace the img tag with CID reference
    processedBody = processedBody.replace(fullMatch, `<img${beforeSrc}src="cid:${cid}"${afterSrc}>`);
    
    attachments.push({
      filename: `image${imageIndex}.${imageType === 'jpeg' ? 'jpg' : imageType}`,
      content: cleanBase64,
      encoding: 'base64',
      cid: cid,
      contentType: `image/${imageType}`
    });
    
    imageIndex++;
  }
  
  // Then handle standalone base64 data URIs (not in img tags)
  // Handle both formats: "data:image/png;base64,..." and "data: image/png; base64, ..." (with spaces)
  const base64ImageRegex = /\s*data:\s*image\/(\w+)\s*;\s*base64\s*,\s*([A-Za-z0-9+/=\s]+)/gi;
  const base64Matches = [...processedBody.matchAll(base64ImageRegex)];
  
  for (const match of base64Matches) {
    const [fullMatch, imageType, base64Image] = match;
    const cid = `embedded-image-${imageIndex}@nodemailer.com`;
    
    // Clean up base64 string (remove any whitespace)
    const cleanBase64 = base64Image.replace(/\s+/g, '');
    
    // Replace the base64 data URI with CID reference
    processedBody = processedBody.replace(fullMatch, `cid:${cid}`);
    
    attachments.push({
      filename: `image${imageIndex}.${imageType === 'jpeg' ? 'jpg' : imageType}`,
      content: cleanBase64,
      encoding: 'base64',
      cid: cid,
      contentType: `image/${imageType}`
    });
    
    imageIndex++;
  }

  // Then, handle S3 URLs (both in img tags and as plain URLs)
  // Match img tags with S3 URLs: <img src="https://bucket.s3.region.amazonaws.com/..." ...>
  // Also handle cases with spaces around = and different quote styles
  const s3ImgTagRegex = /<img([^>]*?)\s+src\s*=\s*["']?(https?:\/\/[^"'>\s]*\.s3\.[^"'>\s]*\.amazonaws\.com\/[^"'>\s]*)["']?([^>]*?)>/gi;
  const s3ImgMatches = [...processedBody.matchAll(s3ImgTagRegex)];
  
  // Also match plain S3 URLs that might not be in img tags
  const s3UrlRegex = /(https?:\/\/[^\s<>"']*\.s3\.[^\s<>"']*\.amazonaws\.com\/[^\s<>"']*)/gi;
  const s3UrlMatches = [...processedBody.matchAll(s3UrlRegex)];
  
  // Combine and deduplicate S3 URLs
  const allS3Urls = new Set();
  s3ImgMatches.forEach(match => allS3Urls.add(match[2]));
  s3UrlMatches.forEach(match => allS3Urls.add(match[1]));
  
  for (const s3Url of allS3Urls) {
    try {
      const { base64, contentType } = await downloadImageFromS3(s3Url);
      const cid = `embedded-image-${imageIndex}@nodemailer.com`;
      const imageExtension = contentType.includes('jpeg') || contentType.includes('jpg') ? 'jpg' : 
                            contentType.includes('gif') ? 'gif' : 
                            contentType.includes('webp') ? 'webp' : 'png';
      
      // Replace S3 URLs with CID references
      // Replace in img tags: <img src="s3Url" ...> -> <img src="cid:..." ...>
      processedBody = processedBody.replace(
        new RegExp(`<img([^>]*?)src=["']${s3Url.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}["']([^>]*?)>`, 'gi'),
        `<img$1src="cid:${cid}"$2>`
      );
      
      // Replace standalone S3 URLs (not in img tags) - convert to img tag with CID
      processedBody = processedBody.replace(
        new RegExp(s3Url.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'g'),
        `cid:${cid}`
      );
      
      attachments.push({
        filename: `image${imageIndex}.${imageExtension}`,
        content: base64,
        encoding: 'base64',
        cid: cid,
        contentType: contentType
      });
      
      imageIndex++;
    } catch (error) {
      console.error(`Failed to process S3 image ${s3Url}:`, error);
      // Continue processing other images even if one fails
    }
  }

  // Final catch: Look for any remaining img tags that weren't processed
  // This handles broken images, empty src, or other edge cases
  const remainingImgTags = processedBody.match(/<img[^>]*>/gi);
  if (remainingImgTags && remainingImgTags.length > 0 && attachments.length === 0) {
    // Try to extract src from any img tag, even if broken
    for (const imgTag of remainingImgTags.slice(0, 5)) {
      const srcMatch = imgTag.match(/src\s*=\s*["']?([^"'>\s]+)/i);
      if (srcMatch) {
        const src = srcMatch[1];
        
        // If it's a URL (not data: or cid:), try to fetch it
        if (src && !src.startsWith('data:') && !src.startsWith('cid:') && (src.startsWith('http://') || src.startsWith('https://'))) {
          try {
            const { base64, contentType } = await downloadImageFromS3(src);
            const cid = `embedded-image-${imageIndex}@nodemailer.com`;
            const imageExtension = contentType.includes('jpeg') || contentType.includes('jpg') ? 'jpg' : 
                                  contentType.includes('gif') ? 'gif' : 
                                  contentType.includes('webp') ? 'webp' : 'png';
            
            // Replace this specific img tag
            processedBody = processedBody.replace(
              new RegExp(imgTag.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'gi'),
              imgTag.replace(/src\s*=\s*["']?[^"'>\s]+/i, `src="cid:${cid}"`)
            );
            
            attachments.push({
              filename: `image${imageIndex}.${imageExtension}`,
              content: base64,
              encoding: 'base64',
              cid: cid,
              contentType: contentType
            });
            
            imageIndex++;
          } catch (error) {
            console.error(`Failed to fetch image from URL ${src.substring(0, 100)}:`, error.message);
          }
        }
      }
    }
  }
  
  return {
    body: processedBody,
    attachments
  };
}

export async function sendForwardCampaignEmail({
  emailData = {},
  emailEngineAccountId,
  messageText,
  previousMessage
}) {
  const sharedSenderEnabled = isSharedSenderEnabledFor("unibox");
  if (sharedSenderEnabled) {
    const account =
      (emailEngineAccountId
        ? await Account.findOne({ emailEngineAccountId })
        : null) ||
      (emailData?.fromEmail
        ? await Account.findOne({ email: emailData.fromEmail })
        : null);

    const sharedResult = await sendSharedEmail({
      account,
      emailData,
      context: { module: "unibox", action: "forward" },
      previousMessage,
      messageText,
      allowFallback: true,
      featureSource: "unibox",
      traceId: emailData?.unique_id || emailData?.messageId || null,
    });

    if (sharedResult?.messageId) {
      return { messageId: sharedResult.messageId };
    }

    return {
      error: sharedResult?.errorMessage,
      errorType: sharedResult?.errorType,
      statusCode: sharedResult?.providerResponseCode,
      ...sharedResult,
    };
  }

  const name = emailData?.name;
  const textType = emailData?.type;

  let replyToData;
  let from =
    name?.first && name?.last
      ? `${name.first} ${name.last} <${emailData?.fromEmail}>`
      : `${emailData?.senderName} <${emailData?.fromEmail}>`;

  const to = emailData?.to;
  const subject = emailData?.subject;
  let body = inlineQuillClassesToStyles(emailData?.body);
  const inReplyTo = emailData?.inReplyTo;
  const replyTo = emailData?.replyTo;

  const envelope = {
    from: emailData?.fromEmail,
    to
  };

  if (replyTo) {
    replyToData = createLead(replyTo);
  }

  const base64ImageRegex = /data:image\/\w+;base64,([A-Za-z0-9+/=]+)/g;
  const reference = {
    message: messageText,
    action: 'reply',
    inline: true
  };

  body = replacePTags(body);

  const mailData = {
    from,
    to,
    subject,
    inReplyTo
  };

  if (textType === 'html') {
    mailData.html = body;
  }

  let attachments = [];
  let imageIndex = 1;

  const matches = [...body.matchAll(base64ImageRegex)];
  for (const match of matches) {
    const base64Image = match[1];
    const cid = `embedded-image-${imageIndex}@nodemailer.com`;
    body = body.replace(match[0], `cid:${cid}`);

    attachments.push({
      filename: `image${imageIndex}.png`,
      content: base64Image,
      encoding: 'base64',
      cid
    });

    imageIndex++;
  }

  const plainTextBeforeDiv = convertToPlainText(body);
  if (replyToData) {
    body += `<!-- campaign-token:${emailData?.unique_id} -->`;
  }

  const data = {
    to: Array.isArray(to)
      ? to.map(email => ({ address: email }))
      : [{ address: to }],
    subject,
    text: plainTextBeforeDiv,
    html: textType === 'html' ? body : null,
    attachments,
    cc: emailData?.cc,
    bcc: emailData?.bcc
  };

  if (replyToData) {
    const fullName = `${replyToData?.firstName}${replyToData?.lastName ? ' ' + replyToData?.lastName : ''}`;
    data.replyTo = [
      {
        name: fullName,
        address: replyToData?.email
      }
    ];
  }

  if (messageText) {
    data.reference = reference;
  }

  // Initialize headers
  data.headers = {};

  // Add List-Unsubscribe header for campaign emails (Gmail bulk sender requirement since Feb 2024)
  if (emailData?.unique_id && process.env.TRACKING_LINK) {
    const unsubUrl = `${process.env.TRACKING_LINK}/api/campaigns/track/unsubscribe/${emailData.unique_id}`;
    data.headers['List-Unsubscribe'] = `<${unsubUrl}>`;
    data.headers['List-Unsubscribe-Post'] = 'List-Unsubscribe=One-Click';
  }

  // Add threading headers for proper email conversation threading
  if (inReplyTo) {
    data.headers['In-Reply-To'] = inReplyTo;
  }
  if (previousMessage) {
    data.headers['References'] = previousMessage;
  }

  return await sendEmailEngineMail(emailEngineAccountId, data);
}
