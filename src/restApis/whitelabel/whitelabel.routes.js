import express from 'express';
import * as whiteLabelController from './whitelabel.controller.js';
import {validateRegister} from '../../auth/auth.validator.js';
import authenticateApiKey from '../../common/middleware/authenticateApiKey.js';
import { validateAssignPlan } from '../../whitelabel/partners/sub-users/validator.js'
import { whiteLabelSubUserManagementAccess } from '../../common/middleware/auth.middleware.js'
import { validateCreateCustomPlan } from '../../whitelabel/custom-plans/validator.js'

const router = express.Router();

/**
 * @swagger
 * tags:
 *   - name: WhiteLabel
 *     description: White label support allows you to offer our services under your own brand, with full control over logos, domain, and client experience.
 *
 * /v1/whitelabel/register:
 *   post:
 *     tags:
 *       - WhiteLabel
 *     summary: Register a new user
 *     description: Register a new user under a white-labeled partner account
 *     security:
 *       - ApiKeyAuth: []
 *     parameters:
 *       - name: x-api-key
 *         in: header
 *         required: true
 *         description: Your API key
 *         schema:
 *           type: string
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required:
 *               - partnerAccountId
 *               - name
 *               - email
 *               - password
 *             properties:
 *               partnerAccountId:
 *                 type: string
 *                 description: Partner account ID
 *                 example: "6854f2642787818e48489903"
 *               name:
 *                 type: object
 *                 properties:
 *                   first:
 *                     type: string
 *                     example: "user"
 *                   last:
 *                     type: string
 *                     example: "one"
 *               email:
 *                 type: string
 *                 format: email
 *                 example: "expose.user.one@yopmail.com"
 *               password:
 *                 type: string
 *                 format: password
 *                 example: "User@123"
 *     responses:
 *       200:
 *         description: Successfully registered
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 status:
 *                   type: string
 *                   example: "success"
 *                 success:
 *                   type: boolean
 *                   example: true
 *                 message:
 *                   type: string
 *                   example: "Successfully Registered"
 *                 data:
 *                   type: object
 *                   properties:
 *                     authToken:
 *                       type: string
 *                       description: JWT token for authenticated user
 *                       example: "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9..."
 *                     stripeCustomerId:
 *                       type: string
 *                       description: Stripe customer ID
 *                       example: "cus_SXOtXNlchRnPJo"
 *       400:
 *         description: Bad request – invalid parameters or partner account
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 status:
 *                   type: string
 *                   example: "error"
 *                 success:
 *                   type: boolean
 *                   example: false
 *                 message:
 *                   type: string
 *                   example: "Invalid Api Key."
 *       401:
 *         description: Unauthorized – Authentication failed
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 status:
 *                   type: string
 *                   example: "error"
 *                 success:
 *                   type: boolean
 *                   example: false
 *                 message:
 *                   type: string
 *                   example: "ERR_AUTH_FAILED"
 *       500:
 *         description: Internal server error
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 status:
 *                   type: string
 *                   example: "error"
 *                 success:
 *                   type: boolean
 *                   example: false
 *                 message:
 *                   type: string
 *                   example: "Internal server error"
 */

router.post(
  '/register', 
  authenticateApiKey,
  validateRegister, 
  whiteLabelController.register);

