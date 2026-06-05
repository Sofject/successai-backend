import HttpErrors from "http-errors";
import mongoose from 'mongoose';
import { inviteWhiteLabelTeamMember } from "../../mailer/mailer.service.js";
import { getPartnerDetailsByUserId } from "../partners/details/service.js"
import User from "../../user/models/user.model.js";
import WorkSpace from '../../workSpaces/models/workSpace.model.js';
import { ManageSubUsersStatus, TeamMember, TeamMemberInvitationStatus } from "./model.js";
import { v4 as uuidv4 } from "uuid";
import * as userService from "../../user/user.service.js";

export async function sendInvitation(email, permissions, user) {
    try {
        const uId = uuidv4();
        const normalizedEmail = String(email || '').trim().toLowerCase();
        if (!normalizedEmail) {
            return { success: false, message: 'Invalid email address.', status: 400 };
        }
        const partnerId = user?.isTeamMember ? user?.partnerAccountId : user?._id;
        const [existingMemberQuery, existingUserQuery] = await Promise.allSettled([
            TeamMember.findOne({ email: normalizedEmail, partnerId }).select('status token').lean(),
            User.findOne({ email: normalizedEmail }).select('isPartner isTeamMember partnerAccountId').lean()
        ]);

        const existingUser = existingUserQuery.status === 'fulfilled' ? existingUserQuery.value : null;
        if (existingUser) {
            if (existingUser.isPartner || existingUser.isTeamMember || existingUser.partnerAccountId !== null) {
                return {
                    success: false,
                    message: 'User already exists in system.',
                    status: 400,
                };
            }
        }

        const existingMember = existingMemberQuery.status === 'fulfilled' ? existingMemberQuery.value : null;
        if (existingMember) {
            if (existingMember.status === TeamMemberInvitationStatus.ACCEPTED) {
                return { success: false, message: 'This user is already a team member.', status: 400 };
            }
            if (existingMember.status === TeamMemberInvitationStatus.PENDING || existingMember.status === TeamMemberInvitationStatus.CANCELLED) {
                await inviteWhiteLabelTeamMember(normalizedEmail, existingMember.token, user);
                return { success: true, message: 'Invitation resent', status: 200 };
            }
        }

        await inviteWhiteLabelTeamMember(normalizedEmail, uId, user);

        const newMemberObject = {
            email: normalizedEmail,
            token: uId,
            partnerId,
            permissions: {
                manageSubUsers: ManageSubUsersStatus.NONE,
                assignedSubUsers: [],
                manageBranding: permissions.manageBranding,
                managePlans: permissions.managePlans,
                manageTeamMembers: permissions.manageTeamMembers,
            },
            createdBy: user._id
        };

        if (permissions?.assignedSubUsers?.length > 0 && permissions.manageSubUsers === ManageSubUsersStatus.ASSIGNED) {
            newMemberObject.permissions.manageSubUsers = ManageSubUsersStatus.ASSIGNED;
            newMemberObject.permissions.assignedSubUsers = permissions.assignedSubUsers;
        } else if (permissions?.assignedSubUsers?.length === 0 && permissions.manageSubUsers === ManageSubUsersStatus.ALL) {
            newMemberObject.permissions.manageSubUsers = ManageSubUsersStatus.ALL;
        }

        const member = await TeamMember.create(newMemberObject);

        return {
            success: true,
            message: 'Invitation sent',
            status: 200,
            data: { ...JSON.parse(JSON.stringify(member)), permissions }
        };
    } catch (err) {
        throw err;
    }
}

export async function getSingleInvitation(invitationToken) {
    try {
        const teamMember = await TeamMember.findOne(
            { token: invitationToken },
            { _id: 1, email: 1, partnerId: 1, status: 1 },
        ).lean();

        if (teamMember?.status === TeamMemberInvitationStatus.PENDING) {
            return { success: true, message: 'Team member details fetched successfully', status: 200, data: teamMember };
        }
        
        return { success: false, message: 'Link is expired', status: 410 };
    } catch (error) {
        throw error;
    }
}

export async function getTeamMemberDetails(teamMemberId) {
    try {
        const teamMember = await TeamMember.findOne({ _id: teamMemberId }).select('email status partnerId permissions').lean();

        if (!teamMember) {
            return {
                success: false,
                message: 'Team member does not exists.',
                status: 404,
            };
        }

        let responseData = {
            _id: teamMember._id,
            email: teamMember.email,
            status: teamMember.status,
            partnerId: teamMember.partnerId,
            permissions: teamMember.permissions,
        };

        const user = await User.findOne({ email: teamMember.email, isTeamMember: true }).select('name currentWorkspace assignedPlan').lean();

        if (user) {
            responseData = {
                ...responseData,
                userId: user._id,
                name: user.name,
                currentWorkspace: user.currentWorkspace,
                assignedPlan: user.assignedPlan,
            };
        }

        return {
            success: true,
            message: 'Team member details fetched successfully.',
            data: responseData,
            status: 200,
        };
    } catch (error) {
        throw error;
    }
}

