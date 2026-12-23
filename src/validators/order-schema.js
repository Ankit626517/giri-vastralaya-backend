import mongoose from 'mongoose';
import { z } from 'zod';

import { COUPON_CODE_REGEX } from '../constants/coupon-constants.js';
import {
  ADMIN_ORDER_DEFAULT_LIMIT,
  ADMIN_ORDER_MAX_LIMIT,
  ORDER_HISTORY_DEFAULT_LIMIT,
  ORDER_HISTORY_DEFAULT_PAGE,
  ORDER_HISTORY_MAX_LIMIT,
  ORDER_NUMBER_TIMEZONE,
  ORDER_SEARCH_MAX_LENGTH,
  ORDER_SORT_VALUES,
  ORDER_STATUS_VALUES,
  PAYMENT_METHOD_VALUES,
  PAYMENT_STATUS_VALUES,
  SHIPMENT_CORRECTION_REASON_MAX_LENGTH,
  SHIPMENT_COURIER_MAX_LENGTH,
  SHIPMENT_TRACKING_NUMBER_MAX_LENGTH,
  SHIPMENT_TRACKING_URL_MAX_LENGTH,
} from '../constants/order-constants.js';

const objectIdString = z
  .string()
  .trim()
  .refine((val) => mongoose.isValidObjectId(val), { message: 'Invalid ObjectId format' });

export const idempotencyKeySchema = z
  .string({ required_error: 'Idempotency-Key header is required' })
  .trim()
  .min(8, 'Idempotency-Key must be at least 8 characters')
  .max(128, 'Idempotency-Key cannot exceed 128 characters')
  .regex(
    /^[A-Za-z0-9._:-]+$/,
    'Idempotency-Key may only contain letters, numbers, dots, underscores, colons, and hyphens',
  );

const emptyObject = z.object({}).strict();

export const placeOrderRequestSchema = z.object({
  body: z
    .object({
      addressId: objectIdString,
      billingAddressId: objectIdString.optional().nullable(),
      shippingRateId: objectIdString,
      couponCode: z
        .string()
        .trim()
        .toUpperCase()
        .regex(COUPON_CODE_REGEX, 'Invalid coupon code format')
        .optional()
        .nullable(),
      paymentMethod: z.enum(PAYMENT_METHOD_VALUES),
      checkoutFingerprint: z
        .string()
        .trim()
        .regex(/^[a-f0-9]{64}$/i, 'Invalid checkoutFingerprint format'),
    })
    .strict(),
  params: emptyObject,
  query: emptyObject,
});

export const confirmCodOrderRequestSchema = z.object({
  body: emptyObject,
  params: z
    .object({
      id: objectIdString,
    })
    .strict(),
  query: emptyObject,
});

export const initiatePaymentRequestSchema = confirmCodOrderRequestSchema;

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

const parseIstBoundaryStart = (val) => {
  if (/^\d{4}-\d{2}-\d{2}$/.test(val)) {
    return new Date(`${val}T00:00:00.000+05:30`);
  }
  return new Date(val);
};

const parseIstBoundaryEndForCompare = (val) => {
  if (/^\d{4}-\d{2}-\d{2}$/.test(val)) {
    return new Date(`${val}T23:59:59.999+05:30`);
  }
  return new Date(val);
};

export const listCustomerOrdersQuerySchema = z.object({
  body: emptyObject,
  params: emptyObject,
  query: z
    .object({
      page: z.preprocess(
        (val) => (val === undefined ? String(ORDER_HISTORY_DEFAULT_PAGE) : val),
        z
          .string()
          .trim()
          .regex(/^\d+$/, 'page must be a positive integer')
          .transform(Number)
          .refine((n) => n >= 1, 'page must be at least 1'),
      ),
      limit: z.preprocess(
        (val) => (val === undefined ? String(ORDER_HISTORY_DEFAULT_LIMIT) : val),
        z
          .string()
          .trim()
          .regex(/^\d+$/, 'limit must be a positive integer')
          .transform(Number)
          .refine(
            (n) => n >= 1 && n <= ORDER_HISTORY_MAX_LIMIT,
            `limit must be between 1 and ${ORDER_HISTORY_MAX_LIMIT}`,
          ),
      ),
      status: z.enum(ORDER_STATUS_VALUES).optional(),
      paymentStatus: z.enum(PAYMENT_STATUS_VALUES).optional(),
      paymentMethod: z.enum(PAYMENT_METHOD_VALUES).optional(),
      search: z
        .string()
        .trim()
        .min(1, 'search must not be empty')
        .max(ORDER_SEARCH_MAX_LENGTH, `search cannot exceed ${ORDER_SEARCH_MAX_LENGTH} characters`)
        .optional(),
      startDate: isoDateOrDateTimeSchema.optional(),
      endDate: isoDateOrDateTimeSchema.optional(),
      sort: z.enum(ORDER_SORT_VALUES).default('newest'),
    })
    .strict()
    .refine(
      (data) => {
        if (data.startDate && data.endDate) {
          return (
            parseIstBoundaryStart(data.startDate) <= parseIstBoundaryEndForCompare(data.endDate)
          );
        }
        return true;
      },
      {
        message: 'startDate cannot be after endDate',
        path: ['startDate'],
      },
    ),
});

