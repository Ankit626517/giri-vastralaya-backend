import { NOTIFICATION_RECIPIENT_TYPES } from '../constants/cancellation-constants.js';
import {
  getUnreadNotificationCount,
  listNotifications,
  markAllNotificationsAsRead,
  markNotificationAsRead,
} from '../services/notification-service.js';
import { asyncHandler } from '../utils/async-handler.js';

const buildHandlers = (recipientType) => ({
  list: asyncHandler(async (req, res) => {
    const result = await listNotifications({
      recipientType,
      recipientId: req.user._id,
      ...req.query,
    });
    res.status(200).json({
      success: true,
      message: 'Notifications fetched successfully',
      data: result,
    });
  }),

  unreadCount: asyncHandler(async (req, res) => {
    const result = await getUnreadNotificationCount({
      recipientType,
      recipientId: req.user._id,
    });
    res.status(200).json({
      success: true,
      message: 'Unread notification count fetched successfully',
      data: result,
    });
  }),

  markRead: asyncHandler(async (req, res) => {
    const { notification, alreadyRead } = await markNotificationAsRead({
      recipientType,
      recipientId: req.user._id,
      notificationId: req.params.id,
    });
    res.status(200).json({
      success: true,
      message: alreadyRead
        ? 'Notification was already marked as read'
        : 'Notification marked as read',
      data: notification,
    });
  }),

  markAllRead: asyncHandler(async (req, res) => {
    const result = await markAllNotificationsAsRead({
      recipientType,
      recipientId: req.user._id,
    });
    res.status(200).json({
      success: true,
      message: 'All notifications marked as read',
      data: result,
    });
  }),
});

const customerHandlers = buildHandlers(NOTIFICATION_RECIPIENT_TYPES.CUSTOMER);
const adminHandlers = buildHandlers(NOTIFICATION_RECIPIENT_TYPES.ADMIN);

export const listCustomerNotificationsController = customerHandlers.list;
export const getCustomerUnreadCountController = customerHandlers.unreadCount;
export const markCustomerNotificationReadController = customerHandlers.markRead;
export const markAllCustomerNotificationsReadController = customerHandlers.markAllRead;

export const listAdminNotificationsController = adminHandlers.list;
export const getAdminUnreadCountController = adminHandlers.unreadCount;
export const markAdminNotificationReadController = adminHandlers.markRead;
export const markAllAdminNotificationsReadController = adminHandlers.markAllRead;
