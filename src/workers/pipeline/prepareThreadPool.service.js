import { Worker as ThreadWorker } from "worker_threads";

function parseBoundedPositiveInt(value, { fallback, min, max }) {
  const parsed = Number.parseInt(value || "", 10);
  if (!Number.isInteger(parsed) || parsed <= 0) return fallback;
  if (Number.isInteger(min) && parsed < min) return min;
  if (Number.isInteger(max) && parsed > max) return max;
  return parsed;
}

const RUNTIME_BOUNDS = {
  poolSize: { min: 1, max: 8 },
  taskTimeoutMs: { min: 250, max: 15000 },
  maxPendingTasks: { min: 10, max: 5000 },
  minOffloadPayloadBytes: { min: 1024, max: 128 * 1024 },
  maxOffloadPayloadBytes: { min: 4 * 1024, max: 256 * 1024 },
};

const runtimeConfig = {
  enabled: (process.env.PIPELINE_PREPARE_THREADS_ENABLED || "true").toLowerCase() === "true",
  poolSize: parseBoundedPositiveInt(process.env.PIPELINE_PREPARE_POOL_SIZE, {
    fallback: 2,
    ...RUNTIME_BOUNDS.poolSize,
  }),
  taskTimeoutMs: parseBoundedPositiveInt(process.env.PIPELINE_PREPARE_TASK_TIMEOUT_MS, {
    fallback: 2000,
    ...RUNTIME_BOUNDS.taskTimeoutMs,
  }),
  maxPendingTasks: parseBoundedPositiveInt(process.env.PIPELINE_PREPARE_MAX_PENDING_TASKS, {
    fallback: 500,
    ...RUNTIME_BOUNDS.maxPendingTasks,
  }),
  maxOffloadPayloadBytes: parseBoundedPositiveInt(
    process.env.PIPELINE_PREPARE_MAX_OFFLOAD_PAYLOAD_BYTES,
    {
      fallback: 64 * 1024,
      ...RUNTIME_BOUNDS.maxOffloadPayloadBytes,
    }
  ),
  minOffloadPayloadBytes: parseBoundedPositiveInt(
    process.env.PIPELINE_PREPARE_MIN_OFFLOAD_PAYLOAD_BYTES,
    {
      fallback: 24 * 1024,
      ...RUNTIME_BOUNDS.minOffloadPayloadBytes,
    }
  ),
  fallbackOnTimeout:
    (process.env.PIPELINE_PREPARE_FALLBACK_ON_TIMEOUT || "true").toLowerCase() === "true",
  offloadUnderBackpressure:
    (process.env.PIPELINE_PREPARE_OFFLOAD_UNDER_BACKPRESSURE || "false").toLowerCase() ===
    "true",
};

const WORKER_FILE_URL = new URL("./tasks/prepareTask.worker.js", import.meta.url);

function sanitizePoolSize(value) {
  return parseBoundedPositiveInt(String(value), {
    fallback: runtimeConfig.poolSize,
    ...RUNTIME_BOUNDS.poolSize,
  });
}

class PrepareThreadPool {
  constructor() {
    this.enabled = runtimeConfig.enabled;
    this.workers = [];
    this.nextWorkerIndex = 0;
    this.pending = new Map();
    this.workerRequestIndex = new Map();
    this.requestSeq = 0;
    if (!this.enabled) return;
    this.resize(runtimeConfig.poolSize);
  }

  createWorker() {
    const worker = new ThreadWorker(WORKER_FILE_URL);
    worker.on("message", (msg) => this.handleMessage(msg));
    worker.on("error", () => {});
    worker.on("exit", (code) => this.handleWorkerExit(worker, code));
    return worker;
  }

  handleWorkerExit(worker, code) {
    if (!this.enabled) return;
    const impacted = this.workerRequestIndex.get(worker) || new Set();
    for (const requestId of impacted) {
      const entry = this.pending.get(requestId);
      if (!entry) continue;
      clearTimeout(entry.timeout);
      this.pending.delete(requestId);
      entry.reject(new Error("prepare_thread_worker_exited"));
    }
    this.workerRequestIndex.delete(worker);

    const index = this.workers.indexOf(worker);
    if (index >= 0) {
      this.workers[index] = this.createWorker();
    }
    if (code !== 0) {
      console.warn("[Pipeline][prepare] Worker thread exited", { code });
    }
  }

  handleMessage(msg = {}) {
    const entry = this.pending.get(msg.requestId);
    if (!entry) return;
    clearTimeout(entry.timeout);
    this.pending.delete(msg.requestId);
    const mapped = this.workerRequestIndex.get(entry.worker);
    if (mapped) {
      mapped.delete(msg.requestId);
      if (mapped.size === 0) this.workerRequestIndex.delete(entry.worker);
    }
    if (msg.ok) {
      entry.resolve({ ...msg.data, threadId: msg.threadId || null, offloaded: true });
      return;
    }
    entry.reject(new Error(msg.error || "prepare_thread_error"));
  }

