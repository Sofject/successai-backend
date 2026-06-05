import express from 'express';
import * as accountsApiController from "./accountApi.controller.js";
import authenticateApiKey from '../../common/middleware/authenticateApiKey.js';
import { validateGetAccounts, validateGetAccountEmail, validateEnableAndPauseWarmup, validateVital } from './accountApi.validator.js';
import perSecondLimiter from '../../common/middleware/rateLimit.js';


const router = express.Router();
/**
 * @swagger
 * tags:
 *   - name: Accounts
 *     description: The account endpoints allow you to interact with your sending accounts. See below for details.
 *
 * /v1/account/list:
 *   get:
 *     tags:
 *       - Accounts
 *     summary: List accounts
 *     description: This endpoint fetch a paginated list of accounts associated with the provided API key.
 *     security:
 *       - ApiKeyAuth: []
 *     parameters:
 *       - name: x-api-key
 *         in: header
 *         required: true
 *         description: Your API key.
 *         schema:
 *           type: string
 *       - in: query
 *         name: skip
 *         description: Used for pagination
 *         required: false
 *         schema:
 *           type: integer
 *           format: int32
 *       - in: query
 *         name: limit
 *         description: Used for pagination (max 50)
 *         required: false
 *         schema:
 *           type: integer
 *           format: int32
 *     responses:
 *       200:
 *         description: A paginated list of accounts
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
 *                   example: "Accounts fetched successfully"
 *                 data:
 *                   type: array
 *                   description: List of accounts retrieved
 *                   items:
 *                     type: object
 *                     properties:
 *                       _id:
 *                         type: string
 *                         description: Unique account identifier
 *                         example: "6836e12d2d99a2d0416c0260"
 *                       id:
 *                         type: string
 *                         description: Account ID
 *                         example: "6836e12d2d99a2d0416c0260"
 *                       emailEngineAccountId:
 *                         type: string
 *                         description: Email engine account identifier
 *                         example: "a56f2139-30a7-4158-858f-a8e2543eff55"
 *                       email:
 *                         type: string
 *                         description: Account email address
 *                         example: "john.smith@example.com"
 *                       provider:
 *                         type: string
 *                         description: Email provider type
 *                         example: "custom_imap_smtp"
 *                       domain:
 *                         type: string
 *                         description: Email domain
 *                         example: "example.com"
 *                       status:
 *                         type: string
 *                         description: Connection status of the account
 *                         example: "connected"
 *                       eEngineStatus:
 *                         type: string
 *                         description: Email engine connection status
 *                         example: "connected"
 *                       isVerified:
 *                         type: boolean
 *                         description: Whether the account is verified
 *                         example: true
 *                       deleted:
 *                         type: boolean
 *                         description: Whether the account is deleted
 *                         example: false
 *                       workspaceId:
 *                         type: string
 *                         description: Associated workspace identifier
 *                         example: "67502c0f567a5a46df3e7ec9"
 *                       connectionWith:
 *                         type: string
 *                         description: Connection identifier
 *                         example: "660bda6c35002ff627aaa3b8"
 *                       unreadCount:
 *                         type: integer
 *                         description: Number of unread emails
 *                         example: 5
 *                       freeUserOtherAccounts:
 *                         type: boolean
 *                         description: Indicates if user has other free accounts
 *                         example: false
 *                       migrated:
 *                         type: boolean
 *                         description: Migration status
 *                         example: true
 *                       correctedTls:
 *                         type: boolean
 *                         description: TLS correction status
 *                         example: false
 *                       iFrame:
 *                         type: boolean
 *                         description: iFrame usage status
 *                         example: false
 *                       eEngineDeletion:
 *                         type: boolean
 *                         description: Email engine deletion flag
 *                         example: false
 *                       partnerAccountId:
 *                         type: string
 *                         nullable: true
 *                         description: Partner account identifier
 *                         example: null
 *                       accountError:
 *                         type: string
 *                         description: Any error associated with the account
 *                         example: ""
 *                       tags:
 *                         type: array
 *                         description: Tags associated with the account
 *                         items:
 *                           type: string
 *                         example: []
 *                       createdAt:
 *                         type: string
 *                         format: date-time
 *                         description: Account creation timestamp
 *                         example: "2024-03-15T08:30:00.000Z"
 *                       updatedAt:
 *                         type: string
 *                         format: date-time
 *                         description: Last update timestamp
 *                         example: "2024-11-20T12:45:30.000Z"
 *                       name:
 *                         type: object
 *                         properties:
 *                           first:
 *                             type: string
 *                             description: First name of the account owner
 *                             example: "John"
 *                           last:
 *                             type: string
 *                             description: Last name of the account owner
 *                             example: "Smith"
 *                       campaign:
 *                         type: object
 *                         properties:
 *                           dailyLimit:
 *                             type: integer
 *                             description: Daily campaign email limit
 *                             example: 75
 *                           waitTime:
 *                             type: integer
 *                             description: Wait time between emails
 *                             example: 2
 *                       customDomain:
 *                         type: object
 *                         properties:
 *                           isEnable:
 *                             type: boolean
 *                             description: Whether custom domain is enabled
 *                             example: false
 *                       warmup:
 *                         type: object
 *                         properties:
 *                           status:
 *                             type: string
 *                             description: Warmup status
 *                             example: "active"
 *                           warmupDisable:
 *                             type: boolean
 *                             description: Whether warmup is disabled
 *                             example: false
 *                           softBounceCount:
 *                             type: integer
 *                             description: Soft bounce count
 *                             example: 0
 *                           warmupBounceCount:
 *                             type: integer
 *                             description: Warmup bounce count
 *                             example: 0
 *                           warmupRejectTotal:
 *                             type: integer
 *                             description: Total warmup rejections
 *                             example: 0
 *                           filterTag:
 *                             type: string
 *                             description: Filter tag for warmup
 *                             example: "B723G82E"
 *                           basicSetting:
 *                             type: object
 *                             properties:
 *                               increasePerDay:
 *                                 type: integer
 *                                 description: Daily warmup increase amount
 *                                 example: 2
 *                               slowWarmupDisabled:
 *                                 type: boolean
 *                                 description: Whether slow warmup is disabled
 *                                 example: false
 *                               limitPerDay:
 *                                 type: integer
 *                                 description: Warmup limit per day
 *                                 example: 30
 *                               replyRate:
 *                                 type: integer
 *                                 description: Reply rate percentage
 *                                 example: 40
 *                               alertBlock:
 *                                 type: boolean
 *                                 description: Whether block alerts are enabled
 *                                 example: true
 *                           advanceSetting:
 *                             type: object
 *                             properties:
 *                               weekdayOnly:
 *                                 type: boolean
 *                                 description: Warmup on weekdays only
 *                                 example: false
 *                               readEmulation:
 *                                 type: boolean
 *                                 description: Read emulation enabled
 *                                 example: true
 *                               customTrackingDomain:
 *                                 type: boolean
 *                                 description: Custom tracking domain enabled
 *                                 example: false
 *                               openRate:
 *                                 type: integer
 *                                 description: Email open rate percentage
 *                                 example: 100
 *                               spamProtectionRate:
 *                                 type: integer
 *                                 description: Spam protection rate percentage
 *                                 example: 100
 *                               markImportantRate:
 *                                 type: integer
 *                                 description: Mark as important rate percentage
 *                                 example: 100
 *                       deliveryTest:
 *                         type: object
 *                         properties:
 *                           retry:
 *                             type: integer
 *                             description: Number of delivery test retries
 *                             example: 1
 *                           deliveryTestId:
 *                             type: string
 *                             description: Delivery test identifier
 *                             example: "b35d880e-dd27-53fc-b6g9-83f2c49f135f"
 *                           timeStamp:
 *                             type: string
 *                             format: date-time
 *                             description: Delivery test timestamp
 *                             example: "2024-06-12T14:25:10.123Z"
 *                       imap:
 *                         type: object
 *                         properties:
 *                           username:
 *                             type: string
 *                             description: IMAP username
 *                             example: "john.smith@example.com"
 *                           host:
 *                             type: string
 *                             description: IMAP host address
 *                             example: "imap.example.com"
 *                           port:
 *                             type: integer
 *                             description: IMAP port number
 *                             example: 993
 *                       smtp:
 *                         type: object
 *                         properties:
 *                           username:
 *                             type: string
 *                             description: SMTP username
 *                             example: "john.smith@example.com"
 *                           host:
 *                             type: string
 *                             description: SMTP host address
 *                             example: "smtp.example.com"
 *                           port:
 *                             type: integer
 *                             description: SMTP port number
 *                             example: 587
 *                       __v:
 *                         type: integer
 *                         description: Version key
 *                         example: 0
 *             example:
 *               status: "success"
 *               success: true
 *               message: "Accounts fetched successfully"
 *               data:
 *                 - _id: "6836e12d2d99a2d0416c0260"
 *                   id: "6836e12d2d99a2d0416c0260"
 *                   emailEngineAccountId: "a56f2139-30a7-4158-858f-a8e2543eff55"
 *                   email: "john.smith@example.com"
 *                   provider: "custom_imap_smtp"
 *                   domain: "example.com"
 *                   status: "connected"
 *                   eEngineStatus: "connected"
 *                   isVerified: true
 *                   deleted: false
 *                   workspaceId: "67502c0f567a5a46df3e7ec9"
 *                   connectionWith: "660bda6c35002ff627aaa3b8"
 *                   unreadCount: 5
 *                   freeUserOtherAccounts: false
 *                   migrated: true
 *                   correctedTls: false
 *                   iFrame: false
 *                   eEngineDeletion: false
 *                   partnerAccountId: null
 *                   accountError: ""
 *                   tags: []
 *                   createdAt: "2024-03-15T08:30:00.000Z"
 *                   updatedAt: "2024-11-20T12:45:30.000Z"
 *                   name:
 *                     first: "John"
 *                     last: "Smith"
 *                   campaign:
 *                     dailyLimit: 75
 *                     waitTime: 2
 *                   customDomain:
 *                     isEnable: false
 *                   warmup:
 *                     status: "active"
 *                     warmupDisable: false
 *                     softBounceCount: 0
 *                     warmupBounceCount: 0
 *                     warmupRejectTotal: 0
 *                     filterTag: "B723G82E"
 *                     basicSetting:
 *                       increasePerDay: 2
 *                       slowWarmupDisabled: false
 *                       limitPerDay: 30
 *                       replyRate: 40
 *                       alertBlock: true
 *                     advanceSetting:
 *                       weekdayOnly: false
 *                       readEmulation: true
 *                       customTrackingDomain: false
 *                       openRate: 100
 *                       spamProtectionRate: 100
 *                       markImportantRate: 100
 *                   deliveryTest:
 *                     retry: 1
 *                     deliveryTestId: "b35d880e-dd27-53fc-b6g9-83f2c49f135f"
 *                     timeStamp: "2024-06-12T14:25:10.123Z"
 *                   imap:
 *                     username: "john.smith@example.com"
 *                     host: "imap.example.com"
 *                     port: 993
 *                   smtp:
 *                     username: "john.smith@example.com"
 *                     host: "smtp.example.com"
 *                     port: 587
 *                   __v: 0
 *                 - _id: "7947f23e3e00b3e1527d1371"
 *                   id: "7947f23e3e00b3e1527d1371"
 *                   emailEngineAccountId: "c67g3240-41b8-5269-969g-b9f3654fgg66"
 *                   email: "jane.doe@company.com"
 *                   provider: "custom_imap_smtp"
 *                   domain: "company.com"
 *                   status: "connected"
 *                   eEngineStatus: "connected"
 *                   isVerified: true
 *                   deleted: false
 *                   workspaceId: "67502c0f567a5a46df3e7ec9"
 *                   connectionWith: "660bda6c35002ff627aaa3b8"
 *                   unreadCount: 12
 *                   freeUserOtherAccounts: false
 *                   migrated: true
 *                   correctedTls: true
 *                   iFrame: false
 *                   eEngineDeletion: false
 *                   partnerAccountId: null
 *                   accountError: ""
 *                   tags: ["sales", "primary"]
 *                   createdAt: "2024-02-20T10:15:00.000Z"
 *                   updatedAt: "2024-11-22T09:20:45.000Z"
 *                   name:
 *                     first: "Jane"
 *                     last: "Doe"
 *                   campaign:
 *                     dailyLimit: 100
 *                     waitTime: 1
 *                   customDomain:
 *                     isEnable: true
 *                   warmup:
 *                     status: "paused"
 *                     warmupDisable: false
 *                     softBounceCount: 2
 *                     warmupBounceCount: 1
 *                     warmupRejectTotal: 0
 *                     filterTag: "C834H93F"
 *                     basicSetting:
 *                       increasePerDay: 3
 *                       slowWarmupDisabled: true
 *                       limitPerDay: 50
 *                       replyRate: 35
 *                       alertBlock: true
 *                     advanceSetting:
 *                       weekdayOnly: true
 *                       readEmulation: false
 *                       customTrackingDomain: true
 *                       openRate: 95
 *                       spamProtectionRate: 100
 *                       markImportantRate: 80
 *                   deliveryTest:
 *                     retry: 2
 *                     deliveryTestId: "d46e991f-ee38-64gd-c7h0-94g3d50g246g"
 *                     timeStamp: "2024-07-18T16:40:25.456Z"
 *                   imap:
 *                     username: "jane.doe@company.com"
 *                     host: "imap.company.com"
 *                     port: 993
 *                   smtp:
 *                     username: "jane.doe@company.com"
 *                     host: "smtp.company.com"
 *                     port: 465
 *                   __v: 0
 *       400:
 *         description: Invalid request parameters
 *       404:
 *         description: Accounts not found
 *       500:
 *         description: Server error
 */
