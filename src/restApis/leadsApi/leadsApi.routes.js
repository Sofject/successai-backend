import express from 'express';
import *  as leadApiController from './leadsApi.controller.js';
import perSecondLimiter from '../../common/middleware/rateLimit.js';
import authenticateApiKey from '../../common/middleware/authenticateApiKey.js';
import { 
  validateSetLeadVriable,
  validCreateLeadVariable,
  validateGetLead,
  validateDeleteLead,
  validateLeadStatusUpdate,
  validateUpdateLeadVriable,
  validateRemoveLeadVriable
 } from './leadsApi.validator.js';

const router = express.Router();
/**
 * @swagger
 * tags:
 *   - name: Contacts
 *     description: The contact endpoints allow you to interact with contact data in your workspace.
 *
 * /v1/contact/add:
 *   post:
 *     tags:
 *       - Contacts
 *     summary: Add contacts to a campaign
 *     description: >
 *       Upload a list of contact objects to add to a campaign.
 * 
 *       - **A maximum of 500 contacts can be uploaded at once.**
 *       - **Only the `email` field is required.**
 * 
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
 *               - contacts
 *             properties:
 *               campaignId:
 *                 type: string
 *                 description: The unique identifier of the campaign.
 *                 example: "6836de752d99a2d041409812"
 *               contacts:
 *                 type: array
 *                 description: List of contact objects to add to the campaign (max 500).
 *                 items:
 *                   type: object
 *                   required:
 *                     - email
 *                   properties:
 *                     email:
 *                       type: string
 *                       format: email
 *                       description: The email address of the contact.
 *                       example: "john.doe@company.com"
 *                     firstName:
 *                       type: string
 *                       description: The first name of the contact.
 *                       example: "John"
 *                     lastName:
 *                       type: string
 *                       description: The last name of the contact.
 *                       example: "Doe"
 *                     companyName:
 *                       type: string
 *                       description: The company name of the contact.
 *                       example: "Tech Solutions Inc"
 *                     location:
 *                       type: string
 *                       description: The location of the contact.
 *                       example: "San Francisco, CA"
 *                     iceBreaker:
 *                       type: string
 *                       description: An icebreaker for initiating conversation with the contact.
 *                       example: "I noticed your recent article on AI trends"
 *                     website:
 *                       type: string
 *                       description: The website of the contact or their company.
 *                       example: "techsolutions.com"
 *                     customVariables:
 *                       type: object
 *                       description: Custom variables that can be used in email templates.
 *                       additionalProperties:
 *                         type: string
 *                       example:
 *                         favoriteRestaurant: "The Local Bistro"
 *                         language: "English"
 *             example:
 *               campaignId: "6836de752d99a2d041409812"
 *               contacts:
 *                 - email: "john.doe@company.com"
 *                   firstName: "John"
 *                   lastName: "Doe"
 *                   companyName: "Tech Solutions Inc"
 *                   location: "San Francisco, CA"
 *                   iceBreaker: "I noticed your recent article on AI trends"
 *                   website: "techsolutions.com"
 *                   customVariables:
 *                     favoriteRestaurant: "The Local Bistro"
 *                     language: "English"
 *                 - email: "jane.smith@startup.io"
 *                   firstName: "Jane"
 *                   lastName: "Smith"
 *                   companyName: "Innovation Startup"
 *                   location: "Austin, TX"
 *                   iceBreaker: "Congratulations on your recent funding round"
 *                   website: "startup.io"
 *                   customVariables:
 *                     favoriteRestaurant: "Farm to Table"
 *                     language: "English"
 *     responses:
 *       200:
 *         description: Successfully added contacts to the campaign.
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
 *                   example: "Contacts added to campaign successfully"
 *                 data:
 *                   type: object
 *                   properties:
 *                     totalSent:
 *                       type: integer
 *                       description: Total number of contacts sent in the request.
 *                       example: 2
 *                     contactsUploaded:
 *                       type: integer
 *                       description: Number of contacts successfully uploaded to the campaign.
 *                       example: 2
 *                     alreadyInCampaign:
 *                       type: integer
 *                       description: Number of contacts already in the campaign (skipped).
 *                       example: 1
 *                     invalidEmailCount:
 *                       type: integer
 *                       description: Number of contacts with invalid email addresses.
 *                       example: 0
 *                     duplicateEmailCount:
 *                       type: integer
 *                       description: Number of duplicate email addresses found in the request.
 *                       example: 0
 *                     remainingInPlan:
 *                       type: integer
 *                       description: Remaining contact quota in your current plan.
 *                       example: 17816
 *       400:
 *         description: Bad Request - Invalid input or empty contacts array.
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
 *                   example: "contacts should be a non-empty array"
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
 *         description: Not Found - Campaign not found.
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
 *                   example: "Failed to update contacts"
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
 *                   example: "contacts cannot be added"
 */

