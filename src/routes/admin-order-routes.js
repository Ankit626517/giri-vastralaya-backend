import express from 'express';

import {
  getAdminOrderDetailsController,
  getAdminOrderStatsController,
  getAdminOrderTimelineController,
  listAdminOrdersController,
  updateAdminOrderStatusController,
} from '../controllers/admin-order-controller.js';
import { authorize, protect } from '../middlewares/auth-middleware.js';
import { validate } from '../middlewares/validation-middleware.js';
import {
  adminOrderIdRequestSchema,
  adminOrderStatsQuerySchema,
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

export default router;
