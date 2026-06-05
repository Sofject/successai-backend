import HttpErrors from 'http-errors';
import {
  getSPFRecord,
  getDKIMRecord,
  getDMARCRecord,
  getMXRecords,
  getCname,checkDnss,
  getSSLStatus
} from '../common/utils/dnsCheck.js';
import { getDomainFromEmail } from '../common/utils/utils.js';
import _ from 'lodash';
import { PromisePool } from '@supercharge/promise-pool'
import Account from '../account/models/account.model.js'
import { processEmailDeletionQueue } from '../workers/leadQueues.js';
import publicDomains from '../account/publicEmailDomainList.js'

function createStatus(status, label, reason, extra = {}) {
  return {
    status,
    label,
    reason,
    ...extra
  };
}

function normalizeTxtRecord(record) {
  if (!record) {
    return '';
  }

  if (Array.isArray(record)) {
    return record.join('');
  }

  return String(record);
}

function evaluateSpfStatus(spfRecord) {
  return createStatus('warning', 'Inconclusive', 'SPF evaluation not available.');
}

function evaluateDmarcStatus(dmarcRecords) {
  return createStatus('warning', 'Inconclusive', 'DMARC evaluation not available.');
}

function evaluateMxStatus(mxRecords) {
  if (mxRecords === null) {
    return createStatus('warning', 'Inconclusive', 'MX lookup failed due to a DNS server error — could not verify. Try again.', { inconclusive: true });
  }
  if (!mxRecords?.length) {
    return createStatus('fail', 'Missing', 'No MX record found for the domain.');
  }

  return createStatus('pass', 'Pass', 'MX records are configured for the domain.', {
    count: mxRecords.length
  });
}

function evaluateDkimStatus(dkimRecords) {
  return createStatus('warning', 'Inconclusive', 'DKIM evaluation not available.');
}

function toLegacyBoolean(status) {
  return status === 'pass' || status === 'warning';
}

function buildPublicDomainResult(domain) {
  const auth = {
    mx: createStatus('pass', 'Pass', 'Public mailbox provider domain.'),
    spf: createStatus('pass', 'Pass', 'Public mailbox provider domain.'),
    dkim: createStatus('pass', 'Pass', 'Public mailbox provider domain.'),
    dmarc: createStatus('pass', 'Pass', 'Public mailbox provider domain.')
  };

  return {
    domain,
    allPass: true,
    mx: true,
    spf: true,
    dkim: true,
    dmarc: true,
    authentication: auth
  };
}

export async function vitals(accountsData) {
  const accounts = accountsData.map(account => account.email);
  try {
    const failure_list = [];
    const success_list = [];
    const inProgress_list = [];
    const domains = accounts.map(account => getDomainFromEmail(account));
    const uniqueDomains = _.uniq(domains);

    const { results } = await PromisePool
      .withConcurrency(100)
      .for(uniqueDomains)
      .process(async (domain) => {
        if (publicDomains.includes(domain)) {
          return buildPublicDomainResult(domain);
        } else {
          const result = await processDomain(domain);
          return result;
        }
      });
    results.forEach(result => {
      if (result.inconclusive) {
        inProgress_list.push(result);
      } else if (result.allPass) {
        success_list.push(result);
      } else {
        failure_list.push(result);
      }
    });

    return { failure_list, success_list, inProgress_list };
  } catch (err) {
    // console.log(err)
    throw new HttpErrors[400]();
  }
}

