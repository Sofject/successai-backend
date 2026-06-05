import { MinPriorityQueue } from 'datastructures-js';

class FilterKeyManager {
  constructor({ keys }) {
    this.keyStore = keys
      ? MinPriorityQueue.fromArray(
        keys.map((_, index) => ({
          index,
          availableAt: 0,
        })),
        (obj) => obj.availableAt,
      )
      : new MinPriorityQueue();

    this.activeKeyIndex = -1;
  }

  getStore = () => this.keyStore;

  getStoreData = (options = {}) => {
    const { includeKeys = false } = options;
    const data = {
      size: this.keyStore.size(),
    };
    if (includeKeys) data.keys = this.keyStore.toArray();
    return data;
  };

  getKeyIndex = () => {
    try {
      const { availableAt } = this.keyStore.front();
      const now = Date.now();
      if (availableAt > now) {
        const waitTime = availableAt - now;
        const error = new Error(
          `Key is not available yet. Wait for ${Math.ceil(waitTime / 1000)}s`,
        );
        error.data = { waitTimeInMs: waitTime };
        throw error;
      }
      const { index } = this.keyStore.dequeue();
      return { success: true, index };
    } catch (error) {
      console.error(error);
      return { success: false, error: error.data };
    }
  };

  peekKeys = async (n) => {
    try {
      return this.keyStore.toArray().slice(0, n);
    } catch (error) {
      console.error(error);
      return false;
    }
  };

  addKey = (index, time) => {
    try {
      this.keyStore.enqueue({ index, availableAt: time });
      return true;
    } catch (error) {
      console.error(error);
      return false;
    }
  };
}

export default FilterKeyManager;
