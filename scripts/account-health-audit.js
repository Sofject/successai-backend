/**
 * Account Health Audit Script
 *
 * Scans all connected + warmup-enabled accounts in production and runs:
 *   1. OAuth token validity      (google_oauth, microsoft_oauth)
 *   2. SMTP connectivity + cert  (custom_imap_smtp, google_imap_smtp)
 *   3. IMAP connectivity         (custom_imap_smtp, google_imap_smtp)
 *   4. DNS health                (SPF, DKIM, DMARC) – all providers
 *   5. DNSBL blacklist           (Spamhaus DBL + ZEN) – all providers
 *
 * Usage:
 *   node scripts/account-health-audit.js [options]
 *
 * Options:
 *   --dry-run              Analyse only, do NOT patch DB  (default: false — script patches by default)
 *   --limit=N              Cap to first N accounts
 *   --workspace=ID         Filter to a single workspace
 *   --provider=P           Filter to one provider (google_oauth | microsoft_oauth | custom_imap_smtp | google_imap_smtp)
 *   --concurrency=N        Parallel workers (default: 8)
 *   --output=FILE          Write full JSON report to FILE
 *   --skip-dns             Skip DNS/SPF/DKIM/DMARC checks
 *   --skip-dnsbl           Skip DNSBL blacklist checks
 *   --skip-smtp            Skip live SMTP/IMAP connection tests
 *   --skip-oauth           Skip OAuth token refresh tests
 */

import mongoose from 'mongoose';
import dotenv from 'dotenv';
import dns from 'dns';
import { fileURLToPath } from 'url';
import path from 'path';
import fs from 'fs';
import { ImapFlow } from 'imapflow';
import SMTPConnection from 'nodemailer/lib/smtp-connection/index.js';
import axios from 'axios';
import CryptoJS from 'crypto-js';
import tls from 'tls';

dotenv.config();

// ─── CLI args ────────────────────────────────────────────────────────────────
const args = process.argv.slice(2);
const DRY_RUN     = args.includes('--dry-run');
const SKIP_DNS    = args.includes('--skip-dns');
const SKIP_DNSBL  = args.includes('--skip-dnsbl');
const SKIP_SMTP   = args.includes('--skip-smtp');
const SKIP_OAUTH  = args.includes('--skip-oauth');

const getArg = (prefix) => args.find((a) => a.startsWith(prefix))?.split('=')[1];
const LIMIT       = parseInt(getArg('--limit=') || '0', 10);
const WORKSPACE   = getArg('--workspace=');
const PROVIDER    = getArg('--provider=');
const CONCURRENCY = parseInt(getArg('--concurrency=') || '8', 10);
const OUTPUT_FILE = getArg('--output=');

// ─── Helpers ─────────────────────────────────────────────────────────────────
function log(msg) { console.log(`[${new Date().toISOString()}] ${msg}`); }
function warn(msg) { console.warn(`[${new Date().toISOString()}] WARN  ${msg}`); }
function err(msg)  { console.error(`[${new Date().toISOString()}] ERROR ${msg}`); }

function getDomainFromEmail(email = '') {
  return email.split('@')[1]?.toLowerCase() || '';
}

function decryptPassword(encrypted) {
  try {
    return CryptoJS.AES.decrypt(encrypted, process.env.AES_SECRET).toString(CryptoJS.enc.Utf8);
  } catch {
    return '';
  }
}

async function withTimeout(promise, ms, label) {
  return Promise.race([
    promise,
    new Promise((_, reject) => setTimeout(() => reject(new Error(`${label} timed out after ${ms}ms`)), ms)),
  ]);
}

