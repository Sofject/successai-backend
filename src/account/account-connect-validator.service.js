// Pre-connect validation: runs after credentials are verified, before account is persisted.
// errors = hard blocks; warnings = surfaced to user but connection allowed.

import dns from 'dns';
import tls from 'tls';
import { getSPFRecord, getDKIMRecord, getDMARCRecord, getMXRecords } from '../common/utils/dnsCheck.js';

function getDomainFromEmail(email = '') {
  return email.split('@')[1]?.toLowerCase() || '';
}

async function withTimeout(promise, ms) {
  return Promise.race([
    promise,
    new Promise((_, reject) => setTimeout(() => reject(new Error(`Timed out after ${ms}ms`)), ms)),
  ]);
}

const PUBLIC_DOMAINS = new Set([
  'gmail.com', 'googlemail.com',
  'outlook.com', 'hotmail.com', 'live.com', 'msn.com',
  'yahoo.com', 'yahoo.co.uk',
]);

export async function validateDns(email) {
  const domain = getDomainFromEmail(email);
  if (!domain) return { passed: false, warnings: ['Cannot determine domain from email'], details: {} };
  if (PUBLIC_DOMAINS.has(domain)) return { passed: true, warnings: [], details: { note: 'Public mailbox domain — DNS checks skipped' } };

  // null = inconclusive (SERVFAIL/timeout) — do not warn on transient resolver failures
  const [spfRaw, mxRaw, dmarcRaw, dkimRaw] = await Promise.all([
    getSPFRecord(domain).catch(() => null),
    getMXRecords(domain).catch(() => null),
    getDMARCRecord(domain).catch(() => null),
    getDKIMRecord(domain).catch(() => null),
  ]);

  const warnings = [];

  if (spfRaw !== null) {
    const spfValue = Array.isArray(spfRaw) ? spfRaw.join('') : '';
    if (!spfValue || !spfValue.includes('v=spf1')) {
      warnings.push('SPF record is missing. Email deliverability may be affected.');
    } else if (!spfValue.includes('-all')) {
      warnings.push('SPF record exists but does not use a strict -all policy. Consider tightening it.');
    }
  }

  if (mxRaw !== null && !(Array.isArray(mxRaw) && mxRaw.length > 0)) {
    warnings.push('No MX records found for this domain.');
  }

  if (dmarcRaw !== null) {
    const dmarcValue = Array.isArray(dmarcRaw) ? (dmarcRaw[0]?.join?.('') || '') : '';
    if (!dmarcValue || !dmarcValue.includes('v=DMARC1')) {
      warnings.push('DMARC record is missing. Email may land in spam without it.');
    } else {
      const policy = dmarcValue.match(/(?:^|;)\s*p=([a-z]+)/i)?.[1]?.toLowerCase();
      if (policy === 'none') {
        warnings.push('DMARC policy is set to p=none (monitoring only). Consider upgrading to quarantine or reject.');
      }
    }
  }

  const dkimSelectorKnown = dkimRaw?.[0]?.selectorKnown !== false;
  const hasDkim = dkimRaw?.some?.((r) => r?.DkimRecord?.length > 0);
  if (dkimRaw !== null && dkimSelectorKnown && !hasDkim) {
    warnings.push('No DKIM record detected for this domain. Set up DKIM signing to improve deliverability.');
  }

  const spfValue = spfRaw !== null ? (Array.isArray(spfRaw) ? spfRaw.join('') : '') : null;
  const dmarcValue = dmarcRaw !== null ? (Array.isArray(dmarcRaw) ? (dmarcRaw[0]?.join?.('') || '') : '') : null;

  return {
    passed: warnings.length === 0,
    warnings,
    details: {
      domain,
      spf: spfValue,
      mx: mxRaw !== null ? (Array.isArray(mxRaw) && mxRaw.length > 0) : null,
      dmarc: dmarcValue,
      dkim: dkimRaw === null || !dkimSelectorKnown ? null : hasDkim,
    },
  };
}

const DOMAIN_DNSBL_ZONES = ['dbl.spamhaus.org', 'multi.surbl.org'];
const IP_DNSBL_ZONES     = ['zen.spamhaus.org', 'bl.spamcop.net'];