router.post('/add', [authenticateApiKey, validCreateLeadVariable, perSecondLimiter], leadApiController.addLead);

/**
 * @swagger
 * /v1/contact/get:
 *   get:
 *     tags:
 *       - Contacts
 *     summary: Get or search for a contact
 *     description: Retrieve contact details by email address. If `campaignId` is provided, returns the contact from that specific campaign. If left blank, returns the contact data from all campaigns matching the email.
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
 *         schema:
 *           type: string
 *           format: email
 *         description: The email address to search for.
 *         example: "john.doe@company.com"
 *       - name: campaignId
 *         in: query
 *         required: false
 *         schema:
 *           type: string
 *         description: Optional - campaign ID to filter results. If left blank, all contacts matching the email will be returned.
 *         example: "6836de752d99a2d041409812"
 *     responses:
 *       200:
 *         description: Successfully retrieved contact information.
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
 *                   example: "Lead fetched successfully"
 *                 data:
 *                   type: object
 *                   properties:
 *                     _id:
 *                       type: string
 *                       description: The unique identifier of the contact.
 *                       example: "696a10276ba5be8ce45e09f9"
 *                     email:
 *                       type: string
 *                       format: email
 *                       description: The email address of the contact.
 *                       example: "jane.smith@company.com"
 *                     firstName:
 *                       type: string
 *                       description: The first name of the contact.
 *                       example: "Jane"
 *                     lastName:
 *                       type: string
 *                       description: The last name of the contact.
 *                       example: "Smith"
 *                     companyName:
 *                       type: string
 *                       description: The company name associated with the contact.
 *                       example: "Tech Innovations Inc"
 *                     location:
 *                       type: string
 *                       description: The location of the contact.
 *                       example: "Seattle, WA"
 *                     city:
 *                       type: string
 *                       description: The city of the contact.
 *                       example: ""
 *                     state:
 *                       type: string
 *                       description: The state of the contact.
 *                       example: ""
 *                     country:
 *                       type: string
 *                       description: The country of the contact.
 *                       example: ""
 *                     industry:
 *                       type: string
 *                       description: The industry of the contact.
 *                       example: ""
 *                     iceBreaker:
 *                       type: string
 *                       description: An icebreaker message for the contact.
 *                       example: "I saw your recent post about cloud architecture"
 *                     website:
 *                       type: string
 *                       description: The website of the contact or their company.
 *                       example: "techinnovations.com"
 *                     status:
 *                       type: string
 *                       description: The current status of the contact in the campaign.
 *                       enum: [not contacted, contacted, replied, bounced, unsubscribed, completed]
 *                       example: "not contacted"
 *                     interest_status:
 *                       type: boolean
 *                       description: Whether the contact has shown interest.
 *                       example: false
 *                     linkedinStatus:
 *                       type: array
 *                       items:
 *                         type: string
 *                       description: LinkedIn connection status.
 *                       example: []
 *                     isRead:
 *                       type: boolean
 *                       description: Whether the contact has been marked as read.
 *                       example: false
 *                     test:
 *                       type: boolean
 *                       description: Whether this is a test contact.
 *                       example: false
 *                     open:
 *                       type: boolean
 *                       description: Whether the email has been opened.
 *                       example: false
 *                     variables:
 *                       type: array
 *                       description: Custom variables associated with the contact.
 *                       items:
 *                         type: object
 *                         properties:
 *                           variableTitle:
 *                             type: string
 *                             example: "favoriteProduct"
 *                           variableValue:
 *                             type: string
 *                             example: "Cloud Platform"
 *                           type:
 *                             type: string
 *                             nullable: true
 *                           textType:
 *                             type: string
 *                             nullable: true
 *                           textValue:
 *                             type: string
 *                             nullable: true
 *                           _id:
 *                             type: string
 *                             example: "696a10276ba5be8ce45e09fa"
 *                     campaign:
 *                       type: string
 *                       description: The campaign ID this contact belongs to.
 *                       example: "6836de752d99a2d041409812"
 *                     createdBy:
 *                       type: string
 *                       description: User ID who created the contact.
 *                       example: "67502c0f567a5a46df3e7eb8"
 *                     workspaceId:
 *                       type: string
 *                       description: Workspace ID this contact belongs to.
 *                       example: "67502c0f567a5a46df3e7ec9"
 *                     addedFromDealPipeline:
 *                       type: boolean
 *                       description: Whether the contact was added from a deal pipeline.
 *                       example: false
 *                     pipelineId:
 *                       type: string
 *                       nullable: true
 *                       description: Associated pipeline ID.
 *                     pipelineStageId:
 *                       type: string
 *                       nullable: true
 *                       description: Associated pipeline stage ID.
 *                     lastLinkedInRequestCheck:
 *                       type: string
 *                       nullable: true
 *                       format: date-time
 *                       description: Last time LinkedIn connection was checked.
 *                     createdAt:
 *                       type: string
 *                       format: date-time
 *                       description: Timestamp when the contact was created.
 *                       example: "2026-01-16T10:17:11.299Z"
 *                     updatedAt:
 *                       type: string
 *                       format: date-time
 *                       description: Timestamp when the contact was last updated.
 *                       example: "2026-01-16T10:17:11.299Z"
 *                     __v:
 *                       type: integer
 *                       description: Version key.
 *                       example: 0
 *       400:
 *         description: Bad Request - Missing or invalid email parameter.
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
 *                   example: "Invalid email address"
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
 *         description: Not Found - Contact not found with the provided email.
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
 *                   example: "Failed to fetch lead"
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
 *                   example: "contacts cannot be fetched"
 */
