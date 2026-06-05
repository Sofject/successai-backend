const { Worker } = require("worker_threads");
const path = require("path");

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

function parsePositiveInt(value, fallback) {
  const n = Number.parseInt(value || "", 10);
  return Number.isInteger(n) && n > 0 ? n : fallback;
}

function buildPayload(i, heavyEveryN = 5) {
  const heavy = i % heavyEveryN === 0;
  const repeat = heavy ? 120 : 8;
  return {
    intent: {
      subject: (`Hi [firstName] {{companyName}} [title] #${i} `).repeat(heavy ? 16 : 2),
      bodyHtml: (
        "<p>Hello [firstName] [lastName], {{companyName}} [title]</p>" +
        "<p>At {{companyName}}, your role as [title] is key.</p>"
      ).repeat(repeat),
      leadSnapshot: {
        firstName: `Alex${i}`,
        lastName: "Doe",
        email: `alex${i}@example.com`,
        companyName: `Acme${i % 250}`,
        title: "Growth Lead",
      },
      campaignSnapshot: {
        name: "Phase-C-Benchmark",
      },
    },
  };
}

function runInline(payload) {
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

function buildOffloadInput(payload) {
  return {
    intent: {
      subject: payload?.intent?.subject || "",
      bodyHtml: payload?.intent?.bodyHtml || "",
      leadSnapshot: payload?.intent?.leadSnapshot || {},
      campaignSnapshot: payload?.intent?.campaignSnapshot || {},
    },
  };
}

function makeWorkerPool(size) {
  const workerFile = path.resolve(process.cwd(), "src/workers/pipeline/tasks/prepareTask.worker.js");
  const workers = Array.from({ length: size }, () => new Worker(workerFile));
  let next = 0;
  let seq = 0;
  const pending = new Map();

  for (const w of workers) {
    w.on("message", (msg) => {
      const slot = pending.get(msg.requestId);
      if (!slot) return;
      pending.delete(msg.requestId);
      if (msg.ok) slot.resolve(msg.data);
      else slot.reject(new Error(msg.error || "worker_error"));
    });
  }

  return {
    run(payload) {
      return new Promise((resolve, reject) => {
        const requestId = `req_${seq++}`;
        pending.set(requestId, { resolve, reject });
        const w = workers[next % workers.length];
        next += 1;
        w.postMessage({ requestId, payload });
      });
    },
    async close() {
      await Promise.all(workers.map((w) => w.terminate()));
    },
  };
}

async function runBenchmark({
  tasks = 2000,
  poolSize = 4,
  concurrency = 32,
  minOffloadBytes = 24 * 1024,
}) {
  const payloads = Array.from({ length: tasks }, (_, i) => buildPayload(i));

  const inlineMemBefore = process.memoryUsage();
  const inlineStart = Date.now();
  for (const p of payloads) runInline(p);
  const inlineMs = Date.now() - inlineStart;
  const inlineMemAfter = process.memoryUsage();

  const pool = makeWorkerPool(poolSize);
  let threadedCount = 0;
  let inlineFallbackCount = 0;
  const adaptiveMemBefore = process.memoryUsage();
  const adaptiveStart = Date.now();
  let idx = 0;
  async function runner() {
    while (idx < payloads.length) {
      const cur = idx++;
      const payload = payloads[cur];
      const offloadInput = buildOffloadInput(payload);
      const bytes = Buffer.byteLength(JSON.stringify(offloadInput), "utf8");
      if (bytes >= minOffloadBytes) {
        threadedCount += 1;
        await pool.run(offloadInput);
      } else {
        inlineFallbackCount += 1;
        runInline(payload);
      }
    }
  }
  await Promise.all(Array.from({ length: concurrency }, () => runner()));
  const adaptiveMs = Date.now() - adaptiveStart;
  const adaptiveMemAfter = process.memoryUsage();
  await pool.close();

  const inlineTps = (tasks * 1000) / inlineMs;
  const adaptiveTps = (tasks * 1000) / adaptiveMs;

  return {
    config: { tasks, poolSize, concurrency, minOffloadBytes },
    inline: {
      ms: inlineMs,
      tps: inlineTps,
      rssDeltaMB: (inlineMemAfter.rss - inlineMemBefore.rss) / 1024 / 1024,
      heapDeltaMB: (inlineMemAfter.heapUsed - inlineMemBefore.heapUsed) / 1024 / 1024,
    },
    adaptive: {
      ms: adaptiveMs,
      tps: adaptiveTps,
      rssDeltaMB: (adaptiveMemAfter.rss - adaptiveMemBefore.rss) / 1024 / 1024,
      heapDeltaMB: (adaptiveMemAfter.heapUsed - adaptiveMemBefore.heapUsed) / 1024 / 1024,
      threadedCount,
      inlineFallbackCount,
    },
    throughputGainPct: ((adaptiveTps - inlineTps) / inlineTps) * 100,
  };
}

(async () => {
  const tasks = parsePositiveInt(process.env.PHASEC_BENCH_TASKS, 2000);
  const poolSize = parsePositiveInt(process.env.PHASEC_BENCH_POOL_SIZE, 4);
  const concurrency = parsePositiveInt(process.env.PHASEC_BENCH_CONCURRENCY, 32);
  const minOffloadBytes = parsePositiveInt(process.env.PHASEC_BENCH_MIN_OFFLOAD_BYTES, 24 * 1024);

  const result = await runBenchmark({ tasks, poolSize, concurrency, minOffloadBytes });
  console.log(JSON.stringify(result, null, 2));
})().catch((error) => {
  console.error("[phasec-prepare-benchmark] failed:", error?.message || error);
  process.exit(1);
});

