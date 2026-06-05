import HttpErrors from "http-errors";

import AclUsers from "../acl-users/model.js";
import AclPermissions from "./model.js";

import { log } from "../acl-audit-log/service.js";
import { ActionTypes, EntityTypes } from "../acl-audit-log/enum/acl-logs.enum.js";

export async function listPermissions(collection, operations, limit, skip, auditContext = {}) {
  try {
    const query = {};
    if (collection) query.collection = collection;
    if (operations) query.operations = { $in: operations.split(",") };
    if (skip) query.createdAt = { $lt: new Date(skip) };

    const parsedLimit = Number(limit);

    let permissionQuery = AclPermissions.find(query)
      .select("-_id -__v")
      .populate({
        path: "createdBy",
        model: "AclUsers",
        select: "email -_id"
      })
      .sort({ createdAt: -1 })
      .lean();

    if (parsedLimit > 0) {
      permissionQuery = permissionQuery.limit(parsedLimit);
    }

    const [rawData, totalCount] = await Promise.all([
      parsedLimit === 0 ? [] : permissionQuery,
      AclPermissions.countDocuments(query)
    ]);

    const data = rawData.map(item => ({
      ...item,
      createdBy: item.createdBy?.email || null
    }));

    await log({
      action: ActionTypes.PERMISSION_FETCHED,
      entityType: EntityTypes.PERMISSION,
      performedBy: auditContext.performedByUser,
      before: null,
      after: null,
      description: "Permission retrieved successfully",
      metadata: {
        ipAddress: auditContext.ipAddress,
        userAgent: auditContext.userAgent,
        result: { totalCount, count: data.length, data },
        collection,
        operations,
        filters: { limit, skip, collection, operations }
      },
      requestId: auditContext.requestId
    });

    return { totalCount, count: data.length, data };
  } catch (error) {
    await log({
      action: ActionTypes.PERMISSION_FETCHED_FAILED,
      entityType: EntityTypes.PERMISSION,
      performedBy: auditContext.performedByUser,
      before: null,
      after: null,
      description: error.message,
      metadata: {
        ipAddress: auditContext.ipAddress,
        userAgent: auditContext.userAgent,
        collection,
        operations,
        filters: { limit, skip },
        error: {
          message: error.message,
          name: error.name,
          statusCode: error.statusCode || error.status || 500
        }
      },
      requestId: auditContext.requestId
    });

    throw error;
  }
}

export async function createPermission(collection, operations, auditContext = {}) {
  try {
    if (!collection || !operations?.length) {
      throw new HttpErrors.BadRequest("collection and operations are required");
    }

    const cleanCollection = String(collection).trim();
    const uniqueOps = [...new Set(operations)];

    const existing = await AclPermissions.findOne({
      collection: cleanCollection,
      operations: { $size: uniqueOps.length, $all: uniqueOps }
    });

    if (existing) {
      throw new HttpErrors.BadRequest(
        `Acl Permission already exists for '${cleanCollection}' with operations [${uniqueOps.join(", ")}]`
      );
    }

    const opsText = uniqueOps.join(", ");
    const readableCollection = cleanCollection.replace(/_/g, " ");
    const description = `Can ${opsText} ${readableCollection}.`;

    const permission = await AclPermissions.create({
      collection: cleanCollection,
      operations: uniqueOps,
      description,
      createdBy: auditContext.performedByUser._id,
    });

    await log({
      action: ActionTypes.PERMISSION_CREATED,
      entityType: EntityTypes.PERMISSION,
      entityId: permission._id,
      performedBy: auditContext.performedByUser,
      before: null,
      after: permission,
      description: `Permission created for '${cleanCollection}'`,
      metadata: {
        ipAddress: auditContext.ipAddress,
        userAgent: auditContext.userAgent,
        collection: cleanCollection,
        operations: uniqueOps
      },
      requestId: auditContext.requestId
    });

    return permission;
  } catch (error) {
    await log({
      action: ActionTypes.PERMISSION_CREATED_FAILED,
      entityType: EntityTypes.PERMISSION,
      performedBy: auditContext.performedByUser,
      before: null,
      after: null,
      description: error.message,
      metadata: {
        ipAddress: auditContext.ipAddress,
        userAgent: auditContext.userAgent,
        collection,
        operations,
        error: {
          message: error.message,
          name: error.name,
          statusCode: error.statusCode || error.status || 500
        }
      },
      requestId: auditContext.requestId
    });

    throw error;
  }
}

