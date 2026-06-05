import express from 'express';
import {
  getPipelinesByWorkspaceAndUser,
  getPipelinesByWorkspace,
  createPipeline,
  updatePipeline,
  updatePipelineValue,
  archivePipeline,
  updatePipelineStage,
  reorderPipelineStages,
  getPipelineStagesByWorkspace,
  deletePipelineStage
} from './dealpipeline.controller.js';

const router = express.Router();

router.get('/:workspaceId/user/:userId', getPipelinesByWorkspaceAndUser);
router.get('/:workspaceId', getPipelinesByWorkspace);
router.get('/deal-stages/:workspaceId', getPipelineStagesByWorkspace);
router.post('/', createPipeline);
router.put('/:id', updatePipeline);
router.put('/:id/value', updatePipelineValue);
router.delete('/:id', archivePipeline);
router.delete('/delete-stage/from-pipeline', deletePipelineStage);

router.patch('/update/:pipelineId/stages/:stageId', updatePipelineStage);
router.patch('/pipeline-stages/:pipelineId/stages/reorder', reorderPipelineStages);

export default router;
