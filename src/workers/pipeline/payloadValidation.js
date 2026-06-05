import { isSha256Hex } from "../../common/utils/idempotencyKey.js";

const STAGE_MAX_BYTES = {
  ingest: 32 * 1024,
  prepare: 128 * 1024,
  send: 160 * 1024,
  finalize: 96 * 1024,
  dlq: 64 * 1024,
};

const BASE_REQUIRED_FIELDS = [
  "version",
  "jobType",
  "traceId",
  "workspaceId",
  "campaignId",
  "leadId",
  "idempotencyKey",
  "attempt",
  "createdAt",
];

const STAGE_REQUIRED_FIELDS = {
  ingest: ["accountId", "sequenceId", "sequenceStep", "channel", "sourceShard", "intent"],
  prepare: ["sequenceId", "sequenceStep", "channel", "sourceShard", "intent"],
  send: ["prepared.subject", "prepared.bodyHtml", "prepared.tracking.open", "prepared.tracking.click", "prepared.tracking.unsubscribe"],
  finalize: ["sendResult.status", "sendResult.route", "sendMetrics.durationMs"],
  dlq: ["failedStage", "reasonCode", "errorType", "errorMessage", "firstFailedAt", "lastFailedAt", "replayEligible"],
};

const NULLABLE_REQUIRED_FIELDS = new Set([
  "accountId",
  "variantId",
]);

function getByPath(obj, path) {
  return String(path)
    .split(".")
    .reduce((acc, part) => (acc == null ? undefined : acc[part]), obj);
}

export class PipelineStageError extends Error {
  constructor(message, { reasonCode = "invalid_payload", retryable = false, details = null } = {}) {
    super(message);
    this.name = "PipelineStageError";
    this.reasonCode = reasonCode;
    this.retryable = retryable;
    this.details = details;
  }
}

export function validateStagePayload(stage, payload = {}) {
  if (!payload || typeof payload !== "object") {
    throw new PipelineStageError("Payload must be an object", { reasonCode: "invalid_payload" });
  }
  if (payload.version !== "v1") {
    throw new PipelineStageError("Unsupported contract version", { reasonCode: "invalid_contract_version" });
  }

  const bytes = Buffer.byteLength(JSON.stringify(payload), "utf8");
  const maxBytes = STAGE_MAX_BYTES[stage] || STAGE_MAX_BYTES.ingest;
  if (bytes > maxBytes) {
    throw new PipelineStageError(`Payload size ${bytes} exceeds max ${maxBytes} for stage ${stage}`, {
      reasonCode: "invalid_payload",
      details: { bytes, maxBytes, stage },
    });
  }

  const required = [...BASE_REQUIRED_FIELDS, ...(STAGE_REQUIRED_FIELDS[stage] || [])];
  for (const key of required) {
    const value = getByPath(payload, key);
    const nullable = NULLABLE_REQUIRED_FIELDS.has(key);
    if (value === undefined || (!nullable && value === null) || value === "") {
      throw new PipelineStageError(`Missing required field: ${key}`, { reasonCode: "invalid_payload" });
    }
  }

  if (!isSha256Hex(payload.idempotencyKey)) {
    throw new PipelineStageError("Invalid idempotencyKey format (expected sha256 hex)", {
      reasonCode: "invalid_payload",
    });
  }

  return { bytes, maxBytes };
}