  resize(targetSize) {
    if (!this.enabled) return;
    const safeTarget = sanitizePoolSize(targetSize);
    if (safeTarget === this.workers.length) {
      runtimeConfig.poolSize = safeTarget;
      return;
    }

    while (this.workers.length < safeTarget) {
      this.workers.push(this.createWorker());
    }

    while (this.workers.length > safeTarget) {
      const worker = this.workers.pop();
      if (!worker) break;
      const impacted = this.workerRequestIndex.get(worker) || new Set();
      for (const requestId of impacted) {
        const entry = this.pending.get(requestId);
        if (!entry) continue;
        clearTimeout(entry.timeout);
        this.pending.delete(requestId);
        entry.reject(new Error("prepare_thread_worker_resized"));
      }
      this.workerRequestIndex.delete(worker);
      worker.terminate().catch(() => {});
    }

    this.nextWorkerIndex = this.workers.length > 0 ? this.nextWorkerIndex % this.workers.length : 0;
    runtimeConfig.poolSize = safeTarget;
  }

  getState() {
    return {
      enabled: this.enabled,
      workerCount: this.workers.length,
      pendingTasks: this.pending.size,
      nextWorkerIndex: this.nextWorkerIndex,
    };
  }

  async run(payload = {}) {
    if (!this.enabled || this.workers.length === 0) {
      return { subject: null, bodyHtml: null, threadId: null, offloaded: false };
    }
    if (this.pending.size >= runtimeConfig.maxPendingTasks) {
      throw new Error("prepare_thread_pool_backpressure");
    }
    const requestId = `prep_${Date.now()}_${this.requestSeq++}`;
    const worker = this.workers[this.nextWorkerIndex % this.workers.length];
    this.nextWorkerIndex += 1;

    return new Promise((resolve, reject) => {
      const timeout = setTimeout(() => {
        const mapped = this.workerRequestIndex.get(worker);
        if (mapped) {
          mapped.delete(requestId);
          if (mapped.size === 0) this.workerRequestIndex.delete(worker);
        }
        this.pending.delete(requestId);
        reject(new Error("prepare_thread_timeout"));
      }, runtimeConfig.taskTimeoutMs);
      this.pending.set(requestId, { resolve, reject, timeout, worker });
      if (!this.workerRequestIndex.has(worker)) {
        this.workerRequestIndex.set(worker, new Set());
      }
      this.workerRequestIndex.get(worker).add(requestId);
      worker.postMessage({ requestId, payload });
    });
  }
}

const sharedPool = new PrepareThreadPool();

export async function runPrepareOffload(payload = {}) {
  return sharedPool.run(payload);
}

export function getPrepareThreadPoolConfig() {
  return {
    enabled: runtimeConfig.enabled,
    poolSize: runtimeConfig.poolSize,
    taskTimeoutMs: runtimeConfig.taskTimeoutMs,
    maxPendingTasks: runtimeConfig.maxPendingTasks,
    minOffloadPayloadBytes: runtimeConfig.minOffloadPayloadBytes,
    maxOffloadPayloadBytes: runtimeConfig.maxOffloadPayloadBytes,
    fallbackOnTimeout: runtimeConfig.fallbackOnTimeout,
    offloadUnderBackpressure: runtimeConfig.offloadUnderBackpressure,
  };
}

export function getPrepareThreadPoolRuntimeState() {
  return {
    ...getPrepareThreadPoolConfig(),
    ...sharedPool.getState(),
  };
}

export function setPrepareThreadPoolSize(poolSize) {
  const bounded = sanitizePoolSize(poolSize);
  const before = sharedPool.getState();
  sharedPool.resize(bounded);
  const after = sharedPool.getState();
  return {
    before,
    after,
    poolSize: bounded,
    bounds: RUNTIME_BOUNDS.poolSize,
  };
}

export function canOffloadPreparePayload(payload = {}) {
  const intent = payload?.intent || {};
  const lead = intent?.leadSnapshot || {};
  const campaign = intent?.campaignSnapshot || {};
  const toLen = (value) => Buffer.byteLength(String(value || ""), "utf8");
  const bytes =
    toLen(intent.subject) +
    toLen(intent.bodyHtml) +
    toLen(lead.firstName) +
    toLen(lead.lastName) +
    toLen(lead.email) +
    toLen(lead.companyName) +
    toLen(lead.title) +
    toLen(campaign.name) +
    512;
  if (bytes < runtimeConfig.minOffloadPayloadBytes) {
    return {
      allowed: false,
      reason: "below_min_threshold",
      bytes,
      minBytes: runtimeConfig.minOffloadPayloadBytes,
      maxBytes: runtimeConfig.maxOffloadPayloadBytes,
    };
  }
  if (bytes > runtimeConfig.maxOffloadPayloadBytes) {
    return {
      allowed: false,
      reason: "payload_too_large",
      bytes,
      minBytes: runtimeConfig.minOffloadPayloadBytes,
      maxBytes: runtimeConfig.maxOffloadPayloadBytes,
    };
  }
  return {
    allowed: true,
    reason: null,
    bytes,
    minBytes: runtimeConfig.minOffloadPayloadBytes,
    maxBytes: runtimeConfig.maxOffloadPayloadBytes,
  };
}

export function isPrepareTimeoutFallbackEnabled() {
  return runtimeConfig.fallbackOnTimeout;
}

export function shouldOffloadPreparePayload(payload = {}) {
  const sizeCheck = canOffloadPreparePayload(payload);
  if (!sizeCheck.allowed) return sizeCheck;
  if (
    !runtimeConfig.offloadUnderBackpressure &&
    sharedPool?.pending instanceof Map &&
    sharedPool.pending.size >= Math.floor(runtimeConfig.maxPendingTasks * 0.6)
  ) {
    return {
      ...sizeCheck,
      allowed: false,
      reason: "backpressure_skip",
    };
  }
  return sizeCheck;
}

