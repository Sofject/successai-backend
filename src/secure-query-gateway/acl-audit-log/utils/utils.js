import { ACTION_MAP, ActionTypes, EntityTypes } from "../enum/acl-logs.enum.js";

export function getActionEntityType(req) {
  const method = req.method;
  const url = req.originalUrl || "";

  // Determine entity type from URL first
  if (url.includes("/acl-execute-query")) {
    return { action: ActionTypes.QUERY_EXECUTED_FAILED, entityType: EntityTypes.QUERY };
  }

  // Audit logs are always a fetch/read operation on the ACL permission system
  if (url.includes("/acl-audit-logs")) {
    return { action: ActionTypes.PERMISSION_FETCHED, entityType: EntityTypes.PERMISSION };
  }

  let entityTypeKey;
  if (url.includes("/acl-users")) {
    entityTypeKey = EntityTypes.USER;
  } else if (url.includes("/acl-permissions")) {
    entityTypeKey = EntityTypes.PERMISSION;
  } else {
    return { action: ActionTypes.UNKNOWN, entityType: EntityTypes.UNKNOWN };
  }

  const config = ACTION_MAP[entityTypeKey];
  const path = req.route?.path || url;

  // Check path rules
  for (const rule of config.pathRules) {
    if (path.includes(rule.match)) {
      return { action: rule.action, entityType: entityTypeKey };
    }
  }

  // Fallback to method rule
  const action = config.methodRules[method] || ActionTypes.UNKNOWN;
  return { action, entityType: entityTypeKey };
}
