import { pipelineQueues } from "../pipelineQueue.js";

const DLQ_STATES = [
  "waiting",
  "active",
  "delayed",
  "paused",
  "completed",
  "failed",
  "prioritized",
];

function toInt(value) {
  const parsed = Number(value || 0);
  return Number.isFinite(parsed) ? parsed : 0;
}

function sortTopEntries(map, limit = 5) {
  return Array.from(map.entries())
    .sort((a, b) => b[1] - a[1])
    .slice(0, limit)
    .map(([key, count]) => ({ key, count }));
}

export async function getDlqDashboardTiles({
  sampleSize = 200,
  topLimit = 5,
} = {}) {
  const dlqQueue = pipelineQueues.dlq;
  if (!dlqQueue) {
    return {
      generatedAt: new Date().toISOString(),
      queueName: "pipeline_q_dlq",
      tiles: {
        queueDepth: 0,
        activeDepth: 0,
        delayedDepth: 0,
        failedDepth: 0,
        replayEligibleSample: 0,
        replayBlockedSample: 0,
      },
      topReasonCodes: [],
      topFailedStages: [],
      sampleSize: 0,
    };
  }

  const counts = await dlqQueue.getJobCounts(...DLQ_STATES);
  const sample = await dlqQueue.getJobs(
    ["waiting", "delayed", "prioritized", "paused", "failed", "completed"],
    0,
    Math.max(sampleSize - 1, 0),
    true
  );

  const reasonCounts = new Map();
  const stageCounts = new Map();
  let replayEligibleSample = 0;
  let replayBlockedSample = 0;

  for (const job of sample) {
    const payload = job?.data || {};
    const reasonCode = String(payload?.reasonCode || "unknown");
    const failedStage = String(payload?.failedStage || "unknown");
    reasonCounts.set(reasonCode, (reasonCounts.get(reasonCode) || 0) + 1);
    stageCounts.set(failedStage, (stageCounts.get(failedStage) || 0) + 1);
    if (payload?.replayEligible === true) {
      replayEligibleSample += 1;
    } else {
      replayBlockedSample += 1;
    }
  }

  const waiting = toInt(counts?.waiting) + toInt(counts?.prioritized);
  const active = toInt(counts?.active);
  const delayed = toInt(counts?.delayed);
  const paused = toInt(counts?.paused);
  const failed = toInt(counts?.failed);
  const depth = waiting + active + delayed + paused + failed;

  return {
    generatedAt: new Date().toISOString(),
    queueName: dlqQueue.name,
    tiles: {
      queueDepth: depth,
      activeDepth: active,
      delayedDepth: delayed,
      failedDepth: failed,
      replayEligibleSample,
      replayBlockedSample,
    },
    topReasonCodes: sortTopEntries(reasonCounts, topLimit),
    topFailedStages: sortTopEntries(stageCounts, topLimit),
    sampleSize: sample.length,
  };
}

