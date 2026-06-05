import express from 'express';
import * as analyticsApiController from './analyticsApi.controller.js';
import {
  validateAnalyticsCampaign,
  validateCountCampaign,
  validateWarmupSummay,
  validateCampaignEmailSent
} from './analyticsApi.validator.js';
import authenticateApiKey from '../../common/middleware/authenticateApiKey.js';
import perSecondLimiter from '../../common/middleware/rateLimit.js'

const router = express.Router();

/**
 * @swagger
 * tags:
 *   - name: Analytics
 *     description: Analytics endpoints provide insights into campaign performance, lead engagement, and email sending metrics.
 * 
 * /v1/analytics/campaign/summary:
 *   get:
 *     tags:
 *       - Analytics
 *     summary: Get campaign summary
 *     description: Retrieve the lead status summary and analytics data for a given campaign, including total leads, contacted status, engagement metrics, and completion rates.
 *     security:
 *       - ApiKeyAuth: []
 *     parameters:
 *       - name: x-api-key
 *         in: header
 *         required: true
 *         description: Your API key.
 *         schema:
 *           type: string
 *       - name: campaignId
 *         in: query
 *         required: true
 *         description: The unique identifier of the campaign. You can get it from the list endpoint or the URL when you have the campaign opened in the app.
 *         schema:
 *           type: string
 *         example: "6836de752d99a2d041409812"
 *     responses:
 *       200:
 *         description: Successfully retrieved campaign analytics summary.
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
 *                   example: "Campaign analytics graph data fetched successfully"
 *                 data:
 *                   type: object
 *                   properties:
 *                     campaignId:
 *                       type: string
 *                       description: The unique identifier of the campaign.
 *                       example: "6836de752d99a2d041409812"
 *                     campaignName:
 *                       type: string
 *                       description: The name of the campaign.
 *                       example: "Update campaign name"
 *                     totalLeads:
 *                       type: integer
 *                       description: Total number of leads in the campaign.
 *                       example: 2
 *                     contacted:
 *                       type: integer
 *                       description: Number of leads that have been contacted.
 *                       example: 0
 *                     notYetContacted:
 *                       type: integer
 *                       description: Number of leads not yet contacted.
 *                       example: 0
 *                     leadsWhoRead:
 *                       type: integer
 *                       description: Number of leads who opened/read the email.
 *                       example: 0
 *                     leadsWhoReplied:
 *                       type: integer
 *                       description: Number of leads who replied to the email.
 *                       example: 0
 *                     bounced:
 *                       type: integer
 *                       description: Number of emails that bounced.
 *                       example: 1
 *                     unsubscribed:
 *                       type: integer
 *                       description: Number of leads who unsubscribed.
 *                       example: 0
 *                     completed:
 *                       type: integer
 *                       description: Number of leads who completed the campaign sequence.
 *                       example: 1
 *       400:
 *         description: Bad Request - Missing or invalid campaign ID.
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
 *       403:
 *         description: Forbidden - Access denied to this campaign.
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
 *                   example: "Internal server error"
 */

router.get('/campaign/summary', [authenticateApiKey, validateAnalyticsCampaign, perSecondLimiter], analyticsApiController.getCampaignAnalyticsGraphData);

/**
 * @swagger
 * /v1/analytics/campaign/count:
 *   get:
 *     tags:
 *       - Analytics
 *     summary: Get campaign count
 *     description: Retrieve email engagement count data for a specific campaign within a date range, including emails sent, read, leads contacted, and replies received.
 *     security:
 *       - ApiKeyAuth: []
 *     parameters:
 *       - name: x-api-key
 *         in: header
 *         required: true
 *         description: Your API key.
 *         schema:
 *           type: string
 *       - name: campaignId
 *         in: query
 *         required: true
 *         description: The unique identifier of the campaign. You can get it from the list endpoint or the URL when you have the campaign opened in the app.
 *         schema:
 *           type: string
 *         example: "6836de752d99a2d041409812"
 *       - name: startDate
 *         in: query
 *         required: true
 *         description: The start date for the data in format MM-DD-YYYY.
 *         schema:
 *           type: string
 *           format: MM-DD-YYYY
 *         example: "01-01-2027"
 *       - name: endDate
 *         in: query
 *         required: false
 *         description: The end date for the data in format MM-DD-YYYY. If not provided, data will be retrieved up to the current date.
 *         schema:
 *           type: string
 *           format: MM-DD-YYYY
 *         example: "01-31-2027"
 *     responses:
 *       200:
 *         description: Successfully retrieved campaign count data.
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
 *                   example: "Campaign count data fetched successfully"
 *                 data:
 *                   type: object
 *                   properties:
 *                     campaignId:
 *                       type: string
 *                       description: The unique identifier of the campaign.
 *                       example: "6836de752d99a2d041409812"
 *                     campaignName:
 *                       type: string
 *                       description: The name of the campaign.
 *                       example: "Update campaign name"
 *                     emailsRead:
 *                       type: integer
 *                       description: Number of emails that were opened/read.
 *                       example: 0
 *                     leadsReplied:
 *                       type: integer
 *                       description: Number of leads who replied to emails.
 *                       example: 0
 *                     newLeadsContacted:
 *                       type: integer
 *                       description: Number of new leads contacted during the date range.
 *                       example: 2
 *                     emailsSent:
 *                       type: integer
 *                       description: Total number of emails sent during the date range.
 *                       example: 2
 *       400:
 *         description: Bad Request - Missing or invalid parameters.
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
 *                   example: "Invalid date format or missing required parameters"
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
 *       403:
 *         description: Forbidden - Access denied to this campaign.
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
 *                   example: "Internal server error"
 */

