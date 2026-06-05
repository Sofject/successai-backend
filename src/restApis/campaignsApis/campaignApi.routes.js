import express from 'express';
import * as campaignApiController from './campaignApi.controller.js';
import {
  validateGetCampaigns,
  validateGetCampaign,
  validateSetCampaignName,
  validateCampaignAccount,
  validateCampaignAccounts,
  validateUpdateCampaign,
  validateUpdateSchedule,
  validateCreateCampaign,
  validateCreateSequance,
  validateCreateVariants,
  validateUpdateSequence,
  validateDeleteVariant,
  validateDeleteSequence
} from './campaignApi.validator.js';
import authenticateApiKey from '../../common/middleware/authenticateApiKey.js';
import perSecondLimiter from '../../common/middleware/rateLimit.js'

const router = express.Router();

/**
 * @swagger
 * tags:
 *   - name: Campaigns
 *     description: The campaign endpoints allow you to interact with individual email campaigns, update their options, sending accounts, and status. See below for details.
 *
 * /v1/campaign/list:
 *   get:
 *     tags:
 *       - Campaigns
 *     summary: List campaigns
 *     description: The "List campaigns" section allows users to retrieve a list of campaigns associated with their account. Users can view details such as campaign IDs and names, enabling them to manage and track their marketing efforts effectively. Pagination options are available for handling large sets of campaign data.
 *     security:
 *       - ApiKeyAuth: []
 *     parameters:
 *       - name: x-api-key
 *         in: header
 *         required: true
 *         description: Your API key.
 *         schema:
 *           type: string
 *         example: "your_api_key_here"
 *       - name: skip
 *         in: query
 *         required: false
 *         schema:
 *           type: integer
 *           default: 0
 *         description: Number of records to skip for pagination
 *         example: 0
 *       - name: limit
 *         in: query
 *         required: false
 *         schema:
 *           type: integer
 *           default: 10
 *         description: Maximum number of records to return (max 50)
 *         example: 10
 *     responses:
 *       200:
 *         description: List of campaigns retrieved successfully
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 status:
 *                   type: string
 *                   description: Status of the request
 *                   example: "success"
 *                 success:
 *                   type: boolean
 *                   description: Indicates if the request was successful
 *                   example: true
 *                 message:
 *                   type: string
 *                   description: Success message
 *                   example: "Campaigns list fetched successfully"
 *                 data:
 *                   type: array
 *                   description: List of campaigns
 *                   items:
 *                     type: object
 *                     properties:
 *                       id:
 *                         type: string
 *                         description: Unique campaign identifier
 *                         example: "7c69j56i95d26cfg9cbe5b34"
 *                       name:
 *                         type: string
 *                         description: Campaign name
 *                         example: "Spring Product Launch"
 *             example:
 *               status: "success"
 *               success: true
 *               message: "Campaigns list fetched successfully"
 *               data:
 *                 - id: "7c69j56i95d26cfg9cbe5b34"
 *                   name: "Spring Product Launch"
 *                 - id: "7a76de4284241c329d172842"
 *                   name: "Holiday Promotion 2024"
 *                 - id: "7b74584517e572g9565ea0fa"
 *                   name: "Customer Onboarding Series"
 *                 - id: "7947gf8f3e99b3e2738f1923"
 *                   name: "Newsletter Campaign Q1"
 *       400:
 *         description: Bad Request - Invalid parameters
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
 *         description: Unauthorized - Invalid API key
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
 *       403:
 *         description: Forbidden - Access denied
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
 *                   example: "Access denied"
 *       404:
 *         description: Campaigns not found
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
 *                   example: "Campaigns not found"
 *       500:
 *         description: Internal Server Error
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
 *                   example: "Error fetching campaigns"
 */

router.get('/list', [authenticateApiKey, validateGetCampaigns, perSecondLimiter], campaignApiController.getCampaignsList);

/**
 * @swagger
 * /v1/campaign/get/name:
 *   get:
 *     tags:
 *       - Campaigns
 *     summary: Get campaign name
 *     description: The "Get campaign name" section allows users to retrieve the name of a specific campaign by providing the campaign ID. This feature is helpful for accessing campaign details and integrating them into external systems or applications. By utilizing this functionality, users can easily access and display campaign names without the need for manual input.
 *     parameters:
 *       - name: x-api-key
 *         in: header
 *         required: true
 *         description: Your API key.
 *         schema:
 *           type: string
 *         example: "your_api_key_here"
 *       - name: campaignId
 *         in: query
 *         required: true
 *         description: Your campaign's ID - you can get it from the list endpoint or the URL when you have the campaign opened in the app.
 *         schema:
 *           type: string
 *         example: "7c69j56i95d26cfg9cbe5b34"
 *     security:
 *       - ApiKeyAuth: []
 *     responses:
 *       200:
 *         description: Campaign name retrieved successfully
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 status:
 *                   type: string
 *                   description: Status of the request
 *                   example: "success"
 *                 success:
 *                   type: boolean
 *                   description: Indicates if the request was successful
 *                   example: true
 *                 message:
 *                   type: string
 *                   description: Success message
 *                   example: "Campaign name fetched successfully"
 *                 data:
 *                   type: object
 *                   description: Campaign details
 *                   properties:
 *                     campaignId:
 *                       type: string
 *                       description: Unique campaign identifier
 *                       example: "7c69j56i95d26cfg9cbe5b34"
 *                     name:
 *                       type: string
 *                       description: Campaign name
 *                       example: "Spring Product Launch"
 *             example:
 *               status: "success"
 *               success: true
 *               message: "Campaign name fetched successfully"
 *               data:
 *                 campaignId: "7c69j56i95d26cfg9cbe5b34"
 *                 name: "Spring Product Launch"
 *       401:
 *         description: Unauthorized - Authentication failed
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
 *         description: Campaign not found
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
 *                   example: "Campaign not found"
 *       500:
 *         description: Internal Server Error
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
 *                   example: "Campaign not found"
 */
router.get('/get/name', [authenticateApiKey, validateGetCampaign, perSecondLimiter], campaignApiController.getCampaignName);
/**
 * @swagger
 * /v1/campaign/get/status:
 *   get:
 *     tags:
 *       - Campaigns
 *     summary: Get campaign status
 *     description: This section allows users to retrieve the status of a specific campaign using its ID. By accessing this information, users can track the progress and performance of their campaigns without the need to navigate through multiple screens or interfaces. This feature streamlines the monitoring process and provides quick access to essential campaign status data.
 *     parameters:
 *       - name: x-api-key
 *         in: header
 *         required: true
 *         description: Your API key.
 *         schema:
 *           type: string
 *         example: "your_api_key_here"
 *       - name: campaignId
 *         in: query
 *         required: true
 *         description: Your campaign's ID - you can get it from the list endpoint or the URL when you have the campaign opened in the app.
 *         schema:
 *           type: string
 *         example: "7c69j56i95d26cfg9cbe5b34"
 *     security:
 *       - ApiKeyAuth: []
 *     responses:
 *       200:
 *         description: Campaign status retrieved successfully
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 status:
 *                   type: string
 *                   description: Status of the request
 *                   example: "success"
 *                 success:
 *                   type: boolean
 *                   description: Indicates if the request was successful
 *                   example: true
 *                 message:
 *                   type: string
 *                   description: Success message
 *                   example: "Campaign status fetched successfully"
 *                 data:
 *                   type: object
 *                   description: Campaign status information
 *                   properties:
 *                     campaignId:
 *                       type: string
 *                       description: Unique campaign identifier
 *                       example: "7c69j56i95d26cfg9cbe5b34"
 *                     status:
 *                       type: string
 *                       description: Current campaign status
 *                       enum: [active, paused, completed, draft, scheduled]
 *                       example: "active"
 *             example:
 *               status: "success"
 *               success: true
 *               message: "Campaign status fetched successfully"
 *               data:
 *                 campaignId: "7c69j56i95d26cfg9cbe5b34"
 *                 status: "active"
 *       401:
 *         description: Unauthorized - Authentication failed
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
 *         description: Campaign not found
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
 *                   example: "Campaign not found"
 *       500:
 *         description: Internal Server Error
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
 *                   example: "Campaign not found"
 */

router.get('/get/status', [authenticateApiKey, validateGetCampaign, perSecondLimiter], campaignApiController.getCampaignStatus);

/**
 * @swagger
 * /v1/campaign/get/accounts:
 *   get:
 *     tags:
 *       - Campaigns
 *     summary: Get campaign accounts
 *     description: Get the list of sending accounts associated with a campaign.
 *     parameters:
 *       - name: x-api-key
 *         in: header
 *         required: true
 *         description: Your API key.
 *         schema:
 *           type: string
 *         example: "your_api_key_here"
 *       - name: campaignId
 *         in: query
 *         required: true
 *         description: Your campaign's ID - you can get it from the list endpoint or the URL when you have the campaign opened in the app.
 *         schema:
 *           type: string
 *         example: "7c69j56i95d26cfg9cbe5b34"
 *     security:
 *       - ApiKeyAuth: []
 *     responses:
 *       200:
 *         description: List of campaign accounts retrieved successfully
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 status:
 *                   type: string
 *                   description: Status of the request
 *                   example: "success"
 *                 success:
 *                   type: boolean
 *                   description: Indicates if the request was successful
 *                   example: true
 *                 message:
 *                   type: string
 *                   description: Success message
 *                   example: "Campaign accounts fetched successfully"
 *                 data:
 *                   type: array
 *                   description: List of email addresses associated with the campaign
 *                   items:
 *                     type: string
 *                     description: Email address of sending account
 *                   example:
 *                     - "sales.team@business.io"
 *                     - "marketing@business.io"
 *                     - "outreach@business.io"
 *             example:
 *               status: "success"
 *               success: true
 *               message: "Campaign accounts fetched successfully"
 *               data:
 *                 - "sales.team@business.io"
 *                 - "marketing@business.io"
 *                 - "outreach@business.io"
 *       401:
 *         description: Unauthorized - Authentication failed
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
 *         description: Campaign not found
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
 *                   example: "Campaign not found"
 *       500:
 *         description: Internal Server Error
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
 *                   example: "Campaign not found"
 */