export const getCustomerOrderRequestSchema = confirmCodOrderRequestSchema;

export const adminOrderIdRequestSchema = confirmCodOrderRequestSchema;

export const listAdminOrdersQuerySchema = z.object({
  body: emptyObject,
  params: emptyObject,
  query: z
    .object({
      page: z.preprocess(
        (val) => (val === undefined ? String(ORDER_HISTORY_DEFAULT_PAGE) : val),
        z
          .string()
          .trim()
          .regex(/^\d+$/, 'page must be a positive integer')
          .transform(Number)
          .refine((n) => n >= 1, 'page must be at least 1'),
      ),
      limit: z.preprocess(
        (val) => (val === undefined ? String(ADMIN_ORDER_DEFAULT_LIMIT) : val),
        z
          .string()
          .trim()
          .regex(/^\d+$/, 'limit must be a positive integer')
          .transform(Number)
          .refine(
            (n) => n >= 1 && n <= ADMIN_ORDER_MAX_LIMIT,
            `limit must be between 1 and ${ADMIN_ORDER_MAX_LIMIT}`,
          ),
      ),
      status: z.enum(ORDER_STATUS_VALUES).optional(),
      paymentStatus: z.enum(PAYMENT_STATUS_VALUES).optional(),
      paymentMethod: z.enum(PAYMENT_METHOD_VALUES).optional(),
      customerId: objectIdString.optional(),
      search: z
        .string()
        .trim()
        .min(1, 'search must not be empty')
        .max(ORDER_SEARCH_MAX_LENGTH, `search cannot exceed ${ORDER_SEARCH_MAX_LENGTH} characters`)
        .optional(),
      startDate: isoDateOrDateTimeSchema.optional(),
      endDate: isoDateOrDateTimeSchema.optional(),
      sort: z.enum(ORDER_SORT_VALUES).default('newest'),
    })
    .strict()
    .refine(
      (data) => {
        if (data.startDate && data.endDate) {
          return (
            parseIstBoundaryStart(data.startDate) <= parseIstBoundaryEndForCompare(data.endDate)
          );
        }
        return true;
      },
      {
        message: 'startDate cannot be after endDate',
        path: ['startDate'],
      },
    ),
});

export const adminOrderStatsQuerySchema = z.object({
  body: emptyObject,
  params: emptyObject,
  query: z
    .object({
      startDate: isoDateOrDateTimeSchema.optional(),
      endDate: isoDateOrDateTimeSchema.optional(),
    })
    .strict()
    .refine(
      (data) => {
        if (data.startDate && data.endDate) {
          return (
            parseIstBoundaryStart(data.startDate) <= parseIstBoundaryEndForCompare(data.endDate)
          );
        }
        return true;
      },
      {
        message: 'startDate cannot be after endDate',
        path: ['startDate'],
      },
    ),
});

export const updateAdminOrderStatusRequestSchema = z.object({
  body: z
    .object({
      status: z.enum(ORDER_STATUS_VALUES),
      reason: z.string().trim().max(500, 'reason cannot exceed 500 characters').optional(),
    })
    .strict(),
  params: z
    .object({
      id: objectIdString,
    })
    .strict(),
  query: emptyObject,
});

