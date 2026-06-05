import express from "express";
import { GetIntercomUserCustomAttributes, UpdateIntercomEvent, UpdateOnboardingAttribute } from "./intercom.controller.js"; // Update the path accordingly
import { validateNotification } from "./intercom.validator.js";
import auth from "../common/middleware/auth.middleware.js";
import isPartnerUser from "../workSpaces/middleware/is-partner-user.middleware.js";

const router = express.Router();

router.put("/update-intercom", [auth, isPartnerUser], validateNotification, UpdateIntercomEvent);
router.get("/get-attributes", [auth, isPartnerUser], GetIntercomUserCustomAttributes);
router.patch("/update-onboarding-attributes", [auth, isPartnerUser], UpdateOnboardingAttribute);

export default router;
