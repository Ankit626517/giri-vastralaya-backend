import { Router } from 'express';

import { login, register } from '../controllers/auth-controller.js';
import { asyncHandler } from '../utils/async-handler.js';
import { authRateLimitMiddleware } from '../middlewares/security-middleware.js';
import { validate } from '../middlewares/validation-middleware.js';
import { loginRequestSchema, registerRequestSchema } from '../validators/auth-schema.js';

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

export default router;