const getCurrentIstDateString = () =>
  new Intl.DateTimeFormat('en-CA', {
    timeZone: ORDER_NUMBER_TIMEZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());

const isValidCalendarDateString = (val) => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(val)) return false;
  const [y, m, d] = val.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
};

const safeHttpsUrlSchema = z
  .string()
  .trim()
  .max(
    SHIPMENT_TRACKING_URL_MAX_LENGTH,
    `trackingUrl cannot exceed ${SHIPMENT_TRACKING_URL_MAX_LENGTH} characters`,
  )
  .refine(
    (val) => {
      try {
        const parsed = new URL(val);
        return parsed.protocol === 'https:' && !parsed.username && !parsed.password;
      } catch {
        return false;
      }
    },
    { message: 'trackingUrl must be a valid HTTPS URL without embedded credentials' },
  );

const courierNameSchema = z
  .string()
  .trim()
  .min(1, 'courierName is required')
  .max(
    SHIPMENT_COURIER_MAX_LENGTH,
    `courierName cannot exceed ${SHIPMENT_COURIER_MAX_LENGTH} characters`,
  );

const hasControlChars = (val) =>
  Array.from(val).some((ch) => {
    const code = ch.charCodeAt(0);
    return code < 32 || code === 127;
  });

const trackingNumberSchema = z
  .string()
  .trim()
  .min(1, 'trackingNumber is required')
  .max(
    SHIPMENT_TRACKING_NUMBER_MAX_LENGTH,
    `trackingNumber cannot exceed ${SHIPMENT_TRACKING_NUMBER_MAX_LENGTH} characters`,
  )
  .refine((val) => !hasControlChars(val), {
    message: 'trackingNumber cannot contain control characters',
  });

const calendarDateSchema = z.string().trim().refine(isValidCalendarDateString, {
  message: 'estimatedDeliveryDate must be a valid YYYY-MM-DD calendar date',
});

export const dispatchOrderRequestSchema = z.object({
  body: z
    .object({
      courierName: courierNameSchema,
      trackingNumber: trackingNumberSchema,
      trackingUrl: safeHttpsUrlSchema.optional().nullable(),
      estimatedDeliveryDate: calendarDateSchema
        .refine((val) => val >= getCurrentIstDateString(), {
          message: 'estimatedDeliveryDate cannot be earlier than the current IST date',
        })
        .optional()
        .nullable(),
    })
    .strict(),
  params: z
    .object({
      id: objectIdString,
    })
    .strict(),
  query: emptyObject,
});

export const correctShipmentRequestSchema = z.object({
  body: z
    .object({
      courierName: courierNameSchema.optional(),
      trackingNumber: trackingNumberSchema.optional(),
      trackingUrl: safeHttpsUrlSchema.optional().nullable(),
      estimatedDeliveryDate: calendarDateSchema.optional().nullable(),
      reason: z
        .string()
        .trim()
        .min(1, 'reason is required')
        .max(
          SHIPMENT_CORRECTION_REASON_MAX_LENGTH,
          `reason cannot exceed ${SHIPMENT_CORRECTION_REASON_MAX_LENGTH} characters`,
        ),
    })
    .strict()
    .refine(
      (data) =>
        data.courierName !== undefined ||
        data.trackingNumber !== undefined ||
        data.trackingUrl !== undefined ||
        data.estimatedDeliveryDate !== undefined,
      {
        message:
          'At least one permitted shipment field (courierName, trackingNumber, trackingUrl, estimatedDeliveryDate) is required',
      },
    ),
  params: z
    .object({
      id: objectIdString,
    })
    .strict(),
  query: emptyObject,
});

export const adminShipmentRequestSchema = confirmCodOrderRequestSchema;
export const customerTrackingRequestSchema = confirmCodOrderRequestSchema;

export default {
  idempotencyKeySchema,
  placeOrderRequestSchema,
  confirmCodOrderRequestSchema,
  initiatePaymentRequestSchema,
  listCustomerOrdersQuerySchema,
  getCustomerOrderRequestSchema,
  adminOrderIdRequestSchema,
  listAdminOrdersQuerySchema,
  adminOrderStatsQuerySchema,
  updateAdminOrderStatusRequestSchema,
  dispatchOrderRequestSchema,
  correctShipmentRequestSchema,
  adminShipmentRequestSchema,
  customerTrackingRequestSchema,
};
