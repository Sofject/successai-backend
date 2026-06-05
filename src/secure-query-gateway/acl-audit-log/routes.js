import express from "express";
import { getPermissionLogs } from "./controller.js";
import { authByApiKey } from "../middleware.js";
import { validate, getAuditLogsSchema } from "./validator.js";

const router = express.Router();

router.get(
  "/",
  authByApiKey,
  validate(getAuditLogsSchema),
  getPermissionLogs
);

export default router;