import express from 'express';

import {
  cancelAdminOrderController,
  getAdminCancellationDetailsController,
} from '../controllers/cancellation-controller.js';
import {
  correctOrderShipmentController,
  dispatchOrderController,
  downloadAdminOrderInvoiceController,
  getAdminOrderDetailsController,
  getAdminOrderInvoiceController,
  getAdminOrderShipmentController,
  getAdminOrderStatsController,
  getAdminOrderTimelineController,
  listAdminOrdersController,
  retryAdminOrderInvoiceController,
  updateAdminOrderStatusController,
} from '../controllers/admin-order-controller.js';
import { authorize, protect } from '../middlewares/auth-middleware.js';
import { cancellationRateLimitMiddleware } from '../middlewares/security-middleware.js';
import { validate } from '../middlewares/validation-middleware.js';
import {
  adminCancelOrderRequestSchema,
  orderIdParamOnlyRequestSchema,
} from '../validators/cancellation-schema.js';
import {
  adminOrderIdRequestSchema,
  adminOrderStatsQuerySchema,
  adminShipmentRequestSchema,
  correctShipmentRequestSchema,
  dispatchOrderRequestSchema,
  listAdminOrdersQuerySchema,
  updateAdminOrderStatusRequestSchema,
} from '../validators/order-schema.js';

const router = express.Router();

router.use(protect, authorize('admin'));

router.get('/', validate(listAdminOrdersQuerySchema), listAdminOrdersController);
// Register /stats before /:id so 'stats' is never treated as an order ObjectId
router.get('/stats', validate(adminOrderStatsQuerySchema), getAdminOrderStatsController);
router.get('/:id', validate(adminOrderIdRequestSchema), getAdminOrderDetailsController);
router.get('/:id/timeline', validate(adminOrderIdRequestSchema), getAdminOrderTimelineController);
router.patch(
  '/:id/status',
  validate(updateAdminOrderStatusRequestSchema),
  updateAdminOrderStatusController,
);
router.post('/:id/dispatch', validate(dispatchOrderRequestSchema), dispatchOrderController);
router.get('/:id/shipment', validate(adminShipmentRequestSchema), getAdminOrderShipmentController);
router.patch(
  '/:id/shipment',
  validate(correctShipmentRequestSchema),
  correctOrderShipmentController,
);
router.post(
  '/:id/invoice/generate',
  validate(adminOrderIdRequestSchema),
  retryAdminOrderInvoiceController,
);
router.get('/:id/invoice', validate(adminOrderIdRequestSchema), getAdminOrderInvoiceController);
router.get(
  '/:id/invoice/download',
  validate(adminOrderIdRequestSchema),
  downloadAdminOrderInvoiceController,
);
router.get(
  '/:id/cancellation',
  validate(orderIdParamOnlyRequestSchema),
  getAdminCancellationDetailsController,
);
router.post(
  '/:id/cancel',
  cancellationRateLimitMiddleware,
  validate(adminCancelOrderRequestSchema),
  cancelAdminOrderController,
);

export default router;