// ─── OAuth checks ────────────────────────────────────────────────────────────
async function checkGoogleOAuth(refreshToken) {
  if (!refreshToken) return { ok: false, reason: 'missing_refresh_token', detail: 'No googleRefreshToken stored' };

  const url = process.env.GMAIL_OAUTH_AUTHORIZATION_URL || 'https://oauth2.googleapis.com/token';
  const configs = [
    { clientId: process.env.V2_GOOGLE_OAUTH_CLIENT_ID,     clientSecret: process.env.V2_GOOGLE_OAUTH_CLIENT_SECRET },
    { clientId: process.env.GOOGLE_OAUTH_CLIENT_ID,        clientSecret: process.env.GOOGLE_OAUTH_CLIENT_SECRET },
  ].filter((c) => c.clientId && c.clientSecret);

  if (configs.length === 0) return { ok: false, reason: 'no_oauth_config', detail: 'Google OAuth client credentials not configured' };

  let lastErr;
  for (const cfg of configs) {
    const body = new URLSearchParams({
      client_id: cfg.clientId,
      client_secret: cfg.clientSecret,
      refresh_token: refreshToken,
      grant_type: 'refresh_token',
    });
    try {
      await withTimeout(
        axios.post(url, body, { headers: { 'Content-Type': 'application/x-www-form-urlencoded' } }),
        10000, 'Google token refresh'
      );
      return { ok: true };
    } catch (e) {
      lastErr = e;
    }
  }
  const detail = lastErr?.response?.data?.error_description || lastErr?.message || 'Unknown error';
  return { ok: false, reason: 'oauth_refresh_failed', detail };
}

async function checkMicrosoftOAuth(refreshToken) {
  if (!refreshToken) return { ok: false, reason: 'missing_refresh_token', detail: 'No microsoftRefreshToken stored' };

  const configs = [
    {
      clientId: process.env.V2_MICROSOFT_OAUTH_CLIENT_ID,
      clientSecret: process.env.V2_MICROSOFT_OAUTH_CLIENT_SECRET,
      scope: process.env.V2_MICROSOFT_OAUTH_SCOPE || 'https://outlook.office.com/IMAP.AccessAsUser.All offline_access',
    },
    {
      clientId: process.env.MICROSOFT_OAUTH_CLIENT_ID,
      clientSecret: process.env.MICROSOFT_OAUTH_CLIENT_SECRET,
      scope: process.env.MICROSOFT_OAUTH_SCOPE || 'https://outlook.office.com/IMAP.AccessAsUser.All offline_access',
    },
  ].filter((c) => c.clientId && c.clientSecret);

  if (configs.length === 0) return { ok: false, reason: 'no_oauth_config', detail: 'Microsoft OAuth client credentials not configured' };

  const tenant = process.env.MICROSOFT_OAUTH_TENANT_ID || 'common';
  const url = `https://login.microsoftonline.com/${tenant}/oauth2/v2.0/token`;

  let lastErr;
  for (const cfg of configs) {
    const body = new URLSearchParams({
      client_id: cfg.clientId,
      client_secret: cfg.clientSecret,
      refresh_token: refreshToken,
      grant_type: 'refresh_token',
      scope: cfg.scope,
    });
    try {
      await withTimeout(
        axios.post(url, body, { headers: { 'Content-Type': 'application/x-www-form-urlencoded' } }),
        10000, 'Microsoft token refresh'
      );
      return { ok: true };
    } catch (e) {
      lastErr = e;
    }
  }
  const detail = lastErr?.response?.data?.error_description || lastErr?.message || 'Unknown error';
  return { ok: false, reason: 'oauth_refresh_failed', detail };
}

// ─── SMTP check ──────────────────────────────────────────────────────────────
async function checkSmtp({ host, port, username, password }) {
  // Pass 1: strict TLS — detects cert issues
  const certCheck = await _smtpConnect({ host, port, username, password, rejectUnauthorized: true });
  if (!certCheck.ok && certCheck.certError) {
    return { ok: false, reason: 'cert_issue', detail: certCheck.detail };
  }

  // Pass 2: permissive TLS — separates cert from auth failures
  const authCheck = await _smtpConnect({ host, port, username, password, rejectUnauthorized: false });
  if (!authCheck.ok) {
    return { ok: false, reason: 'smtp_auth_fail', detail: authCheck.detail };
  }
  return { ok: true };
}

