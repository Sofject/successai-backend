// IMPORTANT: Import and initialize Sentry FIRST, before any other imports
import * as Sentry from '@sentry/node';
import { initSentry } from './common/utils/sentry.js';

// Initialize Sentry immediately
initSentry();
import { fileURLToPath } from 'url';
import { dirname, join } from 'path';
import cluster from "cluster";
import os from "os";
import express from "express";
import "./common/startup/config.js";
import db from "./common/startup/db.js";
import dbConnection from "./common/startup/dbConnection.js";
import "express-async-errors";
import logger from "./common/utils/logger.js";
import cors from "cors";
import routes from "./common/startup/routes.js";
import restApiroutes from "./common/startup/restApiRoutes.js";
import errorMiddleware from "./common/middleware/error.middleware.js";
import uncaughtErrors from "./common/startup/uncaughtErrors.js";
import getConfig from "./common/startup/fileUplaod.js";
import swagger from "./swagger/swagger.js";
import schedular from "./common/startup/schedular.js";
import morgan from "morgan";
import { setupBullBoard } from "./bullboard/bullBoard.js";
import rollbar from "./common/utils/rollbar.js";
import { stripeEarlyBirdAccess, stripeWebhook } from "./billing/billing.controller.js";
import bodyParser from "body-parser";
import authenticateConnectorButton from "./common/middleware/authenticateConnectorButton.js";
import { authenticateEnterpriseUser } from "./account/account.controller.js";
import { apiReference } from "@scalar/express-api-reference";
import openApiSpecification from './restApis/swaggerConfig.js';
import { handleInboxKitWebhook } from "./DFYInfraSetUp/DFYInfraSetUp.controller.js";
import { getCampaignOpsMetricsSnapshot } from "./campaign-v2/ops-metrics.service.js";

// ES module compatibility for __dirname
const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

const numCPUs = os.cpus().length; // Get available CPU cores
const backgroundWorker = cluster.isMaster; // Run background process only in master
const isClusterMode = process.env.CLUSTER_MODE === 'true';
const numWorkers = Math.max(1, Math.floor(numCPUs * 0.9)); // Use 90% of available cores, minimum 1
const embedPipelineWorkers =
  (process.env.EMBED_PIPELINE_WORKERS || "true").toLowerCase() === "true";
const embedCampaignWorkers =
  (process.env.EMBED_CAMPAIGN_WORKERS || "true").toLowerCase() === "true";
const embedWarmupWorkers =
  (process.env.EMBED_WARMUP_WORKERS || "true").toLowerCase() === "true";
const embedLeadfinderWorkers =
  (process.env.EMBED_LEADFINDER_WORKERS || "true").toLowerCase() === "true";
const embedLinkedinWorkers =
  (process.env.EMBED_LINKEDIN_WORKERS || "true").toLowerCase() === "true";
