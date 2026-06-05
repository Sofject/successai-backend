import express from "express";
import { adminAuth } from "../common/middleware/auth.middleware.js";
import {
  getRuntimeControlState,
  mapControlError,
  pauseStage,
  resumeStage,
  updatePrepareThreadPoolSize,
  updateStageConcurrency,
} from "./runtime-control.service.js";

const router = express.Router();

router.use(adminAuth);

router.get("/state", async (req, res) => {
  try {
    const state = await getRuntimeControlState();
    res.json(state);
  } catch (error) {
    const mapped = mapControlError(error);
    res.status(mapped.status).json({ message: mapped.message });
  }
});

router.post("/stage/pause", async (req, res) => {
  try {
    const stage = String(req.body?.stage || "").trim().toLowerCase();
    const result = await pauseStage({ req, stage });
    res.json(result);
  } catch (error) {
    const mapped = mapControlError(error);
    res.status(mapped.status).json({ message: mapped.message });
  }
});

router.post("/stage/resume", async (req, res) => {
  try {
    const stage = String(req.body?.stage || "").trim().toLowerCase();
    const result = await resumeStage({ req, stage });
    res.json(result);
  } catch (error) {
    const mapped = mapControlError(error);
    res.status(mapped.status).json({ message: mapped.message });
  }
});

router.post("/prepare-thread-pool/size", async (req, res) => {
  try {
    const result = await updatePrepareThreadPoolSize({
      req,
      poolSize: req.body?.poolSize,
    });
    res.json(result);
  } catch (error) {
    const mapped = mapControlError(error);
    res.status(mapped.status).json({ message: mapped.message });
  }
});

router.post("/stage/concurrency", async (req, res) => {
  try {
    const stage = String(req.body?.stage || "").trim().toLowerCase();
    const result = await updateStageConcurrency({
      req,
      stage,
      concurrency: req.body?.concurrency,
    });
    res.json(result);
  } catch (error) {
    const mapped = mapControlError(error);
    res.status(mapped.status).json({ message: mapped.message });
  }
});

export default router;

