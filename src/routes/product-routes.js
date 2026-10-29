import { Router } from 'express';

import {
  getProductBySlugPublic,
  getRelatedProductsPublic,
  listProductsPublic,
} from '../controllers/product-controller.js';
import { validate } from '../middlewares/validation-middleware.js';
import { asyncHandler } from '../utils/async-handler.js';
import {
  listPublicProductsQuerySchema,
  productSlugParamSchema,
} from '../validators/product-query-schema.js';

const router = Router();

router.get('/', validate(listPublicProductsQuerySchema), asyncHandler(listProductsPublic));
router.get('/:slug', validate(productSlugParamSchema), asyncHandler(getProductBySlugPublic));
router.get(
  '/:slug/related',
  validate(productSlugParamSchema),
  asyncHandler(getRelatedProductsPublic),
);

export default router;