// Checks sending domain and SMTP IP against public blacklists (DNSBLs)
export async function validateDnsbl(email, smtpHost = null) {
  const domain = getDomainFromEmail(email);
  const listed = [];

  await Promise.all(
    DOMAIN_DNSBL_ZONES.map((zone) =>
      dns.promises.resolve4(`${domain}.${zone}`)
        .then(() => listed.push({ type: 'domain', zone, target: domain }))
        .catch(() => {})
    )
  );

  if (smtpHost && !['smtp.gmail.com', 'smtp.office365.com'].includes(smtpHost)) {
    const ips = await dns.promises.resolve4(smtpHost).catch(() => []);
    if (ips.length > 0) {
      const reversed = ips[0].split('.').reverse().join('.');
      await Promise.all(
        IP_DNSBL_ZONES.map((zone) =>
          dns.promises.resolve4(`${reversed}.${zone}`)
            .then(() => listed.push({ type: 'ip', zone, target: ips[0] }))
            .catch(() => {})
        )
      );
    }
  }

  const warnings = listed.map((l) =>
    l.type === 'domain'
      ? `Domain "${l.target}" is listed on ${l.zone}. Warmup may be paused.`
      : `SMTP IP ${l.target} is listed on ${l.zone}. Warmup may be paused.`
  );

  return { passed: listed.length === 0, warnings, listed };
}

// Self-signed / hostname-mismatch certs → hard block; other TLS errors → warning
export async function validateSmtpCert({ host, port }) {
  return new Promise((resolve) => {
    const socket = tls.connect(
      {
        host,
        port: Number(port),
        rejectUnauthorized: true,
        minVersion: 'TLSv1.2',
      },
      () => {
        socket.destroy();
        resolve({ passed: true, errors: [], detail: 'TLS certificate is valid' });
      }
    );

    socket.on('error', (e) => {
      socket.destroy();
      const msg = e?.message || 'TLS error';
      const isCertError = /self.signed|certificate|altnames|DEPTH_ZERO_SELF_SIGNED_CERT|CERT_/i.test(msg);
      if (isCertError) {
        resolve({
          passed: false,
          errors: [`SMTP server certificate issue on ${host}: ${msg}. This will cause send failures.`],
          detail: msg,
        });
      } else {
        // Non-cert TLS error — surface as warning, not hard block
        resolve({ passed: true, errors: [], warnings: [`TLS probe to ${host}:${port} failed: ${msg}`], detail: msg });
      }
    });

    socket.setTimeout(8000, () => {
      socket.destroy();
      resolve({ passed: true, errors: [], detail: 'TLS probe timed out — skipping cert check' });
    });
  });
}

export async function validateAccountConnection({ email, provider, smtp = null, skipDnsbl = false, skipDns = false, skipCert = false }) {
  const errors   = [];
  const warnings = [];
  const details  = {};

  const isCustomSmtp = provider === 'custom_imap_smtp' || provider === 'google_imap_smtp';
  const smtpHost = smtp?.host || null;

  if (!skipDns) {
    try {
      const dnsResult = await withTimeout(validateDns(email), 15000);
      details.dns = dnsResult.details;
      warnings.push(...dnsResult.warnings);
    } catch (e) {
      warnings.push(`DNS validation skipped (error: ${e.message})`);
    }
  }

  if (!skipDnsbl) {
    try {
      const dnsblResult = await withTimeout(validateDnsbl(email, isCustomSmtp ? smtpHost : null), 15000);
      details.dnsbl = { listed: dnsblResult.listed };
      warnings.push(...dnsblResult.warnings);
    } catch (e) {
      warnings.push(`Blacklist check skipped (error: ${e.message})`);
    }
  }

  if (!skipCert && isCustomSmtp && smtpHost && smtp?.port) {
    try {
      const certResult = await withTimeout(validateSmtpCert({ host: smtpHost, port: smtp.port }), 10000);
      details.cert = { host: smtpHost, passed: certResult.passed, detail: certResult.detail };
      errors.push(...(certResult.errors || []));
      warnings.push(...(certResult.warnings || []));
    } catch (e) {
      warnings.push(`TLS cert check skipped (error: ${e.message})`);
    }
  }

  return {
    passed: errors.length === 0,
    errors,
    warnings,
    details,
  };
}

