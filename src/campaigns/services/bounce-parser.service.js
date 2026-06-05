/**
 * Bounce Detection and Parsing Service
 *
 * Detects and parses bounce/DSN (Delivery Status Notification) messages
 * from Gmail, Outlook, and other providers.
 *
 * Used to detect asynchronous bounces that arrive AFTER email was sent successfully.
 */

import logger from "../../common/utils/logger.js";

/**
 * Check if an incoming email is a bounce/DSN notification
 *
 * @param {Object} headers - Email headers object
 * @param {string} subject - Email subject line
 * @param {string} from - Sender email address
 * @returns {boolean} - True if this is a bounce notification
 */
export function isBounceMessage(headers = {}, subject = '', from = '') {
  // Normalize inputs
  const fromEmail = (from || '').toLowerCase();
  const subjectLower = (subject || '').toLowerCase();

  // Check Auto-Submitted header (RFC 3834)
  const autoSubmitted = (headers['auto-submitted'] || headers['Auto-Submitted'] || '').toLowerCase();
  const isAutoReply = autoSubmitted === 'auto-replied' || autoSubmitted === 'auto-generated';

  // Check Content-Type for DSN reports (RFC 3464)
  const contentType = (headers['content-type'] || headers['Content-Type'] || '').toLowerCase();
  const isDSNContentType = contentType.includes('multipart/report') ||
                          contentType.includes('delivery-status') ||
                          contentType.includes('message/delivery-status');

  // Check for common bounce sender addresses
  const bounceSenders = [
    'mailer-daemon',
    'postmaster',
    'mail delivery',
    'delivery subsystem',
    'mailerdaemon',
    'noreply',
    'no-reply',
    'bounce',
    'return',
  ];
  const isFromBounceSystem = bounceSenders.some(sender => fromEmail.includes(sender));

  // Check for bounce keywords in subject
  const bounceSubjectKeywords = [
    'delivery status notification',
    'delivery failure',
    'mail delivery failed',
    'undeliverable',
    'returned mail',
    'delivery incomplete',
    'could not be delivered',
    'message not delivered',
    'failure notice',
    'undelivered mail',
    'mail delivery system',
    'delivery report',
    'address not found',
    'mailbox unavailable',
    'relay access denied',
  ];
  const hasBouncySubject = bounceSubjectKeywords.some(keyword => subjectLower.includes(keyword));

  // Check for X-Failed-Recipients header
  const hasFailedRecipientHeader = headers['x-failed-recipients'] || headers['X-Failed-Recipients'];

  // Decision: Consider it a bounce if multiple indicators match
  const indicators = [
    isAutoReply,
    isDSNContentType,
    isFromBounceSystem,
    hasBouncySubject,
    !!hasFailedRecipientHeader,
  ];

  const matchCount = indicators.filter(Boolean).length;

  // Require at least 2 indicators to avoid false positives
  const isBounce = matchCount >= 2;

  if (isBounce) {
    logger.info('[BounceParser] Bounce message detected', {
      from: fromEmail,
      subject: subjectLower.substring(0, 100),
      matchCount,
      indicators: {
        isAutoReply,
        isDSNContentType,
        isFromBounceSystem,
        hasBouncySubject,
        hasFailedRecipientHeader: !!hasFailedRecipientHeader,
      }
    });
  }

  return isBounce;
}

/**
 * Extract the original Message-ID from a bounce notification
 *
 * Bounces typically include the original message ID in headers or body
 *
 * @param {string} emailBody - Email body text (plain text or HTML)
 * @param {Object} headers - Email headers object
 * @returns {string|null} - Original message ID, or null if not found
 */
