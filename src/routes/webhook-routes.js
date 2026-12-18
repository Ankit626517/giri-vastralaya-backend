import express from 'express';

import { razorpayWebhookController } from '../controllers/payment-controller.js';

const router = express.Router();

router.post(
  '/razorpay',
  express.raw({ type: 'application/json', limit: '256kb' }),
  razorpayWebhookController,
);

export default router;
