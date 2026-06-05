import Redis from 'ioredis';

const leadfinderRedisConfig = {
  port: process.env.LEADFINDER_REDIS_PORT,
  host: process.env.LEADFINDER_REDIS_HOST,
  maxRetriesPerRequest: null,
};

if (process.env.NODE_ENV != 'local') {
  leadfinderRedisConfig.password = process.env.LEADFINDER_REDIS_PASS;
  // leadfinderRedisConfig.tls = {};
}

const leadfinderRedisConnection = new Redis(leadfinderRedisConfig);

leadfinderRedisConnection.on('error', (error) => {
  console.error('Leadfinder Redis connection error:', error);
});

leadfinderRedisConnection.on('connect', () => {
  console.log('Leadfinder Redis connection established');
});

leadfinderRedisConnection.on('reconnecting', () => {
  console.log('Leadfinder Redis connection reconnecting');
});

leadfinderRedisConnection.on('close', () => {
  console.log('Leadfinder Redis connection closed');
});

leadfinderRedisConnection.on('end', () => {
  console.log('Leadfinder Redis connection ended');
});

export async function closeLeadfinderRedisConnection() {
  try {
    if (leadfinderRedisConnection.status === "ready" || leadfinderRedisConnection.status === "connect") {
      await leadfinderRedisConnection.quit();
      return;
    }
    leadfinderRedisConnection.disconnect();
  } catch (error) {
    console.warn('Leadfinder Redis graceful quit failed, forcing disconnect:', error?.message || error);
    leadfinderRedisConnection.disconnect();
  }
}

export default leadfinderRedisConnection;
