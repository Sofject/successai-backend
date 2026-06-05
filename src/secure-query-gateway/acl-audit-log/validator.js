import Joi from "joi";
import { ActionTypes, EntityTypes } from "./enum/acl-logs.enum.js";
import { log } from "./service.js";
import { getActionEntityType } from "./utils/utils.js";

export const getAuditLogsSchema = Joi.object({
  action:            Joi.string().valid(...Object.values(ActionTypes)).optional(),
  entityType:        Joi.string().valid(...Object.values(EntityTypes)).optional(),
  entityId:          Joi.string().optional(),
  startDate:         Joi.date().iso().optional(),
  endDate:           Joi.date().iso().min(Joi.ref('startDate')).optional(),
  limit:             Joi.number().integer().min(1).max(200).optional(),
  skip:              Joi.string().optional(),
  performedByUserId: Joi.string().optional(),
  targetUserId:      Joi.string().optional(),
  collection:        Joi.string().optional(),
});

export function validate(schema) {
  return async (req, res, next) => {
    const input = req.method === "GET" ? req.query : req.body;
    const { error } = schema.validate(input);

    if (error) {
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
          collection: input.collection,
          requestData: {
            collection: input.collection,
            action: input.action,
            path: req.originalUrl
          },
          error: {
            message: error.message,
            name: error.name,
            statusCode: 400
          }
        },
        requestId: req.id || null
      });

      return res.status(400).json({ success: false, error: error.details[0].message });
    }

    next();
  };
}