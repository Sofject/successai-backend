import express from "express";
const router = express.Router();
import * as multichannelController from "./multichannel.controller.js";
import auth from "../common/middleware/auth.middleware.js"

router.get("/checkLinkedInAccountAlreadyExists/:email", auth, multichannelController.checkLinkedInAccountAlreadyExists);
router.post("/getLinkedAccounts", auth, multichannelController.getLinkedAccounts);
router.delete("/deleteLinkedAccount/:id", multichannelController.deleteLinkedAccount);
router.post("/storeWorkSpaceId", multichannelController.storeWorkSpaceId);
router.post("/updateLinkedinLimits", auth, multichannelController.updateLinkedinLimits);
router.get("/getLinkedinLimits", auth, multichannelController.getLinkedinLimits);
router.post('/webhook/account-status', multichannelController.accountStatusWebhook);
router.post('/webhook/message-status', multichannelController.messageStatusWebhook);
router.post('/linkedinAccountConnectionWebhook', multichannelController.linkedinAccountConnectionWebhook);
router.post('/getUnipileHostedAuthUrl', auth, multichannelController.returnUnipileHostedAuthUrl);

export default router;
