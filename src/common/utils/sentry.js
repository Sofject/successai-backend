import * as Sentry from '@sentry/node';
import { nodeProfilingIntegration } from '@sentry/profiling-node';
import cluster from 'cluster';
import { readFileSync } from 'fs';
import { fileURLToPath } from 'url';
import { dirname, join } from 'path';

// Get package.json version
const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const packageJson = JSON.parse(
  readFileSync(join(__dirname, '../../../package.json'), 'utf-8')
);
const packageVersion = packageJson.version;

/**
 * Initialize Sentry monitoring
 * Should be called before any other code
 */
export function initSentry() {
  if (!process.env.SENTRY_DSN) {
    console.warn('⚠️  Sentry DSN not configured. Error tracking disabled.');
    return;
  }

  Sentry.init({
    dsn: process.env.SENTRY_DSN,
    environment: process.env.SENTRY_ENVIRONMENT || process.env.NODE_ENV || 'development',
    release: packageVersion || 'unknown',
    
    // Enable logs
    enableLogs: true,
    
    // Performance Monitoring
    tracesSampleRate: parseFloat(process.env.SENTRY_TRACES_SAMPLE_RATE) || 0.1,
    profilesSampleRate: parseFloat(process.env.SENTRY_PROFILES_SAMPLE_RATE) || 0.1,
    
    // Integrations
    integrations: [
      // Enable HTTP instrumentation
      Sentry.httpIntegration(),
      
      // Enable Express instrumentation
      Sentry.expressIntegration(),
      
      // Enable MongoDB instrumentation
      Sentry.mongooseIntegration(),
      
      // Enable profiling
      nodeProfilingIntegration(),
      
      // Console logging integration for automatic log capture
      Sentry.consoleLoggingIntegration({ 
        levels: ['error', 'warn'] // Only capture error and warn console logs
      }),
      
      // Additional integrations
      Sentry.requestDataIntegration(),
      Sentry.contextLinesIntegration(),
      Sentry.linkedErrorsIntegration(),
      Sentry.modulesIntegration(),
    ],
    
    // Hooks
    beforeSend(event, hint) {
      // Filter out sensitive data
      if (event.request?.data) {
        const data = event.request.data;
        
        // Remove sensitive fields
        const sensitiveFields = [
          'password',
          'token',
          'apiKey',
          'api_key',
          'accessToken',
          'access_token',
          'refreshToken',
          'refresh_token',
          'secret',
          'creditCard',
          'ssn',
          'JWT_SECRET',
          'OPENAI_API_KEY',
          'SMTP_CONNECTION_STRING',
        ];
        
        sensitiveFields.forEach(field => {
          if (data[field]) {
            data[field] = '[Filtered]';
          }
        });
      }
      
      // Add custom tags
      event.tags = {
        ...event.tags,
        'cluster-worker': process.pid,
        'is-master': cluster.isPrimary ? 'true' : 'false',
      };
      
      return event;
    },
    
    beforeSendTransaction(event) {
      // Filter out health check transactions
      if (event.transaction === 'GET /' || event.transaction === 'GET /health') {
        return null;
      }
      return event;
    },
    
    // Ignore specific errors
    ignoreErrors: [
      'ECONNRESET',
      'ETIMEDOUT',
      'ENOTFOUND',
      'ECONNREFUSED',
      'ValidationError', // Joi validation errors
    ],
  });
  
  console.log(`✅ Sentry initialized (environment: ${process.env.SENTRY_ENVIRONMENT || process.env.NODE_ENV})`);
}

/**
 * Set user context for error tracking
 */
export function setSentryUser(user) {
  if (user) {
    Sentry.setUser({
      id: user._id?.toString(),
      email: user.email,
      username: user.name,
      workspace: user.workspaceId?.toString(),
    });
  }
}

/**
 * Clear user context (e.g., on logout)
 */
export function clearSentryUser() {
  Sentry.setUser(null);
}

/**
 * Set custom tag for the current scope
 */
export function setTag(key, value) {
  Sentry.setTag(key, value);
}

/**
 * Set multiple custom tags at once
 */
export function setTags(tags) {
  Sentry.setTags(tags);
}

/**
 * Set custom context
 */
