import { Router } from 'express';

import {
  changeCurrentUserPassword,
  deleteOtherUserSessions,
  deleteUserSession,
  getCurrentUserProfile,
  getUserSessions,
  updateCurrentUserProfile,
} from '../controllers/user-controller.js';
import { protect } from '../middlewares/auth-middleware.js';
import { validate } from '../middlewares/validation-middleware.js';
import { asyncHandler } from '../utils/async-handler.js';
import {
  changePasswordRequestSchema,
  deleteSessionRequestSchema,
  emptyUserRequestSchema,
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

router.get('/me/sessions', protect, asyncHandler(getUserSessions));
router.delete(
  '/me/sessions',
  protect,
  validate(emptyUserRequestSchema),
  asyncHandler(deleteOtherUserSessions),
);
router.delete(
  '/me/sessions/:id',
  protect,
  validate(deleteSessionRequestSchema),
  asyncHandler(deleteUserSession),
);

export default router;