router.get('/list', [authenticateApiKey, validateGetAccounts, perSecondLimiter], accountsApiController.getAccountsList);

/**
 * @swagger
 * /v1/account/status:
 *   get:
 *     tags:
 *       - Accounts
 *     summary: Get account status
 *     description: Fetch the current status, including the warm-up status, of an account by its email.
 *     security:
 *       - ApiKeyAuth: []
 *     parameters:
 *       - name: x-api-key
 *         in: header
 *         required: true
 *         description: Your API key.
 *         schema:
 *           type: string
 *       - in: query
 *         name: email
 *         description: The email of the account for which you want to retrieve the status.
 *         required: true
 *         schema:
 *           type: string
 *           example: "abc@xyz.com"
 *     responses:
 *       200:
 *         description: Successfully retrieved the account status.
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 status:
 *                   type: string
 *                   description: The status of the response.
 *                   example: "success"
 *                 success:
 *                   type: boolean
 *                   description: Indicates whether the request was successful.
 *                   example: true
 *                 message:
 *                   type: string
 *                   description: A descriptive message about the response.
 *                   example: "Accounts status fetched successfully"
 *                 data:
 *                   type: object
 *                   description: The account status data.
 *                   properties:
 *                     account:
 *                       type: string
 *                       description: The email of the account.
 *                       example: "example@gmail.com"
 *                     status:
 *                       type: string
 *                       description: The current operational status of the account.
 *                       enum: [connected, disconnected, active, inactive]
 *                       example: "connected"
 *                     warmupStatus:
 *                       type: string
 *                       description: The warm-up status of the account.
 *                       enum: [enabled, disabled, paused]
 *                       example: "enabled"
 *       400:
 *         description: The request parameters are invalid.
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
 *       404:
 *         description: The account with the specified email was not found.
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
 *                   example: "Account not found"
 *       500:
 *         description: An internal server error occurred.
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
 *                   example: "Account not found"
 */

