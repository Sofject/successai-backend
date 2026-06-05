import { getAuditLogs } from './service.js'

export async function getPermissionLogs(req, res, next) {
  try {
    const permissionLogs = await getAuditLogs(req.query);
    res.json({ success: true, permissionLogs });
  } catch (err) {
    next(err);
  }
}