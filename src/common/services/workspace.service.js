import Account from "../../account/models/account.model.js";
import { planNames } from "../../billing/enum/plan-names.js";
import WorkspacePlan from "../../billing/models/workspace-plan.model.js";
import CampaignActivity from "../../campaigns/models/campaign-activity.model.js";
import CampaignEmailLabel from "../../campaigns/models/campaign-email-label.model.js";
import CampaignEmail from "../../campaigns/models/campaign-email.model.js";
import CampaignSequence from "../../campaigns/models/campaign-sequence.model.js";
import Campaign from "../../campaigns/models/campaign.model.js";
import ErrorLog from "../../campaigns/models/email-error-logs.model.js";
import SequenceVariant from "../../campaigns/models/sequence-variant.model.js";
import Event from "../../integration/models/Intergration-webhook.model.js";
import LeadStatus from "../../leads/enum/lead-status.enum.js";
import LeadsUsage from "../../leads/models/lead-usage.model.js";
import LeadsCampaign from "../../leads/models/leads-campaign.model.js";
import LeadCampaignSaved from "../../leads/models/leads.saved.campaign.model.js";
import LeadSaved from "../../leads/models/leads.saved.model.js";
import Tag from "../../tag/tag.model.js";
import User from "../../user/models/user.model.js";
import WarmupBlocklist from "../../warmup/models/warmup-blocklist.model.js";
import WorkSpace from "../../workSpaces/models/workSpace.model.js";
import mongoose from "mongoose";

export async function createDefaultWorkspace() {
  try {
    const CHUNK_SIZE = 1000;
    let skip = 0;
    let users;

    do {
      users = await User.find().skip(skip).limit(CHUNK_SIZE);

      const workspaces = users.map(user => ({
        name: 'My Organization',
        createdBy: user?._id,
      }));

      await WorkSpace.insertMany(workspaces);
      console.log(`Processed ${users.length} users in this chunk.`);

      skip += CHUNK_SIZE;

    } while (users.length > 0);

    console.log(`Created default workspace for all users`);

  } catch (err) {
    console.log("error", err);
  }
}


export async function setDefaultWorkspaceId() {

  const BATCH_SIZE = 1000;

  try {

    let skip = 0;
    let users;
    let totalProcessed = 0;

    do {
      users = await User.find().skip(skip).limit(BATCH_SIZE);

      for (const user of users) {
        const workspace = await WorkSpace.findOne({ name: 'My Organization', createdBy: user._id });

        if (workspace) {
          await Campaign.updateMany(
            { createdBy: user._id },
            { $set: { workspaceId: workspace._id } }
          );

          await Account.updateMany(
            { createdBy: user._id },
            { $set: { workspaceId: workspace._id } }
          );
        } else {
          console.log(`No default workspace found for user: ${user.email}`);
        }
      }

      skip += BATCH_SIZE;
      totalProcessed += users.length;

      console.log(`Processed ${totalProcessed} users so far.`);

    } while (users.length > 0);

    console.log('Updated all campaigns and accounts with specific workspaceId.');
  } catch (err) {
    console.log("error", err);
  }
}

export async function activateDefaultWorkspaces() {
  try {
    const result = await WorkSpace.updateMany(
      { name: 'My Organization' },
      { $set: { isActive: true } }
    );

    console.log(`Activated ${result.modifiedCount} workspaces.`);
  } catch (err) {
    console.log("error", err);
  }
}

export async function setCurrentWorkspaceIdInUser() {

  const BATCH_SIZE = 1000;

  try {

    let skip = 0;
    let users;
    let totalProcessed = 0;

    do {
      users = await User.find().skip(skip).limit(BATCH_SIZE);

      for (const user of users) {
        const workspace = await WorkSpace.findOne({ name: 'My Organization', createdBy: user._id });

        if (workspace) {
          await User.findOneAndUpdate(
            { _id: user._id },
            { currentWorkspace: workspace._id }
          );
        } else {
          console.log(`No default workspace found for user: ${user.email}`);
          const workspace = await WorkSpace.findOne({ name: 'My Organization', createdBy: user._id });
          if (workspace) {
            await User.findOneAndUpdate(
              { _id: user._id },
              { currentWorkspace: workspace._id }
            );
          }
        }
      }

      skip += BATCH_SIZE;
      totalProcessed += users.length;

      console.log(`Processed ${totalProcessed} users so far.`);

    } while (users.length > 0);

    console.log('Updated all campaigns and accounts with specific workspaceId.');
  } catch (err) {
    console.log("error", err);
  }
}

