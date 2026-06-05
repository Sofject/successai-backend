import mongoose from "mongoose";

import CampaignEmailLabel from "../campaigns/models/campaign-email-label.model.js";
import CampaignEmail from "../campaigns/models/campaign-email.model.js";
import * as uniboxService from "../unibox/unibox.service.js";
import LeadsCampaign from "../leads/models/leads-campaign.model.js";
import DealPipeline from "./models/dealpipeline.model.js";
import DealpipelineStage from "./models/dealpipeline.stage.model.js";
import HttpErrors from "http-errors";

// Fetch pipelines for a user in a workspace
export const fetchPipelinesByWorkspaceAndUser = async (workspaceId, userId) => {
  try {
    await createDefaultPipelineForUser(workspaceId, userId);

    // 1. Fetch pipelines
    const pipelines = await DealPipeline.find({
      workspaceId,
      createdBy: userId,
      isActive: true,
    }).populate("labels");

    // Process each pipeline
    for (const pipeline of pipelines) {
      let pipelineTotal = 0;
      
      if (!pipeline.totalValue) {
        for (const label of pipeline.labels) {
          const labelIdStr = label._id.toString();

          const isVisible = pipeline.labels.some(
            (pipelineLabel) => pipelineLabel._id.toString() === labelIdStr
          );
          if (!isVisible) continue; // Skip if not visible

          // Get the default valuePerDeal from the label (fallback)
          const defaultValue = label.valuePerDeal || 0;

          // 2. Build filters for this label
          const filters = { label: new mongoose.Types.ObjectId(labelIdStr) };

          // 3. Fetch campaign emails using unibox service
          const { emailList } = await uniboxService.getInboxEmails({
            filters,
            workspaceId,
          });

          let leadCampaigns = [];
          if (emailList && emailList.length > 0) {
            // 4a. Extract unique lead IDs from campaign emails
            const leadIds = [
              ...new Set(emailList.map((email) => email.lead_id.toString())),
            ];
            // 5a. Fetch lead campaigns by these lead IDs
            leadCampaigns = await LeadsCampaign.find({
              _id: { $in: leadIds },
            }).select("_id valuePerDeal");
          } else {
            // 4b. If no campaign emails, directly query lead campaigns by label
            // (Assuming LeadCampaign documents have a 'label' field)
            leadCampaigns = await LeadsCampaign.find({
              label: new mongoose.Types.ObjectId(labelIdStr),
              workspaceId: new mongoose.Types.ObjectId(workspaceId),
            }).select("_id valuePerDeal");
          }

          // 6. Calculate total for this label by summing contributions from each lead campaign
          let labelTotal = 0;
          for (const lead of leadCampaigns) {
            const contribution =
              lead.valuePerDeal !== null && lead.valuePerDeal !== undefined
                ? lead.valuePerDeal
                : defaultValue;
            labelTotal += contribution;
          }

          pipelineTotal += labelTotal;
        }
      }

      let totalValue = pipeline.totalValue || pipelineTotal; // if pipeline total is already set, use it
      await DealPipeline.findByIdAndUpdate(
        pipeline._id,
        { totalValue: totalValue, updatedBy: userId },
        { new: true }
      );
    }

    // 8. Return updated pipelines
    return await DealPipeline.find({
      workspaceId,
      createdBy: userId,
      isActive: true,
    }).populate("labels");
  } catch (error) {
    const statusCode = error.statusCode || 500;
    let ErrorClass = HttpErrors.InternalServerError;

    if (statusCode !== 500 && HttpErrors[err.name]) {
      ErrorClass = HttpErrors[error.name];
    }

    throw new ErrorClass(error.message || "Failed to get pipeline stage");
  }
};

// Fetch pipelines for a workspace
export const fetchPipelinesByWorkspace = async (workspaceId) => {
  return await DealPipeline.find({ workspaceId, isActive: true }).populate(
    "labels"
  );
};

const findLabelIdsByNames = async (names) => {
  const lowerCaseNames = names.map((name) => name.toLowerCase());
  const labels = await CampaignEmailLabel.find({
    name: { $in: lowerCaseNames.map((name) => new RegExp(`^${name}$`, "i")) },
  }).select("_id");
  return labels.map((label) => label._id);
};
 
