import express from "express";
import * as smtpConnectionController from "./controller.js";
import auth from "../../common/middleware/auth.middleware.js";
import { validateSmtp } from "./validation.js";

const router = express.Router();

// Get SMTP connection details
router.get("/smtp_detail", auth, smtpConnectionController.getSmtpAccounts);

// Add new SMTP connection with validation
router.post("/add_smtp_detail", auth, validateSmtp, smtpConnectionController.addSmtpAccount);

export default router;
