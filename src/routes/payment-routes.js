import express from 'express';

import { verifyRazorpayPaymentController } from '../controllers/payment-controller.js';
import { protect } from '../middlewares/auth-middleware.js';
import { paymentVerificationRateLimitMiddleware } from '../middlewares/security-middleware.js';
import { validate } from '../middlewares/validation-middleware.js';
import { verifyRazorpayPaymentRequestSchema } from '../validators/payment-schema.js';

const router = express.Router();

router.post(
  '/razorpay/verify',
  protect,
  paymentVerificationRateLimitMiddleware,
  validate(verifyRazorpayPaymentRequestSchema),
  verifyRazorpayPaymentController,
);

export default router;