/**
 * @swagger
 * /v1/whitelabel/add-plan:
 *   post:
 *     tags:
 *       - WhiteLabel
 *     summary: Create a custom plan
 *     description: Add a new custom plan for a white-labeled partner
 *     security:
 *       - ApiKeyAuth: []
 *     parameters:
 *       - name: x-api-key
 *         in: header
 *         required: true
 *         description: Your API key
 *         schema:
 *           type: string
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required:
 *               - planName
 *             properties:
 *               planName:
 *                 type: string
 *                 example: "bronzePlan"
 *               buyerIntendData:
 *                 type: boolean
 *               advancedFilters:
 *                 type: boolean
 *               abTesting:
 *                 type: boolean
 *               aiFilters:
 *                 type: boolean
 *               mailboxConnection:
 *                 type: boolean
 *               customDomainTracking:
 *                 type: boolean
 *               globalBlocklist:
 *                 type: boolean
 *               emailWarmup:
 *                 type: boolean
 *               multiChannelLinkedinOutreach:
 *                 type: boolean
 *               unibox:
 *                 type: boolean
 *               aiAutoReplies:
 *                 type: boolean
 *               zapierIntegration:
 *                 type: boolean
 *               hubspotIntegration:
 *                 type: boolean
 *               salesforceIntegration:
 *                 type: boolean
 *               pipedriveIntegration:
 *                 type: boolean
 *               webhookIntegration:
 *                 type: boolean
 *               advancedApis:
 *                 type: boolean
 *               activeLeads:
 *                 type: integer
 *                 example: 100
 *               monthlyEmails:
 *                 type: integer
 *                 example: 100
 *               aiWriterCredits:
 *                 type: integer
 *                 example: 100
 *               leadsCredits:
 *                 type: integer
 *                 example: 100
 *               linkedinCredits:
 *                 type: integer
 *                 example: 100
 *               dailyLeadLimit:
 *                 type: integer
 *                 example: 100
 *               emailAccountsLimit:
 *                 type: integer
 *                 example: 100
 *               bounceCredit:
 *                 type: integer
 *                 example: 100
 *               dataEnrichmentCredits:
 *                 type: integer
 *                 example: 100
 *               dealPipeline:
 *                 type: integer
 *                 example: 100
 *               buyerIntendDataTopiscs:
 *                 type: integer
 *                 example: 1
 *     responses:
 *       200:
 *         description: Custom plan created successfully
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 status:
 *                   type: string
 *                   example: "success"
 *                 success:
 *                   type: boolean
 *                   example: true
 *                 message:
 *                   type: string
 *                   example: "Custom Plan Created Successfully."
 *                 data:
 *                   type: object
 *                   properties:
 *                     _id:
 *                       type: string
 *                       example: "685649675329319ccd278e99"
 *                     createdBy:
 *                       type: string
 *                       example: "68393952174c182e3c2f3505"
 *                     planName:
 *                       type: string
 *                       example: "bronzePlan"
 *                     activeLeads:
 *                       type: integer
 *                       example: 100
 *                     monthlyEmails:
 *                       type: integer
 *                       example: 100
 *                     aiWriterCredits:
 *                       type: integer
 *                       example: 100
 *                     leadsCredits:
 *                       type: integer
 *                       example: 100
 *                     linkedinCredits:
 *                       type: integer
 *                       example: 100
 *                     dailyLeadLimit:
 *                       type: integer
 *                       example: 100
 *                     emailAccountsLimit:
 *                       type: integer
 *                       example: 100
 *                     bounceCredit:
 *                       type: integer
 *                       example: 100
 *                     dealPipeline:
 *                       type: integer
 *                       example: 100
 *                     dataEnrichmentCredits:
 *                       type: integer
 *                       example: 100
 *                     buyerIntendDataTopiscs:
 *                       type: integer
 *                       example: 1
 *                     buyerIntendData:
 *                       type: boolean
 *                       example: false
 *                     advancedFilters:
 *                       type: boolean
 *                     abTesting:
 *                       type: boolean
 *                     aiFilters:
 *                       type: boolean
 *                     mailboxConnection:
 *                       type: boolean
 *                     customDomainTracking:
 *                       type: boolean
 *                     globalBlocklist:
 *                       type: boolean
 *                     emailWarmup:
 *                       type: boolean
 *                     multiChannelLinkedinOutreach:
 *                       type: boolean
 *                     unibox:
 *                       type: boolean
 *                     aiAutoReplies:
 *                       type: boolean
 *                     zapierIntegration:
 *                       type: boolean
 *                     hubspotIntegration:
 *                       type: boolean
 *                     salesforceIntegration:
 *                       type: boolean
 *                     pipedriveIntegration:
 *                       type: boolean
 *                     webhookIntegration:
 *                       type: boolean
 *                     advancedApis:
 *                       type: boolean
 *                     createdAt:
 *                       type: string
 *                       format: date-time
 *                       example: "2025-06-21T05:55:51.199Z"
 *                     updatedAt:
 *                       type: string
 *                       format: date-time
 *                       example: "2025-06-21T05:55:51.199Z"
 *                     __v:
 *                       type: integer
 *                       example: 0
 *       400:
 *         description: Bad request – invalid parameters
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 status:
 *                   type: string
 *                   example: "error"
 *                 success:
 *                   type: boolean
 *                   example: false
 *                 message:
 *                   type: string
 *                   example: "Invalid request parameters"
 *       401:
 *         description: Unauthorized – Authentication failed
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 status:
 *                   type: string
 *                   example: "error"
 *                 success:
 *                   type: boolean
 *                   example: false
 *                 message:
 *                   type: string
 *                   example: "ERR_AUTH_FAILED"
 *       500:
 *         description: Internal server error
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 status:
 *                   type: string
 *                   example: "error"
 *                 success:
 *                   type: boolean
 *                   example: false
 *                 message:
 *                   type: string
 *                   example: "Internal server error"
 */