router.get('/get/accounts', [authenticateApiKey, validateGetCampaign, perSecondLimiter], campaignApiController.getCampaignAccounts);
/**
 * @swagger
 * /v1/campaign/set/name:
 *   post:
 *     tags:
 *       - Campaigns
 *     summary: Set campaign name
 *     description: This section allows users to set a new name for their campaign. By providing the campaign ID and the desired name, users can easily update the name of their campaign. This feature simplifies the process of managing and organizing campaigns within the platform.
 *     security:
 *       - ApiKeyAuth: []
 *     parameters:
 *       - name: x-api-key
 *         in: header
 *         required: true
 *         description: Your API key.
 *         schema:
 *           type: string
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required:
 *               - campaignId
 *               - name
 *             properties:
 *               campaignId:
 *                 type: string
 *                 description: Campaign ID to update
 *                 example: "7c69j56i95d26cfg9cbe5b34"
 *               name:
 *                 type: string
 *                 example: "Update campaign name"
 *     responses:
 *       200:
 *         description: Campaign name updated successfully
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 status:
 *                   type: string
 *                   description: Status of the request
 *                   example: "success"
 *                 success:
 *                   type: boolean
 *                   description: Indicates if the request was successful
 *                   example: true
 *                 message:
 *                   type: string
 *                   description: Success message
 *                   example: "Campaign name set successfully"
 *                 data:
 *                   type: object
 *                   description: Complete updated campaign information
 *                   properties:
 *                     _id:
 *                       type: string
 *                       description: Campaign identifier
 *                       example: "7c69j56i95d26cfg9cbe5b34"
 *                     id:
 *                       type: string
 *                       description: Campaign ID
 *                       example: "7c69j56i95d26cfg9cbe5b34"
 *                     name:
 *                       type: string
 *                       description: Updated campaign name
 *                       example: "Winter Holiday Campaign 2025"
 *                     status:
 *                       type: string
 *                       description: Campaign status
 *                       example: "active"
 *                     startDate:
 *                       type: string
 *                       format: date-time
 *                       description: Campaign start date
 *                       example: "2025-12-01T00:00:00.000Z"
 *                     endDate:
 *                       type: string
 *                       format: date-time
 *                       description: Campaign end date
 *                       example: "2025-12-31T23:59:59.000Z"
 *                     isLaunched:
 *                       type: boolean
 *                       description: Whether campaign has been launched
 *                       example: true
 *                     isCampaignTimezone:
 *                       type: boolean
 *                       description: Whether campaign uses timezone settings
 *                       example: true
 *                     unOpenedEmailsCount:
 *                       type: integer
 *                       description: Count of unopened emails
 *                       example: 15
 *                     campainErrorEmailSent:
 *                       type: boolean
 *                       description: Whether error email has been sent
 *                       example: false
 *                     createdBy:
 *                       type: string
 *                       description: User ID who created the campaign
 *                       example: "78613d1g678b6b57eg4f8fda"
 *                     workspaceId:
 *                       type: string
 *                       description: Workspace identifier
 *                       example: "89724e2h789c7c68fh5g9geb"
 *                     unreadCount:
 *                       type: integer
 *                       description: Number of unread items
 *                       example: 3
 *                     createdAt:
 *                       type: string
 *                       format: date-time
 *                       description: Campaign creation timestamp
 *                       example: "2025-11-15T14:30:00.000Z"
 *                     updatedAt:
 *                       type: string
 *                       format: date-time
 *                       description: Last update timestamp
 *                       example: "2025-12-20T10:15:30.000Z"
 *                     errorMsg:
 *                       type: string
 *                       description: Any error message
 *                       example: ""
 *                     lastEmailSent:
 *                       type: string
 *                       format: date-time
 *                       description: Timestamp of last sent email
 *                       example: "2025-12-20T08:45:22.000Z"
 *                     runUntilComplete:
 *                       type: boolean
 *                       description: Whether to run until completion
 *                       example: true
 *                     startImmediately:
 *                       type: boolean
 *                       description: Whether to start immediately
 *                       example: false
 *                     lastReactivationDate:
 *                       type: string
 *                       format: date-time
 *                       description: Last reactivation timestamp
 *                       example: "2025-12-18T16:20:45.000Z"
 *                     linkedInError:
 *                       type: string
 *                       description: LinkedIn integration error message
 *                       example: ""
 *                     __v:
 *                       type: integer
 *                       description: Version key
 *                       example: 0
 *                     options:
 *                       type: object
 *                       description: Campaign configuration options
 *                       properties:
 *                         emailAccounts:
 *                           type: array
 *                           description: List of email accounts used
 *                           items:
 *                             type: string
 *                           example: ["sales@company.io", "marketing@company.io"]
 *                         linkedinAccounts:
 *                           type: array
 *                           description: List of LinkedIn accounts
 *                           items:
 *                             type: string
 *                           example: []
 *                         skipLinkedinStep:
 *                           type: boolean
 *                           description: Whether to skip LinkedIn step
 *                           example: true
 *                         stopOnReply:
 *                           type: boolean
 *                           description: Stop campaign on reply
 *                           example: true
 *                         stopOnAutoReply:
 *                           type: boolean
 *                           description: Stop on auto-reply
 *                           example: true
 *                         includeOOOReplies:
 *                           type: boolean
 *                           description: Include out-of-office replies
 *                           example: true
 *                         stopOnMultichannelReply:
 *                           type: boolean
 *                           description: Stop on multichannel reply
 *                           example: false
 *                         trackOpen:
 *                           type: boolean
 *                           description: Track email opens
 *                           example: true
 *                         trackClickedLink:
 *                           type: boolean
 *                           description: Track link clicks
 *                           example: true
 *                         dailyMaxLimit:
 *                           type: string
 *                           description: Daily maximum email limit
 *                           example: "50"
 *                         dailyConnectionLimit:
 *                           type: string
 *                           description: Daily connection limit
 *                           example: "15"
 *                         dailyMessageLimit:
 *                           type: string
 *                           description: Daily message limit
 *                           example: "15"
 *                         dailyInMailLimit:
 *                           type: string
 *                           description: Daily InMail limit
 *                           example: "15"
 *                         sendMessageImmediately:
 *                           type: boolean
 *                           description: Send messages immediately
 *                           example: false
 *                         messageScheduleTime:
 *                           type: integer
 *                           description: Message schedule time in hours
 *                           example: 2
 *                         emailDelay:
 *                           type: integer
 *                           description: Delay between emails in minutes
 *                           example: 5
 *                         randomDelay:
 *                           type: integer
 *                           description: Random delay in minutes
 *                           example: 3
 *                         textOnly:
 *                           type: boolean
 *                           description: Send text-only emails
 *                           example: false
 *                         prioritizeLeads:
 *                           type: boolean
 *                           description: Prioritize leads
 *                           example: true
 *                         skipStep:
 *                           type: boolean
 *                           description: Skip steps
 *                           example: false
 *                     activeSchedule:
 *                       type: array
 *                       description: Active schedule for the campaign
 *                       items:
 *                         type: object
 *                         properties:
 *                           _id:
 *                             type: string
 *                             description: Schedule entry ID
 *                             example: "806g5188d77dg59e7160fcc0"
 *                           From:
 *                             type: string
 *                             format: date-time
 *                             description: Schedule start time
 *                             example: "2025-12-01T05:00:00.000Z"
 *                           To:
 *                             type: string
 *                             format: date-time
 *                             description: Schedule end time
 *                             example: "2025-12-01T18:00:00.000Z"
 *             example:
 *               status: "success"
 *               success: true
 *               message: "Campaign name set successfully"
 *               data:
 *                 _id: "7c69j56i95d26cfg9cbe5b34"
 *                 id: "7c69j56i95d26cfg9cbe5b34"
 *                 name: "Winter Holiday Campaign 2025"
 *                 status: "active"
 *                 startDate: "2025-12-01T00:00:00.000Z"
 *                 endDate: "2025-12-31T23:59:59.000Z"
 *                 isLaunched: true
 *                 isCampaignTimezone: true
 *                 unOpenedEmailsCount: 15
 *                 campainErrorEmailSent: false
 *                 createdBy: "78613d1g678b6b57eg4f8fda"
 *                 workspaceId: "89724e2h789c7c68fh5g9geb"
 *                 unreadCount: 3
 *                 createdAt: "2025-11-15T14:30:00.000Z"
 *                 updatedAt: "2025-12-20T10:15:30.000Z"
 *                 errorMsg: ""
 *                 lastEmailSent: "2025-12-20T08:45:22.000Z"
 *                 runUntilComplete: true
 *                 startImmediately: false
 *                 lastReactivationDate: "2025-12-18T16:20:45.000Z"
 *                 linkedInError: ""
 *                 __v: 0
 *                 options:
 *                   emailAccounts:
 *                     - "sales@company.io"
 *                     - "marketing@company.io"
 *                   linkedinAccounts: []
 *                   skipLinkedinStep: true
 *                   stopOnReply: true
 *                   stopOnAutoReply: true
 *                   includeOOOReplies: true
 *                   stopOnMultichannelReply: false
 *                   trackOpen: true
 *                   trackClickedLink: true
 *                   dailyMaxLimit: "50"
 *                   dailyConnectionLimit: "15"
 *                   dailyMessageLimit: "15"
 *                   dailyInMailLimit: "15"
 *                   sendMessageImmediately: false
 *                   messageScheduleTime: 2
 *                   emailDelay: 5
 *                   randomDelay: 3
 *                   textOnly: false
 *                   prioritizeLeads: true
 *                   skipStep: false
 *                 activeSchedule:
 *                   - _id: "806g5188d77dg59e7160fcc0"
 *                     From: "2025-12-01T05:00:00.000Z"
 *                     To: "2025-12-01T18:00:00.000Z"
 *                   - _id: "806g5188d77dg59e7160fcc1"
 *                     From: "2025-12-02T05:00:00.000Z"
 *                     To: "2025-12-02T18:00:00.000Z"
 *       400:
 *         description: Invalid input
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
 *                   example: "Invalid input"
 *       401:
 *         description: Unauthorized - Authentication failed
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
 *         description: Campaign not found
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
 *                   example: "Campaign not found"
 *       500:
 *         description: Internal Server Error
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
 *                   example: "Campaign not found"
 */
