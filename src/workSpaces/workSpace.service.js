import { updateOnboardingAttributes } from "../common/utils/intercom.js";
import WorkspacePlan from "../billing/models/workspace-plan.model.js";
import { sendInvitationEmail } from "../mailer/mailer.service.js";
import User from "../user/models/user.model.js";
import { findOne } from "../user/user.service.js";
import Member from "./models/members.model.js";
import WorkSpace from "./models/workSpace.model.js";
import HttpErrors from "http-errors";
import { v4 as uuidv4 } from "uuid";
import { normalizeTimezone } from "../common/utils/utils.js";
import Sentry, { setTag, logger } from "../common/utils/sentry.js";
import { WORKSPACE_ROLES } from "./constants.js";

export async function addWorkSpace(body, user) {
  let alreadyExit = false;
  let workSpace = {};
  const lowercaseName = body?.name.toLowerCase();

  const userWorkspaces = await WorkSpace.find({ createdBy: user._id });

  const checkDuplicateWorkspace = userWorkspaces.find(workspace => workspace.name.toLowerCase() === lowercaseName);
  if (checkDuplicateWorkspace) {
    alreadyExit = true;
    return { alreadyExit, workSpace };
  }
  workSpace = await WorkSpace.create({ name: body?.name, createdBy: user });

  const memberOfWorkspace = await WorkSpace.findOne({ "members.email": user?.email });

  const currentWorkspace = memberOfWorkspace ? memberOfWorkspace._id : workSpace._id;
  await User.findByIdAndUpdate({ _id: user?._id }, { currentWorkspace: currentWorkspace }, { new: true });

  return { alreadyExit, workSpace };
}

export async function getAll(user) {
  const createdByUser = await WorkSpace.find({ createdBy: user });

  const memberOfWorkspaces = await WorkSpace.find({ "members.email": user?.email });

  const workSpaces = [...createdByUser, ...memberOfWorkspaces];

  const uniqueWorkspaces = Array.from(new Set(workSpaces.map(ws => ws._id.toString()))).map(id =>
    workSpaces.find(ws => ws._id.toString() === id)
  );
  const currentWorkspace = await WorkSpace.findOne({ _id: user?.currentWorkspace });
  const currentPlan = await WorkspacePlan.findOne({ workspace: currentWorkspace?._id });
  return { uniqueWorkspaces, currentWorkspace, currentPlan };
}


export async function deleteWorkSpace(id, user) {
  const workSpace = await WorkSpace.findByIdAndDelete(id);
  if (!workSpace) throw new HttpErrors.NotFound("workSpace not found");
  await WorkspacePlan.findOneAndDelete({ workspace: workSpace?._id });
  const defaultWorkspace = await WorkSpace.findOne({ createdBy: user?._id });
  await User.findByIdAndUpdate({ _id: user?._id }, { currentWorkspace: defaultWorkspace?._id }, { new: true });

  return { workSpace, defaultWorkspace };
}

export async function getCurrentWorkSpace(id) {
  const workSpace = await WorkSpace.findById(id);
  if (!workSpace) throw new HttpErrors.NotFound("workSpace not found");
  return workSpace;
}

export function getWorkSpace(filter) {
  return WorkSpace.findOne(filter);
}

export async function updateWorkSpace(id, update, user) {
  let alreadyExit = false;
  let workSpace = {};

  const { name, timezone, timezoneOnly } = update;

  if (timezoneOnly) {
    const normalizedTimezone = normalizeTimezone(timezone);
    workSpace = await WorkSpace.findByIdAndUpdate(
      id,
      { timezone: normalizedTimezone, istimezone: true },
      { new: true }
    );
    return { alreadyExit, workSpace };
  }

  const [userWorkspaces, timeZoneWorkspace] = await Promise.all([
    WorkSpace.find({ createdBy: user._id }),
    WorkSpace.findById(id),
  ]);

  const lowercaseName = name?.toLowerCase();
  const checkDuplicateWorkspace = userWorkspaces.some(workspace => workspace.name.toLowerCase() === lowercaseName);

  if (checkDuplicateWorkspace) {
    alreadyExit = true;
    return { alreadyExit, workSpace };
  }
  if (name) {
    const normalizedUpdate = timezone ? { ...update, timezone: normalizeTimezone(timezone) } : update;
    workSpace = await WorkSpace.findByIdAndUpdate(
      id,
      { ...normalizedUpdate, istimezone: true },
      { new: true }
    );
  } else {
    const normalizedTimezone = normalizeTimezone(timezone);
    workSpace = await WorkSpace.findByIdAndUpdate(
      id,
      { timezone: normalizedTimezone, istimezone: true },
      { new: true }
    );
  }
  return { alreadyExit, workSpace };
}


