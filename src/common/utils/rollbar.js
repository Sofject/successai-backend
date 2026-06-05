import Rollbar from 'rollbar';

// Only initialize Rollbar if access token is configured
let rollbar;

if (process.env.ROLLBAR_ACCESS_TOKEN) {
  rollbar = new Rollbar({
    accessToken: process.env.ROLLBAR_ACCESS_TOKEN,
    captureUncaught: true,
    captureUnhandledRejections: true,
  });
} else {
  console.warn('⚠️  Rollbar access token not configured. Rollbar error tracking disabled.');
  // Create a no-op Rollbar instance that won't crash the app
  rollbar = {
    error: () => {},
    warn: () => {},
    info: () => {},
    log: () => {},
    critical: () => {},
    debug: () => {},
    configure: () => {},
    handleError: () => {},
    handleErrorWithPayloadData: () => {},
  };
}

export default rollbar;