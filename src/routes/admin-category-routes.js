import { Router } from 'express';

import {
  createCategory,
  deleteCategory,
  getCategoryByIdAdmin,
  listCategoriesAdmin,
  toggleCategoryActive,
  updateCategory,
} from '../controllers/category-controller.js';
import { authorize, protect } from '../middlewares/auth-middleware.js';
import { validate } from '../middlewares/validation-middleware.js';
import { asyncHandler } from '../utils/async-handler.js';
import {
  categoryIdParamSchema,
  createCategoryRequestSchema,
  listCategoriesQuerySchema,
  toggleActiveCategoryRequestSchema,
  updateCategoryRequestSchema,
} from '../validators/category-schema.js';

const router = Router();

router.use(protect);
router.use(authorize('admin'));

router.post(
  '/',
  validate(createCategoryRequestSchema),
  asyncHandler(createCategory),
);

router.get(
  '/',
  validate(listCategoriesQuerySchema),
  asyncHandler(listCategoriesAdmin),
);

router.get(
  '/:id',
  validate(categoryIdParamSchema),
  asyncHandler(getCategoryByIdAdmin),
);

router.patch(
  '/:id',
  validate(updateCategoryRequestSchema),
  asyncHandler(updateCategory),
);

router.patch(
  '/:id/active',
  validate(toggleActiveCategoryRequestSchema),
  asyncHandler(toggleCategoryActive),
);

router.delete(
  '/:id',
  validate(categoryIdParamSchema),
  asyncHandler(deleteCategory),
);

export default router;