async function _smtpConnect({ host, port, username, password, rejectUnauthorized }) {
  const connection = new SMTPConnection({
    host,
    port,
    secure: Number(port) === 465,
    tls: { rejectUnauthorized, minVersion: 'TLSv1.2' },
    connectionTimeout: 12000,
    socketTimeout: 12000,
  });

  const connect = () => new Promise((resolve, reject) => {
    connection.connect((e) => (e ? reject(e) : resolve()));
    connection.on('error', reject);
  });

  const login = () => new Promise((resolve, reject) => {
    connection.login({ user: username, pass: password }, (e) => (e ? reject(e) : resolve()));
    connection.on('error', reject);
  });

  try {
    await withTimeout(connect(), 12000, 'SMTP connect');
    await withTimeout(login(), 12000, 'SMTP login');
    connection.close();
    return { ok: true };
  } catch (e) {
    try { connection.close(); } catch {}

    const msg = e?.message || '';
    const isCertError = /self.signed|certificate|altnames|DEPTH_ZERO_SELF_SIGNED_CERT|CERT_/i.test(msg);
    return { ok: false, certError: isCertError && rejectUnauthorized, detail: msg };
  }
}

// ─── IMAP check ──────────────────────────────────────────────────────────────
async function checkImap({ host, port, username, password }) {
  const imap = new ImapFlow({
    host,
    port,
    secure: Number(port) === 993,
    auth: { user: username, pass: password },
    tls: { rejectUnauthorized: false, minVersion: 'TLSv1.2' },
    logger: false,
    disableAutoIdle: true,
    connectionTimeout: 12000,
    greetingTimeout: 12000,
  });
  const onError = () => {};
  imap.on('error', onError);

  try {
    await withTimeout(imap.connect(), 14000, 'IMAP connect');
    imap.close();
    return { ok: true };
  } catch (e) {
    try { imap.close(); } catch {}
    return { ok: false, reason: 'imap_auth_fail', detail: e?.message || 'IMAP connect failed' };
  } finally {
    imap.removeListener('error', onError);
  }
}

// ─── DNS checks ──────────────────────────────────────────────────────────────
async function checkDns(domain) {
  const [spfRaw, mxRaw, dmarcRaw] = await Promise.all([
    dns.promises.resolveTxt(domain).catch(() => []),
    dns.promises.resolveMx(domain).catch(() => []),
    dns.promises.resolveTxt(`_dmarc.${domain}`).catch(() => []),
  ]);

  const spfRecord = spfRaw.find((r) => r.join('').includes('v=spf1'));
  const spfValue  = spfRecord?.join('') || '';
  const spfOk     = Boolean(spfValue);
  const spfStrict = spfValue.includes('-all');

  const dmarcValue = dmarcRaw?.[0]?.join('') || '';
  const dmarcOk    = dmarcValue.includes('v=DMARC1');
  const policyMatch = dmarcValue.match(/(?:^|;)\s*p=([a-z]+)/i);
  const dmarcPolicy = policyMatch?.[1]?.toLowerCase() || 'none';

  const mxOk = Array.isArray(mxRaw) && mxRaw.length > 0;

  // DKIM — probe common selectors
  const dkimSelectors = ['google', 'default', 'selector1', 'selector2', 'k1', 'dkim', 'mail', 's1', 's2'];
  let dkimFound = false;
  let dkimSelector = null;
  for (const sel of dkimSelectors) {
    try {
      const records = await dns.promises.resolveTxt(`${sel}._domainkey.${domain}`);
      if (records?.length > 0) { dkimFound = true; dkimSelector = sel; break; }
    } catch {}
  }

  const issues = [];
  if (!spfOk)     issues.push('SPF missing');
  else if (!spfStrict) issues.push('SPF not strict (-all)');
  if (!dkimFound) issues.push('DKIM not detected');
  if (!dmarcOk)   issues.push('DMARC missing');
  else if (dmarcPolicy === 'none') issues.push('DMARC policy=none (monitoring only)');
  if (!mxOk)      issues.push('MX missing');

  return {
    ok: issues.length === 0,
    spf: { ok: spfOk, strict: spfStrict, value: spfValue },
    dkim: { ok: dkimFound, selector: dkimSelector },
    dmarc: { ok: dmarcOk, policy: dmarcPolicy, value: dmarcValue },
    mx: { ok: mxOk, count: mxRaw?.length || 0 },
    issues,
  };
}

