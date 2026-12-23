import express from 'express';

import {
  getCustomerUnreadCountController,
  listCustomerNotificationsController,
  markAllCustomerNotificationsReadController,
  markCustomerNotificationReadController,
} from '../controllers/notification-controller.js';
import { protect } from '../middlewares/auth-middleware.js';
import { notificationMutationRateLimitMiddleware } from '../middlewares/security-middleware.js';
import { validate } from '../middlewares/validation-middleware.js';
import {
  listNotificationsQuerySchema,
  markNotificationReadRequestSchema,
  notificationEmptyRequestSchema,
} from '../validators/notification-schema.js';

const router = express.Router();

router.use(protect);

router.get('/', validate(listNotificationsQuerySchema), listCustomerNotificationsController);
// Static routes registered before /:id dynamic routes
router.get(
  '/unread-count',
  validate(notificationEmptyRequestSchema),
  getCustomerUnreadCountController,
);
router.patch(
  '/read-all',
  notificationMutationRateLimitMiddleware,
  validate(notificationEmptyRequestSchema),
  markAllCustomerNotificationsReadController,
);
router.patch(
  '/:id/read',
  notificationMutationRateLimitMiddleware,
  validate(markNotificationReadRequestSchema),
  markCustomerNotificationReadController,
);

export default router;