export async function listOfTeamMembersAvailableToAssign(user) {
    try {
        const results = await TeamMember.aggregate([
            {
                $match: {
                    partnerId: user._id,
                    status: TeamMemberInvitationStatus.ACCEPTED,
                    'permissions.manageSubUsers': { $in: [ManageSubUsersStatus.ASSIGNED, ManageSubUsersStatus.NONE] },
                }
            },
            {
                $lookup: {
                    from: 'users',
                    let: { email: '$email' },
                    pipeline: [
                        {
                            $match: {
                                $expr: {
                                    $and: [
                                        { $eq: ['$email', '$$email'] },
                                        { $eq: ['$isTeamMember', true] }
                                    ]
                                }
                            }
                        },
                        {
                            $project: {
                                _id: 1,
                                name: 1,
                                email: 1,
                                currentWorkspace: 1,
                                assignedPlan: 1
                            }
                        }
                    ],
                    as: 'userInfo'
                }
            },
            { $unwind: '$userInfo' },
            {
                $project: {
                    _id: 1,
                    userId: '$userInfo._id',
                    name: '$userInfo.name',
                    email: '$userInfo.email',
                    currentWorkspace: '$userInfo.currentWorkspace',
                    assignedPlan: '$userInfo.assignedPlan',
                    partnerId: 1,
                    permissions: 1
                }
            }
        ]);

        return {
            success: true,
            message: 'Available to assign team members fetched successfully',
            data: { teamMembers: results },
            status: 200,
        };
    } catch (error) {
        throw error;
    }
}

export async function cancelTeamMemberInvitation(teamMemberId) {
    try {
        await TeamMember.updateOne(
            { _id: teamMemberId, status: TeamMemberInvitationStatus.PENDING },
            { $set: { status: TeamMemberInvitationStatus.CANCELLED } },
        );
        return { success: true, message: 'Team member invitation cancelled successfully', status: 200 };
    } catch (error) {
        throw error;
    }
}

export async function updateInvitationStatus(token, status, partnerAccountId) {
    try {
        if (status === TeamMemberInvitationStatus.ACCEPTED) {
            try {
                const teamMember = await TeamMember.findOne({ token: token }).select('email').lean();

                if (teamMember && teamMember.email) {
                    const user = await User.findOne({ email: teamMember.email }).select('_id').lean();
                    if (user) {
                        await userService.update(user._id, { isTeamMember: true, partnerAccountId: partnerAccountId })
                    }
                }
            } catch (e) {
                throw new HttpErrors.BadRequest("Invalid Token");
            }
            await TeamMember.findOneAndUpdate(
                { token: token, status: TeamMemberInvitationStatus.PENDING },
                { status: status },
                { new: true }
            );
        } else if (status === 'declined') {
            await TeamMember.deleteOne({ token: token });
        }
        return { success: true, message: "Member Updated Successfully" };
    } catch (error) {
        throw error;
    }
}