router.post('/set/name', [authenticateApiKey, validateSetCampaignName, perSecondLimiter], campaignApiController.setCampaignName);
/**
 * @swagger
 * /v1/campaign/set/accounts:
 *   post:
 *     tags:
 *       - Campaigns
 *     summary: Set campaign accounts
 *     description: This endpoint sets the campaign's sending accounts to emails in the account_list. To add or remove a single sending account, skip to the next section.
 *     security:
 *       - ApiKeyAuth: []
 *     parameters:
 *       - name: x-api-key
 *         in: header
 *         required: true
 *         description: Your API key.
 *         schema:
 *           type: string
 *     requestBody: 
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required:
 *               - campaignId
 *               - accountList
 *             properties:
 *               campaignId:
 *                 type: string
 *                 description: Campaign ID to update
 *                 example: "7c69j56i95d26cfg9cbe5b34"
 *               accountList:
 *                 type: array
 *                 description: List of email accounts to set for the campaign
 *                 items:
 *                   type: string
 *           example:
 *             campaignId: "000000000000000000000000"
 *             accountList: 
 *               - "123@xyz.com"
 *               - "245@abc.com"
 *     responses:
 *       200:
 *         description: Campaign accounts updated successfully
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 status:
 *                   type: string
 *                   description: Status of the request
 *                   example: "success"
 *                 success:
 *                   type: boolean
 *                   description: Indicates if the request was successful
 *                   example: true
 *                 message:
 *                   type: string
 *                   description: Success message
 *                   example: "Campaign accounts added successfully"
 *                 data:
 *                   type: object
 *                   description: Complete updated campaign information
 *                   properties:
 *                     _id:
 *                       type: string
 *                       description: Campaign identifier
 *                       example: "7c69j56i95d26cfg9cbe5b34"
 *                     id:
 *                       type: string
 *                       description: Campaign ID
 *                       example: "7c69j56i95d26cfg9cbe5b34"
 *                     name:
 *                       type: string
 *                       description: Campaign name
 *                       example: "Winter Holiday Campaign 2025"
 *                     status:
 *                       type: string
 *                       description: Campaign status
 *                       example: "active"
 *                     startDate:
 *                       type: string
 *                       format: date-time
 *                       description: Campaign start date
 *                       example: "2025-12-01T00:00:00.000Z"
 *                     endDate:
 *                       type: string
 *                       format: date-time
 *                       description: Campaign end date
 *                       example: "2025-12-31T23:59:59.000Z"
 *                     isLaunched:
 *                       type: boolean
 *                       description: Whether campaign has been launched
 *                       example: true
 *                     isCampaignTimezone:
 *                       type: boolean
 *                       description: Whether campaign uses timezone settings
 *                       example: true
 *                     unOpenedEmailsCount:
 *                       type: integer
 *                       description: Count of unopened emails
 *                       example: 8
 *                     campainErrorEmailSent:
 *                       type: boolean
 *                       description: Whether error email has been sent
 *                       example: false
 *                     createdBy:
 *                       type: string
 *                       description: User ID who created the campaign
 *                       example: "78613d1g678b6b57eg4f8fda"
 *                     workspaceId:
 *                       type: string
 *                       description: Workspace identifier
 *                       example: "89724e2h789c7c68fh5g9geb"
 *                     unreadCount:
 *                       type: integer
 *                       description: Number of unread items
 *                       example: 2
 *                     createdAt:
 *                       type: string
 *                       format: date-time
 *                       description: Campaign creation timestamp
 *                       example: "2025-11-15T14:30:00.000Z"
 *                     updatedAt:
 *                       type: string
 *                       format: date-time
 *                       description: Last update timestamp
 *                       example: "2025-12-22T11:20:45.000Z"
 *                     errorMsg:
 *                       type: string
 *                       description: Any error message
 *                       example: ""
 *                     lastEmailSent:
 *                       type: string
 *                       format: date-time
 *                       description: Timestamp of last sent email
 *                       example: "2025-12-22T09:15:30.000Z"
 *                     runUntilComplete:
 *                       type: boolean
 *                       description: Whether to run until completion
 *                       example: true
 *                     startImmediately:
 *                       type: boolean
 *                       description: Whether to start immediately
 *                       example: false
 *                     lastReactivationDate:
 *                       type: string
 *                       format: date-time
 *                       description: Last reactivation timestamp
 *                       example: "2025-12-20T14:40:15.000Z"
 *                     linkedInError:
 *                       type: string
 *                       description: LinkedIn integration error message
 *                       example: ""
 *                     __v:
 *                       type: integer
 *                       description: Version key
 *                       example: 0
 *                     options:
 *                       type: object
 *                       description: Campaign configuration options
 *                       properties:
 *                         emailAccounts:
 *                           type: array
 *                           description: List of email accounts used (updated with accountList)
 *                           items:
 *                             type: string
 *                           example: ["sales@business.io", "outreach@business.io"]
 *                         linkedinAccounts:
 *                           type: array
 *                           description: List of LinkedIn accounts
 *                           items:
 *                             type: string
 *                           example: []
 *                         skipLinkedinStep:
 *                           type: boolean
 *                           description: Whether to skip LinkedIn step
 *                           example: true
 *                         stopOnReply:
 *                           type: boolean
 *                           description: Stop campaign on reply
 *                           example: true
 *                         stopOnAutoReply:
 *                           type: boolean
 *                           description: Stop on auto-reply
 *                           example: true
 *                         includeOOOReplies:
 *                           type: boolean
 *                           description: Include out-of-office replies
 *                           example: true
 *                         stopOnMultichannelReply:
 *                           type: boolean
 *                           description: Stop on multichannel reply
 *                           example: false
 *                         trackOpen:
 *                           type: boolean
 *                           description: Track email opens
 *                           example: true
 *                         trackClickedLink:
 *                           type: boolean
 *                           description: Track link clicks
 *                           example: false
 *                         dailyMaxLimit:
 *                           type: string
 *                           description: Daily maximum email limit
 *                           example: "40"
 *                         dailyConnectionLimit:
 *                           type: string
 *                           description: Daily connection limit
 *                           example: "12"
 *                         dailyMessageLimit:
 *                           type: string
 *                           description: Daily message limit
 *                           example: "12"
 *                         dailyInMailLimit:
 *                           type: string
 *                           description: Daily InMail limit
 *                           example: "12"
 *                         sendMessageImmediately:
 *                           type: boolean
 *                           description: Send messages immediately
 *                           example: false
 *                         messageScheduleTime:
 *                           type: integer
 *                           description: Message schedule time in hours
 *                           example: 4
 *                         emailDelay:
 *                           type: integer
 *                           description: Delay between emails in minutes
 *                           example: 4
 *                         randomDelay:
 *                           type: integer
 *                           description: Random delay in minutes
 *                           example: 3
 *                         textOnly:
 *                           type: boolean
 *                           description: Send text-only emails
 *                           example: false
 *                         prioritizeLeads:
 *                           type: boolean
 *                           description: Prioritize leads
 *                           example: true
 *                         skipStep:
 *                           type: boolean
 *                           description: Skip steps
 *                           example: false
 *                     activeSchedule:
 *                       type: array
 *                       description: Active schedule for the campaign
 *                       items:
 *                         type: object
 *                         properties:
 *                           _id:
 *                             type: string
 *                             description: Schedule entry ID
 *                             example: "806g5188d77dg59e7160fcc0"
 *                           From:
 *                             type: string
 *                             format: date-time
 *                             description: Schedule start time
 *                             example: "2025-12-01T05:00:00.000Z"
 *                           To:
 *                             type: string
 *                             format: date-time
 *                             description: Schedule end time
 *                             example: "2025-12-01T18:00:00.000Z"
 *             example:
 *               status: "success"
 *               success: true
 *               message: "Campaign accounts added successfully"
 *               data:
 *                 _id: "7c69j56i95d26cfg9cbe5b34"
 *                 id: "7c69j56i95d26cfg9cbe5b34"
 *                 name: "Winter Holiday Campaign 2025"
 *                 status: "active"
 *                 startDate: "2025-12-01T00:00:00.000Z"
 *                 endDate: "2025-12-31T23:59:59.000Z"
 *                 isLaunched: true
 *                 isCampaignTimezone: true
 *                 unOpenedEmailsCount: 8
 *                 campainErrorEmailSent: false
 *                 createdBy: "78613d1g678b6b57eg4f8fda"
 *                 workspaceId: "89724e2h789c7c68fh5g9geb"
 *                 unreadCount: 2
 *                 createdAt: "2025-11-15T14:30:00.000Z"
 *                 updatedAt: "2025-12-22T11:20:45.000Z"
 *                 errorMsg: ""
 *                 lastEmailSent: "2025-12-22T09:15:30.000Z"
 *                 runUntilComplete: true
 *                 startImmediately: false
 *                 lastReactivationDate: "2025-12-20T14:40:15.000Z"
 *                 linkedInError: ""
 *                 __v: 0
 *                 options:
 *                   emailAccounts:
 *                     - "sales@business.io"
 *                     - "outreach@business.io"
 *                   linkedinAccounts: []
 *                   skipLinkedinStep: true
 *                   stopOnReply: true
 *                   stopOnAutoReply: true
 *                   includeOOOReplies: true
 *                   stopOnMultichannelReply: false
 *                   trackOpen: true
 *                   trackClickedLink: false
 *                   dailyMaxLimit: "40"
 *                   dailyConnectionLimit: "12"
 *                   dailyMessageLimit: "12"
 *                   dailyInMailLimit: "12"
 *                   sendMessageImmediately: false
 *                   messageScheduleTime: 4
 *                   emailDelay: 4
 *                   randomDelay: 3
 *                   textOnly: false
 *                   prioritizeLeads: true
 *                   skipStep: false
 *                 activeSchedule:
 *                   - _id: "806g5188d77dg59e7160fcc0"
 *                     From: "2025-12-01T05:00:00.000Z"
 *                     To: "2025-12-01T18:00:00.000Z"
 *                   - _id: "806g5188d77dg59e7160fcc1"
 *                     From: "2025-12-02T05:00:00.000Z"
 *                     To: "2025-12-02T18:00:00.000Z"
 *       400:
 *         description: Invalid input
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
 *                   example: "Invalid input"
 *       401:
 *         description: Unauthorized - Authentication failed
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
 *         description: Campaign not found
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
 *                   example: "Campaign not found"
 *       500:
 *         description: Internal Server Error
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
 *                   example: "Campaign not found"
 */