export async function assignPermissionToUser(email, collection, operations, auditContext = {}) {
  try {
    if (!email || !collection || !operations?.length) {
      throw new HttpErrors.BadRequest("email, collection and operations are required");
    }

    const aclUser = await AclUsers.findOne({ email });
    if (!aclUser) {
      throw new HttpErrors.NotFound(`Acl User not found with email: ${email}`);
    }

    const uniqueOps = [...new Set(operations)].sort();

    const permission = await AclPermissions.findOne({
      collection,
      operations: { $size: uniqueOps.length, $all: uniqueOps }
    });

    if (!permission) {
      throw new HttpErrors.NotFound(
        `Acl Permission not found for collection '${collection}' with operations [${uniqueOps.join(", ")}]`
      );
    }

    const already = (aclUser.permissions || []).some(
      (id) => id.toString() === permission._id.toString()
    );

    if (already) {
      throw new HttpErrors.BadRequest(
        `Acl Permission already assigned to ${email} for '${collection}' → [${uniqueOps.join(", ")}]`
      );
    }

    await AclUsers.updateOne(
      { _id: aclUser._id },
      { $addToSet: { permissions: permission._id } }
    );

    const updatedUser = await AclUsers.findById(aclUser._id).populate({
      path: "permissions",
      model: "AclPermissions",
      select: "collection operations"
    });

    await log({
      action: ActionTypes.PERMISSION_ASSIGNED,
      entityType: EntityTypes.USER_PERMISSION,
      entityId: aclUser._id,
      performedBy: auditContext.performedByUser,
      targetUser: aclUser,
      before: aclUser,
      after: updatedUser,
      description: `Permission assigned to '${aclUser.email}'`,
      metadata: {
        ipAddress: auditContext.ipAddress,
        userAgent: auditContext.userAgent,
        collection,
        operations: uniqueOps
      },
      requestId: auditContext.requestId
    });

    return {
      success: true,
      user: updatedUser
    };
  } catch (error) {
    await log({
      action: ActionTypes.PERMISSION_ASSIGNED_FAILED,
      entityType: EntityTypes.USER_PERMISSION,
      performedBy: auditContext.performedByUser,
      before: null,
      after: null,
      description: error.message,
      metadata: {
        ipAddress: auditContext.ipAddress,
        userAgent: auditContext.userAgent,
        collection,
        operations,
        error: {
          message: error.message,
          name: error.name,
          statusCode: error.statusCode || error.status || 500
        }
      },
      requestId: auditContext.requestId
    });

    throw error;
  }
}

