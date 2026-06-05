import HttpErrors from "http-errors";
import AclUsers from "./model.js";
import { generateApiKeyWithHash } from "../../common/utils/utils.js";
import { log } from "../acl-audit-log/service.js";
import { ActionTypes, EntityTypes } from "../acl-audit-log/enum/acl-logs.enum.js";

export async function createAclUser(name, email, actor, userContext = {}) {
  const existing = await AclUsers.findOne({ email });
  if (existing) throw new HttpErrors.BadRequest("User already exists");

  const { apiKey, hashedApiKey } = generateApiKeyWithHash();

  const existingKey = await AclUsers.findOne({ apiKey });
  if (existingKey) {
    throw new HttpErrors.Conflict("API key collision occurred. Try again.");
  }

  let user = await AclUsers.create({
    name,
    email,
    apiKey: hashedApiKey,
    permissions: [],
    createdBy: actor._id
  });

  await log({
    action: ActionTypes.USER_CREATED,
    entityType: EntityTypes.USER,
    entityId: user._id,
    performedBy: userContext.performedByUser,
    before: null,
    after: user,
    description: `User created '${user.email}'`,
    metadata: {
      ipAddress: userContext.ipAddress,
      userAgent: userContext.userAgent
    },
    requestId: userContext.requestId
  });

  user.apiKey = apiKey;

  return user;
}

export async function listAclUsers(filters, limit, skip, auditContext={}) {
  const query = {};
  const { name, email, isActive, isDeleted } = filters;
  if (name) query.name = new RegExp(name, "i");
  if (email) query.email = new RegExp(email, "i");
  if (isActive !== undefined)
    query.isActive = isActive === "true";
  if (isDeleted !== undefined)
    query.isDeleted = isDeleted === "true";
  if (skip) query.createdAt = { $lt: new Date(skip) };

  const parsedLimit = Number(limit);

  let usersQuery = AclUsers.find(query)
    .select("-_id -__v -apiKey")
    .populate("permissions", "-_id collection operations")
    .populate("createdBy", "email")
    .populate("updatedBy", "email")
    .sort({ createdAt: -1 })
    .lean();

  if (parsedLimit > 0) {
    usersQuery = usersQuery.limit(parsedLimit);
  }

  const [rawData, totalCount] = await Promise.all([
    parsedLimit === 0 ? [] : usersQuery,
    AclUsers.countDocuments(query)
  ]);

  const data = rawData.map(item => ({
    ...item,
    createdBy: item.createdBy?.email || null,
    updatedBy: item.updatedBy?.email || null
  }));

  await log({
    action: ActionTypes.USER_FETCHED,
    entityType: EntityTypes.USER,
    performedBy: auditContext.performedByUser,
    before: null,
    after: null,
    description: "User retrieved successfully",
    metadata: {
      ipAddress: auditContext.ipAddress,
      userAgent: auditContext.userAgent,
      name: query.name,
      email: query.email,
      isActive: query.isActive,
      isDeleted: query.isDeleted,
      result: { totalCount, count: data.length, data },
      filters: { name, email, isActive, isDeleted, limit, skip }
    },
    requestId: auditContext.requestId
  });

  return { totalCount, count: data.length, data };
}

export async function resetKeyAclUser(email, actor, userContext={}) {
  const user = await AclUsers.findOne({ email }, 'apiKey');
  if (!user) throw new HttpErrors.NotFound("User not found");
  const { apiKey, hashedApiKey } = generateApiKeyWithHash();

  const updatedUser = await AclUsers.findOneAndUpdate(
    { email, isDeleted: false },
    { apiKey: hashedApiKey, updatedBy: actor._id },
    { new: true }
  );

  await log({
    action: ActionTypes.USER_RESET_API_KEY,
    entityType: EntityTypes.USER,
    entityId: user?._id,
    performedBy: userContext.performedByUser,
    before: user,
    after: updatedUser,
    description: `API key reset for '${email}'`,
    metadata: {
      ipAddress: userContext.ipAddress,
      userAgent: userContext.userAgent
    },
    requestId: userContext.requestId
  });

  user.apiKey = apiKey;

  return user;
}

export async function changeStatusAclUser(email, status, actor, userContext={}) {
  const user = await AclUsers.findOneAndUpdate(
    { email, isDeleted: false },
    { updatedBy: actor._id, updatedAt: Date.now(), isActive: status },
    { new: true }
  );
  if (!user) throw new HttpErrors.NotFound("User not found");

  await log({
    action: user?.isActive ? ActionTypes.USER_ACTIVATED : ActionTypes.USER_DEACTIVATED,
    entityType: EntityTypes.USER,
    entityId: user?._id,
    performedBy: userContext.performedByUser,
    before: { isActive: !status },
    after: { isActive: status },
    description: `User status changed for '${email}'`,
    metadata: {
      ipAddress: userContext.ipAddress,
      userAgent: userContext.userAgent
    },
    requestId: userContext.requestId
  });

  return { user: email };
}

export async function deleteAclUser(email, actor, userContext = {}) {
  const user = await AclUsers.findOne({ email, isDeleted: false });

  if (!user) throw new HttpErrors.NotFound("User not found");

  const deletedUser = await AclUsers.findOneAndUpdate(
    { email, isDeleted: false },
    {
      updatedBy: actor._id,
      updatedAt: Date.now(),
      isDeleted: true
    },
    { new: true }
  );

  await log({
    action: ActionTypes.USER_DELETED,
    entityType: EntityTypes.USER,
    entityId: user._id,
    performedBy: userContext.performedByUser,
    before: user,
    after: deletedUser,
    description: `User deleted '${email}'`,
    metadata: {
      ipAddress: userContext.ipAddress,
      userAgent: userContext.userAgent
    },
    requestId: userContext.requestId
  });

  return { deletedUser: email };
}