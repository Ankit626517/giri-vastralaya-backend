import { Router } from 'express';

import { requestAvatarUploadUrl } from '../controllers/upload-controller.js';
import { protect } from '../middlewares/auth-middleware.js';
import { uploadRateLimitMiddleware } from '../middlewares/security-middleware.js';
import { validate } from '../middlewares/validation-middleware.js';
import { asyncHandler } from '../utils/async-handler.js';
import { avatarUploadRequestSchema } from '../validators/upload-schema.js';

const router = Router();

router.post(
  '/avatar',
  uploadRateLimitMiddleware,
  protect,
  validate(avatarUploadRequestSchema),
  asyncHandler(requestAvatarUploadUrl),
);

export default router;