router.post('/set/accounts', [authenticateApiKey, validateCampaignAccounts, perSecondLimiter], campaignApiController.setCampaignAccounts);
/**
 * @swagger
 * /v1/campaign/add/account:
 *   post:
 *     tags:
 *       - Campaigns
 *     summary: Add sending account to campaign
 *     description: Add a single sending account to the specified campaign.
 *     security:
 *       - ApiKeyAuth: []
 *     parameters:
 *       - name: x-api-key
 *         in: header
 *         required: true
 *         description: Your API key.
 *         schema:
 *           type: string
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required:
 *               - campaignId
 *               - email
 *             properties:
 *               campaignId:
 *                 type: string
 *                 description: The unique identifier of the campaign.
 *                 example: "000000000000000000000000"
 *               email:
 *                 type: string
 *                 description: The email address of the sending account to add.
 *                 example: "me@email.com"
 *     responses:
 *       200:
 *         description: Successfully added the sending account to the campaign.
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
 *                   example: "Campaign accounts added successfully"
 *                 data:
 *                   type: object
 *                   properties:
 *                     _id:
 *                       type: string
 *                       example: "6836de752d99a2d041409812"
 *                     name:
 *                       type: string
 *                       example: "Update campaign name"
 *                     status:
 *                       type: string
 *                       enum: [active, paused, completed, draft]
 *                       example: "paused"
 *                     startDate:
 *                       type: string
 *                       format: date-time
 *                       example: "2026-01-08T00:00:00.000Z"
 *                     endDate:
 *                       type: string
 *                       format: date-time
 *                       example: "2026-01-08T23:59:59.000Z"
 *                     isLaunched:
 *                       type: boolean
 *                       example: true
 *                     isCampaignTimezone:
 *                       type: boolean
 *                       example: false
 *                     unOpenedEmailsCount:
 *                       type: number
 *                       example: 0
 *                     campainErrorEmailSent:
 *                       type: boolean
 *                       example: false
 *                     options:
 *                       type: object
 *                       properties:
 *                         emailAccounts:
 *                           type: array
 *                           items:
 *                             type: string
 *                           example: ["umangvariya77@gmail.com", "yasjoshi1@gmail.com"]
 *                         linkedinAccounts:
 *                           type: array
 *                           items:
 *                             type: string
 *                           example: []
 *                         skipLinkedinStep:
 *                           type: boolean
 *                           example: true
 *                         stopOnReply:
 *                           type: boolean
 *                           example: true
 *                         stopOnAutoReply:
 *                           type: boolean
 *                           example: true
 *                         includeOOOReplies:
 *                           type: boolean
 *                           example: true
 *                         stopOnMultichannelReply:
 *                           type: boolean
 *                           example: false
 *                         trackOpen:
 *                           type: boolean
 *                           example: true
 *                         trackClickedLink:
 *                           type: boolean
 *                           example: false
 *                         dailyMaxLimit:
 *                           type: string
 *                           example: "20"
 *                         dailyConnectionLimit:
 *                           type: string
 *                           example: "10"
 *                         dailyMessageLimit:
 *                           type: string
 *                           example: "10"
 *                         dailyInMailLimit:
 *                           type: string
 *                           example: "10"
 *                         sendMessageImmediately:
 *                           type: boolean
 *                           example: false
 *                         messageScheduleTime:
 *                           type: number
 *                           example: 3
 *                         emailDelay:
 *                           type: number
 *                           example: 3
 *                         randomDelay:
 *                           type: number
 *                           example: 2
 *                         textOnly:
 *                           type: boolean
 *                           example: false
 *                         prioritizeLeads:
 *                           type: boolean
 *                           example: true
 *                         skipStep:
 *                           type: boolean
 *                           example: false
 *                     createdBy:
 *                       type: string
 *                       example: "67502c0f567a5a46df3e7eb8"
 *                     workspaceId:
 *                       type: string
 *                       example: "67502c0f567a5a46df3e7ec9"
 *                     unreadCount:
 *                       type: number
 *                       example: 0
 *                     activeSchedule:
 *                       type: array
 *                       items:
 *                         type: object
 *                         properties:
 *                           From:
 *                             type: string
 *                             format: date-time
 *                           To:
 *                             type: string
 *                             format: date-time
 *                           _id:
 *                             type: string
 *                       example: [
 *                         {
 *                           "From": "2026-01-08T04:30:00.000Z",
 *                           "To": "2026-01-08T17:30:00.000Z",
 *                           "_id": "695f4077c66cf48d6049ebaf"
 *                         }
 *                       ]
 *                     createdAt:
 *                       type: string
 *                       format: date-time
 *                       example: "2025-05-28T09:59:17.499Z"
 *                     updatedAt:
 *                       type: string
 *                       format: date-time
 *                       example: "2026-01-16T04:22:34.559Z"
 *                     errorMsg:
 *                       type: string
 *                       example: ""
 *                     lastEmailSent:
 *                       type: string
 *                       format: date-time
 *                       example: "2026-01-08T05:27:16.934Z"
 *                     runUntilComplete:
 *                       type: boolean
 *                       example: false
 *                     startImmediately:
 *                       type: boolean
 *                       example: false
 *                     lastReactivationDate:
 *                       type: string
 *                       format: date-time
 *                       example: "2026-01-08T11:05:00.704Z"
 *                     linkedInError:
 *                       type: string
 *                       example: ""
 *                     id:
 *                       type: string
 *                       example: "6836de752d99a2d041409812"
 *       400:
 *         description: Invalid input - Missing or invalid request parameters.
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
 *                   example: "Invalid input parameters"
 *       401:
 *         description: Unauthorized - Authentication failed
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
 *         description: Campaign not found or account not found.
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
 *                   example: "Campaign not found"
 */
router.post('/add/account', [authenticateApiKey, validateCampaignAccount, perSecondLimiter], campaignApiController.addCampaignAccount);
/**
 * @swagger
 * /v1/campaign/remove/accounts:
 *   post:
 *     tags:
 *       - Campaigns
 *     summary: Remove sending accounts from campaign
 *     description: Remove multiple sending accounts from the specified campaign.
 *     security:
 *       - ApiKeyAuth: []
 *     parameters:
 *       - name: x-api-key
 *         in: header
 *         required: true
 *         description: Your API key.
 *         schema:
 *           type: string
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required:
 *               - campaignId
 *               - accountList
 *             properties:
 *               campaignId:
 *                 type: string
 *                 description: The unique identifier of the campaign.
 *                 example: "000000000000000000000000"
 *               accountList:
 *                 type: array
 *                 description: List of email addresses to remove from the campaign.
 *                 items:
 *                   type: string
 *                 example: ["123@xyz.com", "245@abc.com"]
 *     responses:
 *       200:
 *         description: Successfully removed the sending accounts from the campaign.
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
 *                   example: "Campaign accounts removed successfully"
 *                 data:
 *                   type: object
 *                   properties:
 *                     _id:
 *                       type: string
 *                       example: "6836de752d99a2d041409812"
 *                     name:
 *                       type: string
 *                       example: "Update campaign name"
 *                     status:
 *                       type: string
 *                       enum: [active, paused, completed, draft]
 *                       example: "paused"
 *                     startDate:
 *                       type: string
 *                       format: date-time
 *                       example: "2026-01-08T00:00:00.000Z"
 *                     endDate:
 *                       type: string
 *                       format: date-time
 *                       example: "2026-01-08T23:59:59.000Z"
 *                     isLaunched:
 *                       type: boolean
 *                       example: true
 *                     isCampaignTimezone:
 *                       type: boolean
 *                       example: false
 *                     unOpenedEmailsCount:
 *                       type: number
 *                       example: 0
 *                     campainErrorEmailSent:
 *                       type: boolean
 *                       example: false
 *                     options:
 *                       type: object
 *                       properties:
 *                         emailAccounts:
 *                           type: array
 *                           items:
 *                             type: string
 *                           example: ["umangvariya77@gmail.com"]
 *                         linkedinAccounts:
 *                           type: array
 *                           items:
 *                             type: string
 *                           example: []
 *                         skipLinkedinStep:
 *                           type: boolean
 *                           example: true
 *                         stopOnReply:
 *                           type: boolean
 *                           example: true
 *                         stopOnAutoReply:
 *                           type: boolean
 *                           example: true
 *                         includeOOOReplies:
 *                           type: boolean
 *                           example: true
 *                         stopOnMultichannelReply:
 *                           type: boolean
 *                           example: false
 *                         trackOpen:
 *                           type: boolean
 *                           example: true
 *                         trackClickedLink:
 *                           type: boolean
 *                           example: false
 *                         dailyMaxLimit:
 *                           type: string
 *                           example: "20"
 *                         dailyConnectionLimit:
 *                           type: string
 *                           example: "10"
 *                         dailyMessageLimit:
 *                           type: string
 *                           example: "10"
 *                         dailyInMailLimit:
 *                           type: string
 *                           example: "10"
 *                         sendMessageImmediately:
 *                           type: boolean
 *                           example: false
 *                         messageScheduleTime:
 *                           type: number
 *                           example: 3
 *                         emailDelay:
 *                           type: number
 *                           example: 3
 *                         randomDelay:
 *                           type: number
 *                           example: 2
 *                         textOnly:
 *                           type: boolean
 *                           example: false
 *                         prioritizeLeads:
 *                           type: boolean
 *                           example: true
 *                         skipStep:
 *                           type: boolean
 *                           example: false
 *                     createdBy:
 *                       type: string
 *                       example: "67502c0f567a5a46df3e7eb8"
 *                     workspaceId:
 *                       type: string
 *                       example: "67502c0f567a5a46df3e7ec9"
 *                     unreadCount:
 *                       type: number
 *                       example: 0
 *                     activeSchedule:
 *                       type: array
 *                       items:
 *                         type: object
 *                         properties:
 *                           From:
 *                             type: string
 *                             format: date-time
 *                           To:
 *                             type: string
 *                             format: date-time
 *                           _id:
 *                             type: string
 *                       example: [
 *                         {
 *                           "From": "2026-01-08T04:30:00.000Z",
 *                           "To": "2026-01-08T17:30:00.000Z",
 *                           "_id": "695f4077c66cf48d6049ebaf"
 *                         },
 *                         {
 *                           "From": "2026-01-09T04:30:00.000Z",
 *                           "To": "2026-01-09T17:30:00.000Z",
 *                           "_id": "695f4077c66cf48d6049ebb0"
 *                         }
 *                       ]
 *                     createdAt:
 *                       type: string
 *                       format: date-time
 *                       example: "2025-05-28T09:59:17.499Z"
 *                     updatedAt:
 *                       type: string
 *                       format: date-time
 *                       example: "2026-01-16T04:24:19.521Z"
 *                     errorMsg:
 *                       type: string
 *                       example: ""
 *                     lastEmailSent:
 *                       type: string
 *                       format: date-time
 *                       example: "2026-01-08T05:27:16.934Z"
 *                     runUntilComplete:
 *                       type: boolean
 *                       example: false
 *                     startImmediately:
 *                       type: boolean
 *                       example: false
 *                     lastReactivationDate:
 *                       type: string
 *                       format: date-time
 *                       example: "2026-01-08T11:05:00.704Z"
 *                     linkedInError:
 *                       type: string
 *                       example: ""
 *                     id:
 *                       type: string
 *                       example: "6836de752d99a2d041409812"
 *       400:
 *         description: Invalid input - Missing or invalid request parameters.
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
 *                   example: "Invalid input parameters"
 *       401:
 *         description: Unauthorized - Authentication failed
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
 *         description: Campaign not found or accounts not found.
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
 *                   example: "Campaign not found"
 */