export async function setCurrentWorkspaceIdInLeadsCampaign() {
  const BATCH_SIZE = 1000;

  try {
    let skip = 0;
    let users;
    let totalProcessed = 0;

    do {
      users = await User.find().skip(skip).limit(BATCH_SIZE);

      for (const user of users) {
        const workspace = await WorkSpace.findOne({ name: 'My Organization', createdBy: user._id });

        if (workspace) {
          const updatedLeads = await LeadsCampaign.updateMany(
            { createdBy: user._id },
            { $set: { workspaceId: workspace._id } }
          );

          console.log(`Updated ${updatedLeads.modifiedCount} leads for user: ${user.email}`);
        } else {
          console.log(`No default workspace found for user: ${user.email}`);
        }
      }

      skip += BATCH_SIZE;
      totalProcessed += users.length;

      console.log(`Processed ${totalProcessed} users so far.`);

    } while (users.length > 0);

    console.log('Successfully updated all leads with the respective workspaceId.');
  } catch (err) {
    console.error("Error occurred:", err);
  }
}

export async function setCurrentWorkspaceIdInLeadsCampaignSaved() {
  const BATCH_SIZE = 1000;

  try {
    let skip = 0;
    let users;
    let totalProcessed = 0;

    do {
      users = await User.find().skip(skip).limit(BATCH_SIZE);

      for (const user of users) {
        const workspace = await WorkSpace.findOne({ name: 'My Organization', createdBy: user._id });

        if (workspace) {
          const updatedLeads = await LeadCampaignSaved.updateMany(
            { user: user._id },
            { $set: { workspaceId: workspace._id } }
          );

          console.log(`Updated ${updatedLeads.modifiedCount} leads for user: ${user.email}`);
        } else {
          console.log(`No default workspace found for user: ${user.email}`);
        }
      }

      skip += BATCH_SIZE;
      totalProcessed += users.length;

      console.log(`Processed ${totalProcessed} users so far.`);

    } while (users.length > 0);

    console.log('Successfully updated all leads with the respective workspaceId.');
  } catch (err) {
    console.error("Error occurred:", err);
  }
}

export async function setCurrentWorkspaceIdInLeadsUsage() {
  const BATCH_SIZE = 1000;

  try {
    let skip = 0;
    let users;
    let totalProcessed = 0;

    do {
      users = await User.find().skip(skip).limit(BATCH_SIZE);

      for (const user of users) {
        const workspace = await WorkSpace.findOne({ name: 'My Organization', createdBy: user._id });

        if (workspace) {
          const updatedLeads = await LeadsUsage.updateMany(
            { user: user._id },
            { $set: { workspaceId: workspace._id } }
          );

          console.log(`Updated ${updatedLeads.modifiedCount} leads for user: ${user.email}`);
        } else {
          console.log(`No default workspace found for user: ${user.email}`);
        }
      }

      skip += BATCH_SIZE;
      totalProcessed += users.length;

      console.log(`Processed ${totalProcessed} users so far.`);

    } while (users.length > 0);

    console.log('Successfully updated all leads with the respective workspaceId.');
  } catch (err) {
    console.error("Error occurred:", err);
  }
}