router.get('/status', [authenticateApiKey, validateGetAccountEmail, perSecondLimiter], accountsApiController.getAccountStatus);

/**
 * @swagger
 * /v1/account/vitals:
 *   post:
 *     tags:
 *       - Accounts
 *     summary: Check account vitals
 *     description: This endpoint allows you to quickly check if the MX, SPF, DKIM, and DMARC records have been properly set for a list of domains.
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
 *               - accounts
 *             properties:
 *               accounts:
 *                 type: array
 *                 description: List of account email addresses to retrieve vitals for
 *                 items:
 *                   type: string
 *                   example: "test@successai.com"
 *     responses:
 *       200:
 *         description: DNS Vitals of accounts retrieved successfully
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
 *                   example: "Details fetched successfully"
 *                 data:
 *                   type: object
 *                   properties:
 *                     successList:
 *                       type: array
 *                       description: List of accounts with successful DNS vitals
 *                       items:
 *                         type: object
 *                         properties:
 *                           domain:
 *                             type: string
 *                             description: Domain name
 *                             example: "example.com"
 *                           mx:
 *                             type: boolean
 *                             description: Indicates if MX record is valid
 *                             example: true
 *                           spf:
 *                             type: boolean
 *                             description: Indicates if SPF record is valid
 *                             example: true
 *                           dkim:
 *                             type: string
 *                             description: DKIM provider or status
 *                             example: "google"
 *                           dmarc:
 *                             type: boolean
 *                             description: Indicates if DMARC record is valid
 *                             example: true
 *                     failureList:
 *                       type: array
 *                       description: List of accounts with failed DNS vitals
 *                       items:
 *                         type: object
 *                         properties:
 *                           domain:
 *                             type: string
 *                             description: Domain name
 *                             example: "testdomain.org"
 *                           mx:
 *                             type: boolean
 *                             description: Indicates if MX record is valid
 *                             example: false
 *                           spf:
 *                             type: boolean
 *                             description: Indicates if SPF record is valid
 *                             example: false
 *                           dkim:
 *                             type: string
 *                             description: DKIM provider or status
 *                             example: "N/A"
 *                           dmarc:
 *                             type: boolean
 *                             description: Indicates if DMARC record is valid
 *                             example: false
 *             example:
 *               status: "success"
 *               success: true
 *               message: "Details fetched successfully"
 *               data:
 *                 successList:
 *                   - domain: "example.com"
 *                     mx: true
 *                     spf: true
 *                     dkim: "google"
 *                     dmarc: true
 *                   - domain: "company.com"
 *                     mx: true
 *                     spf: true
 *                     dkim: "microsoft"
 *                     dmarc: true
 *                 failureList:
 *                   - domain: "testdomain.org"
 *                     mx: false
 *                     spf: false
 *                     dkim: "N/A"
 *                     dmarc: false
 *       400:
 *         description: Invalid request body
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
 *                   example: "Invalid request body"
 *       404:
 *         description: DNS Vitals not found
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
 *                   example: "DNS Vitals not found"
 *       500:
 *         description: Server error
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
 *                   example: "Account not found"
 */
