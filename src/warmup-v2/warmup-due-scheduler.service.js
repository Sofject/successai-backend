import mongoose from "mongoose";
import moment from "moment";
import redisConnection from "../workers/pcronRedis.js";
import logger from "../common/utils/logger.js";
import Account from "../account/models/account.model.js";
import { buildWarmupV2AccountFilter } from "./warmup-v2.service.js";
import {
  enqueueWarmupDueReplyAccount,
  enqueueWarmupDueSendAccount,
} from "../workers/warmupQueue.js";

const CURSOR_KEY_PREFIX =
  process.env.WARMUP_DUE_CURSOR_KEY_PREFIX || "warmup:v2:due:cursor";

function parseBool(value, fallback = false) {
  if (value === undefined || value === null || value === "") return fallback;
  return String(value).toLowerCase() === "true";
}

function parsePositiveInt(value, fallback) {
  const parsed = Number.parseInt(value, 10);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : fallback;
}

function parseNonNegativeInt(value, fallback) {
  const parsed = Number.parseInt(value, 10);
  return Number.isInteger(parsed) && parsed >= 0 ? parsed : fallback;
}

function wait(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export function getWarmupDueSchedulerConfig() {
  const shardCount = parsePositiveInt(process.env.WARMUP_DUE_SHARD_COUNT, 1);
  const shardIndex = Math.min(
    parseNonNegativeInt(process.env.WARMUP_DUE_SHARD_INDEX, 0),
    Math.max(0, shardCount - 1)
  );

  return {
    enabled: parseBool(process.env.WARMUP_DUE_SCHEDULER_ENABLED, false),
    sendEnabled: parseBool(process.env.WARMUP_DUE_SEND_ENABLED, false),
    replyEnabled: parseBool(
      process.env.WARMUP_DUE_REPLY_ENABLED,
      parseBool(process.env.WARMUP_DUE_SEND_ENABLED, false)
    ),
    shardCount,
    shardIndex,
    batchSize: parsePositiveInt(process.env.WARMUP_DUE_BATCH_SIZE, 100),
    scanLimit: parsePositiveInt(process.env.WARMUP_DUE_SCAN_LIMIT, 500),
    pollIntervalMs: parsePositiveInt(process.env.WARMUP_DUE_POLL_INTERVAL_MS, 60000),
    enqueueJitterMs: parseNonNegativeInt(process.env.WARMUP_DUE_ENQUEUE_JITTER_MS, 15000),
    sendRoutes: ["router", "v2"],
  };
}

export function getWarmupDueShardIndex(accountId, shardCount = 1) {
  const normalized = String(accountId || "");
  if (!normalized || shardCount <= 1) return 0;
  let hash = 0;
  for (let i = 0; i < normalized.length; i += 1) {
    hash = (hash * 31 + normalized.charCodeAt(i)) >>> 0;
  }
  return hash % shardCount;
}

function cursorKey({ shardIndex, shardCount }) {
  return `${CURSOR_KEY_PREFIX}:${shardIndex}:${shardCount}`;
}

function buildCursorQuery(cursor) {
  if (!cursor || !mongoose.Types.ObjectId.isValid(cursor)) return {};
  return { _id: { $gt: new mongoose.Types.ObjectId(cursor) } };
}

function applyWeekendFilter(filter) {
  const day = moment().format("dddd");
  if (day === "Saturday" || day === "Sunday") {
    filter["warmup.advanceSetting.weekdayOnly"] = { $ne: true };
  }
  return filter;
}

async function loadWarmupDueCandidates({
  config,
  cursor,
  wrapped = false,
} = {}) {
  const filter = applyWeekendFilter({
    ...buildWarmupV2AccountFilter(config.sendRoutes),
    ...buildCursorQuery(cursor),
  });

  const accounts = await Account.find(filter)
    .sort({ _id: 1 })
    .limit(config.scanLimit)
    .select(
      [
        "_id",
        "email",
        "provider",
        "sendRoute",
        "status",
        "workspaceId",
        "warmup.status",
        "warmup.warmupDisable",
        "warmup.warmupInvalid",
        "warmup.advanceSetting.weekdayOnly",
      ].join(" ")
    )
    .lean();

  if (!accounts.length && cursor && !wrapped) {
    await redisConnection.del(cursorKey(config));
    return loadWarmupDueCandidates({ config, cursor: null, wrapped: true });
  }

  return accounts;
}

export async function dispatchWarmupDueBatch() {
  const config = getWarmupDueSchedulerConfig();
  if (!config.enabled) {
    return { skipped: true, reason: "warmup_due_scheduler_disabled" };
  }
  if (!config.sendEnabled && !config.replyEnabled) {
    return { skipped: true, reason: "warmup_due_no_enabled_work" };
  }

  const key = cursorKey(config);
  const cursor = await redisConnection.get(key);
  const candidates = await loadWarmupDueCandidates({ config, cursor });
  let scanned = candidates.length;
  let sendEnqueued = 0;
  let replyEnqueued = 0;
  let lastSeenId = null;

  for (const account of candidates) {
    if (sendEnqueued >= config.batchSize && replyEnqueued >= config.batchSize) break;
    lastSeenId = String(account._id);
    if (getWarmupDueShardIndex(account._id, config.shardCount) !== config.shardIndex) {
      continue;
    }

    if (config.sendEnabled && sendEnqueued < config.batchSize) {
      const job = await enqueueWarmupDueSendAccount({
        accountId: account._id,
        email: account.email,
        shardIndex: config.shardIndex,
        shardCount: config.shardCount,
        delayMs: Math.floor(Math.random() * Math.max(1, config.enqueueJitterMs)),
        source: "warmup_due_dispatcher",
      });
      if (job) sendEnqueued += 1;
    }

    if (config.replyEnabled && replyEnqueued < config.batchSize) {
      const job = await enqueueWarmupDueReplyAccount({
        accountId: account._id,
        email: account.email,
        shardIndex: config.shardIndex,
        shardCount: config.shardCount,
        delayMs: Math.floor(Math.random() * Math.max(1, config.enqueueJitterMs)),
        source: "warmup_due_dispatcher",
      });
      if (job) replyEnqueued += 1;
    }
  }

  if (lastSeenId) {
    await redisConnection.set(key, lastSeenId);
  }

  logger.info("[WarmupDueScheduler] Batch dispatched", {
    scanned,
    sendEnqueued,
    replyEnqueued,
    cursor: lastSeenId,
    shardIndex: config.shardIndex,
    shardCount: config.shardCount,
    sendEnabled: config.sendEnabled,
    replyEnabled: config.replyEnabled,
    enqueueJitterMs: config.enqueueJitterMs,
  });

  return {
    scanned,
    sendEnqueued,
    replyEnqueued,
    cursor: lastSeenId,
    shardIndex: config.shardIndex,
    shardCount: config.shardCount,
  };
}

class WarmupDueSchedulerRuntime {
  constructor() {
    this.closed = false;
    this.loopPromise = null;
  }

  start() {
    const config = getWarmupDueSchedulerConfig();
    if (!config.enabled) {
      logger.info("[WarmupDueScheduler] Dispatcher disabled", config);
      return this;
    }

    this.loopPromise = this.runLoop();
    logger.info("[WarmupDueScheduler] Dispatcher started", config);
    return this;
  }

  async close() {
    this.closed = true;
    if (this.loopPromise) {
      await Promise.race([this.loopPromise, wait(5000)]);
    }
  }

  async runLoop() {
    while (!this.closed) {
      const config = getWarmupDueSchedulerConfig();
      try {
        await dispatchWarmupDueBatch();
      } catch (error) {
        logger.error("[WarmupDueScheduler] Batch failed", {
          error: error?.message || error,
        });
      }
      await wait(config.pollIntervalMs);
    }
  }
}

export const warmupDueSchedulerRuntime = new WarmupDueSchedulerRuntime().start();