export function extractOriginalMessageId(emailBody = '', headers = {}) {
  // 1. Check standard DSN headers first
  const standardHeaders = [
    'x-failed-message-id',
    'X-Failed-Message-Id',
    'original-message-id',
    'Original-Message-Id',
    'x-original-message-id',
    'X-Original-Message-Id',
  ];

  for (const headerName of standardHeaders) {
    const value = headers[headerName];
    if (value) {
      logger.info('[BounceParser] Found original messageId in header', {
        header: headerName,
        messageId: value
      });
      return cleanMessageId(value);
    }
  }

  // 2. Parse body for Message-ID patterns.
  // Prefer explicit Message-ID labels before a generic angle-bracket match,
  // otherwise DSNs can incorrectly return the failed recipient address.
  if (emailBody) {
    const patterns = [
      // Message-ID: label followed by ID
      /Message-ID:\s*<?([a-zA-Z0-9._-]+@[a-zA-Z0-9._-]+)>?/gi,

      // In headers section of bounce
      /Original-Message-ID:\s*<?([a-zA-Z0-9._-]+@[a-zA-Z0-9._-]+)>?/gi,

      // Common DSN field names
      /header\.message-id:\s*<?([a-zA-Z0-9._-]+@[a-zA-Z0-9._-]+)>?/gi,
      /message-id:\s*rfc822;\s*<?([a-zA-Z0-9._-]+@[a-zA-Z0-9._-]+)>?/gi,

      // Generic RFC 5322 format as last resort
      /<([a-zA-Z0-9._-]+@[a-zA-Z0-9._-]+)>/g,
    ];

    for (const pattern of patterns) {
      const matches = emailBody.matchAll(pattern);
      for (const match of matches) {
        if (match[1]) {
          const messageId = cleanMessageId(match[1]);

          // Validate it looks like a real message ID (has @ and domain)
          if (messageId.includes('@') && messageId.includes('.')) {
            logger.info('[BounceParser] Found original messageId in body', {
              messageId,
              pattern: pattern.toString()
            });
            return messageId;
          }
        }
      }
    }
  }

  logger.warn('[BounceParser] Could not extract original messageId from bounce notification');
  return null;
}

/**
 * Clean and normalize a message ID
 *
 * @param {string} messageId - Raw message ID
 * @returns {string} - Cleaned message ID
 */
function cleanMessageId(messageId) {
  if (!messageId) return '';

  // Remove angle brackets
  return messageId.replace(/^</, '').replace(/>$/, '').trim();
}

/**
 * Extract bounce error details from bounce message
 *
 * @param {string} emailBody - Bounce email body
 * @param {Object} headers - Email headers
 * @returns {Object} - { errorCode, errorMessage, recipientEmail }
 */
export function extractBounceDetails(emailBody = '', headers = {}) {
  const details = {
    errorCode: null,
    errorMessage: null,
    recipientEmail: null,
  };

  // Extract SMTP error codes (e.g., 550, 554, 552)
  const errorCodeMatch = emailBody.match(/\b(5[0-9]{2})\b/);
  if (errorCodeMatch) {
    details.errorCode = errorCodeMatch[1];
  }

  // Extract recipient email from X-Failed-Recipients header
  const failedRecipients = headers['x-failed-recipients'] || headers['X-Failed-Recipients'];
  if (failedRecipients) {
    details.recipientEmail = failedRecipients.trim();
  }

  // Extract recipient from body (common patterns)
  if (!details.recipientEmail) {
    const recipientPatterns = [
      /recipient address[:\s]+<?([a-zA-Z0-9._-]+@[a-zA-Z0-9._-]+)>?/gi,
      /to[:\s]+<?([a-zA-Z0-9._-]+@[a-zA-Z0-9._-]+)>?/gi,
      /delivery to the following recipient failed permanently[:\s]+<?([a-zA-Z0-9._-]+@[a-zA-Z0-9._-]+)>?/gi,
    ];

    for (const pattern of recipientPatterns) {
      const match = emailBody.match(pattern);
      if (match && match[1]) {
        details.recipientEmail = match[1];
        break;
      }
    }
  }

  // Extract error message (first line with error description)
  const errorPatterns = [
    /diagnostic-code[:\s]+([^\n]+)/gi,
    /remote server returned[:\s]+(['"]?)([^'"]+)\1/gi,
    /(user unknown|mailbox not found|address rejected|relay access denied|mailbox unavailable)/gi,
  ];

  for (const pattern of errorPatterns) {
    const match = emailBody.match(pattern);
    if (match && match[0]) {
      details.errorMessage = match[0].trim().substring(0, 500); // Limit length
      break;
    }
  }

  return details;
}