export async function getMembers(queryParamsData, user) {
    try {
        const _id = user.isPartner ? user._id :  user.partnerAccountId;

        const {
            page = 1,
            limit = 100,
            search,
            sortBy,
            order,
            status,
            userType,
            lastId,
            lastSortValue
        } = queryParamsData;

        const searchTerm = search ? search.replace(/[^a-zA-Z0-9]/g, "\\$&") : null;
        const teamMemberQuery = {
            partnerId: _id,
            status,
            email: { $ne: user.email } 
        };
        const userQuery = {};

        if (searchTerm) {
            teamMemberQuery.$or = [
                { email: new RegExp(searchTerm, "i") }
            ];
            userQuery.$or = [
                { "userInfo.email": new RegExp(searchTerm, "i") },
                { "userInfo.name.first": new RegExp(searchTerm, "i") },
                { "userInfo.name.last": new RegExp(searchTerm, "i") }
            ];
        }

        switch (userType) {
            case "Active":
                userQuery.isDeleted = false;
                break;
            case "Not Active":
                userQuery.isDeleted = true;
                break;
        }

        if (lastId && lastSortValue) {
            if (order === 'desc') {
                teamMemberQuery.$or = [
                    { [sortBy]: { $lt: new Date(lastSortValue) } },
                    { [sortBy]: new Date(lastSortValue), _id: { $gt: mongoose.Types.ObjectId(lastId) } }
                ];
            } else {
                teamMemberQuery.$or = [
                    { [sortBy]: { $gt: new Date(lastSortValue) } },
                    { [sortBy]: new Date(lastSortValue), _id: { $gt: mongoose.Types.ObjectId(lastId) } }
                ];
            }
        }

        const teamMembers = await TeamMember.aggregate([
            ...(Object.keys(teamMemberQuery).length > 0 ? [{ $match: teamMemberQuery }] : []),
            {
                $project: {
                    _id: 1,
                    email: 1,
                    status: 1,
                    token: 1,
                    partnerId: 1,
                    permissions: 1,
                    createdAt: 1,
                    updatedAt: 1,
                    createdBy: 1,
                    updatedBy: 1
                }
            },
            {
                $lookup: {
                    from: "users",
                    localField: "email",
                    foreignField: "email",
                    as: "userInfo",
                },
            },
            {
                $unwind: {
                    path: "$userInfo",
                    preserveNullAndEmptyArrays: true,
                },
            },
            ...(Object.keys(userQuery).length > 0 ? [{ $match: userQuery }] : []),
            {
                $lookup: {
                    from: "work_space",
                    let: { workspaceId: { $toObjectId: { $ifNull: ["$userInfo.currentWorkspace", "000000000000000000000000"] } } },
                    pipeline: [
                        {
                            $match: {
                                $expr: { $eq: ["$_id", "$$workspaceId"] }
                            }
                        },
                        { $limit: 1 },
                        {
                            $project: {
                                timezone: 1
                            }
                        }
                    ],
                    as: "workspaceInfo"
                }
            },
            {
                $unwind: {
                    path: "$workspaceInfo",
                    preserveNullAndEmptyArrays: true
                }
            },
            {
                $lookup: {
                    from: 'workspace_plans',
                    localField: 'user',
                    foreignField: 'userId',
                    as: 'plan'
                }
            },
            {
                $lookup: {
                    from: "users",
                    let: { createdById: "$createdBy" },
                    pipeline: [
                        {
                            $match: {
                                $expr: { $eq: ["$_id", "$$createdById"] }
                            }
                        },
                        { $limit: 1 },
                        {
                            $project: {
                                email: 1,
                                name: 1
                            }
                        }
                    ],
                    as: "createdByUser"
                }
            },
            {
                $unwind: {
                    path: "$createdByUser",
                    preserveNullAndEmptyArrays: true
                }
            },
            {
                $lookup: {
                    from: "users",
                    let: { updatedById: "$updatedBy" },
                    pipeline: [
                        {
                            $match: {
                                $expr: { $eq: ["$_id", "$$updatedById"] }
                            }
                        },
                        { $limit: 1 },
                        {
                            $project: {
                                email: 1,
                                name: 1
                            }
                        }
                    ],
                    as: "updatedByUser"
                }
            },
            {
                $unwind: {
                    path: "$updatedByUser",
                    preserveNullAndEmptyArrays: true
                }
            },
            {
                $project: {
                    _id: 1,
                    email: 1,
                    status: 1,
                    token: 1,
                    partnerId: 1,
                    permissions: 1,
                    createdAt: 1,
                    updatedAt: 1,
                    userId: { $ifNull: ['$userInfo._id', null] },
                    name: { $ifNull: ['$userInfo.name', null] },
                    emailVerified: { $ifNull: ['$userInfo.emailVerified', null] },
                    warmupTag: { $ifNull: ['$userInfo.warmupTag', null] },
                    lastLogout: { $ifNull: ['$userInfo.lastLogout', null] },
                    lastLogin: { $ifNull: ['$userInfo.lastLogin', null] },
                    assignedPlan: { $ifNull: ['$userInfo.assignedPlan', null] },
                    twofaEnabled: { $ifNull: ['$userInfo.twofaEnabled', null] },
                    firstLogin: { $ifNull: ['$userInfo.firstLogin', null] },
                    isTeamMember: { $ifNull: ['$userInfo.isTeamMember', null] },
                    isDeleted: { $ifNull: ['$userInfo.isDeleted', null] },
                    userCreatedAt: { $ifNull: ['$userInfo.createdAt', null] },
                    userUpdatedAt: { $ifNull: ['$userInfo.updatedAt', null] },
                    currentWorkspace: { $ifNull: ['$userInfo.currentWorkspace', null] },
                    timezone: { $ifNull: ['$workspaceInfo.timezone', null] },
                    createdBy: {
                        $cond: {
                            if: { $ifNull: ["$createdByUser", false] },
                            then: {
                                $cond: {
                                    if: {
                                        $or: [
                                            { $eq: [{ $ifNull: ["$createdByUser.name.first", ""] }, ""] },
                                            { $eq: [{ $ifNull: ["$createdByUser.name.last", ""] }, ""] }
                                        ]
                                    },
                                    then: {
                                        $cond: {
                                            if: { $ifNull: ["$createdByUser.email", false] },
                                            then: "$createdByUser.email",
                                            else: null
                                        }
                                    },
                                    else: {
                                        $concat: [
                                            "$createdByUser.name.first", " ", "$createdByUser.name.last"
                                        ]
                                    }
                                }
                            },
                            else: null
                        }
                    },
                    updatedBy: {
                        $cond: {
                            if: { $ifNull: ["$updatedByUser", false] },
                            then: {
                                $cond: {
                                    if: {
                                        $or: [
                                            { $eq: [{ $ifNull: ["$updatedByUser.name.first", ""] }, ""] },
                                            { $eq: [{ $ifNull: ["$updatedByUser.name.last", ""] }, ""] }
                                        ]
                                    },
                                    then: {
                                        $cond: {
                                            if: { $ifNull: ["$updatedByUser.email", false] },
                                            then: "$updatedByUser.email",
                                            else: null
                                        }
                                    },
                                    else: {
                                        $concat: [
                                            "$updatedByUser.name.first", " ", "$updatedByUser.name.last"
                                        ]
                                    }
                                }
                            },
                            else: null
                        }
                    }                    
                }
            },
            { $sort: { [sortBy]: order === "asc" ? 1 : -1 } },
            {
                $facet: {
                    docs: [{ $skip: (page - 1) * limit }, { $limit: limit }],
                    totalCount: [{ $count: "total" }],
                },
            },
        ]);

        let docs = teamMembers[0]?.docs || [];
        const totalDocs = teamMembers[0]?.totalCount?.[0]?.total || 0;
        const totalPages = Math.ceil(totalDocs / limit);

        // OPTIMIZED: Return cursor info for cursor-based pagination
        const lastDoc = docs[docs.length - 1];

        return {
            success: true,
            message: 'List of team members fetch successfully.',
            status: 200,
            data: {
                docs,
                pagination: {
                    page,
                    limit,
                    totalDocs,
                    totalPages,
                    hasNextPage: page < totalPages,
                    hasPrevPage: page > 1,
                    nextPage: page < totalPages ? page + 1 : null,
                    pagingCounter: (page - 1) * limit + 1,
                    prevPage: page > 1 ? page - 1 : null,
                    nextCursor: lastDoc ? {
                        id: lastDoc._id,
                        sortValue: lastDoc[sortBy]
                    } : null
                },
            }
        };
    } catch (error) {
        throw error;
    }
}

