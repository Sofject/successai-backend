import express from "express";
import campaignApiRoutes from "../../restApis/campaignsApis/campaignApi.routes.js"
import accountApiRoutes from "../../restApis/accountsApis/accountApi.routes.js"
import testApiRoutes from "../../restApis/Intorduction/testApi.routes.js"
import analyticsApiRoutes from "../../restApis/analyticsApis/analyticsApi.routes.js"
import leadsApiRoutes from "../../restApis/leadsApi/leadsApi.routes.js"
import leadApiRoutes from "../../restApis/leadApi/leadApi.routes.js"
import rateLimitRoutes from "../../restApis/Intorduction/rateLimit.routes.js"
import dataLicenseRoutes from "../../restApis/dataLicenseApis/dataLicense.routes.js"
import whitelabelRoutes from "../../restApis/whitelabel/whitelabel.routes.js"
import listApiRoutes from "../../restApis/listsApis/listApi.routes.js"


const router = express.Router();

router.use("/campaign", campaignApiRoutes);
router.use("/account",accountApiRoutes);
router.use("/authenticate",testApiRoutes);
router.use("/analytics", analyticsApiRoutes);
router.use("/contact",leadsApiRoutes)
router.use("/mixed_people",leadApiRoutes);
router.use("/company", leadApiRoutes);
router.use("/people_verification", leadApiRoutes);
router.use("/people_enrichment", leadApiRoutes);
router.use("/ratelimit", rateLimitRoutes);
router.use("/data_license", dataLicenseRoutes);
router.use("/whitelabel", whitelabelRoutes);
router.use("/list", listApiRoutes);

export default router;
