const DEFAULT_CONFIG = {
  maxOps: 15,
  maxGroupDepth: 3,
  allowedFields: null,
  sortableFields: null,
  searchFields: [],
};

export function parseOpsQuery(query = [], config = {}) {
  const { maxOps, maxGroupDepth, allowedFields, sortableFields, searchFields } = {
    ...DEFAULT_CONFIG,
    ...config,
  };

  if (!Array.isArray(query)) return { match: {}, sort: null };
  if (query.length > maxOps) {
    throw new Error(`Too many ops: ${query.length} exceeds max of ${maxOps}`);
  }

  const andConditions = [];
  let sort = null;

  for (const op of query) {
    if (!op || typeof op !== 'object' || Array.isArray(op)) continue;

    switch (op.type) {
      case 'filter':
        andConditions.push(buildFilterCondition(op, allowedFields));
        break;

      case 'group':
        andConditions.push(buildGroupCondition(op, allowedFields, maxGroupDepth, 1));
        break;

      case 'search':
        if (op.term) {
          andConditions.push(buildSearchCondition(op, searchFields, allowedFields));
        }
        break;

      case 'sort': {
        const sortField = validateField(op.field, allowedFields);
        if (sortableFields && !sortableFields.includes(sortField)) {
          throw new Error(`Sorting not allowed on non-indexed field: ${sortField}`);
        }
        sort = { [sortField]: op.order === 'asc' ? 1 : -1 };
        break;
      }

      default:
        break;
    }
  }

  const match = andConditions.length === 1
    ? andConditions[0]
    : andConditions.length > 1
      ? { $and: andConditions }
      : {};

  return { match, sort };
}

function validateField(field, allowedFields) {
  if (typeof field !== 'string' || !field) {
    throw new Error('Invalid field name');
  }
  if (field.includes('$') || field.includes('\0')) {
    throw new Error(`Disallowed characters in field name: ${field}`);
  }
  if (allowedFields && !allowedFields.includes(field)) {
    throw new Error(`Field not allowed: ${field}`);
  }
  return field;
}

function sanitizeValue(val) {
  if (val === null || val === undefined) return val;

  if (Array.isArray(val)) return val.map(sanitizeValue);

  if (typeof val === 'object') {
    const clean = {};
    for (const key of Object.keys(val)) {
      if (key.startsWith('$')) continue;
      clean[key] = sanitizeValue(val[key]);
    }
    return clean;
  }

  if (typeof val === 'string') return sanitizeString(val);

  return val;
}

function sanitizeString(str) {
  if (typeof str !== 'string') return '';
  return str.replace(/<\/?[^>]+(>|$)/g, '');
}

function escapeRegex(str) {
  return String(str).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

const OPERATOR_MAP = {
  eq:          (field, op) => ({ [field]: sanitizeValue(op.value) }),
  neq:         (field, op) => ({ [field]: { $ne: sanitizeValue(op.value) } }),
  in:          (field, op) => ({ [field]: { $in: sanitizeValue(op.values) } }),
  not_in:      (field, op) => ({ [field]: { $nin: sanitizeValue(op.values) } }),
  contains:    (field, op) => ({ [field]: { $regex: escapeRegex(sanitizeString(op.value)), $options: 'i' } }),
  starts_with: (field, op) => ({ [field]: { $regex: `^${escapeRegex(sanitizeString(op.value))}`, $options: 'i' } }),
  gt:          (field, op) => ({ [field]: { $gt: sanitizeValue(op.value) } }),
  gte:         (field, op) => ({ [field]: { $gte: sanitizeValue(op.value) } }),
  lt:          (field, op) => ({ [field]: { $lt: sanitizeValue(op.value) } }),
  lte:         (field, op) => ({ [field]: { $lte: sanitizeValue(op.value) } }),
  between:     (field, op) => ({ [field]: { $gte: sanitizeValue(op.value[0]), $lte: sanitizeValue(op.value[1]) } }),
  exists:      (field, op) => ({ [field]: { $exists: !!op.value } }),
};

function buildFilterCondition(op, allowedFields) {
  const field = validateField(op.field, allowedFields);
  const builder = OPERATOR_MAP[op.operator];
  if (!builder) {
    throw new Error(`Unsupported filter operator: ${op.operator}`);
  }
  return builder(field, op);
}

function buildGroupCondition(group, allowedFields, maxDepth, currentDepth) {
  if (currentDepth > maxDepth) {
    throw new Error(`Group nesting too deep: max depth is ${maxDepth}`);
  }

  const conditions = (group.conditions || []).map((condition) => {
    if (condition.type === 'group') {
      return buildGroupCondition(condition, allowedFields, maxDepth, currentDepth + 1);
    }
    return buildFilterCondition(condition, allowedFields);
  });

  if (conditions.length === 0) return {};
  if (conditions.length === 1) return conditions[0];

  return group.operator === 'or'
    ? { $or: conditions }
    : { $and: conditions };
}

function buildSearchCondition(op, searchFields, allowedFields) {
  const fields = (op.fields?.length ? op.fields : searchFields).map(
    (f) => validateField(f, allowedFields)
  );
  if (!fields.length) return {};

  const term = escapeRegex(sanitizeString(op.term));
  const regex = { $regex: term, $options: 'i' };
  const orClauses = fields.map((field) => ({ [field]: regex }));

  return orClauses.length === 1 ? orClauses[0] : { $or: orClauses };
}
