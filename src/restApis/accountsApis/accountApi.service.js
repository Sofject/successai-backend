import Account from "../../account/models/account.model.js";
import publicDomains from '../../account/publicEmailDomainList.js'
import _ from 'lodash';
import { PromisePool } from '@supercharge/promise-pool';
import axios from "axios";
import AccountStatus from "../../account/enum/account-status.enum.js";
import WarmupStatus from "../../account/enum/warmup-status.enum.js";
import {
  getMailboxReadiness,
  getReadinessMessages,
} from "../../account/mailbox-readiness.service.js";
import EmailEngine from '../../account/models/email_engine_instances.js';
import {
  getSPFRecord,
  getDKIMRecord,
  getDMARCRecord,
  getMXRecords,
} from './accountVitalsCheck.js'


export function getAccountsPaginatedList(query, options) {
  return Account.paginate(query, options);
}

export async function getAccountStatus(email, workspaceId) {

  const account = await Account.findOne({ email: email, workspaceId: workspaceId });
  const modifiedAccount = {
    account: account?.email,
    status: account?.status,
    warmupStatus: account?.warmup?.status
  };
  return modifiedAccount;
}

export async function getAccountVitals(emails, workspaceId) {
  try {
    // check if account exists
    const accounts = await Account.find({ email: { $in: emails }, workspaceId: workspaceId });
    if (accounts.length === 0) {
      return { status: 'fail', message: 'Accounts not found' };
    }
    const dnsRecord = await accountVitals(accounts);
    return dnsRecord;
  } catch (error) {
    return { status: 'fail', message: 'Account not found' };
  }
}

export async function updateAccount(email, status, workspaceId) {
  try {
    const currentAccount = await Account.findOne({ email: email, workspaceId: workspaceId });
    if (!currentAccount) {
      return { status: 'fail', message: 'Account not found' };
    }

    if (status === WarmupStatus.Enabled) {
      const readiness = await getMailboxReadiness(currentAccount);
      if (!readiness.canSendWarmup || !readiness.canReceiveWarmup) {
        const { blockers } = getReadinessMessages(readiness);
        return {
          status: 'blocked',
          message: blockers[0] || 'Cannot enable warmup. Please resolve mailbox health issues first.',
          readiness,
        };
      }
    }

    const account = await Account.findOneAndUpdate(
      { email: email, workspaceId: workspaceId },
      { 'warmup.status': status },
      { new: true }
    );

    if (!account) {
      return { status: 'fail', message: 'Account not found' };
    }

    return { status: 'success', account };
  } catch (error) {
    return { status: 'fail', message: 'Account not found' };
  }
}

export async function deleteAccountFromEmailEngine(id, connectionWith) {
  const { ip: EMAIL_ENGINE_URL, accessToken } = connectionWith;
  const apiKey = accessToken
  const url = `${EMAIL_ENGINE_URL}/v1/account/${id}`;
  let config = {
    method: 'delete',
    url: url,
    headers: {
      'Authorization': `Bearer ${apiKey}`,
      'Content-Type': 'application/json',
    },
  };
  return await axios(config);
}

export async function decreaseTotalAccountsForId(connectionWith) {
  await EmailEngine.updateOne({ _id: connectionWith }, { $inc: { totalAccounts: -1 } });
}

export async function accountVitals(accountsData) {
  const accountsInProcess = accountsData.filter(account => account.deliveryTest && account.deliveryTest.deliveryTestId != null).map(account => account.email);
  try {
    const failure_list = [];
    const success_list = [];
    const inProgress_list = [];
    const domains = accountsData.map(account => getDomainFromEmail(account));
    const uniqueDomains = _.uniq(domains);

    const { results } = await PromisePool
      .withConcurrency(100)
      .for(uniqueDomains)
      .process(async (domain) => {
        if (publicDomains.includes(domain)) {
          const obj = {
            domain: domain,
            allPass: true,
            mx: true,
            spf: true,
            dkim: true,
            dmarc: true,
          };
          return obj;
        } else {
          const result = await processDomain(domain);
          return result;
        }
      });

    results.forEach(result => {
      if (result.allPass) {
        success_list.push(result);
      } else {
        failure_list.push(result);
      }
    });

    accountsInProcess.forEach(result => {
      const domain = result.split('@')[1];
      inProgress_list.push({
        domain: domain,
        pending: true
      })
    });

    return { failureList: failure_list, successList: success_list, inProgressList: inProgress_list };
  } catch (err) {
    return { status: 'fail', message: 'Error while testing vitals testing' };
  }
}

export function getDomainFromEmail(email) {
  const domain = email.split('@')[1];
  return domain;
}

async function processDomain(domain) {
  const obj = {
    domain: domain,
    allPass: false,
    mx: false,
    spf: false,
    dkim: false,
    dmarc: false,
  };

  try {
    const spf = await getSPFRecord(domain);
    const dmarc = await getDMARCRecord(domain);
    const mx = await getMXRecords(domain);
    const dkim = await getDKIMRecord(domain);
    const hasDkim = Array.isArray(dkim) && dkim.length > 0 && dkim[0]?.selectorKnown !== false && dkim[0].DkimRecord.length > 0;

    if (spf?.length && hasDkim && dmarc?.length && mx?.length) {
      obj.allPass = true;
    }

    if (spf?.length) {
      obj.spf = true;
    }
    if (hasDkim) {
      obj.dkim = true;
    }
    if (dmarc?.length) {
      obj.dmarc = true;
    }
    if (mx?.length) {
      obj.mx = true;
    }
    return obj;
  } catch (error) {
    return obj;
  }
}

export async function deleteAccount(emails, workspaceId) {
  const accountsToDelete = await Account.find({ email: { $in: emails }, workspaceId: workspaceId });

  if (!accountData) {
    return { status: 'fail', message: 'Account not found' };
  }

  if (accountData.emailEngineAccountId !== null) {
    try {
      const e_account = await deleteAccountFromEmailEngine(accountData.emailEngineAccountId, accountData.connectionWith);
      if (e_account.data.deleted) {
        await Account.updateOne({ _id: accountData._id }, { $set: { status: AccountStatus.Paused, 'warmup.status': WarmupStatus.Paused, emailEngineAccountId: null } });
        await decreaseTotalAccountsForId(accountData.connectionWith);
      }
    } catch (err) {
      await Account.updateOne({ _id: accountData._id }, { $set: { status: AccountStatus.Paused, 'warmup.status': WarmupStatus.Paused, emailEngineAccountId: null } });
    }
  }
  try {
    await Account.deleteById({ _id: accountData?._id });
  } catch (err) {
    return { status: 'fail', message: 'Account Error failed please contact team' };
  }
  return { status: 'success' };
}
