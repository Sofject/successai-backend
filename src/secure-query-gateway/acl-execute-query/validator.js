import Joi from "joi";
import { log } from "../acl-audit-log/service.js";
import { ActionTypes, EntityTypes } from "../acl-audit-log/enum/acl-logs.enum.js";
import { Operations } from "../enum/acl-common.enum.js";

const queryInputSchema = Joi.object({
  collection: Joi.string().required(),
  operation:  Joi.string().valid(Operations.FETCH, Operations.AGGREGATE, Operations.INSERT, Operations.UPDATE, Operations.DELETE).required(),
  // aggregate → pipeline array (required)
  // update / delete → filter object (required, non-empty)
  // fetch → filter object (optional)
  // insert → no filters
  filters: Joi.when('operation', {
    switch: [
      { is: Operations.AGGREGATE,
        then: Joi.array().min(1).required()
      },
      { is: Joi.valid(Operations.UPDATE, Operations.DELETE),
        then: Joi.object().min(1).required()
      },
      { is: Operations.FETCH,
        then: Joi.object().optional()
      },
    ],
    otherwise: Joi.any().strip(),
  }),
  data: Joi.when('operation', {
    is:        Joi.valid(Operations.INSERT, Operations.UPDATE),
    then:      Joi.object().min(1).required(),
    otherwise: Joi.object().optional(),
  }),
});

export async function validateQueryInput(req, res, next) {
  const { error } = queryInputSchema.validate(req.body);

  if (error) {
    const performedByUser = req.aclUser || null;
    const { collection, operation } = req.body;

    await log({
      action: ActionTypes.QUERY_EXECUTED_FAILED,
      entityType: EntityTypes.QUERY,
      performedBy: performedByUser,
      before: null,
      after: null,
      description: error.message,
      metadata: {
        ipAddress: req.clientIp,
        userAgent: req.userAgent,
        collection: collection,
        operations: operation,
        requestData: {
          collection: collection,
          operations: operation,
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
}