router.get('/get', [authenticateApiKey, validateGetLead, perSecondLimiter], leadApiController.getLead);

/**
 * @swagger
 * /v1/contact/delete:
 *   post:
 *     tags:
 *       - Contacts
 *     summary: Delete contacts from a campaign
 *     description: Delete specific contacts from a campaign by providing a list of email addresses. This helps efficiently manage the campaign's contact database by removing unwanted entries.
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
 *               - deleteList
 *             properties:
 *               campaignId:
 *                 type: string
 *                 description: The unique identifier of the campaign.
 *                 example: "6836de752d99a2d041409812"
 *               deleteList:
 *                 type: array
 *                 items:
 *                   type: string
 *                   format: email
 *                 description: List of email addresses to be deleted from the campaign.
 *                 example: ["john.doe@company.com", "jane.smith@startup.io"]
 *             example:
 *               campaignId: "6836de752d99a2d041409812"
 *               deleteList:
 *                 - "john.doe@company.com"
 *                 - "jane.smith@startup.io"
 *     responses:
 *       200:
 *         description: Successfully deleted contacts from the campaign.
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
 *                   example: "Contacts deleted from campaign successfully"
 *                 data:
 *                   type: object
 *                   description: Empty object returned on successful deletion.
 *                   example: {}
 *       400:
 *         description: Bad Request - Invalid input or missing required fields.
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
 *                   example: "Invalid campaign ID or delete list"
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
 *         description: Not Found - Campaign not found.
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
 *                   example: "Failed to delete contacts"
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
 *                   example: "contacts cannot be deleted"
 */

router.post('/delete', [authenticateApiKey, validateDeleteLead, perSecondLimiter], leadApiController.deleteLead);