router.post('/remove/accounts', [authenticateApiKey, validateCampaignAccounts, perSecondLimiter], campaignApiController.removeCampaignAccounts);
/**
 * @swagger
 * /v1/campaign/launch:
 *   post:
 *     tags:
 *       - Campaigns
 *     summary: Launch campaign
 *     description: Launch a campaign to start sending emails to leads. This endpoint activates the campaign and begins execution based on the configured schedule and settings.
 *     security:
 *       - ApiKeyAuth: []
 *     parameters:
 *       - name: x-api-key
 *         in: header
 *         required: true
 *         description: Your API key.
 *         schema:
 *           type: string
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required:
 *               - campaignId
 *             properties:
 *               campaignId:
 *                 type: string
 *                 description: The unique identifier of the campaign to launch. You can get it from the list endpoint or the URL when you have the campaign opened in the app.
 *                 example: "000000000000000000000000"
 *     responses:
 *       200:
 *         description: Successfully launched the campaign.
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
 *                   example: "Campaign launched successfully"
 *                 data:
 *                   type: object
 *                   properties:
 *                     _id:
 *                       type: string
 *                       example: "6836de752d99a2d041409812"
 *                     name:
 *                       type: string
 *                       example: "Update campaign name"
 *                     status:
 *                       type: string
 *                       enum: [active, paused, completed, draft]
 *                       example: "active"
 *                     startDate:
 *                       type: string
 *                       format: date-time
 *                       example: "2026-01-08T00:00:00.000Z"
 *                     endDate:
 *                       type: string
 *                       format: date-time
 *                       example: "2026-01-08T23:59:59.000Z"
 *                     isLaunched:
 *                       type: boolean
 *                       example: true
 *                     isCampaignTimezone:
 *                       type: boolean
 *                       example: false
 *                     unOpenedEmailsCount:
 *                       type: number
 *                       example: 0
 *                     campainErrorEmailSent:
 *                       type: boolean
 *                       example: false
 *                     options:
 *                       type: object
 *                       properties:
 *                         emailAccounts:
 *                           type: array
 *                           items:
 *                             type: string
 *                           example: ["umangvariya77@gmail.com"]
 *                         linkedinAccounts:
 *                           type: array
 *                           items:
 *                             type: string
 *                           example: []
 *                         skipLinkedinStep:
 *                           type: boolean
 *                           example: true
 *                         stopOnReply:
 *                           type: boolean
 *                           example: true
 *                         stopOnAutoReply:
 *                           type: boolean
 *                           example: true
 *                         includeOOOReplies:
 *                           type: boolean
 *                           example: true
 *                         stopOnMultichannelReply:
 *                           type: boolean
 *                           example: false
 *                         trackOpen:
 *                           type: boolean
 *                           example: true
 *                         trackClickedLink:
 *                           type: boolean
 *                           example: false
 *                         dailyMaxLimit:
 *                           type: string
 *                           example: "20"
 *                         dailyConnectionLimit:
 *                           type: string
 *                           example: "10"
 *                         dailyMessageLimit:
 *                           type: string
 *                           example: "10"
 *                         dailyInMailLimit:
 *                           type: string
 *                           example: "10"
 *                         sendMessageImmediately:
 *                           type: boolean
 *                           example: false
 *                         messageScheduleTime:
 *                           type: number
 *                           example: 3
 *                         emailDelay:
 *                           type: number
 *                           example: 3
 *                         randomDelay:
 *                           type: number
 *                           example: 2
 *                         textOnly:
 *                           type: boolean
 *                           example: false
 *                         prioritizeLeads:
 *                           type: boolean
 *                           example: true
 *                         skipStep:
 *                           type: boolean
 *                           example: false
 *                     createdBy:
 *                       type: string
 *                       example: "67502c0f567a5a46df3e7eb8"
 *                     workspaceId:
 *                       type: string
 *                       example: "67502c0f567a5a46df3e7ec9"
 *                     unreadCount:
 *                       type: number
 *                       example: 0
 *                     activeSchedule:
 *                       type: array
 *                       items:
 *                         type: object
 *                         properties:
 *                           From:
 *                             type: string
 *                             format: date-time
 *                           To:
 *                             type: string
 *                             format: date-time
 *                           _id:
 *                             type: string
 *                       example: [
 *                         {
 *                           "From": "2026-01-08T04:30:00.000Z",
 *                           "To": "2026-01-08T17:30:00.000Z",
 *                           "_id": "695f4077c66cf48d6049ebaf"
 *                         },
 *                         {
 *                           "From": "2026-01-09T04:30:00.000Z",
 *                           "To": "2026-01-09T17:30:00.000Z",
 *                           "_id": "695f4077c66cf48d6049ebb0"
 *                         }
 *                       ]
 *                     createdAt:
 *                       type: string
 *                       format: date-time
 *                       example: "2025-05-28T09:59:17.499Z"
 *                     updatedAt:
 *                       type: string
 *                       format: date-time
 *                       example: "2026-01-16T04:28:51.654Z"
 *                     errorMsg:
 *                       type: string
 *                       example: ""
 *                     lastEmailSent:
 *                       type: string
 *                       format: date-time
 *                       example: "2026-01-08T05:27:16.934Z"
 *                     runUntilComplete:
 *                       type: boolean
 *                       example: false
 *                     startImmediately:
 *                       type: boolean
 *                       example: false
 *                     lastReactivationDate:
 *                       type: string
 *                       format: date-time
 *                       example: "2026-01-08T11:05:00.704Z"
 *                     linkedInError:
 *                       type: string
 *                       example: ""
 *                     id:
 *                       type: string
 *                       example: "6836de752d99a2d041409812"
 *       400:
 *         description: Invalid input - Missing or invalid campaign ID.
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
 *                   example: "Invalid campaign ID"
 *       401:
 *         description: Unauthorized - Authentication failed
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
 *         description: Campaign not found.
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
 *                   example: "Campaign not found"
 */