export async function setCurrentWorkspaceIdInLeadsSaved() {
  const BATCH_SIZE = 1000;

  try {
    let skip = 0;
    let users;
    let totalProcessed = 0;

    do {
      users = await User.find().skip(skip).limit(BATCH_SIZE);

      for (const user of users) {
        const workspace = await WorkSpace.findOne({ name: 'My Organization', createdBy: user._id });

        if (workspace) {
          const updatedLeads = await LeadSaved.updateMany(
            { user: user._id },
            { $set: { workspaceId: workspace._id } }
          );

          console.log(`Updated ${updatedLeads.modifiedCount} leads for user: ${user.email}`);
        } else {
          console.log(`No default workspace found for user: ${user.email}`);
        }
      }

      skip += BATCH_SIZE;
      totalProcessed += users.length;

      console.log(`Processed ${totalProcessed} users so far.`);

    } while (users.length > 0);

    console.log('Successfully updated all leads with the respective workspaceId.');
  } catch (err) {
    console.error("Error occurred:", err);
  }
}

export async function setCurrentWorkspaceIdInBlocklist() {
  const BATCH_SIZE = 1000;

  try {
    let skip = 0;
    let users;
    let totalProcessed = 0;

    do {
      users = await User.find().skip(skip).limit(BATCH_SIZE);

      for (const user of users) {
        const workspace = await WorkSpace.findOne({ name: 'My Organization', createdBy: user._id });

        if (workspace) {
          const updatedLeads = await WarmupBlocklist.updateMany(
            { createdBy: user._id },
            { $set: { workspaceId: workspace._id } }
          );

          console.log(`Updated ${updatedLeads.modifiedCount} leads for user: ${user.email}`);
        } else {
          console.log(`No default workspace found for user: ${user.email}`);
        }
      }

      skip += BATCH_SIZE;
      totalProcessed += users.length;

      console.log(`Processed ${totalProcessed} users so far.`);

    } while (users.length > 0);

    console.log('Successfully updated all leads with the respective workspaceId.');
  } catch (err) {
    console.error("Error occurred:", err);
  }
}

export async function setCurrentWorkspaceIdInTags() {
  const BATCH_SIZE = 1000;

  try {
    let skip = 0;
    let users;
    let totalProcessed = 0;

    do {
      users = await User.find().skip(skip).limit(BATCH_SIZE);

      for (const user of users) {
        const workspace = await WorkSpace.findOne({ name: 'My Organization', createdBy: user._id });

        if (workspace) {
          const updatedLeads = await Tag.updateMany(
            { createdBy: user._id },
            { $set: { workspaceId: workspace._id } }
          );

          console.log(`Updated ${updatedLeads.modifiedCount} leads for user: ${user.email}`);
        } else {
          console.log(`No default workspace found for user: ${user.email}`);
        }
      }

      skip += BATCH_SIZE;
      totalProcessed += users.length;

      console.log(`Processed ${totalProcessed} users so far.`);

    } while (users.length > 0);

    console.log('Successfully updated all leads with the respective workspaceId.');
  } catch (err) {
    console.error("Error occurred:", err);
  }
}

export async function setCurrentWorkspaceIdInCampaignEmailLabel() {
  const BATCH_SIZE = 1000;

  try {
    let skip = 0;
    let users;
    let totalProcessed = 0;

    do {
      users = await User.find().skip(skip).limit(BATCH_SIZE);

      for (const user of users) {
        const workspace = await WorkSpace.findOne({ name: 'My Organization', createdBy: user._id });

        if (workspace) {
          const updatedLeads = await CampaignEmailLabel.updateMany(
            { createdBy: user._id },
            { $set: { workspaceId: workspace._id } }
          );

          console.log(`Updated ${updatedLeads.modifiedCount} leads for user: ${user.email}`);
        } else {
          console.log(`No default workspace found for user: ${user.email}`);
        }
      }

      skip += BATCH_SIZE;
      totalProcessed += users.length;

      console.log(`Processed ${totalProcessed} users so far.`);

    } while (users.length > 0);

    console.log('Successfully updated all leads with the respective workspaceId.');
  } catch (err) {
    console.error("Error occurred:", err);
  }
}

