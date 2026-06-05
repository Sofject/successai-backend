// dealWorker.js
import { Queue, Worker } from 'bullmq';
import redisConnection from '../common/utils/config.js'; // Assuming this config exists
import {createDeal} from '../integration/hubspot/service.js'; // Import the service to interact with HubSpot
import { getLimiterConfig, getWorkerConcurrency } from './worker-config.js';

const redisConfig = {
  connection: redisConnection,
  skipVersionCheck: process.env.BULLMQ_SKIP_VERSION_CHECK !== "false",
};
const DEAL_CREATION_CONCURRENCY = getWorkerConcurrency('DEAL_CREATION_QUEUE_CONCURRENCY', 10);
const dealCreationLimiter = getLimiterConfig(
  'DEAL_CREATION_QUEUE_LIMITER_MAX',
  'DEAL_CREATION_QUEUE_LIMITER_DURATION_MS'
);

export const dealCreationWorker = new Worker(
    'dealCreationQueue',
    async job => {
      try {
        const { dealData, userId } = job.data;
  
        const response = await createDeal(dealData);
  
        return response;
      } catch (error) {
        console.error(`Failed to process deal creation job: ${error.message}`);
        throw error;
      }
    },
    {
      ...redisConfig,
      ...(dealCreationLimiter ? { limiter: dealCreationLimiter } : {}),
      concurrency: DEAL_CREATION_CONCURRENCY,
    }
  );
  

export const dealCreationQueue = new Queue('dealCreationQueue', redisConfig);