export const createNewPipeline = async ({
  title,
  workspaceId,
  description,
  labels,
  createdBy,
  stages = [],
  type = 'custom'
}) => {
  try {
    // Handle default pipeline — global labels only
  if (type === 'default') {
    return await DealPipeline.create({
      title,
      workspaceId,
      description,
      labels,
      createdBy,
      type: 'default'
    });
  }

  // Only for custom pipelines
  const finalStages = [];
  // let totalPipelineValue = 0;

  for (let i = 0; i < stages.length; i++) {
    const stage = stages[i];
    let stageIdToUse;
    let stageTitle;
    let valuePerDeal = stage.valuePerDeal || 0;
    let stageType = 'custom';
    // totalPipelineValue += stage.valuePerDeal;
    

    if (stage.labelId) {
      // This is an existing stage selected from dropdown
      const existingStage = await DealpipelineStage.findOne({
        _id: stage.labelId,
        workspaceId
      });

      if (!existingStage) {
        continue; // Skip if not found
      }

      stageIdToUse = existingStage._id;
      stageTitle = existingStage.title;
      stageType = existingStage.type;
    } else {
      // New stage added manually, create it globally
      const newStage = await DealpipelineStage.create({
        title: stage.title,
        valuePerDeal,
        workspaceId,
        createdBy,
        type: 'custom'
      });

      stageIdToUse = newStage._id;
      stageTitle = newStage.title;
      stageType = newStage.type;
    }

    finalStages.push({
      labelId: stageIdToUse,
      title: stage.title || stageTitle,
      valuePerDeal,
      order: i, // Save the position
      type: stageType
    });
  }

  return await DealPipeline.create({
    title,
    workspaceId,
    // totalValue: totalPipelineValue,
    description,
    createdBy,
    stages: finalStages,
    type: 'custom'
  });
  }
  catch (error) {
    const statusCode = error.statusCode || 500;
    let ErrorClass = HttpErrors.InternalServerError;

    if (statusCode !== 500 && HttpErrors[err.name]) {
      ErrorClass = HttpErrors[error.name];
    }

    throw new ErrorClass(error.message || "Failed to get pipeline stage");
  }
};

export const ensureDefaultPipelineStages = async (workspaceId) => {
  const globalLabels = await CampaignEmailLabel.find({
    createdBy: null,
    workspaceId: null
  });

  if (!globalLabels.length) return;

  const existingStageTitles = await DealpipelineStage
    .find({ workspaceId })
    .distinct('title');

  const missingLabels = globalLabels.filter(label => !existingStageTitles.includes(label.name));

  if (!missingLabels.length) return;

  const stagesToInsert = missingLabels.map(label => ({
    title: label.name,
    valuePerDeal: label.valuePerDeal || 0,
    workspaceId,
    createdBy: null
  }));

  await DealpipelineStage.insertMany(stagesToInsert);
};

export const updateExistingPipeline = async (
  id,
  { labels, values, userId, workspaceId }
) => {
  const allLabelValues = await CampaignEmailLabel.find({
    _id: { $in: labels },
  }).select("valuePerDeal");

  const totalValue = values.reduce((acc, value) => acc + value, 0);

  await DealPipeline.findByIdAndUpdate(
    id,
    { labels, totalValue: totalValue, updatedBy: userId },
    { new: true }
  ).populate("labels");

  return await DealPipeline.find({
    _id: id,
    workspaceId,
    createdBy: userId,
    isActive: true,
  }).populate("labels");
};

export const archiveExistingPipeline = async (id) => {
  // Check if the pipeline is default or custom
  const existingPipeline = await DealPipeline.findById(id);
  if (!existingPipeline) {
    throw new HttpErrors.NotFound("Pipeline not found");
  }
  
  if (existingPipeline.type === 'default') {
    throw new HttpErrors.Forbidden("Cannot archive default pipeline");
  }

  return await DealPipeline.findByIdAndUpdate(
    id,
    { isActive: false },
    { new: true }
  );
};