export async function setActiveWorkspace(workspaceId, user) {
  try {
    const currentPlan = await WorkspacePlan.findOne({ workspace: workspaceId });
    await User.findOneAndUpdate({ _id: user?._id }, { currentWorkspace: workspaceId }, { new: true })
    const updatedWorkspace = await WorkSpace.findOne({ _id: workspaceId });

    if (!updatedWorkspace) {
      logger.warn('Workspace not found', { workspaceId: workspaceId });
      throw new HttpErrors.NotFound("WorkSpace not found");
    }

    return { updatedWorkspace, currentPlan };
  } catch (error) {
    console.log("error", error);
  }
}

export function findById(id) {
  return WorkSpace.findById(id);
}

export async function sendInvitation(id, email, role, user) {
  try {
    const normalizedEmail = String(email || '').trim().toLowerCase();
    if (!normalizedEmail) {
      return { success: false, message: 'Invalid email address' };
    }

    const existingMember = await Member.findOne({ workspaceId: id, email: new RegExp(`^${normalizedEmail.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, 'i') })
      .select("status token")
      .lean();

    const workspace = await WorkSpace.findById(id);
    if (!workspace) {
      logger.warn('Workspace not found', { workspaceId: id });
        throw new HttpErrors.NotFound('Workspace not found');
    }

    if (user._id.toString() === workspace.createdBy.toString() && user.email === normalizedEmail) {
      logger.warn('Cannot send invitation to the owner of the workspace.', { workspaceId: id, user: user._id, email: normalizedEmail });
      throw new HttpErrors.BadRequest('Cannot send invitation to the owner of the workspace.');
    }

    if (existingMember) {
      return { success: false, message: 'User already exists in your members list' };
    }

    // Create a new member
    const uId = uuidv4();
    await Member.create({
      workspaceId: id,
      email: normalizedEmail,
      role,
      token: uId
    });

    //Do not wait for the email to be sent, respond immediately and send the email in background
    sendInvitationEmail(normalizedEmail, id, uId);
    return { success: true,  message: 'Invitation sent' }
  } catch (err) {
    console.log(`error`, err)
    throw new Error(err.message || "Failed to send invitation.");
  }
}

export async function getSingleWorkSpace(id, email) {
  let isExistingUser = false;
  const workspace = await WorkSpace.findById(id);
  const normalizedEmail = String(email || '').trim().toLowerCase();
  const existingUser = await User.findOne({ email: normalizedEmail });
  if (existingUser) {
    isExistingUser = true;
  }
  const user = await User.findById(workspace?.createdBy);
  return { name: user?.name, workspaceName: workspace?.name, existingUser: isExistingUser };
}

export async function getSingleInvitation(id) {
  const invitation = await Member.findOne({ token: id });
  return invitation;
}

export async function statusInvitation(token, status) {
  try {
    let member = {};

    if (status === 'accepted') {
      member = await Member.findOneAndUpdate(
        { token: token },
        { status: status },
        { new: true }
      );

      if (member) {
        await WorkSpace.findOneAndUpdate(
          { _id: member?.workspaceId },
          { $addToSet: { members: { email: member?.email, role: member?.role } } }
        );

        await User.findOneAndUpdate(
          { email: member?.email },
          { currentWorkspace: member?.workspaceId }
        )
      }
    } else if (status === 'declined') {
      const memberToRemove = await Member.findOne({ token: token });

      if (memberToRemove && memberToRemove?.status == 'accepted') {
        await WorkSpace.findOneAndUpdate(
          { _id: memberToRemove?.workspaceId },
          { $pull: { members: { email: memberToRemove.email } } }
        );

        const user = await User.findOne({ email: memberToRemove?.email })
        const defaultWorkspace = await WorkSpace.findOne({ createdBy: user?._id });
        await User.findOneAndUpdate(
          { _id: user?._id },
          { currentWorkspace: defaultWorkspace?._id }
        )
      }
      await Member.deleteOne({ token: token });
    }
    return member;
  } catch (error) {
    console.error("Error processing invitation status:", error);
    throw new Error(error.message || "Failed to process invitation status.");
  }
}

export async function getMembers(status, id, { page, limit, search, sortBy = 'createdAt', order = 'desc' } = {}) {
  const query = { status, workspaceId: id };

  if (search) {
    const escaped = search.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    query.email = { $regex: escaped, $options: 'i' };
  }

  const sortOrder = order === 'asc' ? 1 : -1;
  // For accepted members, reserve 1 slot on page 1 for the owner row (UI-only)
  const hasOwnerSlot = status === 'accepted';

  let members, totalDocs, totalPages;
  if (page && limit) {
    const effectiveLimit = (hasOwnerSlot && page === 1) ? limit - 1 : limit;
    const skip = (hasOwnerSlot && page > 1) ? (page - 1) * limit - 1 : (page - 1) * limit;
    const [allMembers, total] = await Promise.all([
      Member.find(query)
        .sort({ [sortBy]: sortOrder })
        .skip(skip)
        .limit(effectiveLimit).lean(),
      Member.countDocuments(query),
    ]);
    members = allMembers;
    totalDocs = total;
    totalPages = Math.ceil(totalDocs / limit);
  } else {
    members = await Member.find(query).sort({ [sortBy]: sortOrder }).lean();
    totalDocs = members.length;
    totalPages = 1;
  }


  return {
    docs: members,
    pagination: {
      totalDocs,
      totalPages,
      page,
      limit,
      hasNextPage: page < totalPages,
      hasPrevPage: page > 1,
      nextPage: page < totalPages ? page + 1 : null,
      prevPage: page > 1 ? page - 1 : null,
    },
  };
}

export async function deleteMember(id) {
  const member = await Member.findByIdAndDelete(id);
  await WorkSpace.findOneAndUpdate(
    { _id: member?.workspaceId },
    { $pull: { members: { email: member?.email } } }
  );
  const user = await User.findOne({ email: member?.email })
  const defaultWorkspace = await WorkSpace.findOne({ createdBy: user?._id });
  await User.findOneAndUpdate(
    { _id: user?._id },
    { currentWorkspace: defaultWorkspace?._id }
  )
  return member;
}


export async function updateMemberRole(id, update) {
  try {

    const member = await Member.findByIdAndUpdate(id, update, { new: true });

    if (member && update?.role) {
      await WorkSpace.findOneAndUpdate(
        { _id: member?.workspaceId, "members.email": member?.email },
        { $set: { "members.$.role": update?.role } }
      );
    }
    return member;
  } catch (error) {
    console.error("Error updating member role:", error);
    throw new Error(error.message ||"Failed to update member role.");
  }
}

export async function leaveWorkspace(email, workspaceId) {
  try {
    const memberToRemove = await Member.findOne({ email: email, workspaceId: workspaceId });
    await WorkSpace.findOneAndUpdate(
      { _id: memberToRemove?.workspaceId },
      { $pull: { members: { email: memberToRemove?.email } } }
    );

    const user = await User.findOne({ email: memberToRemove?.email })
    const defaultWorkspace = await WorkSpace.findOne({ createdBy: user?._id });
    await User.findOneAndUpdate(
      { _id: user?._id },
      { currentWorkspace: defaultWorkspace?._id }
    )
    const member = await Member.deleteOne({ email: email, workspaceId: workspaceId });
    return member;
  } catch (error) {
    console.error("Error leaving workspace:", error);
    throw new Error(error.message ||"Failed to leave workspace.");
  }
}

export async function incrementSuperSearchCount(workspaceId) {
  try {
    const updatedWorkspace = await WorkSpace.findByIdAndUpdate(
      workspaceId,
      { $inc: { superSearchCount: 1 } },
      { new: true }
    );
    if (!updatedWorkspace) {
      logger.warn('Workspace not found', { workspaceId: workspaceId });
      throw new HttpErrors.NotFound("Workspace not found");
    }
    return updatedWorkspace.superSearchCount;
  } catch (error) {
    throw new Error(error.message || "Failed to increment super search count.");
  }
}

export async function incrementFindApiCount(workspaceId) {
  try {
    const updatedWorkspace = await WorkSpace.findByIdAndUpdate(
      workspaceId,
      { $inc: { findApiCount: 1 } },
      { new: true }
    );
    if (!updatedWorkspace) {
      logger.warn('Workspace not found', { workspaceId: workspaceId });
      throw new HttpErrors.NotFound("Workspace not found");
    }
    return updatedWorkspace.findApiCount;
  } catch (error) {
    throw new Error(error.message || "Failed to increment find API count.");
  }
}
