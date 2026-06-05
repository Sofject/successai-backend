import mongoose from "mongoose";
import { log } from "../acl-audit-log/service.js";
import { Operations } from "../enum/acl-common.enum.js";
import { ActionTypes, EntityTypes } from "../acl-audit-log/enum/acl-logs.enum.js";
import HttpErrors from "http-errors";

export const entityMap = {
  fetch: "Fetch",
  aggregate: "Aggregate",
  insert: "Insert",
  update: "Update",
  delete: "Delete"
};

export const executeQuery = async (collection, operation, filters, data, queryContext = {}) => {
  const db = mongoose.connection;
  const col = db.collection(collection);

  filters = convertToObjectId(filters);
  
  data = convertToObjectId(data);

  let result, oldColl;

  switch (operation) {
    case Operations.FETCH:
      result = await col.find(filters || {}).toArray();
      break;
    case Operations.AGGREGATE:
      result = await col.aggregate(filters).toArray();
      break;
    case Operations.INSERT:
      result = await col.insertOne(data);
      break;
    case Operations.UPDATE:
      oldColl = await col.findOne(filters);
      result = await col.findOneAndUpdate(filters, { $set: data }, { new: true });
      break;
    case Operations.DELETE:
      result = await col.findOneAndDelete(filters);
      break;
    default:
      throw new HttpErrors.BadRequest('Invalid operation');
  }

  await log({
    action: ActionTypes.QUERY_EXECUTED,
    entityType: EntityTypes.QUERY,
    performedBy: queryContext.performedByUser,
    before: oldColl || null,
    after: data || null,
    description: `Query executed on '${collection}'`,
    metadata: {
      ipAddress: queryContext.ipAddress,
      userAgent: queryContext.userAgent,
      collection,
      operations: entityMap[operation],
      result,
      filters
    },
    requestId: queryContext.requestId
  });

  return result;
};

function convertToObjectId(data) {
  function search(target) {
    if (Array.isArray(target)) {
      target.forEach(search);
    } else if (target && typeof target === "object") {
      for (const key in target) {
        const value = target[key];
        if (typeof value === "string" && value.startsWith("ObjectId(")) {
          const idStr = value.slice(value.indexOf("'") + 1, value.lastIndexOf("'"));
          target[key] = new mongoose.Types.ObjectId(idStr);
        } else if (typeof value === "object") {
          search(value);
        }
      }
    }
  }

  search(data);
  return data;
}

