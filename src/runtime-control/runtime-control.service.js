import logger from "../common/utils/logger.js";
import { pipelineQueues } from "../workers/pipelineQueue.js";
import {
  getPipelineWorkerRuntimeState,
  setPipelineStageConcurrency,
  setPipelineStagePaused,
} from "../workers/pipelineWorker.js";
import {
  getPrepareThreadPoolRuntimeState,
  setPrepareThreadPoolSize,
} from "../workers/pipeline/prepareThreadPool.service.js";
import { getRuntimeHealthSnapshot } from "./runtime-health.service.js";
import { refreshDatastoreHealthIfNeeded } from "./datastore-health.service.js";
import { recordRuntimeControlAudit } from "./runtime-control-audit.service.js";

const CONTROL_STAGE_SET = new Set(["prepare", "send"]);
const POOL_SIZE_MIN = 1;
const POOL_SIZE_MAX = 8;
const CONCURRENCY_MIN = 1;
const CONCURRENCY_MAX = 50;
const CONTROL_COOLDOWN_MS = Number.parseInt(
  process.env.RUNTIME_CONTROL_COOLDOWN_MS || "15000",
  10
);
const MAX_HEAP_USED_MB = Number.parseFloat(
  process.env.RUNTIME_CONTROL_MAX_HEAP_USED_MB || "1536"
);
const MAX_EVENT_LOOP_P95_MS = Number.parseFloat(
  process.env.RUNTIME_CONTROL_MAX_EVENT_LOOP_P95_MS || "200"
);

const lastChangeByKey = new Map();

function parseBoundedInt(value, { min, max, field }) {
  const parsed = Number.parseInt(String(value || ""), 10);
  if (!Number.isInteger(parsed)) throw new Error(`invalid_${field}`);
  if (parsed < min || parsed > max) throw new Error(`out_of_range_${field}`);
  return parsed;
}

function enforceCooldown(key) {
  const now = Date.now();
  const previous = lastChangeByKey.get(key) || 0;
  const delta = now - previous;
  if (delta < CONTROL_COOLDOWN_MS) {
    throw new Error("control_change_cooldown");
  }
  lastChangeByKey.set(key, now);
}

function buildActorContext(req) {
  return {
    actorId: req?.user?._id || req?.user?.id || null,
    actorEmail: req?.user?.email || null,
    requestId: req?.headers?.["x-request-id"] || null,
    ip: req?.ip || req?.headers?.["x-forwarded-for"] || null,
    userAgent: req?.headers?.["user-agent"] || null,
  };
}

function assertSafetyForControlUpdate() {
  const health = getRuntimeHealthSnapshot();
  const heapUsedMb = Number(health?.memory?.heapUsedMb || 0);
  const lagP95Ms = Number(health?.eventLoopLag?.p95Ms || 0);
  if (heapUsedMb > MAX_HEAP_USED_MB || lagP95Ms > MAX_EVENT_LOOP_P95_MS) {
    const error = new Error("safety_block_triggered");
    error.details = {
      heapUsedMb,
      lagP95Ms,
      maxHeapUsedMb: MAX_HEAP_USED_MB,
      maxEventLoopP95Ms: MAX_EVENT_LOOP_P95_MS,
    };
    throw error;
  }
  return health;
}

async function getPipelineQueueCounts() {
  const result = {};
  for (const [stage, queue] of Object.entries(pipelineQueues)) {
    const counts = await queue.getJobCounts(
      "waiting",
      "active",
      "delayed",
      "paused",
      "failed",
      "completed",
      "prioritized"
    );
    result[stage] = counts;
  }
  return result;
}

async function audit({
  req,
  action,
  target,
  payload,
  beforeState,
  afterState,
  status,
  reason = null,
  message = null,
}) {
  await recordRuntimeControlAudit({
    ...buildActorContext(req),
    action,
    target,
    payload,
    beforeState,
    afterState,
    result: { status, reason, message },
  });
}

async function runControlledAction({
  req,
  action,
  target,
  payload,
  cooldownKey,
  beforeStateProvider,
  afterStateProvider,
  apply,
}) {
  const beforeState = await beforeStateProvider();
  try {
    enforceCooldown(cooldownKey);
    const health = assertSafetyForControlUpdate();
    const result = await apply();
    const afterState = await afterStateProvider();
    await audit({
      req,
      action,
      target,
      payload,
      beforeState,
      afterState,
      status: "success",
      reason: null,
      message: null,
    });
    return { result, beforeState, afterState, health };
  } catch (error) {
    await audit({
      req,
      action,
      target,
      payload,
      beforeState,
      afterState: null,
      status: error?.message === "control_change_cooldown" || error?.message === "safety_block_triggered"
        ? "rejected"
        : "failed",
      reason: error?.message || "control_update_failed",
      message: error?.details ? JSON.stringify(error.details) : null,
    });
    throw error;
  }
}