router.post('/launch', [authenticateApiKey, validateUpdateCampaign, perSecondLimiter], campaignApiController.campaignLaunch);
/**
 * @swagger
 * /v1/campaign/pause:
 *   post:
 *     tags:
 *       - Campaigns
 *     summary: Pause campaign
 *     description: Pause an active campaign to temporarily halt email sending. This allows you to make adjustments or assess performance before resuming the campaign.
 *     security:
 *       - ApiKeyAuth: []
 *     parameters:
 *       - name: x-api-key
 *         in: header
 *         required: true
 *         description: Your API key.
 *         schema:
 *           type: string
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required:
 *               - campaignId
 *             properties:
 *               campaignId:
 *                 type: string
 *                 description: The unique identifier of the campaign to pause. You can get it from the list endpoint or the URL when you have the campaign opened in the app.
 *                 example: "000000000000000000000000"
 *     responses:
 *       200:
 *         description: Successfully paused the campaign.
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
 *                   example: "Campaign paused successfully"
 *                 data:
 *                   type: object
 *                   properties:
 *                     _id:
 *                       type: string
 *                       example: "6836de752d99a2d041409812"
 *                     name:
 *                       type: string
 *                       example: "Update campaign name"
 *                     status:
 *                       type: string
 *                       enum: [active, paused, completed, draft]
 *                       example: "paused"
 *                     startDate:
 *                       type: string
 *                       format: date-time
 *                       example: "2026-01-08T00:00:00.000Z"
 *                     endDate:
 *                       type: string
 *                       format: date-time
 *                       example: "2026-01-08T23:59:59.000Z"
 *                     isLaunched:
 *                       type: boolean
 *                       example: true
 *                     isCampaignTimezone:
 *                       type: boolean
 *                       example: false
 *                     unOpenedEmailsCount:
 *                       type: number
 *                       example: 0
 *                     campainErrorEmailSent:
 *                       type: boolean
 *                       example: false
 *                     options:
 *                       type: object
 *                       properties:
 *                         emailAccounts:
 *                           type: array
 *                           items:
 *                             type: string
 *                           example: ["umangvariya77@gmail.com"]
 *                         linkedinAccounts:
 *                           type: array
 *                           items:
 *                             type: string
 *                           example: []
 *                         skipLinkedinStep:
 *                           type: boolean
 *                           example: true
 *                         stopOnReply:
 *                           type: boolean
 *                           example: true
 *                         stopOnAutoReply:
 *                           type: boolean
 *                           example: true
 *                         includeOOOReplies:
 *                           type: boolean
 *                           example: true
 *                         stopOnMultichannelReply:
 *                           type: boolean
 *                           example: false
 *                         trackOpen:
 *                           type: boolean
 *                           example: true
 *                         trackClickedLink:
 *                           type: boolean
 *                           example: false
 *                         dailyMaxLimit:
 *                           type: string
 *                           example: "20"
 *                         dailyConnectionLimit:
 *                           type: string
 *                           example: "10"
 *                         dailyMessageLimit:
 *                           type: string
 *                           example: "10"
 *                         dailyInMailLimit:
 *                           type: string
 *                           example: "10"
 *                         sendMessageImmediately:
 *                           type: boolean
 *                           example: false
 *                         messageScheduleTime:
 *                           type: number
 *                           example: 3
 *                         emailDelay:
 *                           type: number
 *                           example: 3
 *                         randomDelay:
 *                           type: number
 *                           example: 2
 *                         textOnly:
 *                           type: boolean
 *                           example: false
 *                         prioritizeLeads:
 *                           type: boolean
 *                           example: true
 *                         skipStep:
 *                           type: boolean
 *                           example: false
 *                     createdBy:
 *                       type: string
 *                       example: "67502c0f567a5a46df3e7eb8"
 *                     workspaceId:
 *                       type: string
 *                       example: "67502c0f567a5a46df3e7ec9"
 *                     unreadCount:
 *                       type: number
 *                       example: 0
 *                     activeSchedule:
 *                       type: array
 *                       items:
 *                         type: object
 *                         properties:
 *                           From:
 *                             type: string
 *                             format: date-time
 *                           To:
 *                             type: string
 *                             format: date-time
 *                           _id:
 *                             type: string
 *                       example: [
 *                         {
 *                           "From": "2026-01-08T04:30:00.000Z",
 *                           "To": "2026-01-08T17:30:00.000Z",
 *                           "_id": "695f4077c66cf48d6049ebaf"
 *                         },
 *                         {
 *                           "From": "2026-01-09T04:30:00.000Z",
 *                           "To": "2026-01-09T17:30:00.000Z",
 *                           "_id": "695f4077c66cf48d6049ebb0"
 *                         }
 *                       ]
 *                     createdAt:
 *                       type: string
 *                       format: date-time
 *                       example: "2025-05-28T09:59:17.499Z"
 *                     updatedAt:
 *                       type: string
 *                       format: date-time
 *                       example: "2026-01-16T04:30:56.799Z"
 *                     errorMsg:
 *                       type: string
 *                       example: ""
 *                     lastEmailSent:
 *                       type: string
 *                       format: date-time
 *                       example: "2026-01-08T05:27:16.934Z"
 *                     runUntilComplete:
 *                       type: boolean
 *                       example: false
 *                     startImmediately:
 *                       type: boolean
 *                       example: false
 *                     lastReactivationDate:
 *                       type: string
 *                       format: date-time
 *                       example: "2026-01-08T11:05:00.704Z"
 *                     linkedInError:
 *                       type: string
 *                       example: ""
 *                     id:
 *                       type: string
 *                       example: "6836de752d99a2d041409812"
 *       400:
 *         description: Invalid input - Missing or invalid campaign ID.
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
 *                   example: "Invalid campaign ID"
 *       401:
 *         description: Unauthorized - Authentication failed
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
 *         description: Campaign not found.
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
 *                   example: "Campaign not found"
 */
router.post('/pause', [authenticateApiKey, validateUpdateCampaign, perSecondLimiter], campaignApiController.campaignPause);

/**
 * @swagger
 * /v1/campaign/set/schedules:
 *   post:
 *     tags:
 *       - Campaigns
 *     summary: Set campaign schedule
 *     description: Set or update the schedule for a campaign, including start/end dates and daily sending windows.
 *     security:
 *       - ApiKeyAuth: []
 *     parameters:
 *       - name: x-api-key
 *         in: header
 *         required: true
 *         description: Your API key.
 *         schema:
 *           type: string
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required:
 *               - campaignId
 *             properties:
 *               campaignId:
 *                 type: string
 *                 description: The unique identifier of the campaign. You can get it from the list endpoint or the URL when you have the campaign opened in the app.
 *                 example: "000000000000000000000000"
 *               startDate:
 *                 type: string
 *                 format: MM-DD-YYYY
 *                 description: Start date of the campaign schedule.
 *                 example: "01-01-2027"
 *               endDate:
 *                 type: string
 *                 format: MM-DD-YYYY
 *                 description: End date of the campaign schedule.
 *                 example: "01-31-2027"
 *               schedules:
 *                 type: array
 *                 description: Array of schedule configurations defining when emails should be sent.
 *                 items:
 *                   type: object
 *                   properties:
 *                     name:
 *                       type: string
 *                       description: Name of the schedule.
 *                       example: "Monday to Friday - 8am to 5pm Eastern"
 *                     days:
 *                       type: object
 *                       description: Days of the week included in the schedule (1 = Monday, 2 = Tuesday, ..., 7 = Sunday).
 *                       additionalProperties:
 *                         type: boolean
 *                         description: Whether the schedule is active on this day.
 *                       example: 
 *                         1: true
 *                         2: true
 *                         3: true
 *                         4: true
 *                         5: true
 *                     timezone:
 *                       type: string
 *                       description: Timezone for the schedule (e.g., America/New_York, Europe/London).
 *                       example: "America/Detroit"
 *                     timing:
 *                       type: object
 *                       properties:
 *                         from:
 *                           type: string
 *                           description: Start time in HH:mm format (24-hour).
 *                           example: "08:00"
 *                         to:
 *                           type: string
 *                           description: End time in HH:mm format (24-hour).
 *                           example: "17:00"
 *                 example:
 *                   - name: "Monday to Friday - 8am to 5pm Eastern"
 *                     days: 
 *                       1: true
 *                       2: true
 *                       3: true
 *                       4: true
 *                       5: true
 *                     timezone: "America/Detroit"
 *                     timing: 
 *                       from: "08:00"
 *                       to: "17:00"
 *     responses:
 *       200:
 *         description: Successfully updated the campaign schedule.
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
 *                   example: "Campaign schedule updated successfully"
 *                 data:
 *                   type: object
 *                   properties:
 *                     _id:
 *                       type: string
 *                       example: "6836de752d99a2d041409812"
 *                     name:
 *                       type: string
 *                       example: "Update campaign name"
 *                     status:
 *                       type: string
 *                       enum: [active, paused, completed, draft]
 *                       example: "paused"
 *                     startDate:
 *                       type: string
 *                       format: date-time
 *                       description: Campaign start date in ISO 8601 format.
 *                       example: "2027-01-01T00:00:00.000Z"
 *                     endDate:
 *                       type: string
 *                       format: date-time
 *                       description: Campaign end date in ISO 8601 format.
 *                       example: "2027-01-31T00:00:00.000Z"
 *                     isLaunched:
 *                       type: boolean
 *                       example: true
 *                     isCampaignTimezone:
 *                       type: boolean
 *                       example: false
 *                     unOpenedEmailsCount:
 *                       type: number
 *                       example: 0
 *                     campainErrorEmailSent:
 *                       type: boolean
 *                       example: false
 *                     options:
 *                       type: object
 *                       properties:
 *                         emailAccounts:
 *                           type: array
 *                           items:
 *                             type: string
 *                           example: ["umangvariya77@gmail.com"]
 *                         linkedinAccounts:
 *                           type: array
 *                           items:
 *                             type: string
 *                           example: []
 *                         skipLinkedinStep:
 *                           type: boolean
 *                           example: true
 *                         stopOnReply:
 *                           type: boolean
 *                           example: true
 *                         stopOnAutoReply:
 *                           type: boolean
 *                           example: true
 *                         includeOOOReplies:
 *                           type: boolean
 *                           example: true
 *                         stopOnMultichannelReply:
 *                           type: boolean
 *                           example: false
 *                         trackOpen:
 *                           type: boolean
 *                           example: true
 *                         trackClickedLink:
 *                           type: boolean
 *                           example: false
 *                         dailyMaxLimit:
 *                           type: string
 *                           example: "20"
 *                         dailyConnectionLimit:
 *                           type: string
 *                           example: "10"
 *                         dailyMessageLimit:
 *                           type: string
 *                           example: "10"
 *                         dailyInMailLimit:
 *                           type: string
 *                           example: "10"
 *                         sendMessageImmediately:
 *                           type: boolean
 *                           example: false
 *                         messageScheduleTime:
 *                           type: number
 *                           example: 3
 *                         emailDelay:
 *                           type: number
 *                           example: 3
 *                         randomDelay:
 *                           type: number
 *                           example: 2
 *                         textOnly:
 *                           type: boolean
 *                           example: false
 *                         prioritizeLeads:
 *                           type: boolean
 *                           example: true
 *                         skipStep:
 *                           type: boolean
 *                           example: false
 *                     createdBy:
 *                       type: string
 *                       example: "67502c0f567a5a46df3e7eb8"
 *                     workspaceId:
 *                       type: string
 *                       example: "67502c0f567a5a46df3e7ec9"
 *                     unreadCount:
 *                       type: number
 *                       example: 0
 *                     activeSchedule:
 *                       type: array
 *                       description: Active sending schedule windows.
 *                       items:
 *                         type: object
 *                         properties:
 *                           From:
 *                             type: string
 *                             format: date-time
 *                           To:
 *                             type: string
 *                             format: date-time
 *                           _id:
 *                             type: string
 *                       example: [
 *                         {
 *                           "From": "2026-01-08T04:30:00.000Z",
 *                           "To": "2026-01-08T17:30:00.000Z",
 *                           "_id": "695f4077c66cf48d6049ebaf"
 *                         },
 *                         {
 *                           "From": "2026-01-09T04:30:00.000Z",
 *                           "To": "2026-01-09T17:30:00.000Z",
 *                           "_id": "695f4077c66cf48d6049ebb0"
 *                         }
 *                       ]
 *                     createdAt:
 *                       type: string
 *                       format: date-time
 *                       example: "2025-05-28T09:59:17.499Z"
 *                     updatedAt:
 *                       type: string
 *                       format: date-time
 *                       example: "2026-01-16T04:34:08.206Z"
 *                     errorMsg:
 *                       type: string
 *                       example: ""
 *                     lastEmailSent:
 *                       type: string
 *                       format: date-time
 *                       example: "2026-01-08T05:27:16.934Z"
 *                     runUntilComplete:
 *                       type: boolean
 *                       example: false
 *                     startImmediately:
 *                       type: boolean
 *                       example: false
 *                     lastReactivationDate:
 *                       type: string
 *                       format: date-time
 *                       example: "2026-01-08T11:05:00.704Z"
 *                     linkedInError:
 *                       type: string
 *                       example: ""
 *                     id:
 *                       type: string
 *                       example: "6836de752d99a2d041409812"
 *       400:
 *         description: Invalid input - Missing or invalid request parameters.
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
 *                   example: "Invalid schedule parameters"
 *       401:
 *         description: Unauthorized - Authentication failed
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
 *         description: Campaign not found.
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
 *                   example: "Campaign not found"
 */