async function processDomain(domain) {
  const obj = {
    domain: domain,
    allPass: false,
    mx: false,
    spf: false,
    dkim: false,
    dmarc: false,
    authentication: {
      mx: createStatus('fail', 'Missing', 'No MX record found for the domain.'),
      spf: createStatus('fail', 'Missing', 'No SPF record found on the root domain.'),
      dkim: createStatus('fail', 'Missing', 'No DKIM record found for the domain.'),
      dmarc: createStatus('fail', 'Missing', 'No DMARC record found for the domain.')
    }
  };

  try {
    const spf = await getSPFRecord(domain);
    const dmarc = await getDMARCRecord(domain);
    const mx = await getMXRecords(domain);
    const dkim = await getDKIMRecord(domain);

    const authentication = {
      mx: evaluateMxStatus(mx),
      spf: evaluateSpfStatus(spf),
      dkim: evaluateDkimStatus(dkim),
      dmarc: evaluateDmarcStatus(dmarc)
    };

    obj.allPass =
      authentication.spf.status !== 'fail' &&
      authentication.dkim.status !== 'fail' &&
      authentication.mx.status !== 'fail'

    // SERVFAIL/timeout on MX, SPF, or DKIM → inconclusive; leave DB untouched
    const hasCriticalInconclusive = authentication.mx.inconclusive || authentication.spf.inconclusive || authentication.dkim.inconclusive;
    if (hasCriticalInconclusive) {
      obj.allPass = false;
      obj.inconclusive = true;
    }

    obj.authentication = authentication;
    obj.spf = toLegacyBoolean(authentication.spf.status);
    obj.dkim = authentication.dkim.status === 'pass';
    obj.dmarc = toLegacyBoolean(authentication.dmarc.status);
    obj.mx = toLegacyBoolean(authentication.mx.status);

    // if(!obj?.spf || !obj?.dkim){
    //   const accounts = await Account.find({ domain }).populate('connectionWith');
    //   const jobsData = accounts.map(account => ({
    //     name: "accountDeletionJob",
    //     data: {
    //       account
    //   }
    //   }));
    //   await processEmailDeletionQueue.addBulk(jobsData, {
    //     attempts: 1,
    //   });
    // }

    return obj;
  } catch (error) {
    return obj;
  }
}

export async function checkDns(hostname) {
  const cname = await checkDnss(hostname);
  const cnameValue = cname.cname[0];
  if(cnameValue === process.env.CNAME_VALUE)
    return {cname : cname, status : true }
  else 
    throw new HttpErrors.BadRequest("Please check your custom domain")

}

export async function checkSSL(hostname) {
  const ssl = await getSSLStatus(hostname);
  if(ssl.valid)
    return ssl.valid
  else
    throw new HttpErrors.BadRequest("SSL is not valid for this domain")

}

export async function getWorkspaceDomains(workspaceId) {
  const emails = await Account.distinct('email', { workspaceId, deleted: { $ne: true } })
  const domains = [...new Set(emails.map(e => getDomainFromEmail(e)).filter(Boolean))]
  return domains.filter(d => !publicDomains.includes(d))
}

export async function applyDnsAccountErrors(workspaceId, failingDomains, passingDomains) {
  const ops = []

  for (const { domain, error } of failingDomains) {
    const escaped = domain.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    const domainRegex = new RegExp(`@${escaped}$`, 'i')
    const accountError = error?.includes('DNS check failed') ? error : `DNS check failed: ${error}`
    ops.push(
      Account.updateMany(
        {
          workspaceId, email: domainRegex, deleted: { $ne: true },
          $or: [{ accountError: { $exists: false } }, { accountError: '' }, { accountError: /DNS check failed/i }]
        },
        { $set: { accountError } }
      )
    )
    // Pause warmup for any account on this domain that had it enabled
    ops.push(
      Account.updateMany(
        { workspaceId, email: domainRegex, deleted: { $ne: true }, 'warmup.status': 'enabled' },
        { $set: { 'warmup.status': 'paused' } }
      )
    )
  }

  for (const domain of passingDomains) {
    const escaped = domain.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    const domainRegex = new RegExp(`@${escaped}$`, 'i')
    ops.push(
      Account.updateMany(
        { workspaceId, email: domainRegex, deleted: { $ne: true }, accountError: /DNS check failed/ },
        { $set: { accountError: '' } }
      )
    )
  }

  await Promise.all(ops)

  const blockedCount = await Account.countDocuments({
    workspaceId,
    deleted: { $ne: true },
    accountError: /DNS check failed/
  })

  return { blockedCount }
}

export async function validateDomain(domain) {
  if (!domain || typeof domain !== 'string') {
    return false;
  }
  
  const domainRegex = /^[a-zA-Z0-9]([a-zA-Z0-9\-]{0,61}[a-zA-Z0-9])?(\.[a-zA-Z0-9]([a-zA-Z0-9\-]{0,61}[a-zA-Z0-9])?)*$/;
  
  if (!domainRegex.test(domain)) {
    return false;
  }
  
  if (domain.length > 253) {
    return false;
  }
  
  const labels = domain.split('.');
  if (labels.length < 2) {
    return false;
  }
  
  for (const label of labels) {
    if (label.length === 0 || label.length > 63) {
      return false;
    }
  }
  
  return true;
}
