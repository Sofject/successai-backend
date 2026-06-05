import { monitorEventLoopDelay } from "perf_hooks";
import { getDatastoreHealthSnapshot } from "./datastore-health.service.js";

const loopLagMonitor = monitorEventLoopDelay({ resolution: 20 });
loopLagMonitor.enable();

function toFixedNumber(value, digits = 2) {
  const num = Number(value || 0);
  if (!Number.isFinite(num)) return 0;
  return Number(num.toFixed(digits));
}

export function getRuntimeHealthSnapshot() {
  const mem = process.memoryUsage();
  const mb = (bytes) => toFixedNumber(bytes / (1024 * 1024), 2);
  const nsToMs = (ns) => toFixedNumber(ns / 1e6, 2);

  return {
    sampledAt: new Date().toISOString(),
    memory: {
      rssMb: mb(mem.rss),
      heapTotalMb: mb(mem.heapTotal),
      heapUsedMb: mb(mem.heapUsed),
      externalMb: mb(mem.external),
      arrayBuffersMb: mb(mem.arrayBuffers),
    },
    eventLoopLag: {
      minMs: nsToMs(loopLagMonitor.min),
      maxMs: nsToMs(loopLagMonitor.max),
      meanMs: nsToMs(loopLagMonitor.mean),
      p50Ms: nsToMs(loopLagMonitor.percentile(50)),
      p95Ms: nsToMs(loopLagMonitor.percentile(95)),
      p99Ms: nsToMs(loopLagMonitor.percentile(99)),
    },
    datastore: getDatastoreHealthSnapshot(),
  };
}