export const updateExistingPipelineValue = async (id, { totalValue }) => {
  return await DealPipeline.findByIdAndUpdate(
    id,
    { totalValue },
    { new: true }
  );
};

export const createDefaultPipelineForUser = async (workspaceId, userId) => {
  try {
    // 1. Check if default pipeline already exists
    const existingDefault = await DealPipeline.findOne({
      workspaceId,
      type: 'default',
      isActive: true
    });

    if (existingDefault) {
      return existingDefault;
    }

    // 2. Get global labels (those without workspaceId/createdBy)
    const globalLabels = await CampaignEmailLabel.find({
      $or: [
        { createdBy: { $exists: false }, workspaceId: { $exists: false } },
        { createdBy: null, workspaceId: null }
      ]
    }).lean();

    if (!globalLabels.length) {
      throw new HttpErrors.NotFound("No global labels found");
    }

    // 3. Seed missing stages into DealpipelineStage
    const existingStageTitles = await DealpipelineStage
      .find({ workspaceId })
      .distinct('title');

    const missingStages = globalLabels.filter(label => !existingStageTitles.includes(label.name));

    if (missingStages.length > 0) {
      const stagesToInsert = missingStages.map(label => ({
        title: label.name,
        valuePerDeal: label.valuePerDeal || 0,
        workspaceId,
        createdBy: userId,
        type: 'default'
      }));

      await DealpipelineStage.insertMany(stagesToInsert);
    }

    // 4. Fetch final DealpipelineStage records for all globalLabels
    const allStageTitles = globalLabels.map(label => label.name);

    const dealStages = await DealpipelineStage.find({
      workspaceId,
      title: { $in: allStageTitles }
    }).lean();

    // 5. Match stages to original global label order
    const orderedStages = globalLabels.map((label, index) => {
      const matchedStage = dealStages.find(stage => stage.title === label.name);
      if (!matchedStage) {
        return null; // Skip if no match found
      }

      return {
        labelId: matchedStage._id, // Now correctly using DealpipelineStage._id
        title: matchedStage.title,
        type: 'default',
        valuePerDeal: matchedStage.valuePerDeal || 0,
        order: index
      };
    })
      .filter(Boolean); // Remove null values

    // 6. Create the pipeline 
    const defaultPipeline = {
      title: 'Default Pipeline',
      workspaceId,
      description: 'Auto-generated default pipeline',
      totalValue: 0,
      type: 'default',
      isActive: true,
      labels: globalLabels.map(label => label._id),
      stages: orderedStages,
      createdBy: userId,
      updatedBy: userId
    };

    const createdPipeline = await DealPipeline.create(defaultPipeline);

    return createdPipeline;
  } catch (err) {
     const statusCode = err.statusCode || 500;
     let ErrorClass = HttpErrors.InternalServerError;
 
     if (statusCode !== 500 && HttpErrors[err.name]) {
       ErrorClass = HttpErrors[err.name];
     }
 
     throw new ErrorClass(err.message || "Failed to get pipeline stage");
  }
};

export const updatePipelineStageService = async (pipelineId, stageId, title, valuePerDeal) => {
  try {
    const pipeline = await DealPipeline.findOneAndUpdate(
      { _id: pipelineId, 'stages.labelId': stageId },
      {
        $set: {
          'stages.$.title': title,
          'stages.$.valuePerDeal': valuePerDeal
        }
      },
      { new: true }
    );

    if (!pipeline) {
      throw new HttpErrors.NotFound('Pipeline not found');
    }
    
    // TODO: update values to DealpipelineStage collection as well
    // const stage = pipeline.stages.find(s => s.labelId.toString() === stageId);
    // if (stage) {
    //   await DealpipelineStage.findByIdAndUpdate(
    //     stage.labelId,
    //     { title, valuePerDeal },
    //     { new: true }
    //   );
    // }

    return pipeline;
  } catch (err) {
    const statusCode = err.statusCode || 500;
    let ErrorClass = HttpErrors.InternalServerError;

    if (statusCode !== 500 && HttpErrors[err.name]) {
      ErrorClass = HttpErrors[err.name];
    }

    throw new ErrorClass(err.message || "Failed to get pipeline stage");
  }
}

