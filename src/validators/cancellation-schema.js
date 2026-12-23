import mongoose from 'mongoose';
import { z } from 'zod';

import {
  ADMIN_CANCELLATION_REASON_CODES,
  CANCELLATION_REASON_NOTE_MAX_LENGTH,
  CUSTOMER_CANCELLATION_REASON_CODES,
  INVENTORY_RESTORATION_DEFAULT_LIMIT,
  INVENTORY_RESTORATION_DEFAULT_PAGE,
  INVENTORY_RESTORATION_MAX_LIMIT,
  INVENTORY_RESTORATION_STATUS_VALUES,
} from '../constants/cancellation-constants.js';
import { ORDER_SEARCH_MAX_LENGTH } from '../constants/order-constants.js';

const objectIdString = z
  .string()
  .trim()
  .refine((val) => mongoose.isValidObjectId(val), { message: 'Invalid ObjectId format' });

const emptyObject = z.object({}).strict();

const isoDateOrDateTimeSchema = z
  .string()
  .trim()
  .refine(
    (val) => {
      if (/^\d{4}-\d{2}-\d{2}$/.test(val)) {
        const [y, m, d] = val.split('-').map(Number);
        const dt = new Date(Date.UTC(y, m - 1, d));
        return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
      }
      return (
        /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?(Z|[+-]\d{2}:\d{2})$/.test(val) &&
        !Number.isNaN(Date.parse(val))
      );
    },
    { message: 'Date must be a valid YYYY-MM-DD calendar date or ISO-8601 datetime with offset' },
  );

const parseIstBoundaryStart = (val) =>
  /^\d{4}-\d{2}-\d{2}$/.test(val) ? new Date(`${val}T00:00:00.000+05:30`) : new Date(val);

const parseIstBoundaryEnd = (val) =>
  /^\d{4}-\d{2}-\d{2}$/.test(val) ? new Date(`${val}T23:59:59.999+05:30`) : new Date(val);

const buildCancelBodySchema = (reasonCodes) =>
  z
    .object({
      reasonCode: z.enum(reasonCodes),
      reasonNote: z
        .string()
        .trim()
        .max(
          CANCELLATION_REASON_NOTE_MAX_LENGTH,
          `reasonNote cannot exceed ${CANCELLATION_REASON_NOTE_MAX_LENGTH} characters`,
        )
        .optional()
        .nullable(),
    })
    .strict()
    .refine(
      (data) => {
        if (data.reasonCode === 'OTHER') {
          return typeof data.reasonNote === 'string' && data.reasonNote.trim().length > 0;
        }
        return true;
      },
      {
        message: 'reasonNote is required when reasonCode is OTHER',
        path: ['reasonNote'],
      },
    );

export const customerCancelOrderRequestSchema = z.object({
  body: buildCancelBodySchema(CUSTOMER_CANCELLATION_REASON_CODES),
  params: z.object({ id: objectIdString }).strict(),
  query: emptyObject,
});

export const adminCancelOrderRequestSchema = z.object({
  body: buildCancelBodySchema(ADMIN_CANCELLATION_REASON_CODES),
  params: z.object({ id: objectIdString }).strict(),
  query: emptyObject,
});

export const orderIdParamOnlyRequestSchema = z.object({
  body: emptyObject,
  params: z.object({ id: objectIdString }).strict(),
  query: emptyObject,
});

export const listInventoryRestorationsQuerySchema = z.object({
  body: emptyObject,
  params: emptyObject,
  query: z
    .object({
      page: z.preprocess(
        (val) => (val === undefined ? String(INVENTORY_RESTORATION_DEFAULT_PAGE) : val),
        z
          .string()
          .trim()
          .regex(/^\d+$/, 'page must be a positive integer')
          .transform(Number)
          .refine((n) => n >= 1, 'page must be at least 1'),
      ),
      limit: z.preprocess(
        (val) => (val === undefined ? String(INVENTORY_RESTORATION_DEFAULT_LIMIT) : val),
        z
          .string()
          .trim()
          .regex(/^\d+$/, 'limit must be a positive integer')
          .transform(Number)
          .refine(
            (n) => n >= 1 && n <= INVENTORY_RESTORATION_MAX_LIMIT,
            `limit must be between 1 and ${INVENTORY_RESTORATION_MAX_LIMIT}`,
          ),
      ),
      status: z.enum(INVENTORY_RESTORATION_STATUS_VALUES).optional(),
      orderId: objectIdString.optional(),
      orderNumber: z
        .string()
        .trim()
        .min(1, 'orderNumber must not be empty')
        .max(ORDER_SEARCH_MAX_LENGTH)
        .optional(),
      startDate: isoDateOrDateTimeSchema.optional(),
      endDate: isoDateOrDateTimeSchema.optional(),
      sort: z.enum(['newest', 'oldest']).default('newest'),
    })
    .strict()
    .refine(
      (data) => {
        if (data.startDate && data.endDate) {
          return parseIstBoundaryStart(data.startDate) <= parseIstBoundaryEnd(data.endDate);
        }
        return true;
      },
      { message: 'startDate cannot be after endDate', path: ['startDate'] },
    ),
});

export const resolveInventoryRestorationRequestSchema = z.object({
  body: z
    .object({
      items: z
        .array(
          z
            .object({
              variantId: objectIdString,
              resellableQuantity: z.number().int().min(0),
              nonResellableQuantity: z.number().int().min(0),
              dispositionNote: z
                .string()
                .trim()
                .max(CANCELLATION_REASON_NOTE_MAX_LENGTH)
                .optional()
                .nullable(),
            })
            .strict(),
        )
        .min(1, 'At least one item is required for restoration resolution'),
      reasonNote: z
        .string()
        .trim()
        .min(1, 'reasonNote is required')
        .max(
          CANCELLATION_REASON_NOTE_MAX_LENGTH,
          `reasonNote cannot exceed ${CANCELLATION_REASON_NOTE_MAX_LENGTH} characters`,
        ),
    })
    .strict()
    .refine(
      (data) => {
        const seen = new Set();
        for (const item of data.items) {
          if (seen.has(item.variantId)) return false;
          seen.add(item.variantId);
        }
        return true;
      },
      { message: 'Duplicate variantId entries are not allowed', path: ['items'] },
    ),
  params: z.object({ id: objectIdString }).strict(),
  query: emptyObject,
});