export async function setCurrentWorkspaceIdInCampaignEvent() {
  const BATCH_SIZE = 1000;

  try {
    let skip = 0;
    let users;
    let totalProcessed = 0;

    do {
      users = await User.find().skip(skip).limit(BATCH_SIZE);

      for (const user of users) {
        const workspace = await WorkSpace.findOne({ name: 'My Organization', createdBy: user._id });

        if (workspace) {
          const updatedLeads = await Event.updateMany(
            { createdBy: user._id },
            { $set: { workspaceId: workspace._id } }
          );

          console.log(`Updated ${updatedLeads.modifiedCount} leads for user: ${user.email}`);
        } else {
          console.log(`No default workspace found for user: ${user.email}`);
        }
      }

      skip += BATCH_SIZE;
      totalProcessed += users.length;

      console.log(`Processed ${totalProcessed} users so far.`);

    } while (users.length > 0);

    console.log('Successfully updated all leads with the respective workspaceId.');
  } catch (err) {
    console.error("Error occurred:", err);
  }
}

export async function setIsEarlyBirdInWorkspace() {
  const BATCH_SIZE = 1000;

  try {

    let skip = 0;
    let users;
    let totalProcessed = 0;

    do {
      users = await User.find({ isEarlyBirdAccessUser: true }).skip(skip).limit(BATCH_SIZE);

      for (const user of users) {
        await WorkSpace.findOneAndUpdate({ name: 'My Organization', createdBy: user._id }, { isEarlyBirdAccessUser: true, EarlyBirdPlan: user?.EarlyBirdPlan }, { new: true });
      }

      skip += BATCH_SIZE;
      totalProcessed += users.length;

      console.log(`Processed ${totalProcessed} users so far.`);

    } while (users.length > 0);

    console.log('Updated isEarlyBird in all workspaces.');
  } catch (err) {
    console.log("error", err);
  }
}

export async function setAppsumoCodeInWorkspace() {
  const BATCH_SIZE = 1000;

  try {

    let skip = 0;
    let users;
    let totalProcessed = 0;

    do {
      const users = await User.find({ appSumoCode: { $exists: true } }).skip(skip).limit(BATCH_SIZE);

      for (const user of users) {
        await WorkSpace.findOneAndUpdate({ name: 'My Organization', createdBy: user._id }, { appSumoCode: user?.appSumoCode, assignedPlan: user?.assignedPlan }, { new: true });
      }

      skip += BATCH_SIZE;
      totalProcessed += users?.length;

      console.log(`Processed ${totalProcessed} users so far.`);

    } while (users?.length > 0);

    console.log('Updated appSumoCode in all workspaces.');
  } catch (err) {
    console.log("error", err);
  }
}

export async function updateWorkspaceTimezone() {
  try {
    const CHUNK_SIZE = 1000;
    let skip = 0;
    let workspaces;

    do {
      // Fetch workspaces in chunks
      workspaces = await WorkSpace.find().skip(skip).limit(CHUNK_SIZE);

      // Update the 'istimezone' field to false for each workspace
      const workspaceIds = workspaces.map(workspace => workspace._id);
      await WorkSpace.updateMany(
        { _id: { $in: workspaceIds } },
        { $set: { istimezone: false, timezone: "" } }
      );

      console.log(`Processed ${workspaces.length} workspaces in this chunk.`);

      skip += CHUNK_SIZE;

    } while (workspaces.length > 0);

    console.log(`Updated the istimezone field for all workspaces`);

  } catch (err) {
    console.log("Error", err);
  }
}

export async function retainLatestErrorLogs() {
  const BATCH_SIZE = 1000;

  try {
    let skip = 0;
    let accounts;
    let totalProcessed = 0;

    do {
      accounts = await Account.find().skip(skip).limit(BATCH_SIZE);

      for (const account of accounts) {
        const errorLogs = await ErrorLog.find({ emailAccount: account._id }).sort({ createdAt: -1 });

        if (errorLogs.length > 10) {
          const logsToKeep = errorLogs.slice(0, 10).map(log => log._id);

          await ErrorLog.deleteMany({ emailAccount: account._id, _id: { $nin: logsToKeep } });
          console.log(`Deleted error logs for account ${account._id}, kept ${logsToKeep.length} logs.`);
        }
      }

      skip += BATCH_SIZE;
      totalProcessed += accounts.length;

      console.log(`Processed ${totalProcessed} accounts so far.`);

    } while (accounts.length > 0);

    console.log('Finished retaining latest error logs for each account.');
  } catch (err) {
    console.error("Error:", err);
  }
}

