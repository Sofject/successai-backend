import mongoose from "mongoose";
import WorkspacePlan from "../src/billing/models/workspace-plan.model.js";

import dotenv from 'dotenv';
dotenv.config(); 

async function runMigration() {
  await mongoose.connect(process.env.DB_URL);

  const updateFields = {
    "planUsage.activeLeadsRecurring": false,
    "planUsage.monthlyEmailsRecurring": false,
    "planUsage.aiWriterCreditsRecurring": false,
    "planUsage.linkedinCreditsRecurring": false,
    "planUsage.leadsCreditsRecurring": false,
    "planUsage.dailyLeadLimitRecurring": false,
    "planUsage.emailAccountsLimitRecurring": false,
    "planUsage.bounceCreditRecurring": false,
    "planUsage.savedContactsRecurring": false,
    "planUsage.dealPipelineRecurring": false,
    "planUsage.dataEnrichmentCreditsRecurring": false,
    "planUsage.buyerIntendDataTopiscsRecurring": false,
  };

  const result = await WorkspacePlan.updateMany({}, { $set: updateFields });

  await mongoose.disconnect();
}

runMigration().catch((err) => {
  console.error("❌ Migration failed", err);
});