router.post('/set/schedules', [authenticateApiKey, validateUpdateSchedule, perSecondLimiter], campaignApiController.updateSchedule);

/**
 * @swagger
 * /v1/campaign/create:
 *   post:
 *     tags:
 *       - Campaigns
 *     summary: Create new campaign
 *     description: Create a new campaign with the provided details such as campaign name and timezone.
 *     security:
 *       - ApiKeyAuth: []
 *     parameters:
 *       - name: x-api-key
 *         in: header
 *         required: true
 *         description: Your API key.
 *         schema:
 *           type: string
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             properties:
 *               name:
 *                 type: string
 *                 description: Name of the campaign.
 *                 example: "Summer Sale Campaign"
 *               timezone:
 *                 type: string
 *                 description: Timezone for the campaign (e.g., America/New_York, Europe/London, Asia/Tokyo).
 *                 example: "America/New_York"
 *     responses:
 *       201:
 *         description: Campaign created successfully.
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
 *                   example: "Campaign created successfully"
 *                 data:
 *                   type: object
 *                   properties:
 *                     campaignId:
 *                       type: string
 *                       description: The unique identifier of the newly created campaign.
 *                       example: "6969bf32298b01487ca19b88"
 *       400:
 *         description: Invalid input - Missing or invalid request parameters.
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
 *                   example: "Campaign not found"
 *       401:
 *         description: Unauthorized - Authentication failed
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
 *         description: Internal server error - Campaign creation failed.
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
 *                   example: "Campaign not creation failed"
 */

router.post('/create', [authenticateApiKey, validateCreateCampaign, perSecondLimiter], campaignApiController.createCampaign);

/**
 * @swagger
 * /v1/campaign/sequence-create:
 *   post:
 *     tags:
 *       - Campaigns
 *     summary: Create sequences for campaign
 *     description: Create a new campaign sequence with email or LinkedIn message content. You can specify the sequence type, subject, body content, and wait time between steps.
 *     security:
 *       - ApiKeyAuth: []
 *     parameters:
 *       - in: header
 *         name: x-api-key
 *         required: true
 *         schema:
 *           type: string
 *         description: Your API key for authentication.
 *         example: "your-api-key-here"
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             properties:
 *               campaign:
 *                 type: string
 *                 description: Campaign ID to which the sequence will be added.
 *                 example: "your-campaign-id-here"
 *               subject:
 *                 type: string
 *                 description: Subject line for the email sequence or message type identifier for LinkedIn.
 *                 example: "Regarding Our Services"
 *               body:
 *                 type: string
 *                 description: HTML content of the email or message body. Supports template variables like {{firstName}}, {{senderName}}, {{specificKeyIssue}}, etc.
 *                 example: "<div>Hello {{firstName}},<br/><br/>Working with professionals in your industry or position, a common obstacle is {{specificKeyIssue}}.<br/><br/>Throughout the year, we have aided several organizations in attaining their objectives, resulting in notable enhancements in operations, revenue growth, and productivity.<br/><br/>Should you face similar challenges, I would be delighted to explore suitable strategies with you.<br/><br/>Kind regards,<br/><br/>{{senderName}}</div>"
 *               type:
 *                 type: string
 *                 description: Type of sequence to create.
 *                 enum:
 *                   - email.scratch
 *                   - linkedin.connect
 *                   - linkedin.message
 *                   - linkedin.inmail
 *                 example: "email.scratch"
 *               waitDays:
 *                 type: integer
 *                 description: Number of days to wait before sending this sequence step. Defaults to 1 if not provided.
 *                 minimum: 1
 *                 default: 1
 *                 example: 3
 *             required:
 *               - campaign
 *               - subject
 *               - body
 *               - type
 *     responses:
 *       201:
 *         description: Sequence created successfully.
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
 *                   example: "Sequence created successfully."
 *                 data:
 *                   type: object
 *                   properties:
 *                     step:
 *                       type: number
 *                       description: The step number of the created sequence.
 *                       example: 2
 *                     sequence:
 *                       type: object
 *                       description: The created sequence object.
 *                       properties:
 *                         step:
 *                           type: number
 *                           example: 2
 *                         waitDays:
 *                           type: number
 *                           example: 3
 *                         campaign:
 *                           type: string
 *                           example: "6836de752d99a2d041409812"
 *                         createdBy:
 *                           type: string
 *                           example: "67502c0f567a5a46df3e7eb8"
 *                         _id:
 *                           type: string
 *                           example: "6969c06a350e7592e476b44c"
 *                         createdAt:
 *                           type: string
 *                           format: date-time
 *                           example: "2026-01-16T04:36:58.802Z"
 *                         updatedAt:
 *                           type: string
 *                           format: date-time
 *                           example: "2026-01-16T04:36:58.802Z"
 *                         __v:
 *                           type: number
 *                           example: 0
 *                         id:
 *                           type: string
 *                           example: "6969c06a350e7592e476b44c"
 *                     campaign:
 *                       type: string
 *                       description: The campaign ID to which the sequence was added.
 *                       example: "6836de752d99a2d041409812"
 *       400:
 *         description: Invalid input or validation error.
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
 *                   example: "A LinkedIn Invitation connection step has already been added to this campaign."
 *       401:
 *         description: Unauthorized - Authentication failed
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
 *         description: Workspace or Campaign not found.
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
 *                   example: "Workspace not found"
 *       500:
 *         description: Internal server error - Failed to process the request.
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
 *                   example: "Failed to process campaign sequence request"
 */

router.post('/sequence-create', [authenticateApiKey, validateCreateSequance, perSecondLimiter], campaignApiController.createCampaignSequences);

/**
 * @swagger
 * /v1/campaign/variants-create:
 *   post:
 *     tags:
 *       - Campaigns
 *     summary: Create variant for campaign sequence
 *     description: This endpoint helps you to create a new variant (A/B test version) for an existing campaign sequence. You can add multiple variants to test different email or message content.
 *     security:
 *       - ApiKeyAuth: []
 *     parameters:
 *       - in: header
 *         name: x-api-key
 *         required: true
 *         schema:
 *           type: string
 *         description: Your API key for authentication.
 *         example: "your-api-key-here"
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             properties:
 *               sequenceId:
 *                 type: string
 *                 description: Sequence ID to which the variant will be added.
 *                 example: "your-sequence-id-here"
 *               subject:
 *                 type: string
 *                 description: Subject line for the email variant or message type identifier for LinkedIn.
 *                 example: "Alternative Subject Line"
 *               body:
 *                 type: string
 *                 description: HTML content of the email or message body. Supports template variables like {{firstName}}, {{senderName}}, etc.
 *                 example: "<p>Hi {{firstName}},</p><p><br></p><p>I noticed you work in {{industry}} and thought you might be interested in our solution.</p><p><br></p><p>Best regards,</p><p>{{senderName}}</p>"
 *               type:
 *                 type: string
 *                 description: Type of sequence variant to create.
 *                 enum:
 *                   - email.scratch
 *                   - linkedin.connect
 *                   - linkedin.message
 *                   - linkedin.inmail
 *                 example: "email.scratch"
 *             required:
 *               - sequenceId
 *               - subject
 *               - body
 *               - type
 *     responses:
 *       200:
 *         description: Variant created successfully
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 status:
 *                   type: string
 *                   example: "success"
 *                 message:
 *                   type: string
 *                   example: "Variant created successfully"
 *                 data:
 *                   type: object
 *                   properties:
 *                     sequence:
 *                       type: object
 *                       description: Parent sequence object
 *                       properties:
 *                         _id:
 *                           type: string
 *                           example: "695f4817767b0c15919ccba2"
 *                         step:
 *                           type: number
 *                           example: 1
 *                         campaign:
 *                           type: string
 *                           example: "695f4817767b0c15919ccba1"
 *                     variant:
 *                       type: object
 *                       description: Created variant object
 *                       properties:
 *                         _id:
 *                           type: string
 *                           example: "695f4817767b0c15919ccba3"
 *                         name:
 *                           type: string
 *                           example: "B"
 *                         subject:
 *                           type: string
 *                           example: "Alternative Subject Line"
 *                         body:
 *                           type: string
 *                           example: "<p>Hi {{firstName}},</p>..."
 *                         type:
 *                           type: string
 *                           example: "email.scratch"
 *                     variantLabel:
 *                       type: string
 *                       description: Alphabetic label for the variant (A, B, C, etc.)
 *                       example: "B"
 *       400:
 *         description: Invalid input or validation error
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 status:
 *                   type: string
 *                   example: "fail"
 *                 message:
 *                   type: string
 *                   example: "Missing required parameters: sequenceId, body, subject, and type are required"
 *       401:
 *         description: Unauthorized - Invalid API Key
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 status:
 *                   type: string
 *                   example: "fail"
 *                 message:
 *                   type: string
 *                   example: "Invalid API Key"
 *       404:
 *         description: Workspace or Sequence not found
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 status:
 *                   type: string
 *                   example: "fail"
 *                 message:
 *                   type: string
 *                   example: "Sequence with ID 695f4817767b0c15919ccba2 not found."
 */

router.post('/variants-create', [authenticateApiKey, validateCreateVariants, perSecondLimiter], campaignApiController.createVariant);