router.post(
  '/add-plan', 
  authenticateApiKey, 
  validateCreateCustomPlan, 
  whiteLabelController.createCustomPlan);

/**
 * @swagger
 * /v1/whitelabel/user/{subUserId}/assign-plan/{planId}:
 *   post:
 *     tags:
 *       - WhiteLabel
 *     summary: Assign a plan to a user
 *     description: Assign a custom plan to a white-labeled sub-user.
 *     security:
 *       - ApiKeyAuth: []
 *     parameters:
 *       - name: x-api-key
 *         in: header
 *         required: true
 *         description: Your API key
 *         schema:
 *           type: string
 *       - in: path
 *         name: subUserId
 *         required: true
 *         schema:
 *           type: string
 *         description: ID of the sub-user
 *         example: "68393952174c182e3c2f3505"
 *       - in: path
 *         name: planId
 *         required: true
 *         schema:
 *           type: string
 *         description: ID of the custom plan
 *         example: "685649675329319ccd278e99"
 *     responses:
 *       200:
 *         description: Plan assigned successfully
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 status:
 *                   type: string
 *                   example: "success"
 *                 success:
 *                   type: boolean
 *                   example: true
 *                 message:
 *                   type: string
 *                   example: "Plan assigned successfully"
 *                 data:
 *                   type: object
 *                   description: Empty object
 *                   example: {}
 *       400:
 *         description: Bad request – invalid parameters or API key
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 status:
 *                   type: string
 *                   example: "error"
 *                 success:
 *                   type: boolean
 *                   example: false
 *                 message:
 *                   type: string
 *                   example: "Invalid Api Key."
 *       401:
 *         description: Unauthorized – Authentication failed
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 status:
 *                   type: string
 *                   example: "error"
 *                 success:
 *                   type: boolean
 *                   example: false
 *                 message:
 *                   type: string
 *                   example: "ERR_AUTH_FAILED"
 *       404:
 *         description: User or plan not found
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 status:
 *                   type: string
 *                   example: "error"
 *                 success:
 *                   type: boolean
 *                   example: false
 *                 message:
 *                   type: string
 *                   example: "User or plan not found"
 *       500:
 *         description: Internal server error
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 status:
 *                   type: string
 *                   example: "error"
 *                 success:
 *                   type: boolean
 *                   example: false
 *                 message:
 *                   type: string
 *                   example: "Internal server error"
 */

router.post(
  '/user/:subUserId/assign-plan/:planId', 
  authenticateApiKey,
  whiteLabelSubUserManagementAccess,
  validateAssignPlan, 
  whiteLabelController.assignPlan);

