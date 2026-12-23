import express from 'express';

import {
  getInventoryRestorationDetailsController,
  listInventoryRestorationsController,
  resolveInventoryRestorationController,
} from '../controllers/cancellation-controller.js';
import { authorize, protect } from '../middlewares/auth-middleware.js';
import { cancellationRateLimitMiddleware } from '../middlewares/security-middleware.js';
import { validate } from '../middlewares/validation-middleware.js';
import {
  listInventoryRestorationsQuerySchema,
  orderIdParamOnlyRequestSchema,
  resolveInventoryRestorationRequestSchema,
} from '../validators/cancellation-schema.js';

const router = express.Router();

router.use(protect, authorize('admin'));

router.get(
  '/',
  validate(listInventoryRestorationsQuerySchema),
  listInventoryRestorationsController,
);
router.get(
  '/:id',
  validate(orderIdParamOnlyRequestSchema),
  getInventoryRestorationDetailsController,
);
router.post(
  '/:id/resolve',
  cancellationRateLimitMiddleware,
  validate(resolveInventoryRestorationRequestSchema),
  resolveInventoryRestorationController,
);

export default router;
