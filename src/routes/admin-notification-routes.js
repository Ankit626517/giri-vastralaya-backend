import express from 'express';

import {
  getAdminUnreadCountController,
  listAdminNotificationsController,
  markAdminNotificationReadController,
  markAllAdminNotificationsReadController,
} from '../controllers/notification-controller.js';
import { authorize, protect } from '../middlewares/auth-middleware.js';
import { notificationMutationRateLimitMiddleware } from '../middlewares/security-middleware.js';
import { validate } from '../middlewares/validation-middleware.js';
import {
  listNotificationsQuerySchema,
  markNotificationReadRequestSchema,
  notificationEmptyRequestSchema,
} from '../validators/notification-schema.js';

const router = express.Router();

router.use(protect, authorize('admin'));

router.get('/', validate(listNotificationsQuerySchema), listAdminNotificationsController);
// Static routes registered before /:id dynamic routes
router.get(
  '/unread-count',
  validate(notificationEmptyRequestSchema),
  getAdminUnreadCountController,
);
router.patch(
  '/read-all',
  notificationMutationRateLimitMiddleware,
  validate(notificationEmptyRequestSchema),
  markAllAdminNotificationsReadController,
);
router.patch(
  '/:id/read',
  notificationMutationRateLimitMiddleware,
  validate(markNotificationReadRequestSchema),
  markAdminNotificationReadController,
);

export default router;
