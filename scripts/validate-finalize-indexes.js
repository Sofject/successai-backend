import CampaignEmail from "../src/campaigns/models/campaign-email.model.js";
import CampaignActivity from "../src/campaigns/models/campaign-activity.model.js";

const REQUIRED = [
  {
    model: "CampaignEmail",
    key: { unique_id: 1 },
    note: "idempotent finalize upsert lookup",
  },
  {
    model: "CampaignEmail",
    key: { sent_on: -1, createdAt: -1 },
    note: "stuck-state reconciliation scan",
  },
  {
    model: "CampaignActivity",
    key: { campaign_email_id: 1, type: 1 },
    note: "idempotent sent activity upsert lookup",
  },
];

function normalizeKey(key = {}) {
  return JSON.stringify(
    Object.keys(key)
      .sort()
      .reduce((acc, next) => {
        acc[next] = key[next];
        return acc;
      }, {})
  );
}

function hasIndex(indexes = [], requiredKey = {}) {
  const target = normalizeKey(requiredKey);
  return indexes.some((entry) => normalizeKey(entry[0]) === target);
}

function readIndexes(model) {
  return model.schema.indexes();
}

function run() {
  const byModel = {
    CampaignEmail: readIndexes(CampaignEmail),
    CampaignActivity: readIndexes(CampaignActivity),
  };

  let missing = 0;
  for (const requirement of REQUIRED) {
    const present = hasIndex(byModel[requirement.model] || [], requirement.key);
    if (present) {
      console.log(`OK    ${requirement.model} ${JSON.stringify(requirement.key)} - ${requirement.note}`);
      continue;
    }
    missing += 1;
    console.log(`MISS  ${requirement.model} ${JSON.stringify(requirement.key)} - ${requirement.note}`);
  }

  if (missing > 0) {
    console.error(`Finalize index validation failed: ${missing} required index(es) missing.`);
    process.exitCode = 1;
    return;
  }

  console.log("Finalize index validation passed.");
}

run();

