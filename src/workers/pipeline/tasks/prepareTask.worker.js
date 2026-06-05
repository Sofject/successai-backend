import { parentPort, threadId } from "worker_threads";

function interpolateTemplate(input = "", vars = {}) {
  if (!input) return "";
  return String(input)
    .replace(/\[([a-zA-Z][a-zA-Z0-9_]*)\]/g, (_, key) => {
      const value = vars[key];
      return value === undefined || value === null ? "" : String(value);
    })
    .replace(/\{\{\s*([a-zA-Z][a-zA-Z0-9_]*)\s*\}\}/g, (_, key) => {
      const value = vars[key];
      return value === undefined || value === null ? "" : String(value);
    });
}

function buildPreparedFields(payload = {}) {
  const leadVars = payload?.intent?.leadSnapshot || {};
  const templateVars = {
    ...leadVars,
    campaignName: payload?.intent?.campaignSnapshot?.name || "",
  };

  return {
    subject: interpolateTemplate(payload?.intent?.subject || "", templateVars),
    bodyHtml: interpolateTemplate(payload?.intent?.bodyHtml || "", templateVars),
  };
}

parentPort.on("message", (job = {}) => {
  const { requestId, payload } = job;
  try {
    const data = buildPreparedFields(payload);
    parentPort.postMessage({
      requestId,
      ok: true,
      data,
      threadId,
    });
  } catch (error) {
    parentPort.postMessage({
      requestId,
      ok: false,
      error: error?.message || String(error),
      threadId,
    });
  }
});

