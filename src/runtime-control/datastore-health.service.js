import mongoose from "mongoose";
import redisConnection from "../common/utils/config.js";

const SAMPLE_TTL_MS = Number.parseInt(process.env.DATASTORE_HEALTH_SAMPLE_TTL_MS || "15000", 10);

const state = {
  mongo: {
    sampledAt: null,
    latencyMs: null,
    status: "unknown",
    error: null,
    inFlight: null,
  },
  redis: {
    sampledAt: null,
    latencyMs: null,
    status: "unknown",
    error: null,
  },
};

let inFlightPromise = null;

function nowIso() {
  return new Date().toISOString();
}

function isFresh(sampledAt) {
  if (!sampledAt) return false;
  return Date.now() - new Date(sampledAt).getTime() < SAMPLE_TTL_MS;
}

async function sampleMongoHealth() {
  if (mongoose.connection.readyState !== 1 || !mongoose.connection.db) {
    state.mongo = {
      sampledAt: nowIso(),
      latencyMs: null,
      status: "disconnected",
      error: "mongo_not_connected",
      inFlight: mongoose.connection.readyState,
    };
    return;
  }

  const startedAt = Date.now();
  try {
    await mongoose.connection.db.admin().ping();
    state.mongo = {
      sampledAt: nowIso(),
      latencyMs: Date.now() - startedAt,
      status: "ok",
      error: null,
      inFlight: mongoose.connections?.length || 1,
    };
  } catch (error) {
    state.mongo = {
      sampledAt: nowIso(),
      latencyMs: Date.now() - startedAt,
      status: "error",
      error: error?.message || String(error),
      inFlight: mongoose.connections?.length || 1,
    };
  }
}

async function sampleRedisHealth() {
  const startedAt = Date.now();
  try {
    const result = await redisConnection.ping();
    state.redis = {
      sampledAt: nowIso(),
      latencyMs: Date.now() - startedAt,
      status: result === "PONG" ? "ok" : "unexpected_response",
      error: result === "PONG" ? null : `redis_ping_${String(result).toLowerCase()}`,
    };
  } catch (error) {
    state.redis = {
      sampledAt: nowIso(),
      latencyMs: Date.now() - startedAt,
      status: "error",
      error: error?.message || String(error),
    };
  }
}

export async function refreshDatastoreHealthIfNeeded() {
  if (isFresh(state.mongo.sampledAt) && isFresh(state.redis.sampledAt)) {
    return state;
  }

  if (inFlightPromise) {
    return inFlightPromise;
  }

  inFlightPromise = (async () => {
    try {
      await Promise.allSettled([sampleMongoHealth(), sampleRedisHealth()]);
      return state;
    } finally {
      inFlightPromise = null;
    }
  })();

  return inFlightPromise;
}

export function getDatastoreHealthSnapshot() {
  return {
    mongo: { ...state.mongo },
    redis: { ...state.redis },
  };
}
