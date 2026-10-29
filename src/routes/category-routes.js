import { Router } from 'express';

import {
  getCategoryBySlug,
  getCategoryTree,
} from '../controllers/category-controller.js';
import { validate } from '../middlewares/validation-middleware.js';
import { asyncHandler } from '../utils/async-handler.js';
import {
  categorySlugParamSchema,
  getCategoryTreeRequestSchema,
} from '../validators/category-schema.js';

const router = Router();

router.get('/', validate(getCategoryTreeRequestSchema), asyncHandler(getCategoryTree));
router.get('/:slug', validate(categorySlugParamSchema), asyncHandler(getCategoryBySlug));

export default router;