// ─── DNSBL checks ────────────────────────────────────────────────────────────
const DOMAIN_DNSBL_ZONES = [
  'dbl.spamhaus.org',
  'multi.surbl.org',
];

const IP_DNSBL_ZONES = [
  'zen.spamhaus.org',
  'bl.spamcop.net',
];

async function checkDnsbl(domain, smtpHost = null) {
  const listed = [];

  // Domain-based blacklist
  for (const zone of DOMAIN_DNSBL_ZONES) {
    try {
      await dns.promises.resolve4(`${domain}.${zone}`);
      listed.push({ type: 'domain', zone, target: domain });
    } catch {}
  }

  // IP-based blacklist for custom SMTP host
  if (smtpHost && smtpHost !== 'smtp.gmail.com' && smtpHost !== 'smtp.office365.com') {
    try {
      const [ip] = await dns.promises.resolve4(smtpHost);
      const reversed = ip.split('.').reverse().join('.');
      for (const zone of IP_DNSBL_ZONES) {
        try {
          await dns.promises.resolve4(`${reversed}.${zone}`);
          listed.push({ type: 'ip', zone, target: ip });
        } catch {}
      }
    } catch {}
  }

  return { ok: listed.length === 0, listed };
}

// ─── Per-account orchestrator ─────────────────────────────────────────────────
async function auditAccount(account) {
  const result = {
    _id: account._id.toString(),
    email: account.email,
    provider: account.provider,
    workspaceId: account.workspaceId?.toString(),
    status: account.status,
    warmupStatus: account.warmup?.status,
    domain: getDomainFromEmail(account.email),
    checks: {},
    verdict: 'healthy',   // healthy | degraded | broken
    patchActions: [],
    errorMsg: '',
  };

  const domain = result.domain;
  const provider = account.provider;

  // 1. OAuth token check
  if (!SKIP_OAUTH) {
    if (provider === 'google_oauth') {
      const r = await checkGoogleOAuth(account.googleRefreshToken).catch((e) => ({ ok: false, reason: 'exception', detail: e.message }));
      result.checks.oauth = r;
      if (!r.ok) {
        result.verdict = 'broken';
        result.patchActions.push('set_reconnect');
        result.patchActions.push('pause_warmup');
        result.errorMsg = `Google OAuth failed: ${r.detail}`;
      }
    } else if (provider === 'microsoft_oauth') {
      const r = await checkMicrosoftOAuth(account.microsoftRefreshToken).catch((e) => ({ ok: false, reason: 'exception', detail: e.message }));
      result.checks.oauth = r;
      if (!r.ok) {
        result.verdict = 'broken';
        result.patchActions.push('set_reconnect');
        result.patchActions.push('pause_warmup');
        result.errorMsg = `Microsoft OAuth failed: ${r.detail}`;
      }
    }
  }

  // 2. SMTP / IMAP live test (custom and google_imap_smtp)
  if (!SKIP_SMTP && (provider === 'custom_imap_smtp' || provider === 'google_imap_smtp')) {
    if (account.smtp && account.imap) {
      const smtpPass = decryptPassword(account.smtp.password);
      const imapPass = decryptPassword(account.imap.password);

      const [smtpResult, imapResult] = await Promise.all([
        checkSmtp({ host: account.smtp.host, port: account.smtp.port, username: account.smtp.username, password: smtpPass })
          .catch((e) => ({ ok: false, reason: 'exception', detail: e.message })),
        checkImap({ host: account.imap.host, port: account.imap.port, username: account.imap.username, password: imapPass })
          .catch((e) => ({ ok: false, reason: 'exception', detail: e.message })),
      ]);

      result.checks.smtp = smtpResult;
      result.checks.imap = imapResult;

      if (!smtpResult.ok) {
        if (smtpResult.reason === 'cert_issue') {
          if (result.verdict === 'healthy') result.verdict = 'degraded';
          result.errorMsg = result.errorMsg || `SMTP cert issue on ${account.smtp.host}: ${smtpResult.detail}`;
          result.patchActions.push('set_cert_error');
        } else {
          result.verdict = 'broken';
          result.patchActions.push('set_reconnect');
          result.patchActions.push('pause_warmup');
          result.errorMsg = result.errorMsg || `SMTP auth failed on ${account.smtp.host}: ${smtpResult.detail}`;
        }
      }

      if (!imapResult.ok && result.verdict !== 'broken') {
        result.verdict = 'broken';
        result.patchActions.push('set_reconnect');
        result.patchActions.push('pause_warmup');
        result.errorMsg = result.errorMsg || `IMAP auth failed on ${account.imap.host}: ${imapResult.detail}`;
      }
    } else {
      result.checks.smtp = { ok: false, reason: 'credentials_missing', detail: 'smtp/imap fields not stored on account' };
      result.verdict = 'broken';
      result.patchActions.push('set_reconnect');
      result.errorMsg = 'SMTP/IMAP credentials missing';
    }
  }

  // 3. DNS check
  if (!SKIP_DNS) {
    const dns_result = await checkDns(domain).catch((e) => ({ ok: false, issues: [`DNS check exception: ${e.message}`] }));
    result.checks.dns = dns_result;
    if (!dns_result.ok) {
      const isCritical = !dns_result.spf?.ok && !dns_result.dkim?.ok;
      if (isCritical) {
        // SPF + DKIM both missing → campaigns will bounce → treat as broken
        result.verdict = 'broken';
        result.patchActions.push('set_accountError');
        result.patchActions.push('pause_warmup');
        result.errorMsg = result.errorMsg || `Domain DNS check failed: SPF and DKIM records are missing for ${domain}. Campaigns using this account will be blocked until DNS is configured.`;
      } else {
        // Partial DNS issue (e.g., only DMARC missing) → degraded, set warning but don't block
        if (result.verdict === 'healthy') result.verdict = 'degraded';
        result.patchActions.push('set_accountError');
        result.errorMsg = result.errorMsg || `DNS warning for ${domain}: ${dns_result.issues.join(', ')}`;
      }
    }
  }

  // 4. DNSBL check
  if (!SKIP_DNSBL) {
    const smtpHost = account.smtp?.host || null;
    const dnsbl_result = await checkDnsbl(domain, smtpHost).catch((e) => ({ ok: true, listed: [], error: e.message }));
    result.checks.dnsbl = dnsbl_result;
    if (!dnsbl_result.ok) {
      if (result.verdict === 'healthy') result.verdict = 'degraded';
      result.patchActions.push('pause_warmup');
      result.patchActions.push('set_accountError');
      result.errorMsg = result.errorMsg || `Domain/IP blacklisted: ${dnsbl_result.listed.map((l) => l.zone).join(', ')}. Warmup paused — resolve blacklisting before re-enabling.`;
    }
  }

  // Deduplicate patch actions
  result.patchActions = [...new Set(result.patchActions)];

  return result;
}

