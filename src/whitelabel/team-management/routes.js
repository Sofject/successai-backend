import express from "express";
import * as whiteLabelTeamManagementController from "./controller.js";
import auth, {
  whiteLabelTeamMemberManagementAccess,
} from "../../common/middleware/auth.middleware.js";
import {
  validateSendInvitation,
  validateInvitationStatus,
  validateUpdatePermissions,
  validateGetTeamMembers,
} from "./validation.js";

const router = express.Router();

router.get(
  "/team-member/invitation",
  whiteLabelTeamManagementController.getInvitation
);
router.get(
  "/partner/branding/:partnerUserId/:requestedUserEmailAddress",
  whiteLabelTeamManagementController.fetchWhiteLabelDetails
);
router.get(
  "/team-members",
  auth,
  whiteLabelTeamMemberManagementAccess,
  validateGetTeamMembers,
  whiteLabelTeamManagementController.getMembers
);
router.get(
  "/team-members/available-to-assign",
  auth,
  whiteLabelTeamMemberManagementAccess,
  whiteLabelTeamManagementController.listOfTeamMembersAvailableToAssign
);
router.get(
  "/team-member/:teamMemberId",
  auth,
  whiteLabelTeamMemberManagementAccess,
  whiteLabelTeamManagementController.getTeamMemberDetails
);
router.post(
  "/team-member/invitation",
  auth,
  whiteLabelTeamMemberManagementAccess,
  validateSendInvitation,
  whiteLabelTeamManagementController.sendInvitation
);
router.post(
  "/sub-user/:subUserId/assign-team-member/:teamMemberId",
  auth,
  whiteLabelTeamMemberManagementAccess,
  whiteLabelTeamManagementController.assignTeamMemberToSubUser
);

router.put(
  "/team-member/:teamMemberId/cancel-invitation",
  auth,
  whiteLabelTeamMemberManagementAccess,
  whiteLabelTeamManagementController.cancelTeamMemberInvitation
);
router.put(
  "/team-member/invitation-status",
  validateInvitationStatus,
  whiteLabelTeamManagementController.updateInvitationStatus
);
router.put(
  "/team-member/permissions/:teamMemberId/user/:userId",
  auth,
  whiteLabelTeamMemberManagementAccess,
  validateUpdatePermissions,
  whiteLabelTeamManagementController.updateMemberPermissions
);

router.delete(
  "/team-member/:teamMemberId/user/:userId",
  auth,
  whiteLabelTeamMemberManagementAccess,
  whiteLabelTeamManagementController.deleteMember
);

router.get(
  "/member/user-permissions",
  auth,
  whiteLabelTeamManagementController.getMemberPermissions
);

router.put(
  "/team-member/update-assigned-users",
  auth,
  whiteLabelTeamMemberManagementAccess,
  whiteLabelTeamManagementController.updateAssignedUsers
);

router.put(
  "/team-member/update-email/:id",
  auth,
  whiteLabelTeamMemberManagementAccess,
  whiteLabelTeamManagementController.updateMemberEmail
);

export default router;