export const reorderPipelineStagesService = async (pipelineId, orderedStageIds) => {
  try {
    const pipeline = await DealPipeline.findById(pipelineId);
    if (!pipeline) {
      throw new HttpErrors.NotFound("Pipeline not found");
    };

    // Map stage orders
    const updatedStages = pipeline.stages.map((stage) => {
      const newOrder = orderedStageIds.indexOf(stage.labelId?.toString());
      return {
        ...stage.toObject(),
        order: newOrder !== -1 ? newOrder : stage.order ?? 0
      };
    });

    // Replace stages with reordered ones
    pipeline.stages = updatedStages;
    await pipeline.save();
    return pipeline;
  } catch (err) {
    const statusCode = err.statusCode || 500;
    let ErrorClass = HttpErrors.InternalServerError;

    if (statusCode !== 500 && HttpErrors[err.name]) {
      ErrorClass = HttpErrors[err.name];
    }

    throw new ErrorClass(err.message || "Failed to get pipeline stage");
  }
};

export const fetchPipelineStagesByWorkspace = async (workspaceId) => {
  try {
    const stages = await DealpipelineStage.find({ workspaceId });

    return stages;
  } catch (error) {
    const statusCode = error.statusCode || 500;
    let ErrorClass = HttpErrors.InternalServerError;

    if (statusCode !== 500 && HttpErrors[error.name]) {
      ErrorClass = HttpErrors[error.name];
    }

    throw new ErrorClass(error.message || "Failed to get pipeline stage");
  }
};

export const deletePipelineStageService = async (pipelineId, stageId, targetStageId, workspaceId) => {
  try {
    const pipeline = await DealPipeline.findById(pipelineId);
    if (!pipeline) {
      throw new HttpErrors.NotFound("Pipeline not found");
    }

    // Ensure the stage exists in pipeline
    const stageToDelete = pipeline.stages.find(s => s.labelId?.toString() === stageId || s._id?.toString() === stageId);
    if (!stageToDelete) {
      throw new HttpErrors.NotFound("Stage not found in pipeline");
    }

    // Ensure target stage is not the same as stage being deleted
    if (targetStageId === stageId) {
      throw new HttpErrors.BadRequest("Cannot delete the target stage");
    }

    // Ensure at least one stage remains after deletion
    if (pipeline.stages.length <= 1) {
      throw new HttpErrors.BadRequest("Cannot delete the last stage in the pipeline");
    }

    // Find label associated with the target pipelineStageId (DealpipelineStage)
    const targetStage = await DealpipelineStage.findOne({
      _id: targetStageId,
      workspaceId
    });

    let matchingLabel = null;
    if (targetStage) {
      matchingLabel = await CampaignEmailLabel.findOne({
        name: targetStage.title,
      });
    }

    // Move all leads from this stage to the targetStageId
    const leadsToUpdate = await LeadsCampaign.find({
      // pipelineId: new mongoose.Types.ObjectId(pipelineId),
      workspaceId: new mongoose.Types.ObjectId(workspaceId),
      pipelineStageId: new mongoose.Types.ObjectId(stageId),
    }).lean();

    for (const lead of leadsToUpdate) {
      await LeadsCampaign.updateOne(
        { _id: lead._id },
        {
          $set: {
            pipelineStageId: new mongoose.Types.ObjectId(targetStageId),
            label: matchingLabel ? matchingLabel._id : null,
          },
        }
      );
    }

    // Remove the stage from the pipeline.stages array
    pipeline.stages = pipeline.stages.filter(
      s => s.labelId?.toString() !== stageId && s._id?.toString() !== stageId
    );
    await pipeline.save();

    // Optionally delete the global stage record — this line is safe to comment until approved
    await DealpipelineStage.findOneAndDelete({ _id: stageId, workspaceId });

    return pipeline;
  } catch (err) {
     const statusCode = err.statusCode || 500;
     let ErrorClass = HttpErrors.InternalServerError;
 
     if (statusCode !== 500 && HttpErrors[err.name]) {
       ErrorClass = HttpErrors[err.name];
     }
 
     throw new ErrorClass(err.message || "Failed to get pipeline stage");
  }
};