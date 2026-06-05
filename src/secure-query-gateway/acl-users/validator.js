import Joi from "joi";
import { log } from "../acl-audit-log/service.js";
import { getActionEntityType } from "../acl-audit-log/utils/utils.js";

export const createAclUserSchema = Joi.object({
  name: Joi.string().required(),
  email: Joi.string().email().required()
});

export const changeStatusAclUserSchema = Joi.object({
  status: Joi.boolean().required()
});

export const validateEmailParam = async (req, res, next) => {
  const { error } = Joi.string().email().required().validate(req.params.email);
  if (error) {
    const { action, entityType } = getActionEntityType(req);
    const performedByUser = req.aclUser || null;
    await log({
      action,
      entityType,
      performedBy: performedByUser,
      before: null,
      after: null,
      description: "Invalid email in URL param",
      metadata: {
        ipAddress: req.clientIp,
        userAgent: req.userAgent,
        requestData: { path: req.originalUrl },
        error: { message: error.message, name: error.name, statusCode: 400 }
      },
      requestId: req.id || null
    });
    return res.status(400).json({ success: false, error: "Invalid email in URL" });
  }
  next();
};


export const listUsersSchema = Joi.object({
  name:      Joi.string().optional(),
  email:     Joi.string().email().optional(),
  isActive:  Joi.string().valid("true", "false").optional(),
  isDeleted: Joi.string().valid("true", "false").optional(),
  limit:     Joi.number().integer().min(1).max(100).optional(),
  skip:      Joi.string().optional(),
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

      return res.status(400).json({
        success: false,
        field: error.details[0].path?.[0],
        error: error.details[0].message
      });
    }

    next();
  };
}