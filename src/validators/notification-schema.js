import mongoose from 'mongoose';
import { z } from 'zod';

import {
  NOTIFICATION_DEFAULT_LIMIT,
  NOTIFICATION_DEFAULT_PAGE,
  NOTIFICATION_MAX_LIMIT,
  NOTIFICATION_READ_STATUS_FILTERS,
  NOTIFICATION_TYPE_VALUES,
} from '../constants/cancellation-constants.js';

const objectIdString = z
  .string()
  .trim()
  .refine((val) => mongoose.isValidObjectId(val), { message: 'Invalid ObjectId format' });

const emptyObject = z.object({}).strict();

export const listNotificationsQuerySchema = z.object({
  body: emptyObject,
  params: emptyObject,
  query: z
    .object({
      page: z.preprocess(
        (val) => (val === undefined ? String(NOTIFICATION_DEFAULT_PAGE) : val),
        z
          .string()
          .trim()
          .regex(/^\d+$/, 'page must be a positive integer')
          .transform(Number)
          .refine((n) => n >= 1, 'page must be at least 1'),
      ),
      limit: z.preprocess(
        (val) => (val === undefined ? String(NOTIFICATION_DEFAULT_LIMIT) : val),
        z
          .string()
          .trim()
          .regex(/^\d+$/, 'limit must be a positive integer')
          .transform(Number)
          .refine(
            (n) => n >= 1 && n <= NOTIFICATION_MAX_LIMIT,
            `limit must be between 1 and ${NOTIFICATION_MAX_LIMIT}`,
          ),
      ),
      readStatus: z.enum(NOTIFICATION_READ_STATUS_FILTERS).default('all'),
      type: z.enum(NOTIFICATION_TYPE_VALUES).optional(),
    })
    .strict(),
});

export const notificationEmptyRequestSchema = z.object({
  body: emptyObject,
  params: emptyObject,
  query: emptyObject,
});

export const markNotificationReadRequestSchema = z.object({
  body: emptyObject,
  params: z.object({ id: objectIdString }).strict(),
  query: emptyObject,
});