export async function assignTeamMemberToSubUser(subUserId, teamMemberId, user) {
    try {
        const teamMember = await TeamMember.findOne({
            _id: teamMemberId,
            partnerId: user._id,
            status: TeamMemberInvitationStatus.ACCEPTED
        }).select('permissions').lean();
        if (!teamMember) {
            return {
                success: false,
                message: 'Team member not found.',
                status: 404,
            };
        }

        const subUser = await User.findOne({ _id: subUserId, partnerAccountId: user._id }).select('_id').lean();
        if (!subUser) {
            return {
                success: false,
                message: 'Sub user not found.',
                status: 404,
            };
        }

        if (teamMember.permissions.manageSubUsers == ManageSubUsersStatus.ALL) {
            return {
                success: false,
                message: 'This team member is managing all sub users.',
                status: 404,
            };
        } else if (teamMember.permissions.manageSubUsers == ManageSubUsersStatus.NONE) {
            await TeamMember.updateOne(
                { _id: teamMember._id },
                {
                    $set: {
                        'permissions.manageSubUsers': ManageSubUsersStatus.ASSIGNED,
                        'permissions.assignedSubUsers': [subUser._id],
                    },
                }
            )
        } else if (teamMember.permissions.manageSubUsers == ManageSubUsersStatus.ASSIGNED) {
            await TeamMember.updateOne(
                { _id: teamMember._id },
                { $addToSet: { 'permissions.assignedSubUsers': subUser._id } }
            )
        }

        return {
            success: true,
            message: 'Team member successfully assigned to sub user.',
            status: 200,
        };
    } catch (error) {
        throw error;
    }
}

