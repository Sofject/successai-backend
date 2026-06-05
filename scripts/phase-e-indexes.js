import mongoose from "mongoose";
import dotenv from "dotenv";

import Campaign from "../src/campaigns/models/campaign.model.js";
import CampaignEmail from "../src/campaigns/models/campaign-email.model.js";
import QueueCampaign from "../src/campaigns/models/queue-campagin.model.js";
import CampaignErrorLog from "../src/campaigns/models/campaign-error-log.models.js";

dotenv.config();

const PHASE_E_INDEXES = [
  {
    model: Campaign,
    key: { isLaunched: 1, status: 1, runUntilComplete: 1, startDate: 1, endDate: 1 },
    options: { name: "phasee_campaign_eligibility_window_idx" },
  },
  {
    model: Campaign,
    key: { isLaunched: 1, status: 1, "activeSchedule.From": 1, "activeSchedule.To": 1 },
    options: { name: "phasee_campaign_active_schedule_idx" },
  },
  {
    model: CampaignEmail,
    key: { campaign_id: 1, createdAt: -1 },
    options: { name: "phasee_campaign_email_campaign_createdAt_idx" },
  },
  {
    model: CampaignEmail,
    key: { from: 1, createdAt: -1 },
    options: { name: "phasee_campaign_email_from_createdAt_idx" },
  },
  {
    model: CampaignEmail,
    key: { campaign_id: 1, lead_id: 1, fromType: 1, createdAt: -1 },
    options: { name: "phasee_campaign_email_lead_fromType_createdAt_idx" },
  },
  {
    model: QueueCampaign,
    key: { campaign_id: 1, createdAt: -1 },
    options: { name: "phasee_queue_campaign_campaign_createdAt_idx" },
  },
  {
    model: QueueCampaign,
    key: { campaign_id: 1, lead_id: 1, sequence_step: 1 },
    options: { name: "phasee_queue_campaign_lead_step_idx" },
  },
  {
    model: CampaignErrorLog,
    key: { fromEmail: 1, createdAt: -1 },
    options: { name: "phasee_campaign_error_fromEmail_createdAt_idx" },
  },
  {
    model: CampaignErrorLog,
    key: { createdAt: -1 },
    options: { name: "phasee_campaign_error_createdAt_idx" },
  },
];

async function createPhaseEIndexes() {
  for (const { model, key, options } of PHASE_E_INDEXES) {
    const collectionName = model.collection.collectionName;
    const indexName = options?.name;
    try {
      await model.collection.createIndex(key, options);
      console.log(`Created index ${indexName} on ${collectionName}`);
    } catch (error) {
      const conflictByName =
        error?.codeName === "IndexOptionsConflict" &&
        String(error?.message || "").includes("Index already exists with a different name");
      if (conflictByName) {
        console.log(`Equivalent index already exists on ${collectionName}, skipping ${indexName}`);
      } else {
        throw error;
      }
    }
  }
}

async function dropPhaseEIndexes() {
  for (const { model, options } of PHASE_E_INDEXES) {
    const collectionName = model.collection.collectionName;
    const indexName = options?.name;
    try {
      await model.collection.dropIndex(indexName);
      console.log(`Dropped index ${indexName} on ${collectionName}`);
    } catch (error) {
      if (error?.codeName === "IndexNotFound" || error?.message?.includes("index not found")) {
        console.log(`Index ${indexName} not found on ${collectionName}, skipping`);
      } else {
        throw error;
      }
    }
  }
}

async function run() {
  const isRollback = process.argv.includes("--down");
  if (!process.env.DB_URL) {
    throw new Error("DB_URL is not set in environment.");
  }

  await mongoose.connect(process.env.DB_URL, {
    maxPoolSize: Number.parseInt(process.env.DB_POOL_SIZE || "10", 10),
  });

  try {
    if (isRollback) {
      await dropPhaseEIndexes();
    } else {
      await createPhaseEIndexes();
    }
  } finally {
    await mongoose.disconnect();
  }
}

run().catch((error) => {
  console.error("Phase E index migration failed:", error);
  process.exitCode = 1;
});