/**
 * @swagger
 * /v1/contact/update/status:
 *   post:
 *     tags:
 *       - Contacts
 *     summary: Update contact status
 *     description: |
 *       Update the status of a specific contact within a campaign. Provide the campaign ID, contact email address, and the new status.
 *       
 *       **Possible values for newStatus:**
 *       
 *       **Basic types:**
 *       - `Active`
 *       - `Completed`
 *       - `Unsubscribed`
 *       
 *       **Additional types:**
 *       
 *       > Setting the status to one of these values will also mark the sequence as 'Completed' for the contact:
 *       - `Interested`
 *       - `Meeting Booked`
 *       - `Meeting Completed`
 *       - `Closed`
 *       - `Out of Office`
 *       - `Not Interested`
 *       - `Wrong Person`
 *       
 *       You can also send custom label text. For example, if you have a custom label called "My Label," you can set the `newStatus` parameter to "My Label". This is **case-insensitive** so "my label" will have the same effect as "My Label".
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
 *               - campaign_id
 *               - email
 *               - new_status
 *             properties:
 *               campaign_id:
 *                 type: string
 *                 description: The unique identifier of the campaign.
 *                 example: "6836de752d99a2d041409812"
 *               email:
 *                 type: string
 *                 format: email
 *                 description: The email address of the contact whose status is to be updated.
 *                 example: "john.doe@company.com"
 *               new_status:
 *                 type: string
 *                 description: The new status to assign to the contact.
 *                 example: "Interested"
 *             example:
 *               campaign_id: "6836de752d99a2d041409812"
 *               email: "john.doe@company.com"
 *               new_status: "Interested"
 *     responses:
 *       200:
 *         description: Successfully updated contact status.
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
 *                   example: "Lead status updated successfully"
 *                 data:
 *                   type: object
 *                   description: Updated contact object with new status.
 *                   properties:
 *                     _id:
 *                       type: string
 *                       description: The unique identifier of the contact.
 *                       example: "6836ded42d99a2d04146d880"
 *                     email:
 *                       type: string
 *                       format: email
 *                       description: The email address of the contact.
 *                       example: "jane.smith@startup.io"
 *                     firstName:
 *                       type: string
 *                       description: The first name of the contact.
 *                       example: "Jane"
 *                     lastName:
 *                       type: string
 *                       description: The last name of the contact.
 *                       example: "Smith"
 *                     status:
 *                       type: string
 *                       description: The current status of the contact.
 *                       example: "interested"
 *                     interest_status:
 *                       type: boolean
 *                       description: Whether the contact has shown interest.
 *                       example: false
 *                     linkedinStatus:
 *                       type: array
 *                       items:
 *                         type: string
 *                       description: LinkedIn connection status.
 *                       example: []
 *                     isRead:
 *                       type: boolean
 *                       description: Whether the contact has been marked as read.
 *                       example: false
 *                     test:
 *                       type: boolean
 *                       description: Whether this is a test contact.
 *                       example: false
 *                     open:
 *                       type: boolean
 *                       description: Whether the email has been opened.
 *                       example: false
 *                     city:
 *                       type: string
 *                       description: The city of the contact.
 *                       example: ""
 *                     state:
 *                       type: string
 *                       description: The state of the contact.
 *                       example: ""
 *                     country:
 *                       type: string
 *                       description: The country of the contact.
 *                       example: ""
 *                     industry:
 *                       type: string
 *                       description: The industry of the contact.
 *                       example: ""
 *                     campaign:
 *                       type: string
 *                       description: The campaign ID this contact belongs to.
 *                       example: "6836de752d99a2d041409812"
 *                     createdBy:
 *                       type: string
 *                       description: User ID who created the contact.
 *                       example: "67502c0f567a5a46df3e7eb8"
 *                     workspaceId:
 *                       type: string
 *                       description: Workspace ID this contact belongs to.
 *                       example: "67502c0f567a5a46df3e7ec9"
 *                     addedFromDealPipeline:
 *                       type: boolean
 *                       description: Whether the contact was added from a deal pipeline.
 *                       example: false
 *                     pipelineId:
 *                       type: string
 *                       nullable: true
 *                       description: Associated pipeline ID.
 *                     pipelineStageId:
 *                       type: string
 *                       nullable: true
 *                       description: Associated pipeline stage ID.
 *                     lastLinkedInRequestCheck:
 *                       type: string
 *                       nullable: true
 *                       format: date-time
 *                       description: Last time LinkedIn connection was checked.
 *                     variables:
 *                       type: array
 *                       description: Custom variables associated with the contact.
 *                       items:
 *                         type: object
 *                       example: []
 *                     createdAt:
 *                       type: string
 *                       format: date-time
 *                       description: Timestamp when the contact was created.
 *                       example: "2025-05-28T10:00:52.732Z"
 *                     updatedAt:
 *                       type: string
 *                       format: date-time
 *                       description: Timestamp when the contact was last updated.
 *                       example: "2026-01-16T10:22:10.010Z"
 *                     __v:
 *                       type: integer
 *                       description: Version key.
 *                       example: 0
 *       400:
 *         description: Bad Request - Invalid input or missing required fields.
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
 *                   example: "Invalid campaign ID, email, or status"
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
 *         description: Not Found - Campaign or contact not found.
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
 *                   example: "Failed to update contact status"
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
 *                   example: "contacts status cannot be updated"
 */
