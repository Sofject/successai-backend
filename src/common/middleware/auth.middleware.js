import HttpErrors from 'http-errors';
import * as userService from '../../user/user.service.js';
import * as tokenService from '../../token/token.service.js';
import * as adminService from '../../admin/admin.service.js';
import Roles from '../../admin/enum/roles.enum.js';
import WorkSpace from '../../workSpaces/models/workSpace.model.js';
import {
  ManageSubUsersStatus,
  TeamMember,
} from '../../whitelabel/team-management/model.js';

export async function passwordResetAuth(req, res, next) {
  let token = extractTokenFromHeader(req);
  
  if (!token && req.body && req.body.id) {
    token = req.body.id;
  }
  
  if (!token) throw new HttpErrors.Unauthorized('Invalid password reset token');

  if (!token.includes('.')) {
    throw new HttpErrors.BadRequest('This password reset link has expired. Please request a new one.');
  }

  let userId;
  try {
    ({ userId } = tokenService.verifyPasswordResetToken(token));
  } catch (error) {
    throw new HttpErrors.Unauthorized('Invalid or expired password reset token');
  }

  const user = await userService.findById(userId);
  if (!user) throw new HttpErrors.Unauthorized('Invalid password reset token');

  if (user.passwordResetToken !== token) {
    throw new HttpErrors.BadRequest('This password reset link has already been used or is invalid. Please request a new one.');
  }

  if (!user.passwordResetExpires || user.passwordResetExpires < new Date()) {
    throw new HttpErrors.BadRequest('Password reset link has expired. Please request a new one.');
  }

  req.user = { id: userId };
  next();
}

export default async function auth(req, res, next) {
  const token = extractTokenFromHeader(req);
  if (!token) throw new HttpErrors.Unauthorized('Invalid auth token');

  let userId, iat;

  try {
    ({ userId, iat } = tokenService.verifyAuthToken(token));
  } catch (error) {
    throw new HttpErrors.Unauthorized('Invalid auth token');
  }

  const user = await userService.findById(userId).lean();
  const workspace = await WorkSpace.findOne({ _id: user?.currentWorkspace });
  if (!user) throw new HttpErrors.Unauthorized('Invalid auth token');

  if (iat < Math.floor(user.lastLogout.getTime() / 1000)) {
    throw new HttpErrors.Unauthorized('Invalid auth token');
  }

  req.user = {
    ...user,
    isPartner: user?.isPartner ?? false,
    partnerAccountId: user?.partnerAccountId ?? null,
    isWhiteLabelUser: !!(user?.isPartner || user?.partnerAccountId),
  }

  if (req.user.isTeamMember) {
    const teamMember = await TeamMember.findOne({ email: user.email }).lean();
    req.user.teamMemberDetails = teamMember;
  }

  req.workspace = workspace;

  next();
}

export async function whiteLabelPartnerAuth(req, res, next) {
  if (!!req.user.isDeleted) {
    throw new HttpErrors.BadRequest(
      "User is disabled please contact support team."
    );
  }

  if(!req.user.isPartner) {
    throw new HttpErrors.Unauthorized(
      "Access denied. You do not have permission to access this feature."
    );
  }

  next();
}

export async function whiteLabelPlanManagementAccess(req, res, next) {
  await checkAccess({
    req,
    permissionKey: "managePlans",
  });
  next();
}

export async function whiteLabelSubUserManagementAccess(req, res, next) {
  await checkAccess({
    req,
    permissionKey: "manageSubUsers",
    checkAssignedSubUsers: true,
  });
  next();
}

export async function whiteLabelBrandingManagementAccess(req, res, next) {
  await checkAccess({
    req,
    permissionKey: "manageBranding",
  });
  next();
}

export async function accessTheme(req, res, next) {
  if (!!req.user.isDeleted) {
    throw new HttpErrors.BadRequest(
      "User is disabled please contact support team."
    );
  } 

  if (!req.user.isWhiteLabelUser) {
    throw new HttpErrors.Unauthorized(
      "Access denied. You do not have permission to access this feature."
    );
  }
  next();
}

export async function whiteLabelTeamMemberManagementAccess(req, res, next) {
  await checkAccess({
    req,
    permissionKey: "manageTeamMembers",
  });
  next();
}

