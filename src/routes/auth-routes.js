import { Router } from 'express';

import {
  forgotPassword,
  login,
  logout,
  refresh,
  register,
  resetForgottenPassword,
} from '../controllers/auth-controller.js';
import { asyncHandler } from '../utils/async-handler.js';
import { authRateLimitMiddleware } from '../middlewares/security-middleware.js';
import { validate } from '../middlewares/validation-middleware.js';
import {
  emptyAuthRequestSchema,
  forgotPasswordRequestSchema,
  loginRequestSchema,
  registerRequestSchema,
  resetPasswordRequestSchema,
} from '../validators/auth-schema.js';

const router = Router();

router.post('/register', authRateLimitMiddleware, validate(registerRequestSchema), asyncHandler(register));

router.post('/login', authRateLimitMiddleware, validate(loginRequestSchema), asyncHandler(login));
router.post('/refresh', validate(emptyAuthRequestSchema), asyncHandler(refresh));
router.post('/logout', validate(emptyAuthRequestSchema), asyncHandler(logout));
router.post(
  '/forgot-password',
  authRateLimitMiddleware,
  validate(forgotPasswordRequestSchema),
  asyncHandler(forgotPassword),
);
router.patch('/reset-password/:token', validate(resetPasswordRequestSchema), asyncHandler(resetForgottenPassword));

export default router;