router.post('/vitals', [authenticateApiKey, validateVital, perSecondLimiter], accountsApiController.getAccountVitals);

/**
 * @swagger
 * /v1/account/warmup/enable:
 *   post:
 *     tags:
 *       - Accounts
 *     summary: Enable warmup
 *     description: This endpoint enables the warmup process for the specified account.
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
 *               - email
 *             properties:
 *               email:
 *                 type: string
 *                 description: Email address of the account to enable warmup for
 *                 example: "abc@successai.com"
 *     responses:
 *       200:
 *         description: Warmup enabled successfully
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
 *                   example: "Warmup enabled successfully"
 *                 data:
 *                   type: object
 *                   description: Complete updated account information
 *                   properties:
 *                     _id:
 *                       type: string
 *                       description: Unique account identifier
 *                       example: "7a47f34g4f11c4f2638e1482"
 *                     id:
 *                       type: string
 *                       description: Account ID
 *                       example: "7a47f34g4f11c4f2638e1482"
 *                     emailEngineAccountId:
 *                       type: string
 *                       description: Email engine account identifier
 *                       example: "b67h4251-52c9-6370-a70h-c0g4765ghh77"
 *                     email:
 *                       type: string
 *                       description: Account email address
 *                       example: "john.smith@example.com"
 *                     provider:
 *                       type: string
 *                       description: Email provider type
 *                       example: "custom_imap_smtp"
 *                     domain:
 *                       type: string
 *                       description: Email domain
 *                       example: "example.com"
 *                     status:
 *                       type: string
 *                       description: Connection status of the account
 *                       example: "connected"
 *                     eEngineStatus:
 *                       type: string
 *                       description: Email engine connection status
 *                       example: "connected"
 *                     isVerified:
 *                       type: boolean
 *                       description: Whether the account is verified
 *                       example: true
 *                     deleted:
 *                       type: boolean
 *                       description: Whether the account is deleted
 *                       example: false
 *                     workspaceId:
 *                       type: string
 *                       description: Associated workspace identifier
 *                       example: "78613d1g678b6b57eg4f8fda"
 *                     connectionWith:
 *                       type: string
 *                       description: Connection identifier
 *                       example: "771ceb7d46113gg738bbb4c9"
 *                     unreadCount:
 *                       type: integer
 *                       description: Number of unread emails
 *                       example: 0
 *                     freeUserOtherAccounts:
 *                       type: boolean
 *                       description: Indicates if user has other free accounts
 *                       example: false
 *                     migrated:
 *                       type: boolean
 *                       description: Migration status
 *                       example: true
 *                     correctedTls:
 *                       type: boolean
 *                       description: TLS correction status
 *                       example: false
 *                     iFrame:
 *                       type: boolean
 *                       description: iFrame usage status
 *                       example: false
 *                     eEngineDeletion:
 *                       type: boolean
 *                       description: Email engine deletion flag
 *                       example: false
 *                     partnerAccountId:
 *                       type: string
 *                       nullable: true
 *                       description: Partner account identifier
 *                       example: null
 *                     accountError:
 *                       type: string
 *                       description: Any error associated with the account
 *                       example: ""
 *                     tags:
 *                       type: array
 *                       description: Tags associated with the account
 *                       items:
 *                         type: string
 *                       example: []
 *                     createdAt:
 *                       type: string
 *                       format: date-time
 *                       description: Account creation timestamp
 *                       example: "2024-06-10T12:25:15.123Z"
 *                     updatedAt:
 *                       type: string
 *                       format: date-time
 *                       description: Last update timestamp
 *                       example: "2025-01-15T08:30:45.678Z"
 *                     __v:
 *                       type: integer
 *                       description: Version key
 *                       example: 0
 *                     name:
 *                       type: object
 *                       properties:
 *                         first:
 *                           type: string
 *                           description: First name of the account owner
 *                           example: "John"
 *                         last:
 *                           type: string
 *                           description: Last name of the account owner
 *                           example: "Smith"
 *                     campaign:
 *                       type: object
 *                       properties:
 *                         dailyLimit:
 *                           type: integer
 *                           description: Daily campaign email limit
 *                           example: 75
 *                         waitTime:
 *                           type: integer
 *                           description: Wait time between emails
 *                           example: 2
 *                     customDomain:
 *                       type: object
 *                       properties:
 *                         isEnable:
 *                           type: boolean
 *                           description: Whether custom domain is enabled
 *                           example: false
 *                     warmup:
 *                       type: object
 *                       properties:
 *                         status:
 *                           type: string
 *                           description: Current warmup status (enabled after this operation)
 *                           example: "enabled"
 *                         warmupDisable:
 *                           type: boolean
 *                           description: Whether warmup is disabled
 *                           example: false
 *                         softBounceCount:
 *                           type: integer
 *                           description: Soft bounce count
 *                           example: 0
 *                         warmupBounceCount:
 *                           type: integer
 *                           description: Warmup bounce count
 *                           example: 0
 *                         warmupRejectTotal:
 *                           type: integer
 *                           description: Total warmup rejections
 *                           example: 0
 *                         filterTag:
 *                           type: string
 *                           description: Filter tag for warmup
 *                           example: "C834H94F"
 *                         basicSetting:
 *                           type: object
 *                           properties:
 *                             increasePerDay:
 *                               type: integer
 *                               description: Daily warmup increase amount
 *                               example: 2
 *                             slowWarmupDisabled:
 *                               type: boolean
 *                               description: Whether slow warmup is disabled
 *                               example: false
 *                             limitPerDay:
 *                               type: integer
 *                               description: Warmup limit per day
 *                               example: 25
 *                             replyRate:
 *                               type: integer
 *                               description: Reply rate percentage
 *                               example: 35
 *                             alertBlock:
 *                               type: boolean
 *                               description: Whether block alerts are enabled
 *                               example: true
 *                         advanceSetting:
 *                           type: object
 *                           properties:
 *                             weekdayOnly:
 *                               type: boolean
 *                               description: Warmup on weekdays only
 *                               example: false
 *                             readEmulation:
 *                               type: boolean
 *                               description: Read emulation enabled
 *                               example: true
 *                             customTrackingDomain:
 *                               type: boolean
 *                               description: Custom tracking domain enabled
 *                               example: false
 *                             openRate:
 *                               type: integer
 *                               description: Email open rate percentage
 *                               example: 100
 *                             spamProtectionRate:
 *                               type: integer
 *                               description: Spam protection rate percentage
 *                               example: 100
 *                             markImportantRate:
 *                               type: integer
 *                               description: Mark as important rate percentage
 *                               example: 100
 *                     deliveryTest:
 *                       type: object
 *                       properties:
 *                         retry:
 *                           type: integer
 *                           description: Number of delivery test retries
 *                           example: 1
 *                         deliveryTestId:
 *                           type: string
 *                           description: Delivery test identifier
 *                           example: "d46f991g-ff49-75he-d8i1-a5h4f61h357h"
 *                         timeStamp:
 *                           type: string
 *                           format: date-time
 *                           description: Delivery test timestamp
 *                           example: "2024-07-20T16:35:12.456Z"
 *                     imap:
 *                       type: object
 *                       properties:
 *                         username:
 *                           type: string
 *                           description: IMAP username
 *                           example: "john.smith@example.com"
 *                         host:
 *                           type: string
 *                           description: IMAP host address
 *                           example: "imap.example.com"
 *                         port:
 *                           type: integer
 *                           description: IMAP port number
 *                           example: 993
 *                     smtp:
 *                       type: object
 *                       properties:
 *                         username:
 *                           type: string
 *                           description: SMTP username
 *                           example: "john.smith@example.com"
 *                         host:
 *                           type: string
 *                           description: SMTP host address
 *                           example: "smtp.example.com"
 *                         port:
 *                           type: integer
 *                           description: SMTP port number
 *                           example: 587
 *             example:
 *               status: "success"
 *               success: true
 *               message: "Warmup enabled successfully"
 *               data:
 *                 _id: "7a47f34g4f11c4f2638e1482"
 *                 id: "7a47f34g4f11c4f2638e1482"
 *                 emailEngineAccountId: "b67h4251-52c9-6370-a70h-c0g4765ghh77"
 *                 email: "john.smith@example.com"
 *                 provider: "custom_imap_smtp"
 *                 domain: "example.com"
 *                 status: "connected"
 *                 eEngineStatus: "connected"
 *                 isVerified: true
 *                 deleted: false
 *                 workspaceId: "78613d1g678b6b57eg4f8fda"
 *                 connectionWith: "771ceb7d46113gg738bbb4c9"
 *                 unreadCount: 0
 *                 freeUserOtherAccounts: false
 *                 migrated: true
 *                 correctedTls: false
 *                 iFrame: false
 *                 eEngineDeletion: false
 *                 partnerAccountId: null
 *                 accountError: ""
 *                 tags: []
 *                 createdAt: "2024-06-10T12:25:15.123Z"
 *                 updatedAt: "2025-01-15T08:30:45.678Z"
 *                 __v: 0
 *                 name:
 *                   first: "John"
 *                   last: "Smith"
 *                 campaign:
 *                   dailyLimit: 75
 *                   waitTime: 2
 *                 customDomain:
 *                   isEnable: false
 *                 warmup:
 *                   status: "enabled"
 *                   warmupDisable: false
 *                   softBounceCount: 0
 *                   warmupBounceCount: 0
 *                   warmupRejectTotal: 0
 *                   filterTag: "C834H94F"
 *                   basicSetting:
 *                     increasePerDay: 2
 *                     slowWarmupDisabled: false
 *                     limitPerDay: 25
 *                     replyRate: 35
 *                     alertBlock: true
 *                   advanceSetting:
 *                     weekdayOnly: false
 *                     readEmulation: true
 *                     customTrackingDomain: false
 *                     openRate: 100
 *                     spamProtectionRate: 100
 *                     markImportantRate: 100
 *                 deliveryTest:
 *                   retry: 1
 *                   deliveryTestId: "d46f991g-ff49-75he-d8i1-a5h4f61h357h"
 *                   timeStamp: "2024-07-20T16:35:12.456Z"
 *                 imap:
 *                   username: "john.smith@example.com"
 *                   host: "imap.example.com"
 *                   port: 993
 *                 smtp:
 *                   username: "john.smith@example.com"
 *                   host: "smtp.example.com"
 *                   port: 587
 *       400:
 *         description: Invalid request parameters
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
 *       404:
 *         description: Account not found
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
 *                   example: "Account not found"
 *       500:
 *         description: Server error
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
 *                   example: "Account not found"
 */