router.post('/update/status', [authenticateApiKey, validateLeadStatusUpdate, perSecondLimiter], leadApiController.updateLeadStatus);

/**
 * @swagger
 * /v1/contact/data/update:
 *   post:
 *     tags:
 *       - Contacts
 *     summary: Contact Variable | Update
 *     description: Update existing variables for a contact in a campaign. All keys in the variables property must already exist in the contact's data. To add new variables, use the add endpoint instead.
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
 *               - variables
 *             properties:
 *               campaignId:
 *                 type: string
 *                 description: The unique identifier of the campaign.
 *                 example: "6836de752d99a2d041409812"
 *               email:
 *                 type: string
 *                 format: email
 *                 description: The email address of the contact whose variables are to be updated.
 *                 example: "john.doe@company.com"
 *               variables:
 *                 type: object
 *                 description: An object containing key-value pairs of the variables to update. Only existing variables can be updated.
 *                 additionalProperties:
 *                   type: string
 *                 example:
 *                   firstName: "Jonathan"
 *                   lastName: "Anderson"
 *             example:
 *               campaignId: "6836de752d99a2d041409812"
 *               email: "john.doe@company.com"
 *               variables:
 *                 firstName: "Jonathan"
 *                 lastName: "Anderson"
 *     responses:
 *       200:
 *         description: Successfully updated contact variables.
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
 *                   example: "Lead variables updated successfully"
 *                 data:
 *                   type: object
 *                   description: Updated contact object with new variable values.
 *                   properties:
 *                     _id:
 *                       type: string
 *                       description: The unique identifier of the contact.
 *                       example: "6836ded42d99a2d04146d880"
 *                     email:
 *                       type: string
 *                       format: email
 *                       description: The email address of the contact.
 *                       example: "jane.smith@startup.io"
 *                     firstName:
 *                       type: string
 *                       description: The first name of the contact (updated).
 *                       example: "Jonathan"
 *                     lastName:
 *                       type: string
 *                       description: The last name of the contact (updated).
 *                       example: "Anderson"
 *                     status:
 *                       type: string
 *                       description: The current status of the contact.
 *                       example: "active"
 *                     interest_status:
 *                       type: boolean
 *                       description: Whether the contact has shown interest.
 *                       example: false
 *                     linkedinStatus:
 *                       type: array
 *                       items:
 *                         type: string
 *                       description: LinkedIn connection status.
 *                       example: []
 *                     isRead:
 *                       type: boolean
 *                       description: Whether the contact has been marked as read.
 *                       example: false
 *                     test:
 *                       type: boolean
 *                       description: Whether this is a test contact.
 *                       example: false
 *                     open:
 *                       type: boolean
 *                       description: Whether the email has been opened.
 *                       example: false
 *                     city:
 *                       type: string
 *                       description: The city of the contact.
 *                       example: ""
 *                     state:
 *                       type: string
 *                       description: The state of the contact.
 *                       example: ""
 *                     country:
 *                       type: string
 *                       description: The country of the contact.
 *                       example: ""
 *                     industry:
 *                       type: string
 *                       description: The industry of the contact.
 *                       example: ""
 *                     campaign:
 *                       type: string
 *                       description: The campaign ID this contact belongs to.
 *                       example: "6836de752d99a2d041409812"
 *                     createdBy:
 *                       type: string
 *                       description: User ID who created the contact.
 *                       example: "67502c0f567a5a46df3e7eb8"
 *                     workspaceId:
 *                       type: string
 *                       description: Workspace ID this contact belongs to.
 *                       example: "67502c0f567a5a46df3e7ec9"
 *                     addedFromDealPipeline:
 *                       type: boolean
 *                       description: Whether the contact was added from a deal pipeline.
 *                       example: false
 *                     pipelineId:
 *                       type: string
 *                       nullable: true
 *                       description: Associated pipeline ID.
 *                     pipelineStageId:
 *                       type: string
 *                       nullable: true
 *                       description: Associated pipeline stage ID.
 *                     lastLinkedInRequestCheck:
 *                       type: string
 *                       nullable: true
 *                       format: date-time
 *                       description: Last time LinkedIn connection was checked.
 *                     variables:
 *                       type: array
 *                       description: Custom variables associated with the contact.
 *                       items:
 *                         type: object
 *                       example: []
 *                     createdAt:
 *                       type: string
 *                       format: date-time
 *                       description: Timestamp when the contact was created.
 *                       example: "2025-05-28T10:00:52.732Z"
 *                     updatedAt:
 *                       type: string
 *                       format: date-time
 *                       description: Timestamp when the contact was last updated.
 *                       example: "2026-01-16T10:23:09.716Z"
 *                     __v:
 *                       type: integer
 *                       description: Version key.
 *                       example: 0
 *       400:
 *         description: Bad Request - Invalid input or variable key doesn't exist.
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
 *                   example: "Variable key does not exist for this contact"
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
 *         description: Not Found - Campaign or contact not found.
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
 *                   example: "Failed to update lead variables"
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
 *                   example: "Lead variables cannot be updated"
 */

