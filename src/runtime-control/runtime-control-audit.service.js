import logger from "../common/utils/logger.js";
import RuntimeControlAudit from "./models/runtime-control-audit.model.js";

export async function recordRuntimeControlAudit(entry = {}) {
  try {
    await RuntimeControlAudit.create(entry);
  } catch (error) {
    logger.error("[RuntimeControl] Failed to persist audit record", {
      error: error?.message || String(error),
      action: entry?.action,
      target: entry?.target,
    });
  }
}

