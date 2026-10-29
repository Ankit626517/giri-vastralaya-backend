import { Router } from 'express';

import {
  createProduct,
  getProductByIdAdmin,
  listProductsAdmin,
  softDeleteProduct,
  toggleProductActive,
  updateProduct,
  updateVariantStock,
} from '../controllers/product-controller.js';
import { authorize, protect } from '../middlewares/auth-middleware.js';
import { validate } from '../middlewares/validation-middleware.js';
import { asyncHandler } from '../utils/async-handler.js';
import {
  createProductRequestSchema,
  listProductsAdminQuerySchema,
  productIdParamSchema,
  toggleProductActiveRequestSchema,
  updateProductRequestSchema,
  updateVariantStockRequestSchema,
} from '../validators/product-schema.js';

const router = Router();

router.use(protect);
router.use(authorize('admin'));

router.post(
  '/',
  validate(createProductRequestSchema),
  asyncHandler(createProduct),
);

router.get(
  '/',
  validate(listProductsAdminQuerySchema),
  asyncHandler(listProductsAdmin),
);

router.get(
  '/:id',
  validate(productIdParamSchema),
  asyncHandler(getProductByIdAdmin),
);

router.patch(
  '/:id',
  validate(updateProductRequestSchema),
  asyncHandler(updateProduct),
);

router.patch(
  '/:id/active',
  validate(toggleProductActiveRequestSchema),
  asyncHandler(toggleProductActive),
);

router.patch(
  '/:id/variants/:variantId/stock',
  validate(updateVariantStockRequestSchema),
  asyncHandler(updateVariantStock),
);

router.delete(
  '/:id',
  validate(productIdParamSchema),
  asyncHandler(softDeleteProduct),
);

export default router;