export async function deleteMember(teamMemberId,updatedBy,userId, isPartner=false) {
    try {

        if (userId === updatedBy.toString() && !isPartner) {
            return {
                success: false,
                message: 'You cannot delete your account.',
                status: 400
            };
        }

        const teamMember = await TeamMember.findOne({ _id: teamMemberId }).select('email').lean();
        if (!teamMember) {
            return {
                success: false,
                message: 'Team member does not exists.',
                status: 404,
            };
        }

        const user = await User.findOne({ email: teamMember.email }).select('_id name').lean();
        if (user) {
            await User.updateOne(
                { _id: user._id },
                { $set: { isTeamMember: false } },
            );
        }

        await TeamMember.findByIdAndDelete(teamMemberId);

        return {
            success: true,
            message: user ? `Team member ${user?.name?.first} ${user?.name?.last} Removed Successfully` : 'Team member Removed Successfully',
            status: 200,
        }
    } catch (error) {
        throw error;
    }
}

export async function updateMemberPermissions(teamMemberId, permissions, updatedBy, userId) {
    try {

        if (userId === updatedBy.toString()) {
            return {
                success: false,
                message: 'You cannot update your own permissions.',
                status: 400,
            }
        }

        const permissionsObject = {
            manageSubUsers: ManageSubUsersStatus.NONE,
            assignedSubUsers: [],
            manageBranding: permissions.manageBranding,
            managePlans: permissions.managePlans,
            manageTeamMembers: permissions.manageTeamMembers,
        };

        if (permissions?.assignedSubUsers?.length > 0 && permissions.manageSubUsers === ManageSubUsersStatus.ASSIGNED) {
            permissionsObject.manageSubUsers = ManageSubUsersStatus.ASSIGNED;
            permissionsObject.assignedSubUsers = permissions.assignedSubUsers;
        } else if (permissions?.assignedSubUsers?.length === 0 && permissions.manageSubUsers === ManageSubUsersStatus.ALL) {
            permissionsObject.manageSubUsers = ManageSubUsersStatus.ALL;
        }

        const member = await TeamMember.findByIdAndUpdate(
            teamMemberId,
            {
              permissions: permissionsObject,
              updatedBy: updatedBy
            },
            { new: true }
        );

        return  { message: "Member permissions updated", member: member,status:200,success:true }

    } catch (error) {
        throw error;
    }
}

export async function fetchWhiteLabelDetails(partnerUserId, requestedUserEmailAddress){
    const partnerDetails = await getPartnerDetailsByUserId(partnerUserId);
    const partnerUserDetails = await User.findOne({ _id: partnerUserId },{_id:0, name: 1,currentWorkspace:1}).lean();
    const isUserRegistered = await User.findOne({ email: requestedUserEmailAddress },{_id:0, email: 1}).lean();
    const workSpaceName = await WorkSpace.findOne({ _id1: partnerUserDetails?.currentWorkspace },{_id:0, name: 1}).lean();
    const response = {partnerDetails:partnerDetails,partnerUserDetails:partnerUserDetails,isUserRegistered: isUserRegistered ? true : false,workSpaceName:workSpaceName}
    return response;
}

export const getMemberPermissions = async(teamMemberEmail) => {
    try {
        const member = await TeamMember.findOne({ email: teamMemberEmail }).select('permissions').lean();
        return member;
    } catch (error) {
        throw error;
    }
}

export async function updateAssignedUsers(teamMemberId, userId, isAdding) {
    try {
        let updateOperation;
        
        if (isAdding) {
            // Add userId to the assignedSubUsers array if it doesn't already exist
            updateOperation = {
                $addToSet: { 'permissions.assignedSubUsers': userId }
            };
        } else {
            // Remove userId from the assignedSubUsers array
            updateOperation = {
                $pull: { 'permissions.assignedSubUsers': userId }
            };
        }
        
        const member = await TeamMember.findByIdAndUpdate(
            teamMemberId,
            updateOperation
        );
        
        return member;
    } catch (error) {
        throw error;
    }
}

export async function updateMemberEmail(teamMemberId, updateObj) {
    try {
        const teamMember = await TeamMember.findOne({ _id: teamMemberId }).select('email').lean();
        if (!teamMember) {
            return {
                success: false,
                message: 'Team member does not exists.',
                status: 404,
            };
        }

        const user = await User.findOne({ email: teamMember.email }).select('_id').lean();
        if (user) {
            await User.updateOne(
                { _id: user._id },
                { $set: { email: updateObj?.data?.email } },
            );
        }

        await TeamMember.updateOne(
            { _id: teamMember._id },
            { $set: { email: updateObj?.data?.email } }
        );

        return {
            success: true,
            message: `Team member email updated Successfully`,
            status: 200,
        }
    } catch (error) {
        throw error;
    }
}