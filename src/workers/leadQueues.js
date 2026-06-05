import "../common/startup/config.js";
import { Queue } from "bullmq";
import redisConnection from "../common/utils/config.js";
import {
  CAMPAIGN_IMPORT_QUEUE,
  COMPANY_EXPORT_QUEUE,
  LEAD_EXPORT_QUEUE,
} from "./leadQueueNames.js";

const leadfinderBullPrefix =
  process.env.LEADFINDER_BULLMQ_PREFIX ||
  process.env.BULLMQ_PREFIX ||
  "bull";

const redisConfig = {
  connection: redisConnection,
  skipVersionCheck: process.env.BULLMQ_SKIP_VERSION_CHECK !== "false",
  prefix: leadfinderBullPrefix,
};

const apolloleadLookupQueue = new Queue("apolloleadLookupQueue", redisConfig);
const useBouncerQueue = new Queue("useBouncerQueue", redisConfig);
const processCsvQueue = new Queue("processCsvQueue", redisConfig);
const processCampaignQueue = new Queue("processCampaignQueue", redisConfig);
const processEmailDeletionQueue = new Queue("processEmailDeletionQueue", redisConfig);
const cacheLeadLookupQueue = new Queue("cacheLeadLookupQueue", redisConfig);
const cDBLeadLookupQueue = new Queue("cDBLeadLookupQueue", redisConfig);
const csvLeadLookupQueue = new Queue("csvLeadLookupQueue", redisConfig);
const campaignLeadVerificationLookupQueue = new Queue("campaignLeadVerificationLookupQueue", redisConfig);
const addToCampaignVerificationLookupQueue = new Queue("addToCampaignVerificationLookupQueue", redisConfig);
const campaignsLeadLookupQueue = new Queue("campaignsLeadLookupQueue", redisConfig);
const useCSVBouncerQueue = new Queue("useCSVBouncerQueue", redisConfig);
const workerquery = new Queue(LEAD_EXPORT_QUEUE, redisConfig);
const workerquerycampaign = new Queue(CAMPAIGN_IMPORT_QUEUE, redisConfig);
const workercompanyquery = new Queue(COMPANY_EXPORT_QUEUE, redisConfig);
const listenrichment = new Queue("listenrichment", redisConfig);
const successAIPollingQueue = new Queue("successAIPollingQueue", redisConfig);

export {
  addToCampaignVerificationLookupQueue,
  apolloleadLookupQueue,
  cacheLeadLookupQueue,
  campaignLeadVerificationLookupQueue,
  campaignsLeadLookupQueue,
  cDBLeadLookupQueue,
  csvLeadLookupQueue,
  leadfinderBullPrefix,
  listenrichment,
  processCampaignQueue,
  processCsvQueue,
  processEmailDeletionQueue,
  redisConfig,
  successAIPollingQueue,
  useBouncerQueue,
  useCSVBouncerQueue,
  workercompanyquery,
  workerquery,
  workerquerycampaign,
};
