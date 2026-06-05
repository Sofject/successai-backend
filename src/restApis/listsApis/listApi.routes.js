import express from 'express';
import * as listApiController from './listApi.controller.js';
import {
  validateCreateList,
  validateDeleteList,
  validateGetList,
  validateGetAllLists,
  validateAddContacts,
  validateRemoveContacts,
  validateSendToCampaign,
  validateExportList,
  validateGetLeadsFromList
} from './listApi.validator.js';
import authenticateApiKey from '../../common/middleware/authenticateApiKey.js';
import perSecondLimiter from '../../common/middleware/rateLimit.js';

const router = express.Router();

/**
 * @swagger
 * tags:
 *   - name: Lists
 *     description: |
 *       **Manage your contact and company lists**
 *
 *       The Lists API allows you to organize and manage your contacts (people) and companies in lists.
 *       You can create separate lists for individuals and companies, add/remove contacts, export data,
 *       and send contacts from lists directly to campaigns.
 *
 *       ### List Types
 *       - **People Lists**: Store individual contacts with emails, names, titles, etc.
 *       - **Company Lists**: Store company information like domains, names, industries, etc.
 *
 *       ### Key Features
 *       - Create and manage unlimited lists (up to 10,000 contacts per list)
 *       - Add up to 500 contacts at once
 *       - Automatic duplicate detection
 *       - Export lists in JSON or CSV format
 *       - Send contacts from lists directly to campaigns
 *       - Search and filter contacts within lists
 */