router.post('/warmup/enable', [authenticateApiKey, validateEnableAndPauseWarmup, perSecondLimiter], accountsApiController.enableWarmup);

/**
 * @swagger
 * /v1/account/warmup/pause:
 *   post:
 *     tags:
 *       - Accounts
 *     summary: Pause warmup
 *     description: This endpoint pause the warmup process for the specified account.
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
 *               - email
 *             properties:
 *               email:
 *                 type: string
 *                 description: Email address of the account to pause warmup for
 *                 example: "abc@successai.com"
 *     responses:
 *       200:
 *         description: Warmup paused successfully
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
 *                   example: "Warmup paused successfully"
 *                 data:
 *                   type: object
 *                   description: Complete updated account information
 *                   properties:
 *                     _id:
 *                       type: string
 *                       description: Unique account identifier
 *                       example: "8b58g45h5g22d5g3749f2593"
 *                     id:
 *                       type: string
 *                       description: Account ID
 *                       example: "8b58g45h5g22d5g3749f2593"
 *                     emailEngineAccountId:
 *                       type: string
 *                       description: Email engine account identifier
 *                       example: "c78i5362-63d0-7481-b81i-d1h5876hii88"
 *                     email:
 *                       type: string
 *                       description: Account email address
 *                       example: "jane.doe@company.com"
 *                     provider:
 *                       type: string
 *                       description: Email provider type
 *                       example: "custom_imap_smtp"
 *                     domain:
 *                       type: string
 *                       description: Email domain
 *                       example: "company.com"
 *                     status:
 *                       type: string
 *                       description: Connection status of the account
 *                       example: "connected"
 *                     eEngineStatus:
 *                       type: string
 *                       description: Email engine connection status
 *                       example: "connected"
 *                     isVerified:
 *                       type: boolean
 *                       description: Whether the account is verified
 *                       example: true
 *                     deleted:
 *                       type: boolean
 *                       description: Whether the account is deleted
 *                       example: false
 *                     workspaceId:
 *                       type: string
 *                       description: Associated workspace identifier
 *                       example: "89724e2h789c7c68fh5g9geb"
 *                     connectionWith:
 *                       type: string
 *                       description: Connection identifier
 *                       example: "882dfc8e57224hh849ccc5d0"
 *                     unreadCount:
 *                       type: integer
 *                       description: Number of unread emails
 *                       example: 3
 *                     freeUserOtherAccounts:
 *                       type: boolean
 *                       description: Indicates if user has other free accounts
 *                       example: false
 *                     migrated:
 *                       type: boolean
 *                       description: Migration status
 *                       example: true
 *                     correctedTls:
 *                       type: boolean
 *                       description: TLS correction status
 *                       example: true
 *                     iFrame:
 *                       type: boolean
 *                       description: iFrame usage status
 *                       example: false
 *                     eEngineDeletion:
 *                       type: boolean
 *                       description: Email engine deletion flag
 *                       example: false
 *                     partnerAccountId:
 *                       type: string
 *                       nullable: true
 *                       description: Partner account identifier
 *                       example: null
 *                     accountError:
 *                       type: string
 *                       description: Any error associated with the account
 *                       example: ""
 *                     tags:
 *                       type: array
 *                       description: Tags associated with the account
 *                       items:
 *                         type: string
 *                       example: ["marketing"]
 *                     createdAt:
 *                       type: string
 *                       format: date-time
 *                       description: Account creation timestamp
 *                       example: "2024-04-22T14:40:30.789Z"
 *                     updatedAt:
 *                       type: string
 *                       format: date-time
 *                       description: Last update timestamp
 *                       example: "2025-01-15T10:45:20.456Z"
 *                     __v:
 *                       type: integer
 *                       description: Version key
 *                       example: 0
 *                     name:
 *                       type: object
 *                       properties:
 *                         first:
 *                           type: string
 *                           description: First name of the account owner
 *                           example: "Jane"
 *                         last:
 *                           type: string
 *                           description: Last name of the account owner
 *                           example: "Doe"
 *                     campaign:
 *                       type: object
 *                       properties:
 *                         dailyLimit:
 *                           type: integer
 *                           description: Daily campaign email limit
 *                           example: 60
 *                         waitTime:
 *                           type: integer
 *                           description: Wait time between emails
 *                           example: 3
 *                     customDomain:
 *                       type: object
 *                       properties:
 *                         isEnable:
 *                           type: boolean
 *                           description: Whether custom domain is enabled
 *                           example: true
 *                     warmup:
 *                       type: object
 *                       properties:
 *                         status:
 *                           type: string
 *                           description: Current warmup status (paused after this operation)
 *                           example: "paused"
 *                         warmupDisable:
 *                           type: boolean
 *                           description: Whether warmup is disabled
 *                           example: false
 *                         softBounceCount:
 *                           type: integer
 *                           description: Soft bounce count
 *                           example: 1
 *                         warmupBounceCount:
 *                           type: integer
 *                           description: Warmup bounce count
 *                           example: 0
 *                         warmupRejectTotal:
 *                           type: integer
 *                           description: Total warmup rejections
 *                           example: 0
 *                         filterTag:
 *                           type: string
 *                           description: Filter tag for warmup
 *                           example: "D945I05G"
 *                         basicSetting:
 *                           type: object
 *                           properties:
 *                             increasePerDay:
 *                               type: integer
 *                               description: Daily warmup increase amount
 *                               example: 3
 *                             slowWarmupDisabled:
 *                               type: boolean
 *                               description: Whether slow warmup is disabled
 *                               example: true
 *                             limitPerDay:
 *                               type: integer
 *                               description: Warmup limit per day
 *                               example: 40
 *                             replyRate:
 *                               type: integer
 *                               description: Reply rate percentage
 *                               example: 25
 *                             alertBlock:
 *                               type: boolean
 *                               description: Whether block alerts are enabled
 *                               example: true
 *                         advanceSetting:
 *                           type: object
 *                           properties:
 *                             weekdayOnly:
 *                               type: boolean
 *                               description: Warmup on weekdays only
 *                               example: true
 *                             readEmulation:
 *                               type: boolean
 *                               description: Read emulation enabled
 *                               example: false
 *                             customTrackingDomain:
 *                               type: boolean
 *                               description: Custom tracking domain enabled
 *                               example: true
 *                             openRate:
 *                               type: integer
 *                               description: Email open rate percentage
 *                               example: 100
 *                             spamProtectionRate:
 *                               type: integer
 *                               description: Spam protection rate percentage
 *                               example: 100
 *                             markImportantRate:
 *                               type: integer
 *                               description: Mark as important rate percentage
 *                               example: 100
 *                     deliveryTest:
 *                       type: object
 *                       properties:
 *                         retry:
 *                           type: integer
 *                           description: Number of delivery test retries
 *                           example: 2
 *                         deliveryTestId:
 *                           type: string
 *                           description: Delivery test identifier
 *                           example: "e57g002h-gg50-86if-e9j2-b6i5g72i468i"
 *                         timeStamp:
 *                           type: string
 *                           format: date-time
 *                           description: Delivery test timestamp
 *                           example: "2024-08-25T18:50:35.789Z"
 *                     imap:
 *                       type: object
 *                       properties:
 *                         username:
 *                           type: string
 *                           description: IMAP username
 *                           example: "jane.doe@company.com"
 *                         host:
 *                           type: string
 *                           description: IMAP host address
 *                           example: "imap.company.com"
 *                         port:
 *                           type: integer
 *                           description: IMAP port number
 *                           example: 993
 *                     smtp:
 *                       type: object
 *                       properties:
 *                         username:
 *                           type: string
 *                           description: SMTP username
 *                           example: "jane.doe@company.com"
 *                         host:
 *                           type: string
 *                           description: SMTP host address
 *                           example: "smtp.company.com"
 *                         port:
 *                           type: integer
 *                           description: SMTP port number
 *                           example: 465
 *             example:
 *               status: "success"
 *               success: true
 *               message: "Warmup paused successfully"
 *               data:
 *                 _id: "8b58g45h5g22d5g3749f2593"
 *                 id: "8b58g45h5g22d5g3749f2593"
 *                 emailEngineAccountId: "c78i5362-63d0-7481-b81i-d1h5876hii88"
 *                 email: "jane.doe@company.com"
 *                 provider: "custom_imap_smtp"
 *                 domain: "company.com"
 *                 status: "connected"
 *                 eEngineStatus: "connected"
 *                 isVerified: true
 *                 deleted: false
 *                 workspaceId: "89724e2h789c7c68fh5g9geb"
 *                 connectionWith: "882dfc8e57224hh849ccc5d0"
 *                 unreadCount: 3
 *                 freeUserOtherAccounts: false
 *                 migrated: true
 *                 correctedTls: true
 *                 iFrame: false
 *                 eEngineDeletion: false
 *                 partnerAccountId: null
 *                 accountError: ""
 *                 tags: ["marketing"]
 *                 createdAt: "2024-04-22T14:40:30.789Z"
 *                 updatedAt: "2025-01-15T10:45:20.456Z"
 *                 __v: 0
 *                 name:
 *                   first: "Jane"
 *                   last: "Doe"
 *                 campaign:
 *                   dailyLimit: 60
 *                   waitTime: 3
 *                 customDomain:
 *                   isEnable: true
 *                 warmup:
 *                   status: "paused"
 *                   warmupDisable: false
 *                   softBounceCount: 1
 *                   warmupBounceCount: 0
 *                   warmupRejectTotal: 0
 *                   filterTag: "D945I05G"
 *                   basicSetting:
 *                     increasePerDay: 3
 *                     slowWarmupDisabled: true
 *                     limitPerDay: 40
 *                     replyRate: 25
 *                     alertBlock: true
 *                   advanceSetting:
 *                     weekdayOnly: true
 *                     readEmulation: false
 *                     customTrackingDomain: true
 *                     openRate: 100
 *                     spamProtectionRate: 100
 *                     markImportantRate: 100
 *                 deliveryTest:
 *                   retry: 2
 *                   deliveryTestId: "e57g002h-gg50-86if-e9j2-b6i5g72i468i"
 *                   timeStamp: "2024-08-25T18:50:35.789Z"
 *                 imap:
 *                   username: "jane.doe@company.com"
 *                   host: "imap.company.com"
 *                   port: 993
 *                 smtp:
 *                   username: "jane.doe@company.com"
 *                   host: "smtp.company.com"
 *                   port: 465
 *       400:
 *         description: Invalid request parameters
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
 *         description: Account not found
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
 *                   example: "Account not found"
 *       500:
 *         description: Server error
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
 *                   example: "Account not found"
 */
