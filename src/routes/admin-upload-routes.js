import { Router } from 'express';

import {
  processProductImage,
  requestProductImageUploadUrl,
} from '../controllers/upload-controller.js';
import { authorize, protect } from '../middlewares/auth-middleware.js';
import {
  imageProcessingRateLimitMiddleware,
  uploadRateLimitMiddleware,
} from '../middlewares/security-middleware.js';
import { validate } from '../middlewares/validation-middleware.js';
import { asyncHandler } from '../utils/async-handler.js';
import {
  processProductImageRequestSchema,
  productImageUploadRequestSchema,
} from '../validators/upload-schema.js';

const router = Router();

router.use(protect);
router.use(authorize('admin'));

router.post(
  '/product-image',
  uploadRateLimitMiddleware,
  validate(productImageUploadRequestSchema),
  asyncHandler(requestProductImageUploadUrl),
);

router.post(
  '/process-product-image',
  imageProcessingRateLimitMiddleware,
  validate(processProductImageRequestSchema),
  asyncHandler(processProductImage),
);

export default router;
