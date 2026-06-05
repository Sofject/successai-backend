import HttpErrors from "http-errors";

import {
  fetchPipelinesByWorkspaceAndUser,
  fetchPipelinesByWorkspace,
  createNewPipeline,
  updateExistingPipeline,
  updateExistingPipelineValue,
  archiveExistingPipeline,
  updatePipelineStageService,
  reorderPipelineStagesService,
  fetchPipelineStagesByWorkspace,
  deletePipelineStageService,
} from "./dealpipeline.service.js";
import WorkspacePlan from "../billing/models/workspace-plan.model.js";

// Get all pipelines for a user in a workspace
export const getPipelinesByWorkspaceAndUser = async (req, res) => {
  const { workspaceId, userId } = req.params;

  try {
    const pipelines = await fetchPipelinesByWorkspaceAndUser(
      workspaceId,
      userId
    );
    res.status(200).json(pipelines);
  } catch (error) {
      const statusCode = error.statusCode || 500;
      res.status(statusCode).send({"error": error.message || "Failed to fetch pipelines" });
  }
};

// Get all pipelines for a workspace
export const getPipelinesByWorkspace = async (req, res) => {
  const { workspaceId } = req.params;

  try {
    const pipelines = await fetchPipelinesByWorkspace(workspaceId);
    res.status(200).json(pipelines);
  } catch (error) {
    const statusCode = error.statusCode || 500;
    res.status(statusCode).send({"error": error.message || "Failed to fetch pipelines" });
  }
};

// Create a new pipeline
export const createPipeline = async (req, res) => {
  const {
    title,
    workspaceId,
    description,
    labels,
    createdBy,
    stages,
    type = "custom",
  } = req.body;

  try {
    const pipeline = await createNewPipeline({
      title,
      workspaceId,
      description,
      labels,
      createdBy,
      stages,
      type,
    });
    await WorkspacePlan.updateOne(
      { workspace: workspaceId },
      { $inc: { "planUsage.dealPipeline": -1 } }
    );
    res
      .status(201)
      .json({ message: "Pipeline created successfully", pipeline });
  } catch (error) {
    const statusCode = error.statusCode || 500;
    res.status(statusCode).send({
      error: error.message || "Failed to create pipeline",
    });
  }
};

// Update a pipeline
export const updatePipeline = async (req, res) => {
  const { id } = req.params;
  const { title, description, labels, userId, workspaceId, values } = req.body;

  try {
    const pipeline = await updateExistingPipeline(id, {
      labels,
      values,
      userId,
      workspaceId,
    });
    if (!pipeline) {
      return res.status(404).json({ error: "Pipeline not found" });
    }
    res
      .status(200)
      .json({ message: "Pipeline updated successfully", pipeline });
  } catch (error) {
    const statusCode = error.statusCode || 500;
    res.status(statusCode).send({
      error: error.message || "Failed to update pipeline",
    });
  }
};

export const updatePipelineValue = async (req, res) => {
  const { id } = req.params;
  const { totalValue } = req.body;

  try {
    const pipeline = await updateExistingPipelineValue(id, { totalValue });
    if (!pipeline) {
      throw new HttpErrors.NotFound("Pipeline not found");
    }
    res.json({ message: "Pipeline value updated successfully" });
  } catch (error) {
    const statusCode = error.statusCode || 500;
    res.status(statusCode).send({
      error: error.message || "Failed to update pipeline value",
    });
  }
};

// Archive a pipeline
export const archivePipeline = async (req, res) => {
  const { id } = req.params;

  try {
    const pipeline = await archiveExistingPipeline(id);
    if (!pipeline) {
      throw new HttpErrors.NotFound("Pipeline not found");
    }
    res
      .status(200)
      .json({ message: "Pipeline archived successfully", pipeline });
  } catch (error) {
    const statusCode = error.statusCode || 500;
    res.status(statusCode).send({
      error: error.message || "Failed to archive pipeline",
    });
  }
};

// Update pipeline stage
export const updatePipelineStage = async (req, res) => {
  const { pipelineId, stageId } = req.params;
  const { title, valuePerDeal } = req.body;

  try {
    const pipeline = await updatePipelineStageService(
      pipelineId,
      stageId,
      title,
      valuePerDeal
    );

    if (!pipeline) {
      throw new HttpErrors.NotFound("Pipeline not found");
    }
    res
      .status(200)
      .json({ message: "Pipeline stage updated successfully", pipeline });
  } catch (error) {
    const statusCode = error.statusCode || 500;
    res.status(statusCode).send({
      error: error.message || "Failed to update pipeline stage",
    });
  }
};

// Reorder pipeline stages
export const reorderPipelineStages = async (req, res) => {
  const { pipelineId } = req.params;
  const { orderedStageIds } = req.body; // Array of stage _ids in new order

  try {
    const pipeline = await reorderPipelineStagesService(
      pipelineId,
      orderedStageIds
    );

    if (!pipeline) {
      throw new HttpErrors.NotFound("Pipeline not found");
    }
    res
      .status(200)
      .json({ message: "Pipeline stages reordered successfully", pipeline });
  } catch (error) {
    const statusCode = error.statusCode || 500;
    res.status(statusCode).send({
      error: error.message || "Failed to reorder pipeline stages",
    });
  }
};

// Get pipeline stages by workspace
export const getPipelineStagesByWorkspace = async (req, res) => {
  const { workspaceId } = req.params;

  try {
    const stages = await fetchPipelineStagesByWorkspace(workspaceId);
    res.status(200).json(stages);
  } catch (error) {
    const statusCode = error.statusCode || 500;
    res.status(statusCode).send({
      error: error.message || "Failed to fetch pipeline stages",
    });
  }
};

// Delete pipeline stage
export const deletePipelineStage = async (req, res) => {
  const { pipelineId, stageId, targetStageId, workspaceId } = req.body;

  try {
    const pipeline = await deletePipelineStageService(pipelineId, stageId, targetStageId, workspaceId);

    if (!pipeline) {
      throw new HttpErrors.NotFound("Pipeline not found");
    }
    res
      .status(200)
      .json({ message: "Pipeline stage deleted successfully", pipeline });
  } catch (error) {
    const statusCode = error.statusCode || 500;
    res.status(statusCode).send({
      error: error.message || "Failed to delete pipeline stage",
    });
  }
};
