import EmailEngine from "../account/models/email_engine_instances.js";
import rollbar from "../common/utils/rollbar.js";
import { Subject } from "../slack/slack.constant.js";
import { postMessage } from "../slack/slack.js";
import axios from 'axios';
import dns from 'dns/promises';

const apiKey = process.env.MXTOOLBOX_API_KEY;
const apiUrl = (ip) => `https://api.mxtoolbox.com/api/v1/Lookup/blacklist/?argument=${ip}`;

const BLACKLISTS = [
  'zen.spamhaus.org',
  'bl.spamcop.net',
  'b.barracudacentral.org',
  'dnsbl.sorbs.net',
  'cbl.abuseat.org'
];

async function checkBlacklist(ip) {
    try {
        const response = await axios({
            method: 'get',
            url: apiUrl(ip),
            headers: { Authorization: apiKey },
        });
        const failedList = Array.isArray(response.data.Failed) ? response.data.Failed : [];
        const failedNames = failedList.map((item) => item.Name);
        return {
            isBlacklisted: failedNames.length > 0,
            failedNames,
        };
    } catch (error) {
        console.error(`Error checking blacklist for IP (${ip}):`, error);
        rollbar.error(`Error checking blacklist for IP (${ip}):`, error);
        return false; // Assume not blacklisted on error
    }
}

async function checkIpOnBlacklists(ip) {
  const reversedIp = ip.split('.').reverse().join('.');
  const failedLists = [];

  for (const blacklist of BLACKLISTS) {
    const query = `${reversedIp}.${blacklist}`;
    try {
      await dns.lookup(query);
      // If DNS resolves, IP is listed
      failedLists.push(blacklist);
    } catch (err) {
      if (err.code !== 'ENOTFOUND') {
        console.error(`Error checking ${blacklist} for IP ${ip}:`, err);
      }
      // ENOTFOUND just means not listed, ignore
    }
  }

  return {
    isBlacklisted: failedLists.length > 0,
    failedNames: failedLists
  };
}

export async function postUpdateOfEmailEngineInstanceStatsInSlack() {
    try {
        const emailEngineDocuments = await EmailEngine.find({}, { name: 1, ip: 1, totalAccounts:1 }).lean();

        const data = await Promise.all(
            emailEngineDocuments.map(async (doc) => {
                const ip = doc.ip.replace(/^https?:\/\//, '').split(':')[0];
                const { isBlacklisted, failedNames } = await checkBlacklist(ip);
        
                return {
                    [doc.name]: {
                        ip: doc.ip,
                        total_accounts: doc.totalAccounts,
                        ip_blacklisted: isBlacklisted,
                        blackList_names: failedNames,
                    },
                };
            })
        );

        await postMessage(Subject.EMAIL_ENGINE_INSTANCE_STATS, data);
    } catch (error) {
        console.error('Error occurred in postUpdateOfEmailEngineInstanceStatsInSlack function:', error);
    }
}

export async function checkIpHealth() {
  try {
    const emailEngineDocuments = await EmailEngine.find({}, { name: 1, ip: 1, total_accounts: 1 }).lean();

    const resultData = [];

    for (const doc of emailEngineDocuments) {
      const ip = doc.ip.replace(/^https?:\/\//, '').split(':')[0];

      const { isBlacklisted, failedNames } = await checkIpOnBlacklists(ip);

      // Prepare structured object for this engine
      const engineData = {
        [doc.name]: {
          ip: doc.ip,
          total_accounts: doc.totalAccounts || 0, // fallback if not in DB
          ip_blacklisted: isBlacklisted,
          blackList_names: failedNames
        }
      };

      resultData.push(engineData);
    }

    // Send to Slack (structured JSON instead of simple string)
    await postMessage(Subject.EMAIL_ENGINE_INSTANCE_STATS, resultData);
  } catch (error) {
    console.error('Error occurred in checkIpHealth function:', error);
    rollbar.error('Error occurred in checkIpHealth function:', error);
  }
}