/**
 * @swagger
 * /v1/whitelabel/get-plan:
 *   get:
 *     tags:
 *       - WhiteLabel
 *     summary: Get custom plan
 *     description: Retrieve the custom plan associated with the authenticated white-label partner
 *     security:
 *       - ApiKeyAuth: []
 *     parameters:
 *       - name: x-api-key
 *         in: header
 *         required: true
 *         description: Your API key
 *         schema:
 *           type: string
 *     responses:
 *       200:
 *         description: Custom plan fetched successfully
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 status:
 *                   type: string
 *                   example: "success"
 *                 success:
 *                   type: boolean
 *                   example: true
 *                 message:
 *                   type: string
 *                   example: "Custom Plan Fetch Successfully."
 *                 data:
 *                   type: object
 *                   properties:
 *                     _id:
 *                       type: string
 *                       example: "6854f49864f669668f82aecd"
 *                     createdBy:
 *                       type: string
 *                       example: "6854f2642787818e48489903"
 *                     planName:
 *                       type: string
 *                       example: "bronzePlan"
 *                     activeLeads:
 *                       type: integer
 *                       example: 100
 *                     monthlyEmails:
 *                       type: integer
 *                       example: 100
 *                     aiWriterCredits:
 *                       type: integer
 *                       example: 100
 *                     leadsCredits:
 *                       type: integer
 *                       example: 100
 *                     linkedinCredits:
 *                       type: integer
 *                       example: 100
 *                     dailyLeadLimit:
 *                       type: integer
 *                       example: 100
 *                     emailAccountsLimit:
 *                       type: integer
 *                       example: 100
 *                     bounceCredit:
 *                       type: integer
 *                       example: 100
 *                     dealPipeline:
 *                       type: integer
 *                       example: 100
 *                     dataEnrichmentCredits:
 *                       type: integer
 *                       example: 100
 *                     buyerIntendDataTopiscs:
 *                       type: integer
 *                       example: 100
 *                     buyerIntendData:
 *                       type: boolean
 *                       example: false
 *                     advancedFilters:
 *                       type: boolean
 *                     abTesting:
 *                       type: boolean
 *                     aiFilters:
 *                       type: boolean
 *                     mailboxConnection:
 *                       type: boolean
 *                     customDomainTracking:
 *                       type: boolean
 *                     globalBlocklist:
 *                       type: boolean
 *                     emailWarmup:
 *                       type: boolean
 *                     multiChannelLinkedinOutreach:
 *                       type: boolean
 *                     unibox:
 *                       type: boolean
 *                     aiAutoReplies:
 *                       type: boolean
 *                     zapierIntegration:
 *                       type: boolean
 *                     hubspotIntegration:
 *                       type: boolean
 *                     salesforceIntegration:
 *                       type: boolean
 *                     pipedriveIntegration:
 *                       type: boolean
 *                     webhookIntegration:
 *                       type: boolean
 *                     advancedApis:
 *                       type: boolean
 *                     createdAt:
 *                       type: string
 *                       format: date-time
 *                       example: "2025-06-20T05:41:44.295Z"
 *                     updatedAt:
 *                       type: string
 *                       format: date-time
 *                       example: "2025-06-20T05:41:44.295Z"
 *                     __v:
 *                       type: integer
 *                       example: 0
 *       400:
 *         description: Bad request – invalid API key or request
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 status:
 *                   type: string
 *                   example: "error"
 *                 success:
 *                   type: boolean
 *                   example: false
 *                 message:
 *                   type: string
 *                   example: "Invalid Api Key."
 *       401:
 *         description: Unauthorized – Authentication failed
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 status:
 *                   type: string
 *                   example: "error"
 *                 success:
 *                   type: boolean
 *                   example: false
 *                 message:
 *                   type: string
 *                   example: "ERR_AUTH_FAILED"
 *       404:
 *         description: No custom plan found
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 status:
 *                   type: string
 *                   example: "error"
 *                 success:
 *                   type: boolean
 *                   example: false
 *                 message:
 *                   type: string
 *                   example: "No Custom Plan Found."
 *       500:
 *         description: Internal server error
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 status:
 *                   type: string
 *                   example: "error"
 *                 success:
 *                   type: boolean
 *                   example: false
 *                 message:
 *                   type: string
 *                   example: "Internal server error"
 */

router.get(
  '/get-plan', 
  authenticateApiKey, 
  whiteLabelController.getCustomPlanDetailsByPartnerId);