router.post('/data/update', [authenticateApiKey, validateUpdateLeadVriable, perSecondLimiter], leadApiController.updateLeadVariable);

/**
 * @swagger
 * /v1/contact/data/set:
 *   post:
 *     tags:
 *       - Contacts
 *     summary: Contact Variable | Set
 *     description: Set or add custom variables for a contact within a campaign. Unlike the update endpoint, this allows you to create new variables that don't already exist. Use this to customize and enhance contact data for targeted marketing efforts.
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
 *               - variables
 *             properties:
 *               campaignId:
 *                 type: string
 *                 description: The unique identifier of the campaign.
 *                 example: "6836de752d99a2d041409812"
 *               email:
 *                 type: string
 *                 format: email
 *                 description: The email address of the contact whose variables are to be set.
 *                 example: "john.doe@company.com"
 *               variables:
 *                 type: object
 *                 description: An object containing key-value pairs of the variables to set. Can include new variables that don't already exist.
 *                 additionalProperties:
 *                   type: string
 *                 example:
 *                   firstName: "Michael"
 *                   lastName: "Johnson"
 *                   customField: "Premium Customer"
 *             example:
 *               campaignId: "6836de752d99a2d041409812"
 *               email: "john.doe@company.com"
 *               variables:
 *                 firstName: "Michael"
 *                 lastName: "Johnson"
 *                 customField: "Premium Customer"
 *     responses:
 *       200:
 *         description: Successfully set contact variables.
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
 *                   example: "Lead variables set successfully"
 *                 data:
 *                   type: object
 *                   description: Updated contact object with new variables.
 *                   properties:
 *                     _id:
 *                       type: string
 *                       description: The unique identifier of the contact.
 *                       example: "6836ded42d99a2d04146d880"
 *                     email:
 *                       type: string
 *                       format: email
 *                       description: The email address of the contact.
 *                       example: "jane.smith@startup.io"
 *                     firstName:
 *                       type: string
 *                       description: The first name of the contact.
 *                       example: "Michael"
 *                     lastName:
 *                       type: string
 *                       description: The last name of the contact.
 *                       example: "Johnson"
 *                     status:
 *                       type: string
 *                       description: The current status of the contact.
 *                       example: "active"
 *                     interest_status:
 *                       type: boolean
 *                       description: Whether the contact has shown interest.
 *                       example: false
 *                     linkedinStatus:
 *                       type: array
 *                       items:
 *                         type: string
 *                       description: LinkedIn connection status.
 *                       example: []
 *                     isRead:
 *                       type: boolean
 *                       description: Whether the contact has been marked as read.
 *                       example: false
 *                     test:
 *                       type: boolean
 *                       description: Whether this is a test contact.
 *                       example: false
 *                     open:
 *                       type: boolean
 *                       description: Whether the email has been opened.
 *                       example: false
 *                     city:
 *                       type: string
 *                       description: The city of the contact.
 *                       example: ""
 *                     state:
 *                       type: string
 *                       description: The state of the contact.
 *                       example: ""
 *                     country:
 *                       type: string
 *                       description: The country of the contact.
 *                       example: ""
 *                     industry:
 *                       type: string
 *                       description: The industry of the contact.
 *                       example: ""
 *                     campaign:
 *                       type: string
 *                       description: The campaign ID this contact belongs to.
 *                       example: "6836de752d99a2d041409812"
 *                     createdBy:
 *                       type: string
 *                       description: User ID who created the contact.
 *                       example: "67502c0f567a5a46df3e7eb8"
 *                     workspaceId:
 *                       type: string
 *                       description: Workspace ID this contact belongs to.
 *                       example: "67502c0f567a5a46df3e7ec9"
 *                     addedFromDealPipeline:
 *                       type: boolean
 *                       description: Whether the contact was added from a deal pipeline.
 *                       example: false
 *                     pipelineId:
 *                       type: string
 *                       nullable: true
 *                       description: Associated pipeline ID.
 *                     pipelineStageId:
 *                       type: string
 *                       nullable: true
 *                       description: Associated pipeline stage ID.
 *                     lastLinkedInRequestCheck:
 *                       type: string
 *                       nullable: true
 *                       format: date-time
 *                       description: Last time LinkedIn connection was checked.
 *                     variables:
 *                       type: array
 *                       description: Custom variables associated with the contact.
 *                       items:
 *                         type: object
 *                         properties:
 *                           variableTitle:
 *                             type: string
 *                             description: The name/key of the variable.
 *                             example: "customField"
 *                           variableValue:
 *                             type: string
 *                             description: The value of the variable.
 *                             example: "Premium Customer"
 *                           type:
 *                             type: string
 *                             nullable: true
 *                           textType:
 *                             type: string
 *                             nullable: true
 *                           textValue:
 *                             type: string
 *                             nullable: true
 *                           _id:
 *                             type: string
 *                             example: "696a11c76ba5be8ce45e0e83"
 *                       example: [
 *                         {
 *                           "variableTitle": "firstName",
 *                           "variableValue": "Michael",
 *                           "type": null,
 *                           "textType": null,
 *                           "textValue": null,
 *                           "_id": "696a11c76ba5be8ce45e0e83"
 *                         },
 *                         {
 *                           "variableTitle": "lastName",
 *                           "variableValue": "Johnson",
 *                           "type": null,
 *                           "textType": null,
 *                           "textValue": null,
 *                           "_id": "696a11c76ba5be8ce45e0e84"
 *                         }
 *                       ]
 *                     createdAt:
 *                       type: string
 *                       format: date-time
 *                       description: Timestamp when the contact was created.
 *                       example: "2025-05-28T10:00:52.732Z"
 *                     updatedAt:
 *                       type: string
 *                       format: date-time
 *                       description: Timestamp when the contact was last updated.
 *                       example: "2026-01-16T10:24:07.596Z"
 *                     __v:
 *                       type: integer
 *                       description: Version key.
 *                       example: 1
 *       400:
 *         description: Bad Request - Invalid input or missing required fields.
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
 *                   example: "Invalid campaign ID, email, or variables"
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
 *         description: Not Found - Campaign or contact not found.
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
 *                   example: "Failed to set lead variables"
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
 *                   example: "Lead variables cannot be set"
 */
