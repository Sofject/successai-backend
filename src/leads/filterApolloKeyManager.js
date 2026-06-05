import FilterKeyManager from './FilterKeyManager.js';
import ApolloKeys from './models/apollo-keys.model.js';


let keys = [];
let apolloKeyMgr = new FilterKeyManager({ keys: [] });
let workerToKey = {};

export async function getActiveApiKeys() {

  const activeApiKeys = await ApolloKeys.find({});
  const apolloKeysArr = activeApiKeys[0]?.filterData;
  return apolloKeysArr;
}

export const refreshFilterApolloKeys = async () => {
  try {
    const data = await getActiveApiKeys();
    // Perform operations with the fetched data here
    // let data = [];
    keys = (data || [])
      ?.map((key) => key.trim())
      .filter((key) => key.length > 0);

    workerToKey = {};
    apolloKeyMgr = new FilterKeyManager({ keys });
    return data;
  } catch (error) {
    console.error('Error using data:', error);
    return [];
  }
};

export const initFilterApolloKeyManager = async () => {
  await refreshFilterApolloKeys();
};



const getKeyManagerStats = ({ includeKeys }) => {
  const data = apolloKeyMgr.getStoreData({ includeKeys });
  data.keys?.forEach((key) => {
    key.key = keys[key.index];
  });
  return data;
};

const getKeyFromIndex = (index = -1) => {
  try {
    if (index < 0 || index >= keys.length) {
      throw new Error('Out of bounds index!');
    }
    return keys[index];
  } catch (error) {
    console.error(error);
  }
};
export const getFilterWorkerKey = (workerID) => {
  if (!apolloKeyMgr) {
    apolloKeyMgr = new FilterKeyManager({ keys: [] });
  }
  if (workerToKey[workerID]) {
    return workerToKey[workerID];
  }
  const { success, index, error } = apolloKeyMgr.getKeyIndex();
  if (!success) {
    return {
      success: false,
      error: 'Key not available',
      waitTimeInMs: error?.waitTimeInMs,
    };
  }

  const key = getKeyFromIndex(index);

  if (!key) {
    return { success: false, error: `Key not found @ index: ${index}` };
  }
  workerToKey[workerID] = {
    index,
    key,
  };
  return {
    success: true,
    key,
    returnKey: (priority = Date.now()) => returnWorkerKey(workerID, priority),
  };
};

export const returnWorkerKey = (workerID, newPriority = 0) => {
  if (workerToKey[workerID]) {
    const workerKey = workerToKey[workerID];
    if (!workerKey) {
      return true;
    }
    const res = apolloKeyMgr.addKey(workerKey.index, newPriority);
    delete workerToKey[workerID];
  }
};



export async function filterDisableApolloKeyfor30min(errRespStatus, apiKey, workerID) {
  try {
    returnWorkerKey(workerID, Date.now() + (30 * 60 * 1000)) // do not try this key for 30 min
  } catch (err) {
    console.log("error removing apollo api key", err)
  }
}

export async function dispatchFilterApolloKey(number) {
  try {
    const res = apolloKeyMgr.peekKeys(number?.number);
    return res;
  } catch (error) {
    console.log('error', error)
  }
}