export async function cleanUpLeadsCampaign() {
  const BATCH_SIZE = 1000;

  try {
    let skip = 0;
    let totalInvalidLeadCampaigns = 0;
    let leadCampaigns;

    do {
      leadCampaigns = await LeadsCampaign.find().skip(skip).limit(BATCH_SIZE);
      console.log(`Processing ${leadCampaigns.length} lead campaigns...`);

      for (const leadCampaign of leadCampaigns) {
        const campaignExists = await Campaign.findOne({ _id: leadCampaign.campaign })
        if (!campaignExists) {
          await LeadsCampaign.deleteOne({ _id: leadCampaign._id });
          totalInvalidLeadCampaigns++;
        }
      }

      skip += BATCH_SIZE;
    } while (leadCampaigns.length > 0);

    console.log(`Total lead campaigns with non-existing campaigns: ${totalInvalidLeadCampaigns}`);
  } catch (err) {
    console.error("Error:", err);
  }
}

export async function optimizedCleanUpLeadsCampaign() {
  const BATCH_SIZE = 1000;

  try {
    let skip = 0;
    let totalInvalidLeadCampaigns = 0;
    let leadCampaigns;

    do {
      leadCampaigns = await LeadsCampaign.find().skip(skip).limit(BATCH_SIZE);
      console.log(`Processing ${leadCampaigns.length} lead campaigns...`);

      const campaignIds = leadCampaigns.map(leadCampaign => leadCampaign.campaign);
      const existingCampaigns = await Campaign.find({ _id: { $in: campaignIds } }, { _id: 1 });
      const existingCampaignIds = new Set(existingCampaigns.map(campaign => campaign._id.toString()));

      const idsToDelete = leadCampaigns
        .filter(leadCampaign => !existingCampaignIds.has(leadCampaign.campaign.toString()))
        .map(leadCampaign => leadCampaign._id);

      if (idsToDelete.length > 0) {
        const deleteResult = await LeadsCampaign.deleteMany({ _id: { $in: idsToDelete } });
        totalInvalidLeadCampaigns += deleteResult.deletedCount;
        console.log(`Deleted ${deleteResult.deletedCount} lead campaigns...`, idsToDelete[0]);
      }

      skip += BATCH_SIZE;
    } while (leadCampaigns.length > 0);

    console.log(`Total lead campaigns with non-existing campaigns: ${totalInvalidLeadCampaigns}`);
  } catch (err) {
    console.error("Error:", err);
  }
}


export async function cleanUpCampaignEmails() {
  const BATCH_SIZE = 1000;

  try {
    let skip = 0;
    let totalDeletedCampaignEmails = 0;
    let campaignEmails;

    do {
      campaignEmails = await CampaignEmail.find().skip(skip).limit(BATCH_SIZE);
      console.log(`Processing ${campaignEmails.length} campaign emails...`);

      for (const campaignEmail of campaignEmails) {
        const campaignExists = await Campaign.findOne({ _id: campaignEmail.campaign_id });

        if (!campaignExists) {
          await CampaignEmail.deleteOne({ _id: campaignEmail._id });
          totalDeletedCampaignEmails++;
        }
      }

      skip += BATCH_SIZE;
    } while (campaignEmails.length > 0);

    console.log(`Total campaign emails deleted due to non-existing campaigns: ${totalDeletedCampaignEmails}`);
    return totalDeletedCampaignEmails;
  } catch (err) {
    console.error("Error:", err);
  }
}

