import { Router } from 'express';

import { uploadCategoryImage, uploadProductImage } from '../controllers/upload-controller.js';
import { authorize, protect } from '../middlewares/auth-middleware.js';
import { adminUploadRateLimitMiddleware } from '../middlewares/security-middleware.js';
import { createUploadMiddleware } from '../middlewares/upload-middleware.js';
import { asyncHandler } from '../utils/async-handler.js';

const router = Router();

router.use(protect);
router.use(authorize('admin'));
router.use(adminUploadRateLimitMiddleware);

router.post('/product-image', createUploadMiddleware('image'), asyncHandler(uploadProductImage));

router.post('/category-image', createUploadMiddleware('image'), asyncHandler(uploadCategoryImage));

export default router;
