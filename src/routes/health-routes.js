import { Router } from 'express';

import { getHealth } from '../controllers/health-controller.js';
import { asyncHandler } from '../utils/async-handler.js';
import { validate } from '../middlewares/validation-middleware.js';
import { healthRequestSchema } from '../validators/health-schema.js';

const router = Router();

/**
 * @openapi
 * /api/v1/health:
 *   get:
 *     summary: Check API health
 *     responses:
 *       200:
 *         description: The HTTP application is responsive.
 *       400:
 *         description: Invalid query parameters.
 */
router.get('/', validate(healthRequestSchema), asyncHandler(getHealth));

export default router;
