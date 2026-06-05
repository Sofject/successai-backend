import axios from "axios";
import { getMinTotalAccountsEmailEngineInstance } from "../../account/account.service.js";
import Account from "../../account/models/account.model.js";
import Domain from "../../warmup/models/domain-dkim.modal.js";
import rollbar from "./rollbar.js";

export async function makeDeliveryTest(account, accessToken, EMAIL_ENGINE_URL) {
  const url = `${EMAIL_ENGINE_URL}/v1/delivery-test/account/${account}`;
  let config = {
    method: 'post',
    url: url,
    headers: {
      'Authorization': `Bearer ${accessToken}`,
      'x-ee-timeout': '1000000'
    }
  };
  try {
    const response = await axios(config);
    return response.data;
  } catch (error) {
    rollbar.log('makeDeliveryTest', error);
  }
}

export async function getDeliveryResult(id, emailEngineAccountId) {
  const accountRecord = await Account.findOne({emailEngineAccountId: emailEngineAccountId}).populate('connectionWith');
  const { accessToken, ip: EMAIL_ENGINE_URL } = accountRecord.connectionWith;
  const url = `${EMAIL_ENGINE_URL}/v1/delivery-test/check/${id}`;
  let config = {
    method: 'get',
    url: url,
    headers: {
      'Authorization': `Bearer ${accessToken}`,
      'x-ee-timeout': '1000000'
    }
  };
  try {
    const response = await axios(config);
    return response.data;
  } catch (error) {
    rollbar.log('getDeliveryResult', error);
  }
}

export async function domainAuthenticationAndSelectors() {
  try {
    const activeAccounts = await Account.find({
      'deliveryTest.deliveryTestId': { $exists: true, $ne: null },
      emailEngineAccountId: { $exists: true, $ne: null },
    })
      .select('_id deliveryTest emailEngineAccountId connectionWith')
      .populate({ path: 'connectionWith', select: 'accessToken ip' })
      .lean();

    const settledResults = await Promise.allSettled(activeAccounts.map(async (account) => {
      try {
        const result = await getDeliveryResult(account.deliveryTest.deliveryTestId, account.emailEngineAccountId);

        if (!result) {
          return { updateOne: { filter: { _id: account._id }, update: { $set: { 'deliveryTest.deliveryTestId': null, 'deliveryTest.timeStamp': null, 'deliveryTest.retry': 0 } } } };
        }

        if (result.success === true) {
          if (result?.dkim?.results?.length > 0) {
            const { status, signingDomain, selector } = result.dkim.results[0];
            if (status?.result === 'pass') {
              await Domain.updateOne(
                { domain: signingDomain },
                { $addToSet: { dkimSelector: selector } },
                { upsert: true }
              );
            }
          }
          // Clear deliveryTestId now that the test is complete
          return { updateOne: { filter: { _id: account._id }, update: { $set: { 'deliveryTest.deliveryTestId': null, 'deliveryTest.timeStamp': null, 'deliveryTest.retry': 0 } } } };
        } else if (result.success === false) {
          if (account.deliveryTest.retry >= 3) {
            return { updateOne: { filter: { _id: account._id }, update: { $set: { 'deliveryTest.deliveryTestId': null, 'deliveryTest.timeStamp': null } } } };
          }

          const timeDifference = ((new Date()) - (account.deliveryTest.timeStamp)) / (1000 * 60);
          if (timeDifference >= 15 && result.status === 'no data') {
            const { accessToken, ip: EMAIL_ENGINE_URL } = account.connectionWith;
            const data = await makeDeliveryTest(account.emailEngineAccountId, accessToken, EMAIL_ENGINE_URL);
            return { updateOne: { filter: { _id: account._id }, update: { $set: { 'deliveryTest.deliveryTestId': data.deliveryTest, 'deliveryTest.timeStamp': new Date(), 'deliveryTest.retry': (account.deliveryTest.retry + 1) } } } };
          }
        }
      } catch (err) {
        rollbar.error('Error processing account', { accountId: account._id, error: err });
      }
    }));

    const bulkOps = settledResults
      .filter(r => r.status === 'fulfilled' && r.value)
      .map(r => r.value);

    if (bulkOps.length > 0) {
      await Account.bulkWrite(bulkOps);
    }

  } catch (err) {
    console.error('Error in domainAuthenticationAndSelectors', err);
  }
}
