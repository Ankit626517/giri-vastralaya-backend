import { Router } from 'express';

import { login, logout, refresh, register } from '../controllers/auth-controller.js';
import { asyncHandler } from '../utils/async-handler.js';
import { authRateLimitMiddleware } from '../middlewares/security-middleware.js';
import { validate } from '../middlewares/validation-middleware.js';
import {
  emptyAuthRequestSchema,
  loginRequestSchema,
  registerRequestSchema,
} from '../validators/auth-schema.js';

const router = Router();

/**
 * @openapi
 * /api/v1/auth/register:
 *   post:
 *     summary: Create a customer account
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [name, email, password]
 *             properties:
 *               name:
 *                 type: string
 *               email:
 *                 type: string
 *                 format: email
 *               password:
 *                 type: string
 *                 format: password
 *               phone:
 *                 type: string
 *     responses:
 *       201:
 *         description: Account created.
 *       400:
 *         description: Validation failed.
 *       409:
 *         description: Email is already registered.
 */
router.post('/register', authRateLimitMiddleware, validate(registerRequestSchema), asyncHandler(register));

/**
 * @openapi
 * /api/v1/auth/login:
 *   post:
 *     summary: Log in with an email address and password
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [email, password]
 *             properties:
 *               email:
 *                 type: string
 *                 format: email
 *               password:
 *                 type: string
 *                 format: password
 *     responses:
 *       200:
 *         description: Login succeeded.
 *       401:
 *         description: Credentials are invalid.
 *       429:
 *         description: Too many authentication attempts.
 */
router.post('/login', authRateLimitMiddleware, validate(loginRequestSchema), asyncHandler(login));

/**
 * @openapi
 * /api/v1/auth/refresh:
 *   post:
 *     summary: Refresh an expired access token
 *     description: Reads and rotates the httpOnly refresh-token cookie, then returns a new access token.
 *     responses:
 *       200:
 *         description: Access token refreshed and refresh cookie rotated.
 *       400:
 *         description: The request body, parameters, or query are invalid.
 *       401:
 *         description: Refresh token is missing, invalid, expired, or revoked.
 */
router.post('/refresh', validate(emptyAuthRequestSchema), asyncHandler(refresh));

/**
 * @openapi
 * /api/v1/auth/logout:
 *   post:
 *     summary: Log out from the current device
 *     description: Revokes the current refresh-token session when present and clears its cookie.
 *     responses:
 *       200:
 *         description: Logout completed and the refresh cookie was cleared.
 *       400:
 *         description: The request body, parameters, or query are invalid.
 */
router.post('/logout', validate(emptyAuthRequestSchema), asyncHandler(logout));

export default router;
