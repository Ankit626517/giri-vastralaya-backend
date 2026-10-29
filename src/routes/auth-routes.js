import { Router } from 'express';

import {
  forgotPassword,
  googleLogin,
  login,
  logout,
  refresh,
  register,
  resendVerification,
  resetForgottenPassword,
  verify,
} from '../controllers/auth-controller.js';
import { asyncHandler } from '../utils/async-handler.js';
import {
  authRateLimitMiddleware,
  refreshRateLimitMiddleware,
} from '../middlewares/security-middleware.js';
import { validate } from '../middlewares/validation-middleware.js';
import {
  emptyAuthRequestSchema,
  forgotPasswordRequestSchema,
  googleLoginRequestSchema,
  loginRequestSchema,
  registerRequestSchema,
  resendVerificationRequestSchema,
  resetPasswordRequestSchema,
  verifyEmailRequestSchema,
} from '../validators/auth-schema.js';

const router = Router();

router.post(
  '/register',
  authRateLimitMiddleware,
  validate(registerRequestSchema),
  asyncHandler(register),
);

router.post('/login', authRateLimitMiddleware, validate(loginRequestSchema), asyncHandler(login));
router.post(
  '/google',
  authRateLimitMiddleware,
  validate(googleLoginRequestSchema),
  asyncHandler(googleLogin),
);
router.post(
  '/refresh',
  refreshRateLimitMiddleware,
  validate(emptyAuthRequestSchema),
  asyncHandler(refresh),
);
router.post('/logout', validate(emptyAuthRequestSchema), asyncHandler(logout));
router.post(
  '/forgot-password',
  authRateLimitMiddleware,
  validate(forgotPasswordRequestSchema),
  asyncHandler(forgotPassword),
);
router.patch(
  '/reset-password/:token',
  authRateLimitMiddleware,
  validate(resetPasswordRequestSchema),
  asyncHandler(resetForgottenPassword),
);
router.post(
  '/resend-verification',
  authRateLimitMiddleware,
  validate(resendVerificationRequestSchema),
  asyncHandler(resendVerification),
);
router.post(
  '/verify-email/:token',
  authRateLimitMiddleware,
  validate(verifyEmailRequestSchema),
  asyncHandler(verify),
);

export default router;
