import { ActionTypes, EntityTypes } from "./enum/acl-logs.enum.js";
import AclAuditLogs from "./model.js";

function buildActor(user) {
  return user
    ? {
      userId: user._id,
      email: user.email,
      name: user.name
    }
    : undefined;
}

export async function log({
  action,
  entityType,
  entityId = null,
  performedBy,
  targetUser,
  before = null,
  after = null,
  description,
  metadata = {},
  requestId
}) {
  try {
    return await AclAuditLogs.create({
      action,
      entityType,
      entityId,
      performedBy: buildActor(performedBy),
      targetUser: buildActor(targetUser),
      changes: { before, after },
      metadata,
      description,
      requestId,
      timestamp: new Date()
    });
  } catch (err) {
    return null;
  }
}

export function logQueryExecuted({ collection, operation, performedBy, metadata = {}, filters = {}, requestId }) {
  return log({
    action: ActionTypes.QUERY_EXECUTED,
    entityType: EntityTypes.QUERY,
    performedBy,
    description: `Query executed on '${collection}'`,
    metadata: {
      ...metadata,
      collection,
      operation,
      filters
    },
    requestId
  });
}

export async function getAuditLogs(filters = {}) {
  const {
    action,
    entityType,
    entityId,
    performedByUserId,
    targetUserId,
    startDate,
    endDate,
    collection,
    limit = 50,
    skip = null,
    sort = { timestamp: -1 }
  } = filters;

  const parsedLimit = Number(limit);
  const query = {};

  if (action) query.action = action;
  if (entityType) query.entityType = entityType;
  if (entityId) query.entityId = entityId;
  if (performedByUserId) query["performedBy.userId"] = performedByUserId;
  if (targetUserId) query["targetUser.userId"] = targetUserId;
  if (collection) query["metadata.collection"] = collection;

  if (startDate || endDate) {
    query.timestamp = {};
    if (startDate) query.timestamp.$gte = new Date(startDate);
    if (endDate) query.timestamp.$lte = new Date(endDate);
  }

  if (skip) {
    if (!query.timestamp) query.timestamp = {};
    query.timestamp.$lt = new Date(skip);
  }

  const baseQuery = { ...query };
  if (baseQuery.timestamp) {
    baseQuery.timestamp = { ...baseQuery.timestamp };
    delete baseQuery.timestamp.$lt;
  }

  const [rawLogs, totalCount] = await Promise.all([
    AclAuditLogs.find(query).sort(sort).limit(parsedLimit + 1).lean(),
    AclAuditLogs.countDocuments(baseQuery)
  ]);
  const hasMore = rawLogs.length > parsedLimit;
  const logs = hasMore ? rawLogs.slice(0, parsedLimit) : rawLogs;
  return { data: logs, count: logs.length, totalCount, hasMore };
}