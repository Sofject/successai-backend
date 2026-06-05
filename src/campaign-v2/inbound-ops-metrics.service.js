import {
  incrementCounter,
  observeHistogram,
  setGauge,
} from "../common/utils/runtime-metrics.js";

function labelsFor(source, eventType, mode) {
  return {
    source: source || "unknown",
    eventType: eventType || "unknown",
    mode: mode || "unknown",
  };
}

export function recordInboundEnqueued({ source, eventType, mode = "queue" } = {}) {
  incrementCounter(
    "campaign_v2_inbound_enqueued_total",
    1,
    labelsFor(source, eventType, mode)
  );
}

export function recordInboundDuplicate({ source, eventType, stage = "enqueue" } = {}) {
  incrementCounter("campaign_v2_inbound_duplicate_total", 1, {
    source: source || "unknown",
    eventType: eventType || "unknown",
    stage,
  });
}

export function recordInboundProcessed({ source, eventType, durationMs } = {}) {
  incrementCounter("campaign_v2_inbound_processed_total", 1, labelsFor(source, eventType, "worker"));
  observeHistogram(
    "campaign_v2_inbound_process_duration_ms",
    Number(durationMs || 0),
    labelsFor(source, eventType, "worker")
  );
}

export function recordInboundFailed({ source, eventType, reason = "unknown" } = {}) {
  incrementCounter("campaign_v2_inbound_failed_total", 1, {
    source: source || "unknown",
    eventType: eventType || "unknown",
    reason,
  });
}

export function recordInboundQueueModeEnabled(enabled) {
  setGauge("campaign_v2_inbound_queue_mode_enabled", enabled ? 1 : 0, {});
}
