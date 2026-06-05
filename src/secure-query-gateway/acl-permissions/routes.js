import express from "express";
import {
  createPermissionController,
  assignPermissionController,
  listPermissionsController,
  deletePermissionController,
  unassignPermissionController,
} from "./controller.js";
import {
  validate,
  createPermissionSchema,
  assignPermissionSchema,
  deletePermissionSchema,
  listPermissionsSchema
} from "./validator.js";
import { authByApiKey, permissionGuard } from "../middleware.js";
import { Operations } from "../enum/acl-common.enum.js";

const router = express.Router();

router.get(
  "/",
  authByApiKey,
  validate(listPermissionsSchema),
  permissionGuard("acl_permissions", [Operations.FETCH]),
  listPermissionsController
);

router.post(
  "/",
  authByApiKey,
  permissionGuard("acl_permissions", [Operations.FETCH, Operations.INSERT]),
  validate(createPermissionSchema),
  createPermissionController
);

router.put(
  "/assign",
  authByApiKey,
  permissionGuard("acl_permissions", [Operations.FETCH]),
  permissionGuard("acl_users", [Operations.FETCH, Operations.UPDATE]),
  validate(assignPermissionSchema),
  assignPermissionController
);

router.put(
  "/unassign",
  authByApiKey,
  permissionGuard("acl_permissions", [Operations.FETCH]),
  permissionGuard("acl_users", [Operations.FETCH, Operations.UPDATE]),
  validate(assignPermissionSchema),
  unassignPermissionController
);

router.delete(
  "/",
  authByApiKey,
  permissionGuard("acl_permissions", [Operations.FETCH, Operations.DELETE]),
  permissionGuard("acl_users", [Operations.FETCH]),
  validate(deletePermissionSchema),
  deletePermissionController
);

export default router;