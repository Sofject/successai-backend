import logger from "../../common/utils/logger.js";

/**
 * Known bot/proxy user agents that pre-fetch images
 */
const BOT_USER_AGENTS = [
  'Google Web Preview',
  'Microsoft-WNS',
  'MailScannerAgent',
  'Spam-Scanner',
  'EmailTracker',
  'Premailer',
  'EmailSecurity',
  'LinkPreview',
  'bot',
  'crawler',
  'spider',
  'preview',
  'prefetch',
  'proxy',
  'scanner',
];

/**
 * Known datacenter/proxy IP ranges (CIDR notation)
 * Gmail: 66.102.0.0/20, 74.125.0.0/16, 172.217.0.0/16
 * Apple: 17.0.0.0/8
 * Microsoft: 40.0.0.0/8, 52.0.0.0/8
 */
// Provider image proxies (Gmail, Outlook, Apple Mail) are legitimate user opens —
// blocking their IPs would suppress all webmail opens.
const PROXY_IP_RANGES = [];

/**
 * Configuration thresholds
 */
const CONFIG = {
  // Minimum time (ms) between send and open to consider it real
  // Opens within this window are likely automated pre-fetches
  MIN_TIME_TO_OPEN_MS: parseInt(process.env.TRACKING_MIN_OPEN_DELAY_MS || '60000', 10), // 1 minute default

  // Require multiple opens to confirm real engagement
  REQUIRE_MULTIPLE_OPENS: (process.env.TRACKING_REQUIRE_MULTIPLE_OPENS || 'true') === 'true',

  // Enable strict filtering (recommended)
  STRICT_MODE: (process.env.TRACKING_STRICT_MODE || 'true') === 'true',
};

/**
 * Convert IP address to integer for range checking
 */
function ipToInt(ip) {
  if (!ip) return 0;
  const parts = ip.split('.').map(p => parseInt(p, 10));
  if (parts.length !== 4 || parts.some(p => isNaN(p) || p < 0 || p > 255)) {
    return 0;
  }
  return (parts[0] << 24) + (parts[1] << 16) + (parts[2] << 8) + parts[3];
}

/**
 * Check if IP is in known proxy/datacenter range
 */
function isProxyIP(ip) {
  if (!ip) return false;

  const ipInt = ipToInt(ip);
  if (ipInt === 0) return false;

  for (const range of PROXY_IP_RANGES) {
    const startInt = ipToInt(range.start);
    const endInt = ipToInt(range.end);

    if (ipInt >= startInt && ipInt <= endInt) {
      return { isProxy: true, provider: range.name };
    }
  }

  return { isProxy: false };
}

/**
 * Check if User-Agent indicates automated/bot access
 */
function isBotUserAgent(userAgent) {
  if (!userAgent) return false;

  const ua = userAgent.toLowerCase();

  for (const botPattern of BOT_USER_AGENTS) {
    if (ua.includes(botPattern.toLowerCase())) {
      return { isBot: true, pattern: botPattern };
    }
  }

  return { isBot: false };
}

function isGmailImageProxyUserAgent(userAgent) {
  if (!userAgent) return false;
  const ua = userAgent.toLowerCase();
  return ua.includes('googleimageproxy') || ua.includes('google-image-proxy') || ua.includes('ggpht.com googleimageproxy');
}

/**
 * Determine if this open event is likely real or automated
 *
 * @param {Object} params
 * @param {Date} params.sentAt - When email was sent
 * @param {String} params.userAgent - User-Agent header
 * @param {String} params.ip - Client IP address
 * @param {Number} params.previousOpenCount - Number of previous opens for this email
 * @param {Date} params.lastOpenAt - When last opened (if any)
 * @returns {Object} { isRealOpen: boolean, reason: string, metadata: object }
 */
