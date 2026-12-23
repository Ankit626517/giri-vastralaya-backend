import express from 'express';

import {
  cancelCustomerOrderController,
  getCustomerCancellationEligibilityController,
} from '../controllers/cancellation-controller.js';
import {
  confirmCodOrderController,
  downloadCustomerOrderInvoiceController,
  getCustomerOrderDetailsController,
  getCustomerOrderInvoiceController,
  getCustomerOrderTimelineController,
  getCustomerOrderTrackingController,
  initiatePaymentController,
  listCustomerOrdersController,
  placeOrderController,
} from '../controllers/order-controller.js';
import { protect } from '../middlewares/auth-middleware.js';
import {
  cancellationRateLimitMiddleware,
  paymentInitiationRateLimitMiddleware,
} from '../middlewares/security-middleware.js';
import { validate } from '../middlewares/validation-middleware.js';
import {
  customerCancelOrderRequestSchema,
  orderIdParamOnlyRequestSchema,
} from '../validators/cancellation-schema.js';
import {
  confirmCodOrderRequestSchema,
  customerTrackingRequestSchema,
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
router.get(
  '/:id/tracking',
  protect,
  validate(customerTrackingRequestSchema),
  getCustomerOrderTrackingController,
);
router.get(
  '/:id/invoice',
  protect,
  validate(getCustomerOrderRequestSchema),
  getCustomerOrderInvoiceController,
);
router.get(
  '/:id/invoice/download',
  protect,
  validate(getCustomerOrderRequestSchema),
  downloadCustomerOrderInvoiceController,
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
router.get(
  '/:id/cancellation-eligibility',
  protect,
  validate(orderIdParamOnlyRequestSchema),
  getCustomerCancellationEligibilityController,
);
router.post(
  '/:id/cancel',
  protect,
  cancellationRateLimitMiddleware,
  validate(customerCancelOrderRequestSchema),
  cancelCustomerOrderController,
);

export default router;
