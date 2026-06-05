import express from "express";
import { executeQueryController } from "./controller.js";
import { authByApiKey, permissionGuard } from "../middleware.js";
import { validateQueryInput } from "./validator.js";

const router = express.Router();

router.post(
  "/",
  authByApiKey,
  validateQueryInput,
  permissionGuard(),
  executeQueryController
);

export default router;