export function filterOpenEvent({ sentAt, userAgent, ip, previousOpenCount = 0, lastOpenAt = null }) {
  const now = new Date();
  const timeSinceSend = now - new Date(sentAt);

  const result = {
    isRealOpen: true,
    reason: null,
    confidence: 'high',
    metadata: {
      timeSinceSendMs: timeSinceSend,
      userAgent,
      ip,
      previousOpenCount,
    }
  };

  // Filter 1: Gmail image proxy — always accept, skip timing check entirely.
  // Gmail routes ALL user opens through GoogleImageProxy regardless of timing.
  if (isGmailImageProxyUserAgent(userAgent)) {
    result.isRealOpen = true;
    result.reason = 'legitimate_open';
    result.confidence = 'high';
    result.metadata.proxyStyleOpen = 'gmail_image_proxy';

    logger.debug('[OpenTracking] Gmail image proxy open accepted', {
      userAgent,
      timeSinceSendMs: timeSinceSend,
    });

    return result;
  }

  // Filter 2: Timing Analysis (skip for known proxy opens handled above)
  if (timeSinceSend < CONFIG.MIN_TIME_TO_OPEN_MS) {
    result.isRealOpen = false;
    result.reason = 'opened_too_quickly_after_send';
    result.confidence = 'high';
    result.metadata.timeSinceSendSeconds = Math.round(timeSinceSend / 1000);

    logger.debug('[OpenTracking] Filtered: Too quick', {
      timeSinceSendMs: timeSinceSend,
      threshold: CONFIG.MIN_TIME_TO_OPEN_MS,
    });

    return result;
  }

  const botCheck = isBotUserAgent(userAgent);
  if (botCheck.isBot) {
    result.isRealOpen = false;
    result.reason = 'bot_user_agent_detected';
    result.confidence = 'high';
    result.metadata.botPattern = botCheck.pattern;

    logger.debug('[OpenTracking] Filtered: Bot User-Agent', {
      userAgent,
      pattern: botCheck.pattern,
    });

    return result;
  }

  // Filter 3: IP Range Analysis
  const proxyCheck = isProxyIP(ip);
  if (proxyCheck.isProxy) {
    result.isRealOpen = false;
    result.reason = 'proxy_ip_detected';
    result.confidence = 'medium';
    result.metadata.proxyProvider = proxyCheck.provider;

    logger.debug('[OpenTracking] Filtered: Proxy IP', {
      ip,
      provider: proxyCheck.provider,
    });

    return result;
  }

  // Filter 4: Rapid Re-Opens (same session)
  if (previousOpenCount > 0 && lastOpenAt) {
    const timeSinceLastOpen = now - new Date(lastOpenAt);

    // If opened again within 10 seconds, likely same session/pre-fetch
    if (timeSinceLastOpen < 10000) {
      result.isRealOpen = true; // Already counted first open
      result.reason = 'rapid_reopen_same_session';
      result.confidence = 'medium';
      result.metadata.timeSinceLastOpenMs = timeSinceLastOpen;

      // Don't count as new open
      return result;
    }
  }

  // Passed all filters
  result.isRealOpen = true;
  result.reason = 'legitimate_open';
  result.confidence = 'high';

  logger.debug('[OpenTracking] Legitimate open detected', {
    timeSinceSendMs: timeSinceSend,
    userAgent,
    ip,
    previousOpenCount,
  });

  return result;
}

/**
 * Enhanced open tracking with metadata
 * Stores all open attempts for analysis
 */
export function shouldMarkAsOpened({ filterResult, previousOpenCount }) {
  // In strict mode, only mark as opened if it's a real open
  if (CONFIG.STRICT_MODE) {
    // Count a legitimate first human open immediately.
    // Timing/bot/proxy guards already filtered the risky false-positive cases.
    return filterResult.isRealOpen && filterResult.reason === 'legitimate_open';
  }

  // In lenient mode, also count a legitimate first open immediately.
  // We still require a second hit only for the explicit tentative state.
  if (filterResult.reason === 'legitimate_open') {
    return true;
  }

  if (CONFIG.REQUIRE_MULTIPLE_OPENS) {
    return filterResult.reason === 'waiting_for_confirmation_open' && previousOpenCount >= 1;
  }

  // Fallback: mark as opened if not filtered as bot/proxy
  return !['bot_user_agent_detected', 'proxy_ip_detected', 'opened_too_quickly_after_send'].includes(filterResult.reason);
}

export default {
  filterOpenEvent,
  shouldMarkAsOpened,
  CONFIG,
};
