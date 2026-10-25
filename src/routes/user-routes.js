import { Router } from 'express';

import {
  changeCurrentUserPassword,
  getCurrentUserProfile,
  updateCurrentUserProfile,
} from '../controllers/user-controller.js';
import { protect } from '../middlewares/auth-middleware.js';
import { validate } from '../middlewares/validation-middleware.js';
import { asyncHandler } from '../utils/async-handler.js';
import {
  changePasswordRequestSchema,
  profileUpdateRequestSchema,
} from '../validators/user-schema.js';

const router = Router();

router.get('/me', protect, asyncHandler(getCurrentUserProfile));
router.patch('/me', protect, validate(profileUpdateRequestSchema), asyncHandler(updateCurrentUserProfile));
router.patch(
  '/me/password',
  protect,
  validate(changePasswordRequestSchema),
  asyncHandler(changeCurrentUserPassword),
);

export default router;