/**
 * @swagger
 * /v1/whitelabel/user/{email}:
 *   get:
 *     tags:
 *       - WhiteLabel
 *     summary: Get user details
 *     description: Fetch user details by email address within the current workspace
 *     security:
 *       - ApiKeyAuth: []
 *     parameters:
 *       - name: x-api-key
 *         in: header
 *         required: true
 *         description: Your API key
 *         schema:
 *           type: string
 *       - in: path
 *         name: email
 *         required: true
 *         schema:
 *           type: string
 *           format: email
 *         description: Email address of the user
 *         example: "expose.user.one@mail.com"
 *     responses:
 *       200:
 *         description: User fetched successfully
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 status:
 *                   type: string
 *                   example: "success"
 *                 success:
 *                   type: boolean
 *                   example: true
 *                 message:
 *                   type: string
 *                   example: "User fetched successfully"
 *                 data:
 *                   type: object
 *                   properties:
 *                     name:
 *                       type: object
 *                       properties:
 *                         first:
 *                           type: string
 *                           example: "User"
 *                         last:
 *                           type: string
 *                           example: "One"
 *                     _id:
 *                       type: string
 *                       example: "6854f5203c10395bf9b0c445"
 *                     email:
 *                       type: string
 *                       example: "expose.user.one@mail.com"
 *                     emailVerified:
 *                       type: boolean
 *                       example: true
 *                     searchVerification:
 *                       type: boolean
 *                       example: false
 *                     warmupTag:
 *                       type: string
 *                       example: "58113F09"
 *                     lastLogout:
 *                       type: string
 *                       format: date-time
 *                       example: "2025-06-20T05:44:00.765Z"
 *                     lastLogin:
 *                       type: string
 *                       format: date-time
 *                       example: "2025-06-20T05:44:00.765Z"
 *                     assignedPlan:
 *                       type: string
 *                       nullable: true
 *                       example: null
 *                     isAppSumoRefund:
 *                       type: boolean
 *                       example: false
 *                     twofaEnabled:
 *                       type: boolean
 *                       example: false
 *                     firstLogin:
 *                       type: boolean
 *                       example: false
 *                     twofaSecret:
 *                       type: string
 *                       example: ""
 *                     isEarlyBirdAccessUser:
 *                       type: boolean
 *                       example: false
 *                     isSummerDealUser:
 *                       type: boolean
 *                       example: false
 *                     isEarlyBirdDealRefund:
 *                       type: boolean
 *                       example: false
 *                     EarlyBirdPlan:
 *                       type: string
 *                       nullable: true
 *                       example: null
 *                     isTrackedByGoogleAds:
 *                       type: boolean
 *                       example: false
 *                     isPartner:
 *                       type: boolean
 *                       example: false
 *                     partnerAccountId:
 *                       type: string
 *                       example: "6854f2642787818e48489903"
 *                     isTeamMember:
 *                       type: boolean
 *                       example: false
 *                     domainrRapidApiKey:
 *                       type: string
 *                       nullable: true
 *                       example: null
 *                     isDeleted:
 *                       type: boolean
 *                       example: false
 *                     deletedAt:
 *                       type: string
 *                       nullable: true
 *                       example: null
 *                     createdAt:
 *                       type: string
 *                       format: date-time
 *                       example: "2025-06-20T05:44:00.770Z"
 *                     updatedAt:
 *                       type: string
 *                       format: date-time
 *                       example: "2025-06-20T05:44:04.979Z"
 *                     __v:
 *                       type: integer
 *                       example: 0
 *                     currentWorkspace:
 *                       type: string
 *                       example: "6854f5203c10395bf9b0c449"
 *       400:
 *         description: Bad request – invalid parameters
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 status:
 *                   type: string
 *                   example: "error"
 *                 success:
 *                   type: boolean
 *                   example: false
 *                 message:
 *                   type: string
 *                   example: "Invalid request"
 *       401:
 *         description: Unauthorized – Authentication failed
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 status:
 *                   type: string
 *                   example: "error"
 *                 success:
 *                   type: boolean
 *                   example: false
 *                 message:
 *                   type: string
 *                   example: "ERR_AUTH_FAILED"
 *       404:
 *         description: User not found
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 status:
 *                   type: string
 *                   example: "error"
 *                 success:
 *                   type: boolean
 *                   example: false
 *                 message:
 *                   type: string
 *                   example: "User not found"
 *       500:
 *         description: Internal server error
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 status:
 *                   type: string
 *                   example: "error"
 *                 success:
 *                   type: boolean
 *                   example: false
 *                 message:
 *                   type: string
 *                   example: "Internal server error"
 */

  router.get(
  '/user/:email', 
  authenticateApiKey, 
  whiteLabelController.getUserByEmailId);

export default router;
