import redisConnection from '../utils/config.js';
import IntegrationApiKey from '../../integration/models/integration-api-key.model.js';
import WorkspacePlan from '../../billing/models/workspace-plan.model.js';

const redis = redisConnection;

function getRateLimitKey(apiKey, window) {
  return `rate_limit:${apiKey}:${window}`;
}

async function incrementRequestCount(apiKey, limit, windowMs) {
  const key = getRateLimitKey(apiKey, windowMs);
  const count = await redis.incr(key);

  if (count === 1) {
    await redis.pexpire(key, windowMs);
  }

  return count <= limit;
}

export async function perSecondLimiter(req, res, next) {
  try {
    const apiKey = req.query.apiKey || req.headers['apiKey'] || req?.body?.apiKey;
    const key = await IntegrationApiKey.findOne({ apiKey });
    const userPlan = await WorkspacePlan.findOne({ workspace: key?.workspace });
    const { perMin = 0, perHour = 0, perDay = 0 } = userPlan?.apiRateLimit?.limits || {};

    const effectivePerMin = perMin === 0 ? 20 : perMin;
    const effectivePerHour = perHour === 0 ? 50 : perHour;
    const effectivePerDay = perDay === 0 ? 100 : perDay;

    const [isUnderMinLimit, isUnderHourLimit, isUnderDayLimit] = await Promise.all([
      incrementRequestCount(apiKey, effectivePerMin, 60 * 1000),
      incrementRequestCount(apiKey, effectivePerHour, 60 * 60 * 1000),
      incrementRequestCount(apiKey, effectivePerDay, 24 * 60 * 60 * 1000),
    ]);

    if (!isUnderDayLimit) {
      return res.status(429).json({ error: 'Daily rate limit exceeded. Please try again tomorrow.' });
    }
    if (!isUnderHourLimit) {
      return res.status(429).json({ error: 'Hourly rate limit exceeded. Please try again in an hour.' });
    }
    if (!isUnderMinLimit) {
      return res.status(429).json({ error: 'Minute rate limit exceeded. Please try again in a minute.' });
    }

    next();
  } catch (err) {
    res.status(500).json({ error: 'An unexpected error occurred' });
  }
}

export default perSecondLimiter;