export function setContext(name, context) {
  Sentry.setContext(name, context);
}

/**
 * Close Sentry (for graceful shutdown)
 */
export async function closeSentry() {
  await Sentry.close(2000);
}

/**
 * Wrap a BullMQ worker handler with Sentry tracing
 * Follows Sentry's queue monitoring specification:
 * https://docs.sentry.io/platforms/javascript/guides/node/tracing/instrumentation/queues-module/
 *
 * @param {string} queueName - The name of the queue (e.g., "workerquery")
 * @param {Function} handler - The worker handler function
 * @returns {Function} Wrapped handler with Sentry instrumentation
 */
export function wrapWorkerHandler(queueNameOrHandler, maybeHandler) {
  const queueName = typeof queueNameOrHandler === "string" ? queueNameOrHandler : "queue";
  const handler = typeof queueNameOrHandler === "function" ? queueNameOrHandler : maybeHandler;

  if (typeof handler !== "function") {
    throw new TypeError("wrapWorkerHandler requires a handler function");
  }

  return async (job) => {
    const destinationName = job?.queueName || queueName;
    return Sentry.startSpan(
      {
        op: "queue.process",
        name: `${destinationName} Process Job`,
        attributes: {
          "messaging.message.id": job.id,
          "messaging.destination.name": destinationName,
          "messaging.message.body.size": JSON.stringify(job.data).length,
          "messaging.message.retry.count": job.attemptsMade || 0,
        },
      },
      async (span) => {
        // Set queue-specific tags
        setTag("queue", destinationName);
        setTag("job-name", job.name);

        // Set user context if available in job data
        if (job.data?.user?._id) {
          Sentry.setUser({
            id: job.data.user._id?.toString(),
            email: job.data.user.email,
            username: job.data.user.name,
          });
          span.setAttribute("userId", job.data.user._id);
        }

        // Add workspace context
        if (job.data?.workspaceId) {
          span.setAttribute("workspaceId", job.data.workspaceId);
        }

        // Add batchId for tracking
        if (job.data?.batchId) {
          span.setAttribute("batchId", job.data.batchId);
        }

        try {
          const result = await handler(job, span);
          span.setStatus({ code: 1, message: "ok" }); // SpanStatus.OK
          logger.info(`${destinationName} job completed successfully`, {
            jobId: job.id,
            batchId: job.data?.batchId,
            workspaceId: job.data?.workspaceId,
          });
          return result;
        } catch (error) {
          span.setStatus({ code: 2, message: "internal_error" }); // SpanStatus.INTERNAL_ERROR
          throw error; // Re-throw for BullMQ retry mechanism
        }
      }
    );
  };
}

/**
 * Wrap a controller handler with Sentry tracing
 *
 * @param {string} op - Operation name (e.g., "workSpace.controller.createWorkSpace")
 * @param {string} name - Human-readable span name (e.g., "Create WorkSpace")
 * @param {string} module - Module tag (e.g., "workspace-controller")
 * @param {string} action - Action tag (e.g., "create-workspace")
 * @param {Function} handler - (req, res, span) => Promise
 * @param {Object} [options]
 * @param {boolean} [options.setUser=true] - Whether to set Sentry user from req.user
 * @param {Function} [options.getAttributes] - (req) => object of extra span attributes
 * @returns {Function} Express route handler
 */
export function withSentry(op, name, module, action, handler, options = {}) {
  const { setUser: shouldSetUser = true, getAttributes } = options;
  return async (req, res) => {
    return Sentry.startSpan(
      { op, name },
      async (span) => {
        setTag("module", module);
        setTag("action", action);

        if (shouldSetUser && req.user) {
          Sentry.setUser({
            id: req.user._id.toString(),
            email: req.user.email,
          });
          span.setAttribute("userId", req.user._id.toString());
        }

        if (getAttributes) {
          const attrs = getAttributes(req);
          for (const [key, value] of Object.entries(attrs)) {
            if (value != null) span.setAttribute(key, value);
          }
        }

        return handler(req, res, span);
      },
    );
  };
}

// Export logger for structured logging
export const logger = Sentry.logger;

// Export Sentry for direct access
export default Sentry;