/**
 * @swagger
 * /v1/campaign/sequences/{id}:
 *   put:
 *     tags:
 *       - Campaigns
 *     summary: Update campaign sequence wait days
 *     description: Update the wait days for a specific campaign sequence. This determines how many days to wait before executing this sequence step.
 *     security:
 *       - ApiKeyAuth: []
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema:
 *           type: string
 *         description: The sequence ID to update
 *         example: "695f4817767b0c15919ccba2"
 *       - in: header
 *         name: x-api-key
 *         required: true
 *         schema:
 *           type: string
 *         description: Your API key for authentication.
 *         example: "your-api-key-here"
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             properties:
 *               waitDays:
 *                 type: integer
 *                 description: Number of days to wait before sending this sequence step. Must be at least 1.
 *                 minimum: 1
 *                 example: 5
 *             required:
 *               - waitDays
 *     responses:
 *       200:
 *         description: Sequence updated successfully
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 status:
 *                   type: string
 *                   example: "success"
 *                 message:
 *                   type: string
 *                   example: "Sequence updated successfully"
 *                 data:
 *                   type: object
 *                   description: Updated sequence object
 *                   properties:
 *                     _id:
 *                       type: string
 *                       example: "695f4817767b0c15919ccba2"
 *                     step:
 *                       type: number
 *                       description: Sequence step number
 *                       example: 1
 *                     waitDays:
 *                       type: number
 *                       description: Updated wait days
 *                       example: 5
 *                     campaign:
 *                       type: string
 *                       description: Campaign ID
 *                       example: "695f4817767b0c15919ccba1"
 *                     createdBy:
 *                       type: string
 *                       example: "695f4817767b0c15919ccba0"
 *                     createdAt:
 *                       type: string
 *                       format: date-time
 *                       example: "2024-01-08T10:30:00.000Z"
 *                     updatedAt:
 *                       type: string
 *                       format: date-time
 *                       example: "2024-01-09T14:45:00.000Z"
 *       400:
 *         description: Invalid input or validation error
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 status:
 *                   type: string
 *                   example: "fail"
 *                 message:
 *                   type: string
 *                   example: "Wait days must be at least 1"
 *             examples:
 *               invalidWaitDays:
 *                 value:
 *                   status: "fail"
 *                   message: "Wait days must be at least 1"
 *               unauthorized:
 *                 value:
 *                   status: "fail"
 *                   message: "Unauthorized: Sequence does not belong to your workspace"
 *       401:
 *         description: Unauthorized - Invalid API Key
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 status:
 *                   type: string
 *                   example: "fail"
 *                 message:
 *                   type: string
 *                   example: "Invalid API Key"
 *       404:
 *         description: Sequence or Workspace not found
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 status:
 *                   type: string
 *                   example: "fail"
 *                 message:
 *                   type: string
 *                   example: "Sequence not found"
 *             examples:
 *               sequenceNotFound:
 *                 value:
 *                   status: "fail"
 *                   message: "Sequence not found"
 *               workspaceNotFound:
 *                 value:
 *                   status: "fail"
 *                   message: "Workspace not found"
 *       500:
 *         description: Internal server error
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 status:
 *                   type: string
 *                   example: "fail"
 *                 message:
 *                   type: string
 *                   example: "Internal server error"
 */

router.put('/sequences/:id', [authenticateApiKey, validateUpdateSequence, perSecondLimiter], campaignApiController.updateSequence);

/**
 * @swagger
 * /v1/campaign/sequences-delete:
 *   delete:
 *     tags:
 *       - Campaigns
 *     summary: Delete a campaign sequence
 *     description: Delete a specific campaign sequence along with all its variants. Remaining sequences will be automatically reordered.
 *     security:
 *       - ApiKeyAuth: []
 *     parameters:
 *       - in: header
 *         name: x-api-key
 *         required: true
 *         schema:
 *           type: string
 *         description: Your API key for authentication.
 *         example: "acf9b9d9fe52ecf8b0ec8ac88"
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             properties:
 *               sequenceId:
 *                 type: string
 *                 description: The sequence ID to delete
 *                 example: "695f4817767b0c15919ccba2"
 *             required:
 *               - sequenceId
 *     responses:
 *       200:
 *         description: Sequence deleted successfully
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 status:
 *                   type: string
 *                   example: "success"
 *                 message:
 *                   type: string
 *                   example: "Step 2 sequence deleted along with 3 variant(s) and 2 sequence step(s) reordered."
 *                 data:
 *                   type: object
 *                   properties:
 *                     sequence:
 *                       type: object
 *                       description: Deleted sequence object
 *                       properties:
 *                         _id:
 *                           type: string
 *                           example: "695f4817767b0c15919ccba2"
 *                         step:
 *                           type: number
 *                           example: 2
 *                         waitDays:
 *                           type: number
 *                           example: 3
 *                         campaign:
 *                           type: string
 *                           example: "695f4817767b0c15919ccba1"
 *                     deletedVariantsCount:
 *                       type: number
 *                       description: Number of variants deleted with this sequence
 *                       example: 3
 *                     warningMSG:
 *                       type: string
 *                       description: Warning message if sequences were reordered
 *                       example: "2 sequence step(s) reordered"
 *       400:
 *         description: Invalid input or validation error
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 status:
 *                   type: string
 *                   example: "fail"
 *                 message:
 *                   type: string
 *                   example: "Unauthorized: Sequence does not belong to your workspace"
 *             examples:
 *               unauthorized:
 *                 value:
 *                   status: "fail"
 *                   message: "Unauthorized: Sequence does not belong to your workspace"
 *               missingSequenceId:
 *                 value:
 *                   error: "Sequence ID is required"
 *       401:
 *         description: Unauthorized - Invalid API Key
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 status:
 *                   type: string
 *                   example: "fail"
 *                 message:
 *                   type: string
 *                   example: "Invalid API Key"
 *       404:
 *         description: Sequence or Workspace not found
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 status:
 *                   type: string
 *                   example: "fail"
 *                 message:
 *                   type: string
 *                   example: "Sequence not found"
 *             examples:
 *               sequenceNotFound:
 *                 value:
 *                   status: "fail"
 *                   message: "Sequence not found"
 *               workspaceNotFound:
 *                 value:
 *                   status: "fail"
 *                   message: "Workspace not found"
 *       500:
 *         description: Internal server error
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 status:
 *                   type: string
 *                   example: "fail"
 *                 message:
 *                   type: string
 *                   example: "Internal server error"
 */
router.delete('/sequences-delete', [authenticateApiKey, validateDeleteSequence, perSecondLimiter], campaignApiController.deleteSequence);

/**
 * @swagger
 * /v1/campaign/variants-delete:
 *   delete:
 *     tags:
 *       - Campaigns
 *     summary: Delete a sequence variant
 *     description: Delete a specific variant from a sequence. Cannot delete the last remaining variant. Remaining variants will be automatically reordered alphabetically (A, B, C, etc.).
 *     security:
 *       - ApiKeyAuth: []
 *     parameters:
 *       - in: header
 *         name: x-api-key
 *         required: true
 *         schema:
 *           type: string
 *         description: Your API key for authentication.
 *         example: "acf9b9d9fe52ecf8b0ec8ac88"
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             properties:
 *               variantId:
 *                 type: string
 *                 description: The variant ID to delete
 *                 example: "695f4817767b0c15919ccba3"
 *             required:
 *               - variantId
 *     responses:
 *       200:
 *         description: Variant deleted successfully
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 status:
 *                   type: string
 *                   example: "success"
 *                 message:
 *                   type: string
 *                   example: "Variant deleted successfully"
 *                 data:
 *                   type: object
 *                   properties:
 *                     variant:
 *                       type: object
 *                       description: Deleted variant object
 *                       properties:
 *                         _id:
 *                           type: string
 *                           example: "695f4817767b0c15919ccba3"
 *                         name:
 *                           type: string
 *                           example: "B"
 *                         subject:
 *                           type: string
 *                           example: "Alternative Subject"
 *                         body:
 *                           type: string
 *                           example: "<p>Email content...</p>"
 *                         type:
 *                           type: string
 *                           example: "email.scratch"
 *                         sequenceId:
 *                           type: string
 *                           example: "695f4817767b0c15919ccba2"
 *                     sequence:
 *                       type: object
 *                       description: Parent sequence object
 *                       properties:
 *                         _id:
 *                           type: string
 *                           example: "695f4817767b0c15919ccba2"
 *                         step:
 *                           type: number
 *                           example: 1
 *                         campaign:
 *                           type: string
 *                           example: "695f4817767b0c15919ccba1"
 *                     remainingVariantsCount:
 *                       type: number
 *                       description: Number of variants remaining after deletion
 *                       example: 2
 *       400:
 *         description: Invalid input, validation error, or cannot delete last variant
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 status:
 *                   type: string
 *                   example: "fail"
 *                 message:
 *                   type: string
 *                   example: "Cannot delete the last variant. At least one variant must remain in the sequence."
 *             examples:
 *               lastVariant:
 *                 value:
 *                   status: "fail"
 *                   message: "Cannot delete the last variant. At least one variant must remain in the sequence."
 *               unauthorized:
 *                 value:
 *                   status: "fail"
 *                   message: "Unauthorized: Variant does not belong to your workspace"
 *               missingVariantId:
 *                 value:
 *                   error: "Variant ID is required"
 *       401:
 *         description: Unauthorized - Invalid API Key
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 status:
 *                   type: string
 *                   example: "fail"
 *                 message:
 *                   type: string
 *                   example: "Invalid API Key"
 *       404:
 *         description: Variant, Sequence, or Workspace not found
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 status:
 *                   type: string
 *                   example: "fail"
 *                 message:
 *                   type: string
 *                   example: "Variant not found"
 *             examples:
 *               variantNotFound:
 *                 value:
 *                   status: "fail"
 *                   message: "Variant not found"
 *               sequenceNotFound:
 *                 value:
 *                   status: "fail"
 *                   message: "Associated sequence not found"
 *               workspaceNotFound:
 *                 value:
 *                   status: "fail"
 *                   message: "Workspace not found"
 *       500:
 *         description: Internal server error
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 status:
 *                   type: string
 *                   example: "fail"
 *                 message:
 *                   type: string
 *                   example: "Internal server error"
 */
router.delete('/variants-delete', [authenticateApiKey, validateDeleteVariant, perSecondLimiter], campaignApiController.deleteVariant);

export default router;