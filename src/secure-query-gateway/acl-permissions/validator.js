import Joi from "joi";
import AclUsers from "../acl-users/model.js";
import { log } from "../acl-audit-log/service.js";
import { getActionEntityType } from "../acl-audit-log/utils/utils.js";
import { Operations } from "../enum/acl-common.enum.js";

export const createPermissionSchema = Joi.object({
  collection: Joi.string().trim().required(),
  operations: Joi.array()
    .items(Joi.string().valid(Operations.FETCH, Operations.AGGREGATE, Operations.INSERT, Operations.UPDATE, Operations.DELETE))
    .min(1)
    .required(),
  description: Joi.string().allow("").optional(),
});

export const assignPermissionSchema = Joi.object({
  email: Joi.string().email().required(),
  collection: Joi.string().required(),
  operations: Joi.array()
    .items(Joi.string().valid(Operations.FETCH, Operations.AGGREGATE, Operations.INSERT, Operations.UPDATE, Operations.DELETE))
    .min(1)
    .required()
});

export const deletePermissionSchema = Joi.object({
  collection: Joi.string().required(),
  operations: Joi.array()
    .items(Joi.string().valid(Operations.FETCH, Operations.AGGREGATE, Operations.INSERT, Operations.UPDATE, Operations.DELETE))
    .min(1)
    .required()
});

export const listPermissionsSchema = Joi.object({
  collection: Joi.string().optional(),
  operations: Joi.string().optional(),
  limit: Joi.number().integer().min(1).max(100).optional(),
  skip: Joi.string().optional(), // cursor-based: use _id or createdAt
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
          operations: input.operations,
          requestData: {
            collection: input.collection,
            operations: input.operations,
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