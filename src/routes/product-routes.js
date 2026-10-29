import { Router } from 'express';

import { listProductsPublic } from '../controllers/product-controller.js';
import { validate } from '../middlewares/validation-middleware.js';
import { asyncHandler } from '../utils/async-handler.js';
import { listPublicProductsQuerySchema } from '../validators/product-query-schema.js';

const router = Router();

router.get('/', validate(listPublicProductsQuerySchema), asyncHandler(listProductsPublic));

export default router;