export async function cleanUpCampaignActivities() {
  const BATCH_SIZE = 1000;

  try {
    let skip = 0;
    let totalDeletedCampaignActivities = 0;
    let campaignActivities;

    do {
      campaignActivities = await CampaignActivity.find().skip(skip).limit(BATCH_SIZE);
      console.log(`Processing ${campaignActivities.length} campaign activities...`);

      for (const campaignActivity of campaignActivities) {
        const campaignExists = await Campaign.findOne({ _id: campaignActivity.campaign_id });

        if (!campaignExists) {
          await CampaignActivity.deleteOne({ _id: campaignActivity._id });
          totalDeletedCampaignActivities++;
        }
      }

      skip += BATCH_SIZE;
    } while (campaignActivities.length > 0);

    console.log(`Total campaign activities deleted due to non-existing campaigns: ${totalDeletedCampaignActivities}`);
    return totalDeletedCampaignActivities;
  } catch (err) {
    console.error("Error:", err);
  }
}

export async function optimizedCleanUpCampaignActivities() {
  const BATCH_SIZE = 1000;

  try {
    let skip = 0;
    let totalDeletedCampaignActivities = 0;
    let campaignActivities;

    do {
      campaignActivities = await CampaignActivity.find().skip(skip).limit(BATCH_SIZE);
      console.log(`Processing ${campaignActivities.length} campaign activities...`);

      const campaignIds = campaignActivities.map(activity => activity.campaign_id);
      const existingCampaigns = await Campaign.find({ _id: { $in: campaignIds } }, { _id: 1 });
      const existingCampaignIds = new Set(existingCampaigns.map(campaign => campaign._id.toString()));

      const idsToDelete = campaignActivities
        .filter(activity => !existingCampaignIds.has(activity.campaign_id.toString()))
        .map(activity => activity._id);

      if (idsToDelete.length > 0) {
        const deleteResult = await CampaignActivity.deleteMany({ _id: { $in: idsToDelete } });
        totalDeletedCampaignActivities += deleteResult.deletedCount;
        console.log(`Deleted ${deleteResult.deletedCount} campaign activities...`);
      }

      skip += BATCH_SIZE;

    } while (campaignActivities.length > 0);

    console.log(`Total campaign activities deleted due to non-existing campaigns: ${totalDeletedCampaignActivities}`);
    return totalDeletedCampaignActivities;
  } catch (err) {
    console.error("Error:", err);
  }
}


export async function cleanUpLeadUsageForDeletedUsers() {
  const BATCH_SIZE = 1000;

  try {
    let skip = 0;
    let totalDeletedLeadUsageRecords = 0;
    let deletedUsers;

    do {
      deletedUsers = await User.find({ isDeleted: true }).skip(skip).limit(BATCH_SIZE);
      console.log(`Processing ${deletedUsers.length} deleted users...`);

      for (const user of deletedUsers) {
        const deleteResult = await LeadsUsage.deleteMany({ user: user._id });
        totalDeletedLeadUsageRecords += deleteResult.deletedCount;
      }

      skip += BATCH_SIZE;
    } while (deletedUsers.length > 0);

    console.log(`Total lead usage records deleted for deleted users: ${totalDeletedLeadUsageRecords}`);
    return totalDeletedLeadUsageRecords;
  } catch (err) {
    console.error("Error:", err);
  }
}

export async function createVariantsForSequences() {
  try {
    const sequences = await CampaignSequence.find();

    const createVariantsPromises = sequences.map((sequence) => 
      SequenceVariant.create({
        name: 'A',
        subject: sequence?.subject,
        body: sequence?.body,
        sequenceId: sequence?._id,
        accountId: sequence?.accountId,
      })
    );

    const results = await Promise.allSettled(createVariantsPromises);

    results.forEach((result, index) => {
      if (result?.status === 'fulfilled') {
        console.log(`Variant ${index + 1} created successfully`);
      } else {
        console.error(`Error creating variant ${index + 1}:`, result.reason);
      }
    });
  } catch (error) {
    console.error('Error finding sequences:', error);
  }
}

