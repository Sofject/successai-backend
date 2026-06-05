import rateLimit from "express-rate-limit"

const REQUESTS_PER_MINUTE = 30;
const REQUESTS_PER_SECOND = 2;
const MAX_PAGE_SIZE = 100;

const rateLimitKey = (req) =>
  req.user && req.user.id ? req.user.id.toString() : req.ip;

const createRateLimiter = ({ windowMs, max, description }) =>
  rateLimit({
    windowMs,
    max,
    keyGenerator: rateLimitKey,
    message: {
      error: {
        message: "Rate Limit Exceeded",
        description,
      },
    },
    standardHeaders: true,
    legacyHeaders: false,
    handler: (req, res) => {
      res.status(429).json({
        error: {
          message: "Rate Limit Exceeded",
          description,
        },
      });
    },
  });

const requestsPerMinuteLimiter = createRateLimiter({
  windowMs: 60 * 1000,
  max: REQUESTS_PER_MINUTE,
  description: `Too many requests. You can make up to ${REQUESTS_PER_MINUTE} requests per minute.`,
});

const requestsPerSecondLimiter = createRateLimiter({
  windowMs: 1000,
  max: REQUESTS_PER_SECOND,
  description: `Too many requests. You can make up to ${REQUESTS_PER_SECOND} requests per second.`,
});

const validatePageSize = (req, res, next) => {
  const { page_size } = req.body;

  if (page_size && page_size > MAX_PAGE_SIZE) {
    return res.status(400).json({
      error: {
        message: "Invalid Page Size",
        description: `Maximum ${MAX_PAGE_SIZE} records allowed per page.`,
      },
    });
  }

  next();
};

export {
  requestsPerMinuteLimiter,
  requestsPerSecondLimiter,
  validatePageSize,
};