router.post('/warmup/pause', [authenticateApiKey, validateEnableAndPauseWarmup, perSecondLimiter], accountsApiController.pauseWarmup);

/**
 * @swagger
 * /v1/account/delete:
 *   post:
 *     tags:
 *       - Accounts
 *     summary: Delete account
 *     description: This endpoint delete the specified account.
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
 *               - emails
 *             properties:
 *               emails:
 *                 type: array
 *                 description: List of email addresses of the accounts to delete
 *                 items:
 *                   type: string
 *                 example: ["test@successai.com"]
 *     responses:
 *       200:
 *         description: Account deleted successfully
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 status:
 *                   type: string
 *                   description: The status of the deletion process
 *                   example: "success"
 *                 success:
 *                   type: boolean
 *                   description: Indicates if the request was successful
 *                   example: true
 *                 message:
 *                   type: string
 *                   description: Success message
 *                   example: "Accounts deleted successfully"
 *                 data:
 *                   type: null
 *                   description: No data returned for delete operations
 *                   example: null
 *             example:
 *               status: "success"
 *               success: true
 *               message: "Accounts deleted successfully"
 *               data: null
 *       400:
 *         description: Invalid request parameters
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
 *       404:
 *         description: Account not found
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
 *                   example: "Account not found"
 *       500:
 *         description: Server error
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
 *                   example: "Account not found"
 */
router.post('/delete', [authenticateApiKey, validateEnableAndPauseWarmup, perSecondLimiter], accountsApiController.deleteAccount);

export default router;