async function frontendMain() {
  if (isClusterMode) {
    if (cluster.isPrimary) {
      console.log(`Master ${process.pid} is running - Forking ${numCPUs} workers...`);
      // Fork workers equal to CPU count for handling API requests
      backgroundMain().then(() => {
        for (let i = 0; i < numWorkers; i++) {
          cluster.fork();
        }
      });
      cluster.on("exit", (worker) => {
        console.log(`Worker ${worker.process.pid} died. Restarting...`);
        Sentry.captureMessage(`Worker ${worker.process.pid} died`, {
          level: 'warning',
          tags: { component: 'cluster' }
        });
        cluster.fork();
      });
    } else {
      console.log(`Worker ${process.pid} started`);

      const app = express();

      async function setupApp() {
        try {
          // Add Sentry request handler (MUST be first middleware)
          if (Sentry.Handlers) {
            app.use(Sentry.Handlers.requestHandler());
            // Add Sentry tracing middleware (MUST be after requestHandler)
            app.use(Sentry.Handlers.tracingHandler());
          }

          uncaughtErrors();
          await db.connect();
          swagger(app);
          app.use(morgan("common"));
          app.use(cors());
          app.use((req, res, next) => {
          res.setHeader('X-Frame-Options', 'DENY');
          res.setHeader('Content-Security-Policy', "frame-ancestors 'self';");
           next();
          });

          // Stripe webhooks
          app.post("/api/billing/webhook", express.raw({ type: "application/json" }), stripeWebhook);
          app.post("/api/billing/earlybird-webhook", express.raw({ type: "application/json" }), stripeEarlyBirdAccess);
          app.post("/api/dfy-setup/inboxkit/webhook", express.raw({ type: "application/json" }), handleInboxKitWebhook);

          // Enterprise route
          app.post('/api/authenticate', authenticateConnectorButton, authenticateEnterpriseUser);

          // Scalar Api route
          app.use('/api/docs', apiReference({
            spec: {
              content: openApiSpecification,
            },
            metaData: {
              title: 'Success.ai API',
              description: 'Success.ai API Reference',
            },
          }));

          app.use(bodyParser.json({ limit: "20mb" }));
          app.use(getConfig());
          app.use(express.json());
          app.get("/", (req, res) => res.send("Server started successfully"));
          app.get("/internal/metrics/campaign-v2", (req, res) => {
            res.json(getCampaignOpsMetricsSnapshot());
          });
          app.use("/api", routes);
          
          // Add Sentry error handler (MUST be before other error handlers)
          if (Sentry.Handlers) {
            app.use(Sentry.Handlers.errorHandler());
          }
          
          app.use(errorMiddleware);
          app.use("/v1", restApiroutes);

          const port = process.env.PORT || 3000;
          app.listen(port, () => logger.log(`Worker ${process.pid} listening on port ${port}`));
        } catch (error) {
          if (Sentry.captureException) {
            Sentry.captureException(error, {
              tags: { component: 'app-setup', worker: process.pid }
            });
          }
          logger.error(`Error in worker ${process.pid}:`, error);
        }
      }

      setupApp();
    }
  } else {
    // DO NOT RUN IT WITHOUT CLUSTER BELOW CODE NEEDS IMPROVEMENT
    backgroundMain();
    const app = express();
    async function setupApp() {
      try {
        // Add Sentry request handler (MUST be first middleware)
        if (Sentry.Handlers) {
          app.use(Sentry.Handlers.requestHandler());
          // Add Sentry tracing middleware (MUST be after requestHandler)
          app.use(Sentry.Handlers.tracingHandler());
        }

        uncaughtErrors();
        await db.connect();
        swagger(app);
        app.use(morgan("common"));
        app.use(cors());
        app.use((req, res, next) => {
        res.setHeader('X-Frame-Options', 'DENY');
        res.setHeader('Content-Security-Policy', "frame-ancestors 'self';");
        next();
        });

        // Stripe webhooks
        app.post("/api/billing/webhook", express.raw({ type: "application/json" }), stripeWebhook);
        app.post("/api/billing/earlybird-webhook", express.raw({ type: "application/json" }), stripeEarlyBirdAccess);
        app.post("/api/dfy-setup/inboxkit/webhook", express.raw({ type: "application/json" }), handleInboxKitWebhook);

        // Enterprise route
        app.post('/api/authenticate', authenticateConnectorButton, authenticateEnterpriseUser);

        // Scalar Api route
        app.use('/api/docs', apiReference({
          spec: {
            content: openApiSpecification,
          },
          metaData: {
            title: 'Success.ai API',
            description: 'Success.ai API Reference',
          },
        }));

        app.use(bodyParser.json({ limit: "20mb" }));
        app.use(getConfig());
        app.use(express.json());
        app.get("/", (req, res) => res.send("Server started successfully"));
        app.get("/internal/metrics/campaign-v2", (req, res) => {
          res.json(getCampaignOpsMetricsSnapshot());
        });
        app.use("/api", routes);
        
        // Add Sentry error handler (MUST be before other error handlers)
        if (Sentry.Handlers) {
          app.use(Sentry.Handlers.errorHandler());
        }
        
        app.use(errorMiddleware);
        app.use("/v1", restApiroutes);

        const port = process.env.PORT || 3000;
        app.listen(port, () => logger.log(`Worker ${process.pid} listening on port ${port}`));
      } catch (error) {
        if (Sentry.captureException) {
          Sentry.captureException(error, {
            tags: { component: 'app-setup', worker: process.pid }
          });
        }
        logger.error(`Error in worker ${process.pid}:`, error);
      }
    }
    setupApp();
  }
}


