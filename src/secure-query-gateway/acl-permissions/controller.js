import {
  createPermission,
  assignPermissionToUser,
  listPermissions,
  deletePermission,
  unassignPermissionFromUser
} from "./service.js";

export async function listPermissionsController(req, res, next) {
  try {
    const { collection, operations, limit, skip } = req.query;
    const result = await listPermissions(collection, operations, limit, skip, { performedByUser: req.aclUser, userAgent: req.userAgent, ipAddress: req.ip, requestId: req.requestId });
    res.json({ success: true, ...result });
  } catch (err) {
    next(err);
  }
}

export async function createPermissionController(req, res, next) {
  try {
    const { collection, operations } = req.body;
    const permission = await createPermission(collection, operations, { performedByUser: req.aclUser, userAgent: req.userAgent, ipAddress: req.ip, requestId: req.requestId });

    res.json({ success: true, data: permission });
  } catch (err) {
    next(err);
  }
}

export async function assignPermissionController(req, res, next) {
  try {
    const { email, collection, operations } = req.body;

    const updatedUser = await assignPermissionToUser(email, collection, operations, { performedByUser: req.aclUser, userAgent: req.userAgent, ipAddress: req.ip, requestId: req.requestId });

    res.json({ success: true, data: updatedUser });
  } catch (err) {
    next(err);
  }
}

export async function unassignPermissionController(req, res, next) {
  try {
    const { email, collection, operations } = req.body;

    const result = await unassignPermissionFromUser(email, collection, operations, { performedByUser: req.aclUser, userAgent: req.userAgent, ipAddress: req.ip, requestId: req.requestId });
    res.json({ success: true, ...result });
  } catch (err) {
    next(err);
  }
}

export async function deletePermissionController(req, res, next) {
  try {
    const { collection, operations } = req.body;

    const data = await deletePermission(collection, operations, { performedByUser: req.aclUser, userAgent: req.userAgent, ipAddress: req.ip, requestId: req.requestId });

    res.json({
      success: true,
      message: "Permission deleted successfully",
      ...data
    });
  } catch (err) {
    next(err);
  }
}