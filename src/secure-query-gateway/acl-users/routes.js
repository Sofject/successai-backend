import express from "express";
import { 
  createAclUserController,
  listAclUsersController,
  deleteAclUserController,
  changeStatusAclUserController,
  resetKeyAclUserController
} from "./controller.js";
import { changeStatusAclUserSchema, createAclUserSchema, validate, validateEmailParam, listUsersSchema } from "./validator.js";
import { authByApiKey, permissionGuard } from "../middleware.js";
import { Operations } from "../enum/acl-common.enum.js";

const router = express.Router();

router.get(
  "/",
  authByApiKey,
  validate(listUsersSchema),
  permissionGuard("acl_users", [Operations.FETCH]),
  listAclUsersController
);

router.post(
  "/",
  authByApiKey,
  permissionGuard("acl_users", [Operations.INSERT]),
  validate(createAclUserSchema),
  createAclUserController
);

router.put(
  "/reset-key/:email",
  authByApiKey,
  validateEmailParam,
  permissionGuard("acl_users", [Operations.UPDATE]),
  resetKeyAclUserController
);

router.put(
  "/status/:email",
  authByApiKey,
  validateEmailParam,
  permissionGuard("acl_users", [Operations.UPDATE]),
  validate(changeStatusAclUserSchema),
  changeStatusAclUserController
);

router.delete(
  "/:email",
  authByApiKey,
  validateEmailParam,
  permissionGuard("acl_users", [Operations.DELETE]),
  deleteAclUserController
);

export default router;