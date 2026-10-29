import { Router } from 'express';

import { getHomePageData } from '../controllers/product-controller.js';
import { validate } from '../middlewares/validation-middleware.js';
import { asyncHandler } from '../utils/async-handler.js';
import { homeDataRequestSchema } from '../validators/product-query-schema.js';

const router = Router();

router.get('/', validate(homeDataRequestSchema), asyncHandler(getHomePageData));

export default router;