export async function updateEmailForWithVariants() {
  try {
    const campaigns = await Campaign.find({ status: "active" }, { _id: 1 });

    if (!campaigns.length) {
      return;
    }

    const campaignIds = campaigns.map((c) => c?._id);

    const sequences = await CampaignSequence.find({ campaign: { $in: campaignIds } }, { _id: 1, campaign: 1 });

    if (!sequences.length) {
      return;
    }

    const sequenceIds = sequences.map((s) => s?._id);

    const variants = await SequenceVariant.find({ sequenceId: { $in: sequenceIds } }, { _id: 1, sequenceId: 1 });

    const variantMap = variants.reduce((map, variant) => {
      map[variant?.sequenceId?.toString()] = variant?._id;
      return map;
    }, {});

    const batchSize = 1000;
    let batchStart = 0;

    while (true) {
      const emails = await CampaignEmail.find(
        { sequence_id: { $in: sequenceIds } },
        { _id: 1, sequence_id: 1 }
      )
        .skip(batchStart)
        .limit(batchSize);

      if (!emails.length) {
        break;
      }

      const emailUpdatePromises = emails.map((email) => {
        const variantId = variantMap[email?.sequence_id?.toString()];
        if (variantId) {
          return CampaignEmail.updateOne(
            { _id: email._id },
            { $set: { variant_id: variantId } }
          );
        }
        return Promise.resolve();
      });

      const results = await Promise.allSettled(emailUpdatePromises);

      const successCount = results.filter((r) => r.status === "fulfilled").length;
      const failureCount = results.filter((r) => r.status === "rejected").length;

      console.log(`${successCount} emails updated successfully in this batch.`);
      if (failureCount > 0) {
        console.error(`${failureCount} email updates failed in this batch.`);
      }

      batchStart += batchSize;
    }

    console.log("Email update process completed.");
  } catch (error) {
    console.error("Error updating emails with variants:", error);
  }
}

export async function updateSpecificUserLeads() {
  try {
    const leads = await LeadsCampaign.updateMany(
      {
        campaign: new mongoose.Types.ObjectId("676314a866748d4100293ed0"),
        status: LeadStatus.Bounced
      },
      {
        status: LeadStatus.Contacted,
        linkedinStatus: LeadStatus.linkedinBounced
      }
    )
    console.log("Leads update process completed.", leads);
  } catch (error) {
    console.error("Error updating emails with variants:", error);
  }
}

export async function updateUserCampaigns() {
  try {
    const oldWorkspaceId   = new mongoose.Types.ObjectId('67113ae46f3ed662ff136e94')
    const newWorkspaceId   = new mongoose.Types.ObjectId('676464c5ba07eb1f0d2c96fa')
    const newCreatedBy     = new mongoose.Types.ObjectId('676464c5ba07eb1f0d2c96f7')

    const campaigns = await Campaign
      .find({ workspaceId: oldWorkspaceId })
      .select('_id')
      .lean()

    const campaignIds = campaigns.map(c => c._id)
    if (campaignIds.length === 0) {
      console.log('No campaigns found for update.')
      return
    }

    await Promise.all([
      Campaign.updateMany(
        { _id: { $in: campaignIds } },
        { 
          $set: {
            workspaceId: newWorkspaceId,
            createdBy:   newCreatedBy
          }
        }
      ),

      CampaignSequence.updateMany(
        { campaign: { $in: campaignIds } },
        { $set: { createdBy: newCreatedBy } }
      ),

      LeadsCampaign.updateMany(
        { campaign: { $in: campaignIds } },
        {
          $set: {
            createdBy: newCreatedBy,
            workspaceId: newWorkspaceId,
          }
        }
      ),

      Account.updateMany(
        { workspaceId: oldWorkspaceId },
        { 
          $set: {
            workspaceId: newWorkspaceId,
            createdBy:   newCreatedBy
          }
        }
      ),
    ])

    console.log('Campaigns updated successfully.')
  } catch (error) {
    console.log('Error updating campaigns:', error)
  }
}
