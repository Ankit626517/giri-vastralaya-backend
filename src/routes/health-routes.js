import { Router } from 'express';

import { getHealth } from '../controllers/health-controller.js';
import { asyncHandler } from '../utils/async-handler.js';
import { validate } from '../middlewares/validation-middleware.js';
import { healthRequestSchema } from '../validators/health-schema.js';

const router = Router();

router.get('/', validate(healthRequestSchema), asyncHandler(getHealth));

export default router;
