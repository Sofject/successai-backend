import mongoose from 'mongoose';

const TeamMemberInvitationStatus = {
  PENDING: 'pending',
  ACCEPTED: 'accepted',
  CANCELLED: 'cancelled',
};

const ManageSubUsersStatus = {
  ASSIGNED: 'Assigned',
  ALL: 'All',
  NONE: 'None',
}

const teamMemberSchema = new mongoose.Schema(
  {
    email: {
      type: String,
      required: true,
    },
    status: {
      type: String,
      enum: Object.values(TeamMemberInvitationStatus),
      default: TeamMemberInvitationStatus.PENDING,
    },
    token: {
      type: String,
      required: true
    },
    partnerId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true
    },
    permissions: {
      manageSubUsers: {
        type: String,
        enum: Object.values(ManageSubUsersStatus),
        default: ManageSubUsersStatus.NONE,
      },
      assignedSubUsers: [{
        type: mongoose.Schema.Types.ObjectId,
        ref: 'User',
        required: true
      }],
      manageBranding: {
        type: Boolean,
        default: false
      },
      managePlans: {
        type: Boolean,
        default: false
      },
      manageTeamMembers: {
        type: Boolean,
        default: false
      },
    },
    createdBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
    },
    updatedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
    }
  },
  {
    timestamps: true,
  }
);

teamMemberSchema.index({ email: 1 });                        // Used in sendInvitation, getMemberPermissions
teamMemberSchema.index({ partnerId: 1 });                    // Used in getMembers, listOfTeamMembersAvailableToAssign
teamMemberSchema.index({ token: 1 }, { unique: true });      // Used in getSingleInvitation, updateInvitationStatus
teamMemberSchema.index({ status: 1 });                       // Used in getMembers filter
teamMemberSchema.index({ partnerId: 1, status: 1 });         // Compound for getMembers
teamMemberSchema.index({ 'permissions.manageSubUsers': 1 }); // Index for permissions.manageSubUsers - used in listOfTeamMembersAvailableToAssign
teamMemberSchema.index({
  partnerId: 1,
  status: 1,
  'permissions.manageSubUsers': 1
}); // Compound index for listOfTeamMembersAvailableToAssign
teamMemberSchema.index({ createdBy: 1 }); // CreatedBy index - used in getMembers lookup

const TeamMember = mongoose.model(
  'TeamMember',
  teamMemberSchema,
  'team_members'
);

export { TeamMember, TeamMemberInvitationStatus, ManageSubUsersStatus };
