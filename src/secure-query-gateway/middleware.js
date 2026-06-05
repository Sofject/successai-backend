import HttpErrors from "http-errors";
import AclUsers from "./acl-users/model.js";
import { generateApiKeyWithHash } from "../common/utils/utils.js";
import { log } from "./acl-audit-log/service.js";
import { getActionEntityType } from "./acl-audit-log/utils/utils.js";

export async function authByApiKey(req, res, next) {
  try {
    const apiKey = req.headers["x-api-key"];
    if (!apiKey) throw new HttpErrors.Unauthorized("API key required");

    const { hashedApiKey } = generateApiKeyWithHash(apiKey);
    const aclUser = await AclUsers.findOne({ apiKey: hashedApiKey })
      .populate({
        path: "permissions",
        model: "AclPermissions",
        select: "_id collection operations description"
      })
      .select("_id name email permissions isActive isDeleted")
      .lean();

    if (!aclUser) throw new HttpErrors.Unauthorized("Invalid API key");

    if (!aclUser.isActive || aclUser.isDeleted) {
      throw new HttpErrors.Forbidden("User is not active or deleted");
    }

    req.aclUser = aclUser;

    req.clientIp =
      req.headers["x-forwarded-for"]?.split(",")[0]?.trim() ||
      req.socket?.remoteAddress ||
      req.connection?.remoteAddress;

    req.userAgent = req.headers["user-agent"];
    next();
  } catch (error) {
    const { action, entityType } = getActionEntityType(req);
    const performedByUser = req.aclUser || null;

    await log({
      action,
      entityType,
      performedBy: performedByUser,
      before: null,
      after: null,
      description: error.message,
      metadata: {
        ipAddress: req.clientIp,
        userAgent: req.userAgent,
        requestData: { headers: req.headers },
        error: {
          message: error.message,
          name: error.name,
          statusCode: error.statusCode || error.status || 500
        }
      },
      requestId: req.id || null
    });

    next(error);
  }
}

function hasPermission(userPermissions, collection, operation) {
  if (!Array.isArray(userPermissions) || !collection || !operation) return false;
  const col = String(collection).trim();
  return userPermissions.some(
    (p) =>
      p.collection === col &&
      Array.isArray(p.operations) &&
      p.operations.includes(operation)
  );
}

export function permissionGuard(collectionArg, operationsArg) {
  return async (req, res, next) => {
    try {
      const collection =
        collectionArg ||
        req.body?.collection ||
        req.query?.collection;

      let operations =
        operationsArg ||
        req.body?.operation ||
        req.query?.operation;

      if (!collection || !operations) {
        throw new HttpErrors.BadRequest(
          "Both 'collection' and 'operations' are required"
        );
      }

      if (!Array.isArray(operations)) {
        operations = [operations];
      }

      const { permissions } = req.aclUser;

      const allowed = operations.every(op =>
        hasPermission(permissions, collection, op)
      );

      if (!allowed) {
        throw new HttpErrors.Forbidden(
          `Access denied for '${collection}' → [${operations.join(", ")}]`
        );
      }

      next();
    } catch (error) {
      const { action, entityType } = getActionEntityType(req);
      const performedByUser = req.aclUser || null;

      await log({
        action,
        entityType,
        performedBy: performedByUser,
        before: null,
        after: null,
        description: error.message,
        metadata: {
          ipAddress: req.clientIp,
          userAgent: req.userAgent,
          collection: collectionArg,
          operations: operationsArg,
          requestData: {
            collection: collectionArg,
            operations: operationsArg,
            path: req.originalUrl
          },
          error: {
            message: error.message,
            name: error.name,
            statusCode: error.statusCode || error.status || 500
          }
        },
        requestId: req.id || null
      });

      next(error);
    }
  };
}