function extractTokenFromHeader(req) {
  const [type, token] = req.headers.authorization?.split(' ') ?? [];
  return type === 'Bearer' ? token : undefined;
}

export async function apiAccessAuth(req, res, next) {
  const token = extractTokenFromHeader(req);
  if (!token) throw new HttpErrors.Unauthorized('Invalid auth token');

  let userId;

  try {
    ({ userId } = tokenService.verifyAuthToken(token));
  } catch (error) {
    throw new HttpErrors.Unauthorized('Invalid auth token');
  }

  const user = await userService.findById(userId);
  if (!user) throw new HttpErrors.NotFound('User not found');

  req.user = user;

  next();
}

export async function adminAuth(req, res, next) {
  const token = extractTokenFromHeader(req);
  if (!token) throw new HttpErrors.Unauthorized('Invalid auth token');

  let userId, iat;

  try {
    ({ userId, iat } = tokenService.verifyAuthToken(token));
  } catch (error) {
    throw new HttpErrors.Unauthorized('Invalid auth token');
  }

  const adminUser = await adminService.findById(userId);

  if (!adminUser) throw new HttpErrors.NotFound('Invalid auth token');
  
  if (adminUser) {
    if (iat < Math.floor(adminUser.lastLogout.getTime() / 1000)) {
      throw new HttpErrors.Unauthorized('Invalid auth token');
    }
  }
  
  req.user = adminUser;
  next();
}

export function requireAdminRole(req, res, next) {
  if (req.user?.role !== Roles.Admin) {
    throw new HttpErrors.Forbidden('Admin role required');
  }

  next();
}

export async function adminAuthBull(req, res, next) {
  if (process.env.NODE_ENV === 'local' || process.env.NODE_ENV === 'development') {
    return next();
  }
  const referer = req?.headers?.referer
  if (!referer) {
    throw new HttpErrors.Unauthorized('Invalid authentication');
  }

  next();
}

export async function appSumoAuth(req, res, next) {
  const token = extractTokenFromHeader(req);
  if (!token) throw new HttpErrors.Unauthorized('Invalid auth token');

  let userId;

  try {
    ({ userId } = tokenService.verifyAuthToken(token));
  } catch (error) {
    throw new HttpErrors.Unauthorized('Invalid auth token');
  }

  const user = process.env.APP_SUMO_USER === userId ? userId : false ;
  if (!user) throw new HttpErrors.NotFound('Invalid auth token');

  req.user = user;

  next();
}

export async function expireDomainAuth(req, res, next) {
  const domainRemovalToken = req.query.domainRemovalToken;
  if (!domainRemovalToken) throw new HttpErrors.BadRequest('DomainRemovalToken query parameter is required');

  if(domainRemovalToken !== process.env.WHITE_LABEL_DOMAIN_REMOVAL_KEY) throw new HttpErrors.Unauthorized('Invalid Domain Removal token');

  next();
}

async function checkAccess({
  req,
  permissionKey,
  checkAssignedSubUsers = false,
}) {
  if (!!req.user.isDeleted) {
    throw new HttpErrors.BadRequest(
      "User is disabled please contact support team."
    );
  }

  if (req.user.isTeamMember) {
    const teamMember = await TeamMember.findOne({ email: req.user.email }).lean();
    if (!teamMember) {
      throw new HttpErrors.NotFound("User does not exists.");
    }

    const permission = teamMember.permissions[permissionKey];

    if (checkAssignedSubUsers) {
      if (
        permission === ManageSubUsersStatus.NONE ||
        (permission === ManageSubUsersStatus.ASSIGNED &&
          Object.keys(teamMember.permissions.assignedSubUsers || {}).length === 0)
      ) {
        throw new HttpErrors.Unauthorized(
          "Access denied. You do not have permission to access this feature."
        );
      }
    } else {
      if (!permission) {
        throw new HttpErrors.Unauthorized(
          "Access denied. You do not have permission to access this feature."
        );
      }
    }
  } else if (!req.user.isPartner && !req.user.partnerAccountId) {
    throw new HttpErrors.Unauthorized(
      "Access denied. You do not have permission to access this feature."
    );
  }
}