export async function getRuntimeControlState() {
  await refreshDatastoreHealthIfNeeded();
  const [workerState, queueCounts] = await Promise.all([
    getPipelineWorkerRuntimeState(),
    getPipelineQueueCounts(),
  ]);
  return {
    generatedAt: new Date().toISOString(),
    workerState,
    queueCounts,
    prepareThreadPool: getPrepareThreadPoolRuntimeState(),
    runtimeHealth: getRuntimeHealthSnapshot(),
    safeguards: {
      controlCooldownMs: CONTROL_COOLDOWN_MS,
      maxHeapUsedMb: MAX_HEAP_USED_MB,
      maxEventLoopP95Ms: MAX_EVENT_LOOP_P95_MS,
      stageConcurrencyBounds: { min: CONCURRENCY_MIN, max: CONCURRENCY_MAX },
      preparePoolSizeBounds: { min: POOL_SIZE_MIN, max: POOL_SIZE_MAX },
    },
  };
}

export async function pauseStage({ req, stage }) {
  if (!CONTROL_STAGE_SET.has(stage)) throw new Error("invalid_stage");
  const action = "pause_stage";
  return runControlledAction({
    req,
    action,
    target: stage,
    payload: { stage, paused: true },
    cooldownKey: `${action}:${stage}`,
    beforeStateProvider: getRuntimeControlState,
    afterStateProvider: getRuntimeControlState,
    apply: async () => setPipelineStagePaused(stage, true),
  });
}

export async function resumeStage({ req, stage }) {
  if (!CONTROL_STAGE_SET.has(stage)) throw new Error("invalid_stage");
  const action = "resume_stage";
  return runControlledAction({
    req,
    action,
    target: stage,
    payload: { stage, paused: false },
    cooldownKey: `${action}:${stage}`,
    beforeStateProvider: getRuntimeControlState,
    afterStateProvider: getRuntimeControlState,
    apply: async () => setPipelineStagePaused(stage, false),
  });
}

export async function updatePrepareThreadPoolSize({ req, poolSize }) {
  const boundedPoolSize = parseBoundedInt(poolSize, {
    min: POOL_SIZE_MIN,
    max: POOL_SIZE_MAX,
    field: "pool_size",
  });
  const action = "set_prepare_pool_size";
  return runControlledAction({
    req,
    action,
    target: "prepare_thread_pool",
    payload: { poolSize: boundedPoolSize },
    cooldownKey: action,
    beforeStateProvider: getRuntimeControlState,
    afterStateProvider: getRuntimeControlState,
    apply: async () => setPrepareThreadPoolSize(boundedPoolSize),
  });
}

export async function updateStageConcurrency({ req, stage, concurrency }) {
  if (!CONTROL_STAGE_SET.has(stage)) throw new Error("invalid_stage");
  const boundedConcurrency = parseBoundedInt(concurrency, {
    min: CONCURRENCY_MIN,
    max: CONCURRENCY_MAX,
    field: "stage_concurrency",
  });
  const action = "set_stage_concurrency";
  return runControlledAction({
    req,
    action,
    target: stage,
    payload: { stage, concurrency: boundedConcurrency },
    cooldownKey: `${action}:${stage}`,
    beforeStateProvider: getRuntimeControlState,
    afterStateProvider: getRuntimeControlState,
    apply: async () => setPipelineStageConcurrency(stage, boundedConcurrency),
  });
}

export function mapControlError(error) {
  const code = error?.message || "control_update_failed";
  if (code === "invalid_stage") {
    return { status: 400, message: "Invalid stage. Allowed: prepare, send." };
  }
  if (code === "invalid_pool_size" || code === "invalid_stage_concurrency") {
    return { status: 400, message: "Invalid numeric value for control update." };
  }
  if (String(code).startsWith("out_of_range_")) {
    return { status: 400, message: "Control value out of allowed range." };
  }
  if (code === "control_change_cooldown") {
    return { status: 429, message: "Control change cooldown active. Retry later." };
  }
  if (code === "safety_block_triggered") {
    return { status: 409, message: "Safety block active due to memory/event-loop pressure." };
  }
  logger.error("[RuntimeControl] Unhandled control error", {
    error: error?.message || String(error),
  });
  return { status: 500, message: "Runtime control operation failed." };
}