router.post('/data/set', [authenticateApiKey, validateSetLeadVriable, perSecondLimiter], leadApiController.setLeadVariable);

/**
 * @swagger
 * /v1/contact/data/remove:
 *   post:
 *     tags:
 *       - Contacts
 *     summary: Contact Variable | Delete
 *     description: Remove specific custom variables from a contact. Provide an array of variable names you want to delete from the contact's data.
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
 *               - variables
 *             properties:
 *               campaignId:
 *                 type: string
 *                 description: The unique identifier of the campaign.
 *                 example: "6836de752d99a2d041409812"
 *               email:
 *                 type: string
 *                 format: email
 *                 description: The email address of the contact whose variables are to be removed.
 *                 example: "john.doe@company.com"
 *               variables:
 *                 type: array
 *                 description: An array containing the names of the variables to remove.
 *                 items:
 *                   type: string
 *                 example: ["customField", "tempVariable"]
 *             example:
 *               campaignId: "6836de752d99a2d041409812"
 *               email: "john.doe@company.com"
 *               variables:
 *                 - "customField"
 *                 - "tempVariable"
 *     responses:
 *       200:
 *         description: Successfully deleted contact variables.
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
 *                   example: "Lead variables deleted successfully"
 *                 data:
 *                   type: object
 *                   description: Updated contact object with specified variables removed.
 *                   properties:
 *                     _id:
 *                       type: string
 *                       description: The unique identifier of the contact.
 *                       example: "6836ded42d99a2d04146d880"
 *                     email:
 *                       type: string
 *                       format: email
 *                       description: The email address of the contact.
 *                       example: "jane.smith@startup.io"
 *                     firstName:
 *                       type: string
 *                       description: The first name of the contact.
 *                       example: "Michael"
 *                     lastName:
 *                       type: string
 *                       description: The last name of the contact.
 *                       example: "Johnson"
 *                     companyName:
 *                       type: string
 *                       description: The company name of the contact.
 *                       example: ""
 *                     status:
 *                       type: string
 *                       description: The current status of the contact.
 *                       example: "active"
 *                     interest_status:
 *                       type: boolean
 *                       description: Whether the contact has shown interest.
 *                       example: false
 *                     linkedinStatus:
 *                       type: array
 *                       items:
 *                         type: string
 *                       description: LinkedIn connection status.
 *                       example: []
 *                     isRead:
 *                       type: boolean
 *                       description: Whether the contact has been marked as read.
 *                       example: false
 *                     test:
 *                       type: boolean
 *                       description: Whether this is a test contact.
 *                       example: false
 *                     open:
 *                       type: boolean
 *                       description: Whether the email has been opened.
 *                       example: false
 *                     city:
 *                       type: string
 *                       description: The city of the contact.
 *                       example: ""
 *                     state:
 *                       type: string
 *                       description: The state of the contact.
 *                       example: ""
 *                     country:
 *                       type: string
 *                       description: The country of the contact.
 *                       example: ""
 *                     industry:
 *                       type: string
 *                       description: The industry of the contact.
 *                       example: ""
 *                     campaign:
 *                       type: string
 *                       description: The campaign ID this contact belongs to.
 *                       example: "6836de752d99a2d041409812"
 *                     createdBy:
 *                       type: string
 *                       description: User ID who created the contact.
 *                       example: "67502c0f567a5a46df3e7eb8"
 *                     workspaceId:
 *                       type: string
 *                       description: Workspace ID this contact belongs to.
 *                       example: "67502c0f567a5a46df3e7ec9"
 *                     addedFromDealPipeline:
 *                       type: boolean
 *                       description: Whether the contact was added from a deal pipeline.
 *                       example: false
 *                     pipelineId:
 *                       type: string
 *                       nullable: true
 *                       description: Associated pipeline ID.
 *                     pipelineStageId:
 *                       type: string
 *                       nullable: true
 *                       description: Associated pipeline stage ID.
 *                     lastLinkedInRequestCheck:
 *                       type: string
 *                       nullable: true
 *                       format: date-time
 *                       description: Last time LinkedIn connection was checked.
 *                     variables:
 *                       type: array
 *                       description: Remaining custom variables after deletion.
 *                       items:
 *                         type: object
 *                         properties:
 *                           variableTitle:
 *                             type: string
 *                             description: The name/key of the variable.
 *                             example: "firstName"
 *                           variableValue:
 *                             type: string
 *                             description: The value of the variable.
 *                             example: "Michael"
 *                           type:
 *                             type: string
 *                             nullable: true
 *                           textType:
 *                             type: string
 *                             nullable: true
 *                           textValue:
 *                             type: string
 *                             nullable: true
 *                           _id:
 *                             type: string
 *                             example: "696a11c76ba5be8ce45e0e83"
 *                       example: [
 *                         {
 *                           "variableTitle": "firstName",
 *                           "variableValue": "Michael",
 *                           "type": null,
 *                           "textType": null,
 *                           "textValue": null,
 *                           "_id": "696a11c76ba5be8ce45e0e83"
 *                         },
 *                         {
 *                           "variableTitle": "lastName",
 *                           "variableValue": "Johnson",
 *                           "type": null,
 *                           "textType": null,
 *                           "textValue": null,
 *                           "_id": "696a11c76ba5be8ce45e0e84"
 *                         }
 *                       ]
 *                     createdAt:
 *                       type: string
 *                       format: date-time
 *                       description: Timestamp when the contact was created.
 *                       example: "2025-05-28T10:00:52.732Z"
 *                     updatedAt:
 *                       type: string
 *                       format: date-time
 *                       description: Timestamp when the contact was last updated.
 *                       example: "2026-01-16T10:26:04.822Z"
 *                     __v:
 *                       type: integer
 *                       description: Version key.
 *                       example: 1
 *       400:
 *         description: Bad Request - Invalid input or missing required fields.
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
 *                   example: "Invalid campaign ID, email, or variables array"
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
 *         description: Not Found - Campaign or contact not found.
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
 *                   example: "Failed to delete lead variables"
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
 *                   example: "Lead variables cannot be deleted"
 */
router.post('/data/remove', [authenticateApiKey, validateRemoveLeadVriable, perSecondLimiter], leadApiController.deleteLeadVariable);

export default router;