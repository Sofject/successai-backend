import mongoose from 'mongoose';
import logger from '../utils/logger.js';
let leadfinderDbConnection;

export default {
  async connect() {
    await mongoose.connect(process.env.DB_URL, { maxPoolSize: process.env.DB_POOL_SIZE});
    logger.log('✅ Connected to MongoDB');
  },
  async disconnect() {
    await mongoose.disconnect();
  },
};



export const leadfinderDb = {
  async connect() {
    if (leadfinderDbConnection && leadfinderDbConnection.readyState === 1) {
      return; // already connected
    }
    
    const db_connection = process.env.NODE_ENV === "local" ? process.env.DB_URL : process.env.LEADFINDER_DB;
    leadfinderDbConnection = mongoose.createConnection(db_connection, { maxPoolSize: process.env.DB_POOL_SIZE });

    await leadfinderDbConnection.asPromise();

    logger.log("✅ Connected to LeadFinderDB");
  },

  async disconnect() {
    if (leadfinderDbConnection) {
      await leadfinderDbConnection.close();
    }
  },

  get connection() {
    return leadfinderDbConnection;
  },
};