export async function deletePermission(collection, operations, auditContext = {}) {
  try {
    if (!collection || !operations?.length) {
      throw new HttpErrors.BadRequest("collection and operations are required");
    }

    const uniqueOps = [...new Set(operations)].sort();

    const perm = await AclPermissions.findOne({
      collection,
      operations: { $size: uniqueOps.length, $all: uniqueOps }
    });

    if (!perm) {
      throw new HttpErrors.NotFound(
        `Acl Permission not found for '${collection}' with [${uniqueOps.join(", ")}]`
      );
    }

    const assignedCount = await AclUsers.countDocuments({
      permissions: perm._id
    });

    if (assignedCount > 0) {
      throw new HttpErrors.BadRequest(
        `Acl Permission cannot be deleted. It is assigned to ${assignedCount} user(s)`
      );
    }

    const permissionData = {
      _id: perm._id,
      collection: perm.collection,
      operations: perm.operations,
      description: perm.description
    };

    await AclPermissions.deleteOne({ _id: perm._id });

    await log({
      action: ActionTypes.PERMISSION_DELETED,
      entityType: EntityTypes.PERMISSION,
      entityId: perm._id,
      performedBy: auditContext.performedByUser,
      before: permissionData,
      after: null,
      description: `Permission deleted for '${collection}'`,
      metadata: {
        ipAddress: auditContext.ipAddress,
        userAgent: auditContext.userAgent,
        collection,
        operations: uniqueOps
      },
      requestId: auditContext.requestId
    });

    return { deletedPermissionId: perm._id, collection, operations: uniqueOps };
  } catch (error) {
    await log({
      action: ActionTypes.PERMISSION_DELETED_FAILED,
      entityType: EntityTypes.PERMISSION,
      performedBy: auditContext.performedByUser,
      before: null,
      after: null,
      description: error.message,
      metadata: {
        ipAddress: auditContext.ipAddress,
        userAgent: auditContext.userAgent,
        collection,
        operations,
        error: {
          message: error.message,
          name: error.name,
          statusCode: error.statusCode || error.status || 500
        }
      },
      requestId: auditContext.requestId
    });

    throw error;
  }
}

export async function unassignPermissionFromUser(email, collection, operations, auditContext = {}) {
  try {
    if (!email || !collection || !operations?.length) {
      throw new HttpErrors.BadRequest("email, collection and operations are required");
    }

    const aclUser = await AclUsers.findOne({ email });
    if (!aclUser) {
      throw new HttpErrors.NotFound(`Acl User not found with email: ${email}`);
    }

    const uniqueOps = [...new Set(operations)].sort();

    const permission = await AclPermissions.findOne({
      collection,
      operations: { $size: uniqueOps.length, $all: uniqueOps }
    });

    if (!permission) {
      throw new HttpErrors.NotFound(
        `Acl Permission not found for collection "${collection}" with operations [${uniqueOps.join(", ")}]`
      );
    }

    const alreadyAssigned = (aclUser.permissions || []).some(
      (id) => id.toString() === permission._id.toString()
    );

    if (!alreadyAssigned) {
      throw new HttpErrors.BadRequest(
        `Acl Permission [${uniqueOps.join(", ")}] for '${collection}' is not assigned to ${email}`
      );
    }

    await AclUsers.updateOne(
      { _id: aclUser._id },
      { $pull: { permissions: permission._id } }
    );

    const updatedUser = await AclUsers.findById(aclUser._id).populate({
      path: "permissions",
      model: "AclPermissions",
      select: "collection operations"
    });

    await log({
      action: ActionTypes.PERMISSION_UNASSIGNED,
      entityType: EntityTypes.USER_PERMISSION,
      entityId: aclUser._id,
      performedBy: auditContext.performedByUser,
      targetUser: aclUser,
      before: aclUser,
      after: updatedUser,
      description: `Permission unassigned from '${aclUser.email}'`,
      metadata: {
        ipAddress: auditContext.ipAddress,
        userAgent: auditContext.userAgent,
        collection,
        operations: uniqueOps
      },
      requestId: auditContext.requestId
    });

    return {
      success: true,
      message: "Acl Permission removed successfully",
      user: updatedUser
    };
  } catch (error) {
    await log({
      action: ActionTypes.PERMISSION_UNASSIGNED_FAILED,
      entityType: EntityTypes.USER_PERMISSION,
      performedBy: auditContext.performedByUser,
      before: null,
      after: null,
      description: error.message,
      metadata: {
        ipAddress: auditContext.ipAddress,
        userAgent: auditContext.userAgent,
        collection,
        operations,
        error: {
          message: error.message,
          name: error.name,
          statusCode: error.statusCode || error.status || 500
        }
      },
      requestId: auditContext.requestId
    });

    throw error;
  }
}