// ─── DB patch ─────────────────────────────────────────────────────────────────
async function patchAccount(Account, WarmupStatus, AccountStatus, auditResult) {
  const update = {};

  if (auditResult.patchActions.includes('set_reconnect')) {
    update.status = AccountStatus.Reconnect;
  }
  if (auditResult.patchActions.includes('pause_warmup')) {
    update['warmup.status'] = WarmupStatus.Paused;
    update['warmup.warmupInvalid'] = true;
    update['warmup.warmupInvalidReason'] = auditResult.errorMsg || 'Account health audit: connectivity issue detected';
  }
  // set_accountError covers DNS failures, DNSBL blacklisting, cert errors, and broken auth
  if (
    auditResult.patchActions.includes('set_accountError') ||
    auditResult.patchActions.includes('set_cert_error') ||
    auditResult.verdict === 'broken'
  ) {
    if (auditResult.errorMsg) {
      update.accountError = auditResult.errorMsg;
    }
  }

  if (Object.keys(update).length === 0) return;

  await Account.findByIdAndUpdate(auditResult._id, { $set: update });
}

// ─── Concurrency pool ─────────────────────────────────────────────────────────
async function runWithConcurrency(items, fn, concurrency) {
  const results = [];
  const queue = [...items];
  let active = 0;
  let index = 0;

  return new Promise((resolve, reject) => {
    function next() {
      while (active < concurrency && index < queue.length) {
        const item = queue[index++];
        active++;
        fn(item)
          .then((r) => { results.push(r); active--; next(); })
          .catch((e) => { results.push({ error: true, detail: e.message, email: item.email }); active--; next(); });
      }
      if (active === 0 && index >= queue.length) resolve(results);
    }
    next();
  });
}

