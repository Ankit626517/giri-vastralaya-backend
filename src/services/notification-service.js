import {
  NOTIFICATION_DEFAULT_LIMIT,
  NOTIFICATION_DEFAULT_PAGE,
  NOTIFICATION_RECIPIENT_TYPES,
} from '../constants/cancellation-constants.js';
import Notification from '../models/notification-model.js';
import User from '../models/user-model.js';
import { AppError } from '../utils/app-error.js';

export const formatNotificationResponse = (doc) => ({
  id: doc._id.toString(),
  type: doc.type,
  title: doc.title,
  message: doc.message,
  resourceType: doc.resourceType,
  resourceId: doc.resourceId ? doc.resourceId.toString() : null,
  isRead: Boolean(doc.readAt),
  readAt: doc.readAt || null,
  createdAt: doc.createdAt,
});

/**
 * Idempotently persists a single recipient-scoped in-app notification.
 * Uses $setOnInsert backed by the unique { recipientType, recipientId, eventKey } index
 * so duplicate calls, transaction retries, and repeated webhooks never create duplicates
 * or overwrite readAt state.
 */
export const persistNotification = async ({
  recipientType,
  recipientId,
  type,
  title,
  message,
  resourceType,
  resourceId,
  metadata = {},
  eventKey,
  session = null,
}) => {
  if (!recipientType || !recipientId || !type || !title || !message || !eventKey) {
    throw new AppError('Missing required notification fields', 400, 'VALIDATION_ERROR');
  }

  const sessionOpt = session ? { session } : {};

  const result = await Notification.updateOne(
    { recipientType, recipientId, eventKey },
    {
      $setOnInsert: {
        recipientType,
        recipientId,
        type,
        title: String(title).trim().slice(0, 160),
        message: String(message).trim().slice(0, 500),
        resourceType,
        resourceId,
        metadata,
        eventKey,
        readAt: null,
      },
    },
    { upsert: true, ...sessionOpt },
  );

  return {
    created: Boolean(result.upsertedCount > 0),
    eventKey,
  };
};

export const persistCustomerNotification = async ({
  userId,
  type,
  title,
  message,
  resourceType,
  resourceId,
  metadata = {},
  eventKey,
  session = null,
}) =>
  persistNotification({
    recipientType: NOTIFICATION_RECIPIENT_TYPES.CUSTOMER,
    recipientId: userId,
    type,
    title,
    message,
    resourceType,
    resourceId,
    metadata,
    eventKey,
    session,
  });

/**
 * Creates an independent notification document per active non-deleted admin user
 * so each admin has isolated read/unread state.
 */
export const persistAdminNotifications = async ({
  type,
  title,
  message,
  resourceType,
  resourceId,
  metadata = {},
  eventKey,
  session = null,
}) => {
  const sessionOpt = session ? { session } : {};
  const admins = await User.find({ role: 'admin', isDeleted: false }, null, sessionOpt)
    .select('_id')
    .lean();

  if (!admins || admins.length === 0) {
    return { createdCount: 0, adminCount: 0 };
  }

  let createdCount = 0;
  for (const admin of admins) {
    const res = await persistNotification({
      recipientType: NOTIFICATION_RECIPIENT_TYPES.ADMIN,
      recipientId: admin._id,
      type,
      title,
      message,
      resourceType,
      resourceId,
      metadata,
      eventKey,
      session,
    });
    if (res.created) createdCount += 1;
  }

  return { createdCount, adminCount: admins.length };
};

export const listNotifications = async ({
  recipientType,
  recipientId,
  page = NOTIFICATION_DEFAULT_PAGE,
  limit = NOTIFICATION_DEFAULT_LIMIT,
  readStatus = 'all',
  type = undefined,
}) => {
  const filter = { recipientType, recipientId };

  if (readStatus === 'read') {
    filter.readAt = { $ne: null };
  } else if (readStatus === 'unread') {
    filter.readAt = null;
  }

  if (type) {
    filter.type = type;
  }

  const skip = (page - 1) * limit;

  const [docs, total] = await Promise.all([
    Notification.find(filter).sort({ createdAt: -1, _id: -1 }).skip(skip).limit(limit).lean(),
    Notification.countDocuments(filter),
  ]);

  return {
    notifications: docs.map(formatNotificationResponse),
    pagination: {
      total,
      page,
      limit,
      totalPages: Math.ceil(total / limit) || 1,
    },
  };
};

export const getUnreadNotificationCount = async ({ recipientType, recipientId }) => {
  const unreadCount = await Notification.countDocuments({
    recipientType,
    recipientId,
    readAt: null,
  });
  return { unreadCount };
};

export const markNotificationAsRead = async ({
  recipientType,
  recipientId,
  notificationId,
  now = new Date(),
}) => {
  const updated = await Notification.findOneAndUpdate(
    { _id: notificationId, recipientType, recipientId, readAt: null },
    { $set: { readAt: now } },
    { returnDocument: 'after' },
  ).lean();

  if (updated) {
    return {
      notification: formatNotificationResponse(updated),
      alreadyRead: false,
    };
  }

  const existing = await Notification.findOne({
    _id: notificationId,
    recipientType,
    recipientId,
  }).lean();

  if (!existing) {
    throw new AppError('Notification not found', 404, 'NOTIFICATION_NOT_FOUND');
  }

  return {
    notification: formatNotificationResponse(existing),
    alreadyRead: true,
  };
};

export const markAllNotificationsAsRead = async ({
  recipientType,
  recipientId,
  now = new Date(),
}) => {
  const result = await Notification.updateMany(
    { recipientType, recipientId, readAt: null },
    { $set: { readAt: now } },
  );
  return {
    markedCount: result.modifiedCount ?? 0,
  };
};

export default {
  formatNotificationResponse,
  persistNotification,
  persistCustomerNotification,
  persistAdminNotifications,
  listNotifications,
  getUnreadNotificationCount,
  markNotificationAsRead,
  markAllNotificationsAsRead,
};
