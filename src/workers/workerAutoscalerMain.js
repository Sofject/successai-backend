import "./../common/startup/config.js";
import dbConnection from "../common/startup/dbConnection.js";
import uncaughtErrors from "../common/startup/uncaughtErrors.js";
import logger from "../common/utils/logger.js";
import { initSentry } from "../common/utils/sentry.js";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { pipelineQueues } from "./pipelineQueue.js";
import { recordAutoscalerEvaluation } from "../campaign-v2/ops-metrics.service.js";

initSentry();

const execFileAsync = promisify(execFile);
const POLL_MS = Number.parseInt(process.env.WORKER_AUTOSCALER_POLL_MS || "30000", 10);
const PIPELINE_MIN = Number.parseInt(process.env.PIPELINE_AUTOSCALE_MIN || "2", 10);
const PIPELINE_MAX = Number.parseInt(process.env.PIPELINE_AUTOSCALE_MAX || "8", 10);
const SCALE_OUT_LAG = Number.parseInt(process.env.PIPELINE_AUTOSCALE_SCALE_OUT_LAG || "200", 10);
const SCALE_IN_LAG = Number.parseInt(process.env.PIPELINE_AUTOSCALE_SCALE_IN_LAG || "20", 10);
const SCALE_COOLDOWN_MS = Number.parseInt(process.env.PIPELINE_AUTOSCALE_COOLDOWN_MS || "120000", 10);
const PM2_BIN = process.env.PM2_BIN || "pm2";
const PM2_SAVE_ON_SCALE = (process.env.PM2_SAVE_ON_SCALE || "true").toLowerCase() === "true";

let lastScaleAt = 0;

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function getLagFromCounts(counts = {}) {
  return Number(counts.waiting || 0) + Number(counts.active || 0) + Number(counts.delayed || 0);
}

async function getPipelineLagSnapshot() {
  const [ingest, prepare, send, finalize] = await Promise.all([
    pipelineQueues.ingest.getJobCounts("waiting", "active", "delayed"),
    pipelineQueues.prepare.getJobCounts("waiting", "active", "delayed"),
    pipelineQueues.send.getJobCounts("waiting", "active", "delayed"),
    pipelineQueues.finalize.getJobCounts("waiting", "active", "delayed"),
  ]);

  return {
    ingest,
    prepare,
    send,
    finalize,
    ingestLag: getLagFromCounts(ingest),
    prepareLag: getLagFromCounts(prepare),
    sendLag: getLagFromCounts(send),
    finalizeLag: getLagFromCounts(finalize),
  };
}

async function getPm2ProcessCount(name) {
  const { stdout } = await execFileAsync(PM2_BIN, ["jlist"]);
  const processes = JSON.parse(stdout);
  return processes.filter((proc) => proc?.name === name && proc?.pm2_env?.status === "online").length;
}

async function scalePm2Process(name, instances) {
  await execFileAsync(PM2_BIN, ["scale", name, String(instances)]);
  if (PM2_SAVE_ON_SCALE) {
    await execFileAsync(PM2_BIN, ["save"]);
  }
}

async function maybeScalePipeline() {
  const now = Date.now();
  if (now - lastScaleAt < SCALE_COOLDOWN_MS) {
    return;
  }

  const [lag, currentCount] = await Promise.all([
    getPipelineLagSnapshot(),
    getPm2ProcessCount("successai_pipeline"),
  ]);

  let targetCount = currentCount;
  if (lag.sendLag >= SCALE_OUT_LAG && currentCount < PIPELINE_MAX) {
    targetCount = currentCount + 1;
  } else if (
    lag.sendLag <= SCALE_IN_LAG &&
    lag.prepareLag <= SCALE_IN_LAG &&
    lag.ingestLag <= SCALE_IN_LAG &&
    currentCount > PIPELINE_MIN
  ) {
    targetCount = currentCount - 1;
  }

  logger.info("[WorkerAutoscaler] Pipeline autoscale evaluation", {
    currentCount,
    targetCount,
    min: PIPELINE_MIN,
    max: PIPELINE_MAX,
    scaleOutLag: SCALE_OUT_LAG,
    scaleInLag: SCALE_IN_LAG,
    lag,
  });
  recordAutoscalerEvaluation({
    currentCount,
    targetCount,
    min: PIPELINE_MIN,
    max: PIPELINE_MAX,
    scaleOutLag: SCALE_OUT_LAG,
    scaleInLag: SCALE_IN_LAG,
    pollMs: POLL_MS,
    lag,
  });

  if (targetCount === currentCount) {
    return;
  }

  await scalePm2Process("successai_pipeline", targetCount);
  lastScaleAt = now;
  logger.warn("[WorkerAutoscaler] Pipeline process count changed", {
    previousCount: currentCount,
    targetCount,
    lag,
  });
}

async function startAutoscaler() {
  try {
    uncaughtErrors();
    await dbConnection.connect();
    logger.log(`[WorkerAutoscaler] Started on pid ${process.pid}`);
    while (true) {
      try {
        await maybeScalePipeline();
      } catch (error) {
        logger.error("[WorkerAutoscaler] Evaluation failed", error);
      }
      await sleep(POLL_MS);
    }
  } catch (error) {
    logger.error("[WorkerAutoscaler] Failed to start", error);
    process.exit(1);
  }
}

await startAutoscaler();
