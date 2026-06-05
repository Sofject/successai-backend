import express from 'express';
import perSecondLimiter from '../../common/middleware/rateLimit.js';
import authenticateApiKey from '../../common/middleware/authenticateApiKey.js';
import { getRateLimits } from './rateLimit.service.js';
import { CreateErrorResponse, CreateSuccessResponse } from "../responseHelper.js";

const router = express.Router();

/**
 * @swagger
 * /v1/ratelimit/limits:
 *   get:
 *     tags:
 *       - Introduction
 *     summary: Rate limits
 *     description: |
 *       Our platform allows a maximum of 10 requests per second to prevent abuse.
 *       <br><br>
 *       Going above this limit will return an error for all request types (POST/GET).
 *       <br><br>
 *       Use this endpoint to check your current rate limit status and remaining quota for requests per minute, hour, and day.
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
 *         description: Successfully retrieved rate limit information.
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
 *                   example: "You are within the rate limit"
 *                 data:
 *                   type: object
 *                   properties:
 *                     limits:
 *                       type: object
 *                       description: Current rate limit usage for your workspace.
 *                       properties:
 *                         perMin:
 *                           type: integer
 *                           description: Number of requests made in the current minute.
 *                           example: 0
 *                         perHour:
 *                           type: integer
 *                           description: Number of requests made in the current hour.
 *                           example: 0
 *                         perDay:
 *                           type: integer
 *                           description: Number of requests made in the current day.
 *                           example: 0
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
 *       429:
 *         description: Rate limit exceeded - Too many requests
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
 *                   example: "Too many requests"
 */
router.get('/limits', [authenticateApiKey, perSecondLimiter], async (req, res) => {
  const workspaceId = req.workspace._id;
  const limits = await getRateLimits(workspaceId);

  return res.status(200).json(
    CreateSuccessResponse('You are within the rate limit', { limits: limits }),
  );
});

export default router;