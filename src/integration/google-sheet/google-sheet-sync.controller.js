import * as googleSheetSyncService from './google-sheet-sync.service.js';

export async function driveWebhook(req, res) {
  const channelId = req.header('x-goog-channel-id');
  const resourceId = req.header('x-goog-resource-id');

  if (!channelId || !resourceId) {
    return res.status(200).send();
  }

  try {
    await googleSheetSyncService.handleDriveNotification({
      channelId,
      resourceId
    });
  } catch (error) {
  }

  return res.status(200).send();
}
