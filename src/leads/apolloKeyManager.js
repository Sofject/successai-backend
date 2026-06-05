import KeyManager from './KeyManager.js';
import ApolloKeys from './models/apollo-keys.model.js';


let keys = [];
let apolloKeyMgr = new KeyManager({ keys: [] });
let workerToKey = {};

export async function getActiveApiKeys() {

    const activeApiKeys = await ApolloKeys.find({});
    const apolloKeysArr = activeApiKeys[0]?.data;
    return apolloKeysArr;
}

export const refreshApolloKeys = async () => {
  try {
    const data = await getActiveApiKeys();
    // Perform operations with the fetched data here
    // let data = [];
    keys = (data || [])
      ?.map((key) => key.trim())
      .filter((key) => key.length > 0);

    workerToKey = {};
    apolloKeyMgr = new KeyManager({ keys });
    return data;
  } catch (error) {
    console.error('Error using data:', error);
    return [];
  }
};

export const initApolloKeyManager = async () => {
  await refreshApolloKeys();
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
export const getWorkerKey = (workerID) => {
  if (!apolloKeyMgr) {
    apolloKeyMgr = new KeyManager({ keys: [] });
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



export async function disableApolloKeyfor30min(errRespStatus, apiKey, workerID) {
  // Find the document containing the apiKey
  // const apolloKeyObj = await ApolloKeys.findOne();
  try {
    // await ApolloKeys.updateOne({ _id: apolloKeyObj._id }, { $pull: { data: apiKey } });
    
    // await ApolloKeys.updateOne({ _id: apolloKeyObj._id, 'apolloKeys.apolloKey': apiKey }, 
    // { $set: { 'apolloKeys.$.active': false, 'apolloKeys.$.errRespStatus': errRespStatus, 'apolloKeys.$.updatedAt': Date.now()} });
    returnWorkerKey(workerID, Date.now() + (30 * 60 * 1000)) // do not try this key for 30 min
  } catch (err) {
    // console.log("error removing apollo api key", err)
  } 
}

export async function dispatchApolloKey(number) {
  try{
    const res = apolloKeyMgr.peekKeys(number?.number);
    return res;
  }catch (error){
    // console.log('error', error) 
  }
}

/*
export async function disableApolloKey(errRespStatus, apiKey) {
  console.log('...............errRespStatus..........', errRespStatus);
  console.log('...............apiKey..........', apiKey);
  // Find the document containing the apiKey
  const apolloKeyObj = await ApolloKeys.findOne();
  console.log('apolloKeyObj >>>>>>>>>>>')
  const session = await mongoose.startSession();
  console.log(first)
  session.startTransaction();
  console.log('1111111111111111111111111111')
  try {
    // First operation: Pull apiKey from data array
    await ApolloKeys.updateOne(
      { _id: apolloKeyObj._id },
      { $pull: { data: apiKey } },
      { session }
    );
    // Second operation: Update apolloKeys array
    await ApolloKeys.updateOne(
      { _id: apolloKeyObj._id, 'apolloKeys.apolloKey': apiKey },
      { 
        $set: {
          'apolloKeys.$.active': false,
          'apolloKeys.$.errRespStatus': errRespStatus,
          'apolloKeys.$.updatedAt': Date.now()
        }
      },
      { session }
    );
    console.log("hello...........")
    await session.commitTransaction();
  } catch (error) {
    await session.abortTransaction();
    console.error('Transaction aborted due to an error: ApolloAPIKeyDisable', error);
  } finally {
    session.endSession();
  } 
}
*/






