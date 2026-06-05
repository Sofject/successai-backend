import { ActionTypes, EntityTypes } from "../acl-audit-log/enum/acl-logs.enum.js";
import {
  createAclUser,
  listAclUsers,
  deleteAclUser,
  changeStatusAclUser,
  resetKeyAclUser,
} from "./service.js";
import { log } from "../acl-audit-log/service.js";

export async function listAclUsersController(req, res, next) {
  try {
    const { name, email, isActive, isDeleted, limit, skip } = req.query;
    const userContext = { performedByUser: req.aclUser, userAgent: req.userAgent, ipAddress: req.ip, requestId: req.requestId };
    const result = await listAclUsers(
      { name, email, isActive, isDeleted },
      limit,
      skip,
      userContext
    );

    res.json({ success: true, ...result });
  } catch (error) {
    const userContext = { performedByUser: req.aclUser, userAgent: req.userAgent, ipAddress: req.ip, requestId: req.requestId };
    const { name, email, isActive, isDeleted, limit, skip } = req.query;

    await log({
      action: ActionTypes.USER_FETCHED_FAILED,
      entityType: EntityTypes.USER,
      performedBy: userContext.performedByUser,
      before: null,
      after: null,
      description: error.message,
      metadata: {
        ipAddress: userContext.ipAddress,
        userAgent: userContext.userAgent,
        name,
        email,
        isActive,
        isDeleted,
        filters: { limit, skip },
        requestData: { name, email, isActive, isDeleted, limit, skip },
        error: {
          message: error.message,
          name: error.name,
          statusCode: error.statusCode || error.status || 500
        }
      },
      requestId: userContext.requestId
    });

    next(error);
  }
}

export async function createAclUserController(req, res, next) {
  try {
    const { name, email } = req.body;
    const { aclUser } = req;
    const userContext = { performedByUser: req.aclUser, userAgent: req.userAgent, ipAddress: req.ip, requestId: req.requestId }
    const data = await createAclUser(name, email, aclUser, userContext);
    res.json({ success: true, data });
  } catch (error) {
    const userContext = { performedByUser: req.aclUser, userAgent: req.userAgent, ipAddress: req.ip, requestId: req.requestId };
    const { name, email } = req.body;

    await log({
      action: ActionTypes.USER_CREATED_FAILED,
      entityType: EntityTypes.USER,
      performedBy: userContext.performedByUser,
      before: null,
      after: null,
      description: error.message,
      metadata: {
        ipAddress: userContext.ipAddress,
        userAgent: userContext.userAgent,
        name,
        email,
        requestData: { name, email },
        error: {
          message: error.message,
          name: error.name,
          statusCode: error.statusCode || error.status || 500
        }
      },
      requestId: userContext.requestId
    });

    next(error);
  }
}

export async function resetKeyAclUserController(req, res, next) {
  try {
    const { email } = req.params;
    const { aclUser } = req;
    const userContext = { performedByUser: req.aclUser, userAgent: req.userAgent, ipAddress: req.ip, requestId: req.requestId };
    const data = await resetKeyAclUser(email, aclUser, userContext);
    res.json({ success: true, data });
  } catch (error) {
    const userContext = { performedByUser: req.aclUser, userAgent: req.userAgent, ipAddress: req.ip, requestId: req.requestId };
    const { email } = req.params;

    await log({
      action: ActionTypes.USER_RESET_API_KEY_FAILED,
      entityType: EntityTypes.USER,
      performedBy: userContext.performedByUser,
      before: null,
      after: null,
      description: error.message,
      metadata: {
        ipAddress: userContext.ipAddress,
        userAgent: userContext.userAgent,
        email,
        requestData: { email },
        error: {
          message: error.message,
          name: error.name,
          statusCode: error.statusCode || error.status || 500
        }
      },
      requestId: userContext.requestId
    });

    next(error);
  }
}

export async function changeStatusAclUserController(req, res, next) {
  try {
    const { email } = req.params;
    const { status } = req.body;
    const { aclUser } = req;
    const userContext = { performedByUser: req.aclUser, userAgent: req.userAgent, ipAddress: req.ip, requestId: req.requestId };
    const data = await changeStatusAclUser(email, status, aclUser, userContext);
    res.json({ success: true, data });
  } catch (error) {
    const userContext = { performedByUser: req.aclUser, userAgent: req.userAgent, ipAddress: req.ip, requestId: req.requestId };
    const { email } = req.params;
    const { status } = req.body;

    await log({
      action: status ? ActionTypes.USER_ACTIVATED_FAILED : ActionTypes.USER_DEACTIVATED_FAILED,
      entityType: EntityTypes.USER,
      performedBy: userContext.performedByUser,
      before: null,
      after: null,
      description: error.message,
      metadata: {
        ipAddress: userContext.ipAddress,
        userAgent: userContext.userAgent,
        email,
        requestData: { email, status },
        error: {
          message: error.message,
          name: error.name,
          statusCode: error.statusCode || error.status || 500
        }
      },
      requestId: userContext.requestId
    });

    next(error);
  }
}

export async function deleteAclUserController(req, res, next) {
  try {
    const { email } = req.params;
    const { aclUser } = req;
    const data = await deleteAclUser(email, aclUser, { performedByUser: req.aclUser, userAgent: req.userAgent, ipAddress: req.ip, requestId: req.requestId });
    res.json({ success: true, data });
  } catch (error) {
    const userContext = { performedByUser: req.aclUser, userAgent: req.userAgent, ipAddress: req.ip, requestId: req.requestId };
    const { email } = req.params;

    await log({
      action: ActionTypes.USER_DELETED_FAILED,
      entityType: EntityTypes.USER,
      performedBy: userContext.performedByUser,
      before: null,
      after: null,
      description: error.message,
      metadata: {
        ipAddress: userContext.ipAddress,
        userAgent: userContext.userAgent,
        email,
        requestData: { email },
        error: {
          message: error.message,
          name: error.name,
          statusCode: error.statusCode || error.status || 500
        }
      },
      requestId: userContext.requestId
    });

    next(error);
  }
}