// ─── Main ─────────────────────────────────────────────────────────────────────
async function main() {
  log(`=== Account Health Audit  |  ${DRY_RUN ? 'DRY RUN — no DB writes' : 'LIVE — will patch DB'} ===`);
  log(`Options: concurrency=${CONCURRENCY} skip-dns=${SKIP_DNS} skip-dnsbl=${SKIP_DNSBL} skip-smtp=${SKIP_SMTP} skip-oauth=${SKIP_OAUTH}`);

  await mongoose.connect(process.env.DB_URL, { maxPoolSize: 5 });
  log('Connected to MongoDB');

  // Late-import models so mongoose is connected first
  const { default: Account }    = await import('../src/account/models/account.model.js');
  const { default: AccountStatus } = await import('../src/account/enum/account-status.enum.js');
  const { default: WarmupStatus }  = await import('../src/account/enum/warmup-status.enum.js');

  // ── Query ──
  const query = {
    status: AccountStatus.Connected,
    'warmup.status': WarmupStatus.Enabled,
    deleted: { $ne: true },
  };
  if (WORKSPACE) query.workspaceId = new mongoose.Types.ObjectId(WORKSPACE);
  if (PROVIDER)  query.provider = PROVIDER;

  const cursor = Account
    .find(query)
    .select('_id email provider workspaceId status warmup googleRefreshToken microsoftRefreshToken imap smtp campaignHealth')
    .lean(false)     // keep getters so passwords auto-decrypt
    .limit(LIMIT || 0)
    .cursor();

  const accounts = [];
  for await (const doc of cursor) accounts.push(doc);

  log(`Found ${accounts.length} accounts to audit`);

  if (accounts.length === 0) {
    log('Nothing to audit. Exiting.');
    await mongoose.disconnect();
    return;
  }

  // ── Run audits ──
  let done = 0;
  const allResults = await runWithConcurrency(accounts, async (account) => {
    const r = await auditAccount(account);
    done++;
    if (done % 20 === 0 || done === accounts.length) {
      log(`Progress: ${done}/${accounts.length}`);
    }
    return r;
  }, CONCURRENCY);

  // ── Patch broken accounts ──
  if (!DRY_RUN) {
    const toBePatch = allResults.filter((r) => !r.error && r.patchActions.length > 0);
    log(`Patching ${toBePatch.length} accounts...`);
    let patched = 0;
    for (const r of toBePatch) {
      await patchAccount(Account, WarmupStatus, AccountStatus, r).catch((e) => {
        err(`Failed to patch ${r.email}: ${e.message}`);
      });
      patched++;
    }
    log(`Patched ${patched} accounts`);
  }

  // ── Summary ──
  const healthy  = allResults.filter((r) => r.verdict === 'healthy').length;
  const degraded = allResults.filter((r) => r.verdict === 'degraded').length;
  const broken   = allResults.filter((r) => r.verdict === 'broken').length;
  const errors   = allResults.filter((r) => r.error).length;

  log('');
  log('══════════════ SUMMARY ══════════════');
  log(`Total audited : ${allResults.length}`);
  log(`Healthy       : ${healthy}`);
  log(`Degraded      : ${degraded}  (DNS/blacklist warnings, status unchanged)`);
  log(`Broken        : ${broken}   (auth/cert failure — ${DRY_RUN ? 'would be' : 'was'} patched to reconnect)`);
  log(`Exceptions    : ${errors}`);
  log('═════════════════════════════════════');

  // ── Breakdown by failure type ──
  const byReason = {};
  for (const r of allResults) {
    if (r.verdict === 'healthy') continue;
    for (const a of r.patchActions || []) {
      byReason[a] = (byReason[a] || 0) + 1;
    }
    if (r.checks?.oauth && !r.checks.oauth.ok) {
      const k = `oauth:${r.checks.oauth.reason}`;
      byReason[k] = (byReason[k] || 0) + 1;
    }
    if (r.checks?.smtp && !r.checks.smtp.ok) {
      const k = `smtp:${r.checks.smtp.reason}`;
      byReason[k] = (byReason[k] || 0) + 1;
    }
    if (r.checks?.imap && !r.checks.imap.ok) {
      byReason[`imap:${r.checks.imap.reason}`] = (byReason[`imap:${r.checks.imap.reason}`] || 0) + 1;
    }
    if (r.checks?.dnsbl?.listed?.length) {
      r.checks.dnsbl.listed.forEach((l) => {
        byReason[`dnsbl:${l.zone}`] = (byReason[`dnsbl:${l.zone}`] || 0) + 1;
      });
    }
    if (r.checks?.dns?.issues?.length) {
      r.checks.dns.issues.forEach((i) => {
        byReason[`dns:${i}`] = (byReason[`dns:${i}`] || 0) + 1;
      });
    }
  }

  if (Object.keys(byReason).length > 0) {
    log('');
    log('Failure breakdown:');
    Object.entries(byReason)
      .sort((a, b) => b[1] - a[1])
      .forEach(([k, v]) => log(`  ${k.padEnd(45)} ${v}`));
  }

  // ── Broken account list ──
  const brokenList = allResults.filter((r) => r.verdict === 'broken');
  if (brokenList.length > 0) {
    log('');
    log('Broken accounts (first 50):');
    brokenList.slice(0, 50).forEach((r) => log(`  [${r.provider}] ${r.email}  →  ${r.errorMsg}`));
  }

  // ── JSON output ──
  if (OUTPUT_FILE) {
    const report = {
      generatedAt: new Date().toISOString(),
      dryRun: DRY_RUN,
      totals: { total: allResults.length, healthy, degraded, broken, errors },
      byReason,
      accounts: allResults,
    };
    fs.writeFileSync(OUTPUT_FILE, JSON.stringify(report, null, 2));
    log(`Full report written to ${OUTPUT_FILE}`);
  }

  await mongoose.disconnect();
  log('Done.');
}

main().catch((e) => {
  err(`Fatal: ${e.message}`);
  err(e.stack);
  process.exit(1);
});
