import express from 'express';
import * as apiKeyController from "./testApi.controller.js";
import authenticateApiKey from '../../common/middleware/authenticateApiKey.js';
import perSecondLimiter from '../../common/middleware/rateLimit.js';
const router = express.Router();

/**
 * @swagger
 * tags:
 *   - name: Introduction
 *     description: |
 *       **Welcome to the Success.ai API Documentation!**
 *       
 *       Use the side panel on the left to navigate through different sections, or utilize the search bar in
 *       the top left corner to quickly find specific information.
 *       
 *       ### Get Started
 *       
 *       🚀 **Find Your API Key:** The first step to using the Success.ai API is to locate your unique API key for
 *       authenticating your requests. This key is specific to your Success.ai workspace.
 *       To find your API key, navigate to your: Success.ai Dashboard → Settings → Integrations → API
 *       
 *       **Note:** Access to the API key requires a Growth plan or above.
 *       
 *       **Enterprise** — Need higher API limits or large datasets? [Book a free consultation](https://calendly.com/viktor-success/dataset-data-needs-discussion-success-ai?month=2025-04) to unlock
 *       unlimited, enterprise-level access.
 *       
 *       🔑 **Test Your API Key:** Once you have your API key, you can verify its validity by sending a GET
 *       request to the `/v1/authenticate` endpoint with your `api_key` as a query parameter. See the "Test your API key"
 *       section for detailed instructions and examples.
 *       
 *       ### Explore Our Capabilities
 *       
 *       ⚙️ **Explore Endpoints:** Use the navigation panel to the left to discover the various API endpoints
 *       available, including those for managing campaigns, accounts, analytics, and leads. Each section
 *       provides details on the available operations, parameters, request examples, and responses.
 *       
 *       💡 **Understand Rate Limits:** Our platform enforces a rate limit of 10 requests per second to
 *       ensure fair usage and prevent abuse. Refer to the "Rate limits" section for more details.
 *       
 *       ### Contact Exports (Leads) API Rate Limits
 *       
 *       | . | Free/Trial | Starter | Growth | Infinity | Enterprise/Custom |
 *       |-------------|----------|---------|---------|----------|-------------------|
 *       | **Minute** | 50 | 50 | 50 | 100 | 1,000 |
 *       | **Hour** | 50 | 200 | 1,000 | 2,000 | Unlimited |
 *       | **Day** | 50 | 1,200 | 5,000 | 10,000 | Unlimited |
 *       | **Month** | 50 | 1,200 | 5,000 | 100,000 | Unlimited |
 *       | **Year** | 600 | 14,400 | 60,000 | 1,200,000| Unlimited |
 */

/**
 * @swagger
 * /v1/authenticate:
 *   get:
 *     tags:
 *       - Introduction
 *     summary: Test your API key
 *     description: Verify that your API key is valid and retrieve your workspace information.
 *     security:
 *       - ApiKeyAuth: []
 *     parameters:
 *       - name: x-api-key
 *         in: header
 *         required: true
 *         description: Your API key.
 *         schema:
 *           type: string
 *     responses:
 *       200:
 *         description: Successfully authenticated - API key is valid.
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
 *                   example: "API key is valid"
 *                 data:
 *                   type: object
 *                   properties:
 *                     workspaceName:
 *                       type: string
 *                       description: Name of your workspace
 *                       example: "My Organization"
 *       401:
 *         description: Unauthorized - Invalid or missing API key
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
 *         description: Not Found - Workspace not found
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
 *                   example: "Error testing API key"
 */
router.get('/', [authenticateApiKey, perSecondLimiter], apiKeyController.apiKeyTest);
export default router;