/**
 * @swagger
 * /v1/list/create/people:
 *   post:
 *     tags:
 *       - Lists
 *     summary: Create a people list
 *     description: Create a new list to store individual contacts (people). Each workspace can have multiple people lists.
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
 *               - name
 *             properties:
 *               name:
 *                 type: string
 *                 description: Name of the list (3–150 characters, must be unique in workspace)
 *                 example: "Q1 2024 Prospects"
 *     responses:
 *       200:
 *         description: People list created successfully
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
 *                   example: "People list created successfully"
 *                 data:
 *                   type: object
 *                   properties:
 *                     listId:
 *                       type: string
 *                       example: "696a18d4a0ed66cb0bf78b26"
 *                     name:
 *                       type: string
 *                       example: "Q1 2024 Prospects"
 *                     listType:
 *                       type: string
 *                       example: "people"
 *                     createdAt:
 *                       type: string
 *                       format: date-time
 *                       example: "2026-01-16T10:54:12.624Z"
 *       400:
 *         description: Bad request – validation error or duplicate list name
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
 *                   example: "List name already exists"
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
router.post('/create/people', [authenticateApiKey, validateCreateList, perSecondLimiter], listApiController.createPeopleList);

/**
 * @swagger
 * /v1/list/create/company:
 *   post:
 *     tags:
 *       - Lists
 *     summary: Create a company list
 *     description: Create a new list to store company information. Each workspace can have multiple company lists.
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
 *               - name
 *             properties:
 *               name:
 *                 type: string
 *                 description: Name of the list (3–150 characters, must be unique in workspace)
 *                 example: "Tech Companies 2024"
 *     responses:
 *       200:
 *         description: Company list created successfully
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
 *                   example: "Company list created successfully"
 *                 data:
 *                   type: object
 *                   properties:
 *                     listId:
 *                       type: string
 *                       example: "696a18e8a0ed66cb0bf78b2e"
 *                     name:
 *                       type: string
 *                       example: "Tech Companies 2024"
 *                     listType:
 *                       type: string
 *                       example: "company"
 *                     createdAt:
 *                       type: string
 *                       format: date-time
 *                       example: "2026-01-16T10:54:32.801Z"
 *       400:
 *         description: Bad request – validation error or duplicate list name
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
 *                   example: "List name already exists"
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
router.post('/create/company', [authenticateApiKey, validateCreateList, perSecondLimiter], listApiController.createCompanyList);

/**
 * @swagger
 * /v1/list/delete/people:
 *   post:
 *     tags:
 *       - Lists
 *     summary: Delete a people list
 *     description: |
 *       Delete a people list and all its contacts.
 *       This action cannot be undone.
 *       Master lists (default lists created for each workspace) cannot be deleted.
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
 *               - listId
 *             properties:
 *               listId:
 *                 type: string
 *                 description: ID of the people list to delete
 *                 example: "507f1f77bcf86cd799439011"
 *     responses:
 *       200:
 *         description: People list deleted successfully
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
 *                   example: "People list deleted successfully"
 *                 data:
 *                   type: object
 *                   properties:
 *                     deletedCount:
 *                       type: integer
 *                       description: Number of contacts deleted with the list
 *                       example: 0
 *       400:
 *         description: Bad request – validation error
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
 *                   example: "Invalid listId"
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
 *         description: List not found or cannot be deleted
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
 *                   example: "Master list cannot be deleted"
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
router.post('/delete/people', [authenticateApiKey, validateDeleteList, perSecondLimiter], listApiController.deletePeopleList);

/**
 * @swagger
 * /v1/list/delete/company:
 *   post:
 *     tags:
 *       - Lists
 *     summary: Delete a company list
 *     description: |
 *       Delete a company list and all its entries.
 *       This action cannot be undone.
 *       Master lists (default lists created for each workspace) cannot be deleted.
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
 *               - listId
 *             properties:
 *               listId:
 *                 type: string
 *                 description: ID of the company list to delete
 *                 example: "507f1f77bcf86cd799439011"
 *     responses:
 *       200:
 *         description: Company list deleted successfully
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
 *                   example: "Company list deleted successfully"
 *                 data:
 *                   type: object
 *                   properties:
 *                     deletedCount:
 *                       type: integer
 *                       description: Number of company records deleted with the list
 *                       example: 0
 *       400:
 *         description: Bad request – validation error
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
 *                   example: "Invalid listId"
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
 *         description: List not found or cannot be deleted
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
 *                   example: "Master list cannot be deleted"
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
router.post('/delete/company', [authenticateApiKey, validateDeleteList, perSecondLimiter], listApiController.deleteCompanyList);

/**
 * @swagger
 * /v1/list/get:
 *   get:
 *     tags:
 *       - Lists
 *     summary: Get list details
 *     description: Retrieve detailed information about a specific list including its type, contact count, and timestamps.
 *     security:
 *       - ApiKeyAuth: []
 *     parameters:
 *       - name: x-api-key
 *         in: header
 *         required: true
 *         description: Your API key.
 *         schema:
 *           type: string
 *       - name: listId
 *         in: query
 *         required: true
 *         description: The unique identifier of the list.
 *         schema:
 *           type: string
 *         example: "696a18e8a0ed66cb0bf78b2e"
 *     responses:
 *       200:
 *         description: Successfully retrieved list details.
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
 *                   example: "List details fetched successfully"
 *                 data:
 *                   type: object
 *                   properties:
 *                     listId:
 *                       type: string
 *                       description: The unique identifier of the list.
 *                       example: "696a18e8a0ed66cb0bf78b2e"
 *                     name:
 *                       type: string
 *                       description: The name of the list.
 *                       example: "Tech Companies 2024"
 *                     listType:
 *                       type: string
 *                       description: The type of list (people or company).
 *                       enum: [people, company]
 *                       example: "company"
 *                     count:
 *                       type: integer
 *                       description: The number of contacts in the list.
 *                       example: 0
 *                     createdAt:
 *                       type: string
 *                       format: date-time
 *                       description: Timestamp when the list was created.
 *                       example: "2026-01-16T10:54:32.801Z"
 *                     updatedAt:
 *                       type: string
 *                       format: date-time
 *                       description: Timestamp when the list was last updated.
 *                       example: "2026-01-16T10:54:32.801Z"
 *                     isMasterList:
 *                       type: boolean
 *                       description: Whether this is a master list.
 *                       example: false
 *       400:
 *         description: Bad Request - Missing or invalid listId parameter.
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
 *                   example: "Invalid list ID"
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
 *         description: Not Found - List not found.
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
 *                   example: "List not found"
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
router.get('/get', [authenticateApiKey, validateGetList, perSecondLimiter], listApiController.getListDetails);

/**
 * @swagger
 * /v1/list/all:
 *   get:
 *     tags:
 *       - Lists
 *     summary: List all lists
 *     description: |
 *       Retrieve a paginated list of all lists in your workspace. You can filter by list type (people or companies)
 *       and search by name.
 *     security:
 *       - ApiKeyAuth: []
 *     parameters:
 *       - name: x-api-key
 *         in: header
 *         required: true
 *         description: Your API key.
 *         schema:
 *           type: string
 *       - name: alignment
 *         in: query
 *         required: false
 *         description: Filter by list type
 *         schema:
 *           type: string
 *           enum: [people, companies]
 *         example: "people"
 *       - name: search
 *         in: query
 *         required: false
 *         description: Search lists by name
 *         schema:
 *           type: string
 *         example: "Q1 2024"
 *       - name: skip
 *         in: query
 *         required: false
 *         description: Number of lists to skip (for pagination)
 *         schema:
 *           type: integer
 *           default: 0
 *         example: 0
 *       - name: limit
 *         in: query
 *         required: false
 *         description: Maximum number of lists to return (max 50)
 *         schema:
 *           type: integer
 *           default: 50
 *           maximum: 50
 *         example: 50
 *     responses:
 *       200:
 *         description: Successfully retrieved all lists.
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
 *                   example: "All lists fetched successfully"
 *                 data:
 *                   type: object
 *                   properties:
 *                     lists:
 *                       type: array
 *                       description: Array of lists in the workspace.
 *                       items:
 *                         type: object
 *                         properties:
 *                           listId:
 *                             type: string
 *                             description: The unique identifier of the list.
 *                             example: "673271d82448246e6de67307"
 *                           name:
 *                             type: string
 *                             description: The name of the list.
 *                             example: "People_List"
 *                           listType:
 *                             type: string
 *                             description: The type of list (people or company).
 *                             enum: [people, company]
 *                             example: "people"
 *                           count:
 *                             type: integer
 *                             description: The number of contacts in the list.
 *                             example: 5
 *                           createdAt:
 *                             type: string
 *                             format: date-time
 *                             description: Timestamp when the list was created.
 *                             example: "2024-11-11T21:06:32.061Z"
 *                           updatedAt:
 *                             type: string
 *                             format: date-time
 *                             description: Timestamp when the list was last updated.
 *                             example: "2025-04-16T09:55:33.294Z"
 *                     pagination:
 *                       type: object
 *                       description: Pagination metadata.
 *                       properties:
 *                         total:
 *                           type: integer
 *                           description: Total number of lists matching the criteria.
 *                           example: 5
 *                         limit:
 *                           type: integer
 *                           description: Maximum number of lists per page.
 *                           example: 50
 *                         skip:
 *                           type: integer
 *                           description: Number of lists skipped.
 *                           example: 0
 *                         page:
 *                           type: integer
 *                           description: Current page number.
 *                           example: 1
 *                         totalPages:
 *                           type: integer
 *                           description: Total number of pages.
 *                           example: 1
 *                         hasMore:
 *                           type: boolean
 *                           description: Whether there are more results available.
 *                           example: false
 *       400:
 *         description: Bad Request - Validation error or invalid parameters.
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
 *                   example: "Invalid parameters"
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
router.get('/all', [authenticateApiKey, validateGetAllLists, perSecondLimiter], listApiController.getAllLists);

/**
 * @swagger
 * /v1/list/leads:
 *   get:
 *     tags:
 *       - Lists
 *     summary: Get leads from a people list
 *     description: |
 *       Retrieve contacts from a people list with pagination support. You can search and filter contacts
 *       within the list. This endpoint returns detailed contact information including emails, names, titles,
 *       companies, and other profile data.
 *
 *       **Features:**
 *       - Pagination with customizable offset and limit
 *       - Search across email, name, company, and title fields
 *     security:
 *       - ApiKeyAuth: []
 *     parameters:
 *       - name: x-api-key
 *         in: header
 *         required: true
 *         description: Your API key.
 *         schema:
 *           type: string
 *       - name: listId
 *         in: query
 *         required: true
 *         description: The unique identifier of the people list.
 *         schema:
 *           type: string
 *         example: "68495d8e589099bd50f501ad"
 *       - name: offset
 *         in: query
 *         required: false
 *         description: Number of contacts to skip (for pagination).
 *         schema:
 *           type: integer
 *           default: 0
 *         example: 0
 *       - name: limit
 *         in: query
 *         required: false
 *         description: Maximum number of contacts to return (max 1000).
 *         schema:
 *           type: integer
 *           default: 50
 *           maximum: 1000
 *         example: 50
 *       - name: search
 *         in: query
 *         required: false
 *         description: Search term to filter contacts by email, name, company, or title.
 *         schema:
 *           type: string
 *         example: "manager"
 *     responses:
 *       200:
 *         description: Successfully retrieved contacts from the list.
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
 *                   example: "Leads fetched from list successfully"
 *                 data:
 *                   type: object
 *                   properties:
 *                     contacts:
 *                       type: array
 *                       description: Array of contacts from the list.
 *                       items:
 *                         type: object
 *                         properties:
 *                           _id:
 *                             type: string
 *                             description: MongoDB document ID.
 *                             example: "695762cdc8baa98925f6ca46"
 *                           id:
 *                             type: string
 *                             description: Contact ID.
 *                             example: "68f93815b26348d792357772"
 *                           name:
 *                             type: string
 *                             description: Full name of the contact.
 *                             example: "Sarah Johnson"
 *                           first_name:
 *                             type: string
 *                             description: First name of the contact.
 *                             example: "Sarah"
 *                           last_name:
 *                             type: string
 *                             description: Last name of the contact.
 *                             example: "Johnson"
 *                           email:
 *                             type: string
 *                             format: email
 *                             description: Email address of the contact.
 *                             example: "sarah.johnson@techcorp.com"
 *                           email_status:
 *                             type: string
 *                             description: Email verification status.
 *                             example: "Valid (Esp)"
 *                           validation_status:
 *                             type: string
 *                             description: Current validation status.
 *                             enum: [VALIDATING, DELIVERABLE, UNDELIVERABLE, RISKY, UNKNOWN]
 *                             example: "DELIVERABLE"
 *                           phone_numbers:
 *                             type: string
 *                             description: Phone number(s) of the contact.
 *                             example: "+1-555-123-4567"
 *                           title:
 *                             type: string
 *                             description: Job title of the contact.
 *                             example: "Senior Product Manager"
 *                           company:
 *                             type: string
 *                             description: Company name.
 *                             example: "TechCorp Solutions"
 *                           industry:
 *                             type: string
 *                             description: Industry of the company.
 *                             example: "Technology"
 *                           website:
 *                             type: string
 *                             description: Company website.
 *                             example: "techcorp.com"
 *                           location:
 *                             type: string
 *                             description: General location of the contact.
 *                             example: "San Francisco, CA"
 *                           country:
 *                             type: string
 *                             description: Country of the contact.
 *                             example: "United States"
 *                           state:
 *                             type: string
 *                             description: State/province of the contact.
 *                             example: "California"
 *                           city:
 *                             type: string
 *                             description: City of the contact.
 *                             example: "San Francisco"
 *                           company_location:
 *                             type: string
 *                             description: Company location.
 *                             example: "San Francisco"
 *                           linkedin_url:
 *                             type: string
 *                             description: LinkedIn profile URL.
 *                             example: "linkedin.com/in/sarah-johnson-123"
 *                           profile_pic:
 *                             type: string
 *                             description: URL to profile picture.
 *                             example: "https://example.com/photo.jpg"
 *                           recordType:
 *                             type: string
 *                             description: Type of record.
 *                             example: "person"
 *                           list:
 *                             type: string
 *                             description: List ID this contact belongs to.
 *                             example: "68495d8e589099bd50f501ad"
 *                           workspaceId:
 *                             type: string
 *                             description: Workspace ID.
 *                             example: "67502c0f567a5a46df3e7ec9"
 *                           batchId:
 *                             type: string
 *                             description: Batch ID for bulk imports.
 *                             example: "695762c8e0d7e5cced42064e"
 *                           csvId:
 *                             type: string
 *                             description: CSV import ID.
 *                             example: "695762c8e0d7e5cced42064e"
 *                           queryHash:
 *                             type: string
 *                             description: Hash of the search query used.
 *                             example: "c667f5cb21befc2a0793fb020fc96059"
 *                           deleted:
 *                             type: boolean
 *                             description: Whether the contact is deleted.
 *                             example: false
 *                           createdAt:
 *                             type: string
 *                             format: date-time
 *                             description: Timestamp when the contact was created.
 *                             example: "2026-01-02T06:16:45.373Z"
 *                           updatedAt:
 *                             type: string
 *                             format: date-time
 *                             description: Timestamp when the contact was last updated.
 *                             example: "2026-01-02T06:16:45.373Z"
 *                           __v:
 *                             type: integer
 *                             description: Version key.
 *                             example: 0
 *                     pagination:
 *                       type: object
 *                       description: Pagination metadata.
 *                       properties:
 *                         total:
 *                           type: integer
 *                           description: Total number of contacts in the list.
 *                           example: 2099
 *                         offset:
 *                           type: integer
 *                           description: Number of contacts skipped.
 *                           example: 0
 *                         limit:
 *                           type: integer
 *                           description: Maximum number of contacts returned.
 *                           example: 1
 *                         hasMore:
 *                           type: boolean
 *                           description: Whether there are more contacts to fetch.
 *                           example: true
 *                         listType:
 *                           type: string
 *                           description: Type of list.
 *                           enum: [people, company]
 *                           example: "people"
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
 *                   example: "Invalid list ID"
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
 *         description: Not Found - List not found.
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
 *                   example: "List not found"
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
router.get('/leads', [authenticateApiKey, validateGetLeadsFromList, perSecondLimiter], listApiController.getLeadsFromList);

/**
 * @swagger
 * /v1/list/companies:
 *   get:
 *     tags:
 *       - Lists
 *     summary: Get companies from a company list
 *     description: |
 *       Retrieve company records from a company list with pagination support. You can search and filter
 *       companies within the list. This endpoint returns detailed company information including names,
 *       domains, industries, locations, and other company data.
 *
 *       **Features:**
 *       - Pagination with customizable offset and limit
 *       - Search across name, domain, website, industry, and location fields
 *     security:
 *       - ApiKeyAuth: []
 *     parameters:
 *       - name: x-api-key
 *         in: header
 *         required: true
 *         description: Your API key.
 *         schema:
 *           type: string
 *       - name: listId
 *         in: query
 *         required: true
 *         description: The unique identifier of the company list.
 *         schema:
 *           type: string
 *         example: "683d7d2293a39ee1c6651588"
 *       - name: offset
 *         in: query
 *         required: false
 *         description: Number of companies to skip (for pagination).
 *         schema:
 *           type: integer
 *           default: 0
 *         example: 0
 *       - name: limit
 *         in: query
 *         required: false
 *         description: Maximum number of companies to return (max 1000).
 *         schema:
 *           type: integer
 *           default: 50
 *           maximum: 1000
 *         example: 50
 *       - name: search
 *         in: query
 *         required: false
 *         description: Search term to filter companies by name, domain, website, industry, or location.
 *         schema:
 *           type: string
 *         example: "technology"
 *     responses:
 *       200:
 *         description: Successfully retrieved companies from the list.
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
 *                   example: "Companies fetched from list successfully"
 *                 data:
 *                   type: object
 *                   properties:
 *                     contacts:
 *                       type: array
 *                       description: Array of company records from the list.
 *                       items:
 *                         type: object
 *                         properties:
 *                           _id:
 *                             type: string
 *                             description: MongoDB document ID.
 *                             example: "696a2424cf11fd0217574000"
 *                           id:
 *                             type: string
 *                             description: Company ID.
 *                             example: "696a2424cf11fd0217574000"
 *                           name:
 *                             type: string
 *                             description: Company name.
 *                             example: "TechCorp Solutions"
 *                           domain:
 *                             type: string
 *                             description: Company domain.
 *                             example: "techcorp.com"
 *                           website:
 *                             type: string
 *                             description: Company website URL.
 *                             example: "techcorp.com"
 *                           linkedin_url:
 *                             type: string
 *                             description: LinkedIn company page URL.
 *                             example: "linkedin.com/company/techcorp"
 *                           industry:
 *                             type: string
 *                             description: Industry category.
 *                             example: "Technology"
 *                           country:
 *                             type: string
 *                             description: Country where the company is located.
 *                             example: "US"
 *                           state:
 *                             type: string
 *                             description: State/province where the company is located.
 *                             example: "CA"
 *                           city:
 *                             type: string
 *                             description: City where the company is located.
 *                             example: "San Francisco"
 *                           recordType:
 *                             type: string
 *                             description: Type of record.
 *                             example: "company"
 *                           savedContactsCount:
 *                             type: integer
 *                             description: Number of saved contacts associated with this company.
 *                             example: 0
 *                           list:
 *                             type: string
 *                             description: List ID this company belongs to.
 *                             example: "683d7d2293a39ee1c6651588"
 *                           workspaceId:
 *                             type: string
 *                             description: Workspace ID.
 *                             example: "67502c0f567a5a46df3e7ec9"
 *                           batchId:
 *                             type: string
 *                             description: Batch ID for bulk imports.
 *                             example: "a6316e79-95e2-4983-b3e1-ec23ea1ee2c6"
 *                           csvId:
 *                             type: string
 *                             description: CSV import ID.
 *                             example: "696a2424a0ed66cb0bf78e8e"
 *                           queryHash:
 *                             type: string
 *                             description: Hash of the search query used.
 *                             example: "d33803629a13fd75b07397b944e5ff69"
 *                           source:
 *                             type: string
 *                             description: Source of the company record.
 *                             example: "LEAD_FINDER"
 *                           deleted:
 *                             type: boolean
 *                             description: Whether the company is deleted.
 *                             example: false
 *                           createdAt:
 *                             type: string
 *                             format: date-time
 *                             description: Timestamp when the company was created.
 *                             example: "2026-01-16T11:42:28.825Z"
 *                           updatedAt:
 *                             type: string
 *                             format: date-time
 *                             description: Timestamp when the company was last updated.
 *                             example: "2026-01-16T11:42:28.825Z"
 *                           __v:
 *                             type: integer
 *                             description: Version key.
 *                             example: 0
 *                     pagination:
 *                       type: object
 *                       description: Pagination metadata.
 *                       properties:
 *                         total:
 *                           type: integer
 *                           description: Total number of companies in the list.
 *                           example: 4
 *                         offset:
 *                           type: integer
 *                           description: Number of companies skipped.
 *                           example: 0
 *                         limit:
 *                           type: integer
 *                           description: Maximum number of companies returned.
 *                           example: 1
 *                         hasMore:
 *                           type: boolean
 *                           description: Whether there are more companies to fetch.
 *                           example: true
 *                         listType:
 *                           type: string
 *                           description: Type of list.
 *                           enum: [people, company]
 *                           example: "company"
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
 *                   example: "Invalid list ID"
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
 *         description: Not Found - List not found.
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
 *                   example: "List not found"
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
router.get('/companies', [authenticateApiKey, validateGetLeadsFromList, perSecondLimiter], listApiController.getCompaniesFromList);

/**
 * @swagger
 * /v1/list/add/leads:
 *   post:
 *     tags:
 *       - Lists
 *     summary: Add leads to a people list
 *     description: |
 *       Add individual contacts (leads) to a people list. You can add up to 500 contacts at once.
 *       Duplicate detection is enabled by default based on email addresses.
 *
 *       **Note:** Each list can contain a maximum of 10,000 contacts.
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
 *               - listId
 *               - contacts
 *             properties:
 *               listId:
 *                 type: string
 *                 description: The unique identifier of the people list.
 *                 example: "68495d8e589099bd50f501ad"
 *               skipDuplicates:
 *                 type: boolean
 *                 description: Skip contacts that already exist in the list (default true).
 *                 default: true
 *                 example: true
 *               contacts:
 *                 type: array
 *                 description: Array of contact objects to add (max 500).
 *                 maxItems: 500
 *                 items:
 *                   type: object
 *                   properties:
 *                     id:
 *                       type: string
 *                       description: Contact ID (optional).
 *                     email:
 *                       type: string
 *                       format: email
 *                       description: Email address of the contact.
 *                     first_name:
 *                       type: string
 *                       description: First name of the contact.
 *                     last_name:
 *                       type: string
 *                       description: Last name of the contact.
 *                     title:
 *                       type: string
 *                       description: Job title of the contact.
 *                     company:
 *                       type: string
 *                       description: Company name.
 *                     location:
 *                       type: string
 *                       description: Location of the contact.
 *                     phone_numbers:
 *                       type: string
 *                       description: Phone number(s).
 *                     linkedin_url:
 *                       type: string
 *                       description: LinkedIn profile URL.
 *                     profile_pic:
 *                       type: string
 *                       description: URL to profile picture.
 *           example:
 *             listId: "68495d8e589099bd50f501ad"
 *             skipDuplicates: true
 *             contacts:
 *               - email: "sarah.johnson@techcorp.com"
 *                 first_name: "Sarah"
 *                 last_name: "Johnson"
 *                 title: "Product Manager"
 *                 company: "TechCorp Solutions"
 *                 location: "San Francisco, CA"
 *               - email: "michael.chen@startup.io"
 *                 first_name: "Michael"
 *                 last_name: "Chen"
 *                 title: "Engineering Lead"
 *                 company: "StartupIO"
 *                 location: "Austin, TX"
 *     responses:
 *       200:
 *         description: Successfully added contacts to the list.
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
 *                   example: "Leads added to list successfully"
 *                 data:
 *                   type: object
 *                   properties:
 *                     added:
 *                       type: integer
 *                       description: Number of contacts successfully added to the list.
 *                       example: 2
 *                     duplicates:
 *                       type: integer
 *                       description: Number of duplicate contacts that were skipped.
 *                       example: 0
 *                     total:
 *                       type: integer
 *                       description: Total number of contacts now in the list.
 *                       example: 2
 *       400:
 *         description: Bad Request - Validation error or list limit exceeded.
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
 *                   example: "List limit exceeded. Maximum 10,000 contacts allowed."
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
 *         description: Not Found - List not found.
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
 *                   example: "List not found"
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
router.post('/add/leads', [authenticateApiKey, validateAddContacts, perSecondLimiter], listApiController.addLeadsToList);

/**
 * @swagger
 * /v1/list/add/companies:
 *   post:
 *     tags:
 *       - Lists
 *     summary: Add companies to a company list
 *     description: |
 *       Add company records to a company list. You can add up to 500 companies at once.
 *       Duplicate detection is enabled by default based on company domain or name.
 *
 *       **Note:** Each list can contain a maximum of 10,000 companies.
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
 *               - listId
 *               - contacts
 *             properties:
 *               listId:
 *                 type: string
 *                 description: The unique identifier of the company list.
 *                 example: "683d7d2293a39ee1c6651588"
 *               skipDuplicates:
 *                 type: boolean
 *                 description: Skip companies that already exist in the list (default true).
 *                 default: true
 *                 example: true
 *               contacts:
 *                 type: array
 *                 description: Array of company objects (max 500).
 *                 maxItems: 500
 *                 items:
 *                   type: object
 *                   properties:
 *                     id:
 *                       type: string
 *                       description: Company ID (optional).
 *                     name:
 *                       type: string
 *                       description: Company name.
 *                       example: "TechCorp Solutions"
 *                     domain:
 *                       type: string
 *                       description: Company domain.
 *                       example: "techcorp.com"
 *                     website:
 *                       type: string
 *                       description: Company website URL.
 *                       example: "https://techcorp.com"
 *                     industry:
 *                       type: string
 *                       description: Industry category.
 *                       example: "Technology"
 *                     location:
 *                       type: string
 *                       description: Company location.
 *                       example: "San Francisco, CA"
 *                     linkedin_url:
 *                       type: string
 *                       description: LinkedIn company page URL.
 *                       example: "https://linkedin.com/company/techcorp"
 *           example:
 *             listId: "683d7d2293a39ee1c6651588"
 *             skipDuplicates: true
 *             contacts:
 *               - name: "TechCorp Solutions"
 *                 domain: "techcorp.com"
 *                 website: "https://techcorp.com"
 *                 industry: "Technology"
 *                 location: "San Francisco, CA"
 *                 linkedin_url: "https://linkedin.com/company/techcorp"
 *               - name: "Innovation Labs"
 *                 domain: "innovationlabs.io"
 *                 website: "https://innovationlabs.io"
 *                 industry: "Software"
 *                 location: "Austin, TX"
 *                 linkedin_url: "https://linkedin.com/company/innovation-labs"
 *     responses:
 *       200:
 *         description: Successfully added companies to the list.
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
 *                   example: "Companies added to list successfully"
 *                 data:
 *                   type: object
 *                   properties:
 *                     added:
 *                       type: integer
 *                       description: Number of companies successfully added to the list.
 *                       example: 2
 *                     duplicates:
 *                       type: integer
 *                       description: Number of companies that were duplicates and skipped.
 *                       example: 0
 *                     total:
 *                       type: integer
 *                       description: Total number of companies now in the list.
 *                       example: 3
 *       400:
 *         description: Bad Request - Validation error or list limit exceeded.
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
 *                   example: "List limit exceeded. Maximum 10,000 companies allowed per list"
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
 *         description: Not Found - List not found.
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
 *                   example: "List not found"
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
router.post('/add/companies', [authenticateApiKey, validateAddContacts, perSecondLimiter], listApiController.addCompaniesToList);

/**
 * @swagger
 * /v1/list/remove/leads:
 *   post:
 *     tags:
 *       - Lists
 *     summary: Remove leads from a people list
 *     description: |
 *       Remove specific contacts from a people list by their contact IDs.
 *       This is a soft delete operation - the contacts are marked as deleted but not permanently removed.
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
 *               - listId
 *               - contactIds
 *             properties:
 *               listId:
 *                 type: string
 *                 description: The unique identifier of the people list.
 *                 example: "68495d8e589099bd50f501ad"
 *               contactIds:
 *                 type: array
 *                 description: Array of contact IDs to remove from the list.
 *                 items:
 *                   type: string
 *                 example: ["695762cdc8baa98925f6ca46", "695762cdc8baa98925f6ca47"]
 *           example:
 *             listId: "68495d8e589099bd50f501ad"
 *             contactIds:
 *               - "695762cdc8baa98925f6ca46"
 *               - "695762cdc8baa98925f6ca47"
 *     responses:
 *       200:
 *         description: Successfully removed contacts from the list.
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
 *                   example: "Leads removed from list successfully"
 *                 data:
 *                   type: object
 *                   properties:
 *                     removed:
 *                       type: integer
 *                       description: Number of contacts successfully removed from the list.
 *                       example: 1
 *                     remaining:
 *                       type: integer
 *                       description: Number of contacts remaining in the list.
 *                       example: 1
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
 *                   example: "Invalid contact IDs"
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
 *         description: Not Found - List not found.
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
 *                   example: "List not found"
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
router.post('/remove/leads', [authenticateApiKey, validateRemoveContacts, perSecondLimiter], listApiController.removeLeadsFromList);

/**
 * @swagger
 * /v1/list/remove/companies:
 *   post:
 *     tags:
 *       - Lists
 *     summary: Remove companies from a company list
 *     description: |
 *       Remove specific companies from a company list by their company IDs.
 *       This is a soft delete operation — the companies are marked as deleted
 *       but not permanently removed from the database.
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
 *               - listId
 *               - contactIds
 *             properties:
 *               listId:
 *                 type: string
 *                 description: ID of the company list
 *                 example: "507f1f77bcf86cd799439012"
 *               contactIds:
 *                 type: array
 *                 description: Array of company IDs to remove from the list
 *                 items:
 *                   type: string
 *                 example:
 *                   - "507f1f77bcf86cd799439015"
 *                   - "507f1f77bcf86cd799439016"
 *     responses:
 *       200:
 *         description: Companies removed from list successfully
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
 *                   example: "Companies removed from list successfully"
 *                 data:
 *                   type: object
 *                   properties:
 *                     removed:
 *                       type: integer
 *                       description: Number of companies removed from the list
 *                       example: 0
 *                     remaining:
 *                       type: integer
 *                       description: Number of companies remaining in the list
 *                       example: 3
 *       400:
 *         description: Bad request – validation error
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
 *                   example: "Invalid contactIds"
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
 *         description: List not found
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
 *                   example: "List not found"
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
router.post('/remove/companies', [authenticateApiKey, validateRemoveContacts, perSecondLimiter], listApiController.removeCompaniesFromList);

/**
 * @swagger
 * /v1/list/send-to-campaign:
 *   post:
 *     tags:
 *       - Lists
 *     summary: Send leads from a list to a campaign
 *     description: |
 *       Add contacts from a list directly to a campaign.
 *       This operation is asynchronous — contacts are queued and processed in the background.
 *
 *       **Range Selection Options (choose one approach):**
 *       - `offset` + `limit` → pagination-style selection
 *       - `start` + `end` → specific row range (1-based index)
 *
 *       **Filtering & Controls:**
 *       - `search` → filter contacts by name, email, company, etc.
 *       - `queryHash` → filter using a saved query identifier
 *       - `skipDuplicates` → skip contacts already added to the campaign
 *       - `bounceCheck` → verify email deliverability before adding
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
 *               - listId
 *               - campaignId
 *             properties:
 *               listId:
 *                 type: string
 *                 description: ID of the source list
 *                 example: "507f1f77bcf86cd799439011"
 *               campaignId:
 *                 type: string
 *                 description: ID of the destination campaign
 *                 example: "507f1f77bcf86cd799439020"
 *               skipDuplicates:
 *                 type: boolean
 *                 description: Skip contacts already in the campaign
 *                 default: true
 *               bounceCheck:
 *                 type: boolean
 *                 description: Verify email deliverability before adding
 *                 default: true
 *               offset:
 *                 type: integer
 *                 description: Number of contacts to skip (used with limit)
 *                 default: 0
 *               limit:
 *                 type: integer
 *                 description: Maximum number of contacts to add (max 10,000)
 *                 default: 1000
 *               start:
 *                 type: integer
 *                 description: Starting row number (1-based, use with end)
 *               end:
 *                 type: integer
 *                 description: Ending row number (1-based, use with start)
 *               search:
 *                 type: string
 *                 description: Search term to filter contacts
 *               queryHash:
 *                 type: string
 *                 description: Query hash to filter specific results
 *           example:
 *             listId: "507f1f77bcf86cd799439011"
 *             campaignId: "507f1f77bcf86cd799439020"
 *             skipDuplicates: true
 *             bounceCheck: true
 *             limit: 500
 *     responses:
 *       200:
 *         description: Contacts from the list have been queued for addition to the campaign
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
 *                   example: "List sent to campaign successfully"
 *                 data:
 *                   type: object
 *                   description: Empty object (processing happens asynchronously)
 *                   example: {}
 *       400:
 *         description: Bad request – validation error or invalid range selection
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
 *                   example: "Invalid range selection"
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
 *         description: List or campaign not found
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
router.post('/send-to-campaign', [authenticateApiKey, validateSendToCampaign, perSecondLimiter], listApiController.sendListToCampaign);

/**
 * @swagger
 * /v1/list/export:
 *   get:
 *     tags:
 *       - Lists
 *     summary: Export list
 *     description: |
 *       Export contacts from a list in JSON or CSV format.
 *
 *       **Supported Formats:**
 *       - `json` → Structured JSON response with metadata
 *       - `csv` → Downloadable CSV file
 *
 *       **Range Selection (choose one approach):**
 *       - `offset` + `limit` → pagination-style export
 *       - `start` + `end` → specific row range (1-based index)
 *
 *       **Limits:**
 *       - Maximum 10,000 records per request
 *       - For larger lists, use multiple requests with pagination
 *     security:
 *       - ApiKeyAuth: []
 *     parameters:
 *       - name: x-api-key
 *         in: header
 *         required: true
 *         description: Your API key
 *         schema:
 *           type: string
 *       - name: listId
 *         in: query
 *         required: true
 *         description: ID of the list to export
 *         schema:
 *           type: string
 *           example: "507f1f77bcf86cd799439011"
 *       - name: format
 *         in: query
 *         required: false
 *         description: Export format
 *         schema:
 *           type: string
 *           enum: [json, csv]
 *           default: json
 *       - name: offset
 *         in: query
 *         required: false
 *         description: Number of records to skip (used with limit)
 *         schema:
 *           type: integer
 *           default: 0
 *       - name: limit
 *         in: query
 *         required: false
 *         description: Maximum number of records to export
 *         schema:
 *           type: integer
 *           default: 1000
 *           maximum: 10000
 *       - name: start
 *         in: query
 *         required: false
 *         description: Starting row number (1-based, use with end)
 *         schema:
 *           type: integer
 *       - name: end
 *         in: query
 *         required: false
 *         description: Ending row number (1-based, use with start)
 *         schema:
 *           type: integer
 *     responses:
 *       200:
 *         description: Export successful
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
 *                   example: "List exported successfully"
 *                 data:
 *                   type: object
 *                   properties:
 *                     data:
 *                       type: array
 *                       items:
 *                         type: object
 *                         additionalProperties: true
 *                     metadata:
 *                       type: object
 *                       properties:
 *                         total:
 *                           type: integer
 *                           example: 2100
 *                         offset:
 *                           type: integer
 *                           example: 0
 *                         limit:
 *                           type: integer
 *                           example: 1
 *                         returned:
 *                           type: integer
 *                           example: 1
 *                         hasMore:
 *                           type: boolean
 *                           example: true
 *                         listType:
 *                           type: string
 *                           example: "people"
 *           text/csv:
 *             schema:
 *               type: string
 *               format: binary
 *       400:
 *         description: Bad request – validation error or invalid range selection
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
 *                   example: "Invalid range selection"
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
 *         description: List not found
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
 *                   example: "List not found"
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
router.get('/export', [authenticateApiKey, validateExportList, perSecondLimiter], listApiController.exportList);

export default router;
