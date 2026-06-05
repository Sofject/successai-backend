import * as workSpaceController from "./workSpace.controller.js";
import auth from '../common/middleware/auth.middleware.js';
import express from 'express';
import isUserWorkSpace from "./middleware/is-user-workSpace.middleware.js";
import isPartnerUser from "./middleware/is-partner-user.middleware.js";
import {
  validateCreateWorkSpace,
  validateUpdateWorkSpace,
  validateUpdateWorkSpaceStatus,
  validateSendInvitation,
  validateStatusInvitation,
  validateUpdateMemberRole,
  validateGetMembers,
  validateLeaveWorkspace,
} from './middleware/workspaceReq.validators.js';

const router = express.Router();
// extetion
router.get('/work-space/:userId', (req, res, next) => {    console.log(`Received request for userId: ${req.params.userId}`);
    next();
  }, workSpaceController.getWorkSpaces);
  router.get('/check-leadcredit/:WorkSpaceId',[], workSpaceController.checkLeads);
  router.get('/check-Userleadcredit/:userId',[], workSpaceController.UsercheckLeads);

  //entention end
router.post('/add-workSpace', [auth, isPartnerUser, validateCreateWorkSpace], workSpaceController.createWorkSpace);
router.get('/', auth, workSpaceController.getAllWorkSpaces);
router.get('/current/:id', auth, workSpaceController.getCurrentWorkSpace);
router.delete('/:id', [auth, isUserWorkSpace, isPartnerUser], workSpaceController.deleteWorkSpace);
router.put('/:id', [auth, isPartnerUser, validateUpdateWorkSpace], workSpaceController.updateWorkSpace);
router.post('/updateStatus', [auth, validateUpdateWorkSpaceStatus], workSpaceController.updateWorkSpaceStatus);
router.get('/get-members', validateGetMembers, workSpaceController.getMembers);
router.post('/:id/invitation', [auth, isPartnerUser, validateSendInvitation], workSpaceController.sendInvitation);
router.get('/:id', workSpaceController.getSingleWorkspace);
router.post('/:id/status-invitation', validateStatusInvitation, workSpaceController.statusInvitation);
router.get('/:id/get-invitation', workSpaceController.getInvitation);
router.delete('/member/:id', [auth, isPartnerUser], workSpaceController.deleteMember);
router.put('/update-member/:id', [auth, isPartnerUser, validateUpdateMemberRole], workSpaceController.updateMemberRole);
router.post('/leave-workspace', [auth, isPartnerUser, validateLeaveWorkspace], workSpaceController.leaveWorkspace);

export default router;