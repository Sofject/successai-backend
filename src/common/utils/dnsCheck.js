import dns from "dns";
import logger from "./logger.js";
import sslChecker from "ssl-checker";
import HttpErrors from "http-errors";
import { dkimSelectorsArray } from "../../constants/index.js";
import _ from "lodash";
import Domain from "../../warmup/models/domain-dkim.modal.js";
import rollbar from "./rollbar.js";

// Cloudflare + Google DNS — avoids system resolver SERVFAIL false negatives
const resolver = new dns.promises.Resolver();
resolver.setServers(['1.1.1.1', '8.8.8.8', '1.0.0.1', '8.8.4.4']);

// ENODATA/ENOTFOUND → record absent ([]); transient errors → inconclusive (null)
function classifyDnsError(err) {
  if (err.code === 'ENODATA' || err.code === 'ENOTFOUND') return [];
  return null;
}

function buildDkimLookupResult(domain, {
  records = [],
  selector = null,
  advisory = null,
  selectorKnown = true,
  selectorSource = 'stored',
} = {}) {
  return [{
    Name: domain,
    DkimRecord: records,
    DkimSelector: selector,
    DKIMAdvisory: advisory || (selector
      ? 'DKIM record found.'
      : (selectorKnown ? 'No DKIM record found.' : 'DKIM selector unknown.')),
    selectorKnown,
    selectorSource,
  }];
}

async function resolveDkimForSelectors(domain, selectors = [], { selectorKnown = true, selectorSource = 'stored' } = {}) {
  const uniqueSelectors = _.uniq((selectors || []).filter(Boolean));
  const dkimRecords = [];
  let dkimSelector = null;
  let hasTransientError = false;

  for (const selector of uniqueSelectors) {
    const recordName = `${selector}._domainkey.${domain}`;
    try {
      const txtRecords = await resolver.resolveTxt(recordName);
      for (const txtRecord of txtRecords) {
        dkimRecords.push(txtRecord.join(''));
        dkimSelector = selector;
      }
    } catch (err) {
      if (err.code !== 'ENODATA' && err.code !== 'ENOTFOUND') {
        hasTransientError = true;
      }
    }
    if (dkimSelector) break;
  }

  if (!dkimSelector && hasTransientError) return null;

  return buildDkimLookupResult(domain, {
    records: dkimRecords,
    selector: dkimSelector,
    selectorKnown,
    selectorSource,
  });
}

async function getSPFRecord(domain) {
  try {
    const records = await resolver.resolveTxt(domain);
    const spfRecords = records.find((record) =>
      record.join("").includes("v=spf1")
    );
    return spfRecords;
  } catch (err) {
    return classifyDnsError(err);
  }
}

async function getDKIMRecord(domain, selector = "default") {
  try {
    const domainData = await Domain.findOne({ domain });
    const storedSelectors = domainData?.dkimSelector || [];

    if (storedSelectors.length > 0) {
      const result = await resolveDkimForSelectors(domain, storedSelectors, {
        selectorKnown: true,
        selectorSource: 'stored',
      });
      if (result) return result;
    }

    const guessedResult = await resolveDkimForSelectors(domain, dkimSelectorsArray, {
      selectorKnown: false,
      selectorSource: 'guessed',
    });

    if (guessedResult?.[0]?.DkimRecord?.length > 0) {
      return buildDkimLookupResult(domain, {
        records: guessedResult[0].DkimRecord,
        selector: guessedResult[0].DkimSelector,
        selectorKnown: true,
        selectorSource: 'guessed',
        advisory: 'DKIM record found via selector detection.',
      });
    }

    return buildDkimLookupResult(domain, {
      records: [],
      selector: null,
      selectorKnown: false,
      selectorSource: 'guessed',
      advisory: 'DKIM selector unknown — could not verify this domain.',
    });
  } catch (err) {
    rollbar.error(err);
    return null;
  }
}

async function getCname(domain) {
  try {
    const domainData = await Domain.findOne({ domain });
    const records = await dns.promises.resolveCname(domain);
    return records;
  } catch (err) {
    throw new HttpErrors.BadRequest("Please check your custom domain");
  }
}

async function checkDnss(hostname) {
  try {
    const cname = await getCname(hostname);

    if (cname && cname[0] === process.env.CNAME_VALUE) {
      return { cname: cname, status: true };
    } else {
      throw new HttpErrors.BadRequest("Please check your custom domain");
    }
  } catch (error) {
    // console.error("Error in checkDns:", error);
    rollbar.error("Error in checkDns:", error);
    throw new HttpErrors.InternalServerError("Please check your custom domain");
  }
}

async function getDMARCRecord(domain) {
  try {
    const records = await resolver.resolveTxt(`_dmarc.${domain}`);
    return records;
  } catch (err) {
    return classifyDnsError(err);
  }
}

async function getMXRecords(domain) {
  try {
    const records = await resolver.resolveMx(domain);
    return records;
  } catch (err) {
    return classifyDnsError(err);
  }
}

async function getSSLStatus(hostname) {
  try {
    const record = await sslChecker(hostname);
    return record;
  } catch (err) {
    throw new HttpErrors.BadRequest("Please check ssl of your custom domain");
  }
}

export {
  getSPFRecord,
  getDKIMRecord,
  getDMARCRecord,
  getMXRecords,
  getCname,
  checkDnss,
  getSSLStatus,
};