// ✅ Background Process Function (Runs Only in Master)
async function backgroundMain() {
  if (!cluster.isPrimary) return;
  try {
    console.log(`Background process ${process.pid} started`);
    uncaughtErrors();
    await dbConnection.connect();

    // Keep warmup execution isolated when API and PCron runtimes are separated.
    if (embedWarmupWorkers) {
      await import("./workers/warmupWorker.js");
    } else {
      logger.log("[Background] Embedded warmup workers disabled");
    }
    // Keep campaign scheduler workers separable so intake can scale independently.
    if (embedCampaignWorkers) {
      await import("./workers/campaignWorker.js");
    } else {
      logger.log("[Background] Embedded campaign workers disabled");
    }
    // Keep pipeline workers separable so they can be moved into dedicated processes.
    if (embedPipelineWorkers) {
      await import("./workers/pipelineWorker.js");
    } else {
      logger.log("[Background] Embedded pipeline workers disabled");
    }
    // Start sequence variants worker in the background process only
    await import("./workers/sequenceWorker.js");
    // Start read emulation worker in the background process only
    await import("./workers/readEmulationWorker.js");
    // Start warmup maintenance workers in the background process only
    await import("./workers/warmupMaintenanceWorker.js");
    // Start email maintenance workers in the background process only
    await import("./workers/emailMaintenanceWorker.js");
    // Keep LeadFinder workers separable so queue consumers can be isolated from the main backend.
    if (embedLeadfinderWorkers) {
      await import("./workers/leadWorker.js");
    } else {
      logger.log("[Background] Embedded leadfinder workers disabled");
    }
    // Start leads status workers in the background process only
    await import("./workers/leadsStatusWorker.js");
    // Start error email worker in the background process only
    await import("./workers/errorEmailWorker.js");
    // Start email engine account workers in the background process only
    await import("./workers/emailEngineAccountWorker.js");
    // Start inbound event worker in the background process only
    await import("./workers/inboundEventWorker.js");
    // Start high-priority cron workers in the background process only
    await import("./workers/highPriorityCronWorker.js");
    // Start medium-priority cron workers in the background process only
    await import("./workers/mediumPriorityCronWorker.js");
    // Start warmup health alert worker in the background process only
    await import("./workers/warmupHealthAlertWorker.js");
    // Start pipeline DLQ growth alert worker in the background process only
    await import("./workers/pipelineDlqAlertWorker.js");
    // Start campaign alert detection worker in the background process only
    await import("./workers/alertDetectionWorker.js");
    // Start finalize reconciliation worker in the background process only
    await import("./workers/finalizeReconciliationWorker.js");
    // Keep LinkedIn workers separable so LinkedIn runtime can be isolated from the main backend.
    if (embedLinkedinWorkers) {
      const [{ mainUnipile }, { startMessageService }] = await Promise.all([
        import("./workers/unipile.js"),
        import("./workers/linkedinAutoMessageService.js"),
      ]);
      mainUnipile();
      startMessageService();
    } else {
      logger.log("[Background] Embedded linkedin workers disabled");
    }
    
    // Start the main scheduler
    schedular();

    const port = process.env.PORT_DUPLICATE || 3500;
    const app = express();
    setupBullBoard(app);
    app.get("/internal/metrics/campaign-v2", (req, res) => {
      res.json(getCampaignOpsMetricsSnapshot());
    });
    app.listen(port, () => logger.log(`Background service listening on port ${port}`));
  } catch (error) {
    if (Sentry.captureException) {
      Sentry.captureException(error, {
        tags: { component: 'background-main' }
      });
    }
    logger.error("Error occurred in backgroundMain:", error);
  }
}

async function main() {
  try {
    await frontendMain();
  } catch (error) {
    if (Sentry.captureException) {
      Sentry.captureException(error, {
        tags: { component: 'frontend-main' }
      });
    }
    logger.error("Error occurred in frontendMain:", error);
  }
}

// Graceful shutdown
process.on('SIGTERM', async () => {
  console.log('SIGTERM signal received: closing Sentry');
  if (Sentry.close) {
    await Sentry.close(2000);
  }
  process.exit(0);
});

main();
