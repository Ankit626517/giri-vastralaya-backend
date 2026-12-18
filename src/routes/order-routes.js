import express from 'express';

import {
  confirmCodOrderController,
  getCustomerOrderDetailsController,
  getCustomerOrderTimelineController,
  initiatePaymentController,
  listCustomerOrdersController,
  placeOrderController,
} from '../controllers/order-controller.js';
import { protect } from '../middlewares/auth-middleware.js';
import { paymentInitiationRateLimitMiddleware } from '../middlewares/security-middleware.js';
import { validate } from '../middlewares/validation-middleware.js';
import {
  confirmCodOrderRequestSchema,
  getCustomerOrderRequestSchema,
  initiatePaymentRequestSchema,
  listCustomerOrdersQuerySchema,
  placeOrderRequestSchema,
} from '../validators/order-schema.js';

const router = express.Router();

router.get('/', protect, validate(listCustomerOrdersQuerySchema), listCustomerOrdersController);
router.get(
  '/:id',
  protect,
  validate(getCustomerOrderRequestSchema),
  getCustomerOrderDetailsController,
);
router.get(
  '/:id/timeline',
  protect,
  validate(getCustomerOrderRequestSchema),
  getCustomerOrderTimelineController,
);
router.post('/', protect, validate(placeOrderRequestSchema), placeOrderController);
router.post(
  '/:id/confirm-cod',
  protect,
  validate(confirmCodOrderRequestSchema),
  confirmCodOrderController,
);
router.post(
  '/:id/initiate-payment',
  protect,
  paymentInitiationRateLimitMiddleware,
  validate(initiatePaymentRequestSchema),
  initiatePaymentController,
);

export default router;
