import { executeQuery } from "./service.js";
import { ActionTypes, EntityTypes } from "../acl-audit-log/enum/acl-logs.enum.js";
import { log } from "../acl-audit-log/service.js";

export const executeQueryController = async (req, res, next) => {
  try {  
    const { collection, operation, filters = {}, data = {} } = req.body;
    const queryContext = { performedByUser: req.aclUser, userAgent: req.userAgent, ipAddress: req.ip };
    const result = await executeQuery(collection, operation, filters, data, queryContext);
    res.json({ success: true, data: result });
  } catch (error) {
    const queryContext = { performedByUser: req.aclUser, userAgent: req.userAgent, ipAddress: req.ip };
    const { collection, operation, filters = {}, data = {} } = req.body;

    await log({
      action: ActionTypes.QUERY_EXECUTED_FAILED,
      entityType: EntityTypes.QUERY,
      performedBy: queryContext.performedByUser,
      description: error.message,
      before: null,
      after: null,
      metadata: {
        ipAddress: queryContext.ipAddress,
        userAgent: queryContext.userAgent,
        collection,
        operation,
        filters,
        requestData: { collection, operation, filters, data },
        error: {
          message: error.message,
          name: error.name,
          statusCode: error.statusCode || error.status || 500
        }
      },
      requestId: queryContext.requestId
    });

    next(error);
  }
};