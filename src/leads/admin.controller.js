import rollbar from '../common/utils/rollbar.js';
import recoverStuckDownloads from '../common/utils/recoverDownloads.js';

/**
 * Admin endpoint to recover stuck downloads
 */
export async function recoverStuckDownloadsEndpoint(req, res) {
  try {
    const recoveryResult = await recoverStuckDownloads();
    
    res.status(200).json({
      success: true,
      message: `Recovery process completed`,
      ...recoveryResult
    });
  } catch (error) {
    console.error('Error recovering stuck downloads:', error);
    rollbar.error('Error recovering stuck downloads:', error);
    res.status(500).json({
      success: false,
      message: 'Error recovering stuck downloads',
      error: error.message
    });
  }
}