router.get('/campaign/count', [authenticateApiKey, validateCountCampaign, perSecondLimiter], analyticsApiController.getCampaignCountData);

/**
 * @swagger
 * /v1/analytics/account/warmup/summary:
 *   get:
 *     tags:
 *       - Analytics
 *     summary: Get account warmup summary data
 *     description: Retrieve warmup summary data for an email account within a date range, including inbox, received, sent, and spam counts.
 *     security:
 *       - ApiKeyAuth: []
 *     parameters:
 *       - name: x-api-key
 *         in: header
 *         required: true
 *         description: Your API key.
 *         schema:
 *           type: string
 *       - name: email
 *         in: query
 *         required: true
 *         description: The email address of the account.
 *         schema:
 *           type: string
 *         example: "user@example.com"
 *       - name: startDate
 *         in: query
 *         required: true
 *         description: The start date for the data in format MM-DD-YYYY.
 *         schema:
 *           type: string
 *           format: MM-DD-YYYY
 *         example: "01-01-2027"
 *       - name: endDate
 *         in: query
 *         required: false
 *         description: The end date for the data in format MM-DD-YYYY. If not provided, data will be retrieved up to the current date.
 *         schema:
 *           type: string
 *           format: MM-DD-YYYY
 *         example: "01-31-2027"
 *     responses:
 *       200:
 *         description: Successfully retrieved account warmup summary data.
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
 *                   example: "Account summary data fetched successfully"
 *                 data:
 *                   type: object
 *                   properties:
 *                     inboxCount:
 *                       type: integer
 *                       description: Number of emails in the inbox during the date range.
 *                       example: 0
 *                     receivedCount:
 *                       type: integer
 *                       description: Total number of emails received during the date range.
 *                       example: 0
 *                     sentCount:
 *                       type: integer
 *                       description: Total number of emails sent during the date range.
 *                       example: 0
 *                     spamCount:
 *                       type: integer
 *                       description: Number of emails marked as spam during the date range.
 *                       example: 0
 *       400:
 *         description: Bad Request - Missing or invalid parameters.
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
 *                   example: "Invalid email or date format"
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
 *       403:
 *         description: Forbidden - Access denied to this account.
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
 *                   example: "Internal server error"
 */

router.get('/account/warmup/summary', [authenticateApiKey, validateWarmupSummay, perSecondLimiter], analyticsApiController.getAccountData);

/**
 * @swagger
 * /v1/analytics/account/campaign/count:
 *   get:
 *     tags:
 *       - Analytics
 *     summary: Get email campaign stats for the current day
 *     description: Retrieve email engagement statistics for the current day, including sent, opened, replied, and clicked counts. If an email is provided, it returns stats for that specific account; otherwise, it returns stats for all accounts in the workspace.
 *     security:
 *       - ApiKeyAuth: []
 *     parameters:
 *       - name: x-api-key
 *         in: header
 *         required: true
 *         description: Your API key.
 *         schema:
 *           type: string
 *       - name: email
 *         in: query
 *         required: false
 *         description: The email address for which you want to retrieve stats. If not provided, stats for all accounts will be returned.
 *         schema:
 *           type: string
 *         example: "yasjoshi1@gmail.com"
 *     responses:
 *       200:
 *         description: Successfully retrieved current day email campaign stats.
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
 *                   example: "Campaign emails sent today fetched successfully"
 *                 data:
 *                   type: array
 *                   items:
 *                     type: object
 *                     properties:
 *                       accountId:
 *                         type: string
 *                         description: The unique identifier of the email account.
 *                         example: "6836e12d2d99a2d0416c0260"
 *                       email:
 *                         type: string
 *                         description: The email address of the account.
 *                         example: "yasjoshi1@gmail.com"
 *                       sent:
 *                         type: integer
 *                         description: Number of emails sent today.
 *                         example: 0
 *                       open:
 *                         type: integer
 *                         description: Number of emails opened today.
 *                         example: 0
 *                       reply:
 *                         type: integer
 *                         description: Number of email replies received today.
 *                         example: 0
 *                       click:
 *                         type: integer
 *                         description: Number of email link clicks today.
 *                         example: 0
 *       400:
 *         description: Bad Request - Invalid email format or parameters.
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
 *                   example: "Invalid email format"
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
 *       403:
 *         description: Forbidden - Access denied to this account.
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
 *                   example: "Internal server error"
 */

router.get('/account/campaign/count', [authenticateApiKey, validateCampaignEmailSent, perSecondLimiter], analyticsApiController.getCampaignEmailSentToday);

export default router;