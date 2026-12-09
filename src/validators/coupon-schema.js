import { z } from 'zod';

import {
  COUPON_CODE_MAX_LENGTH,
  COUPON_CODE_MIN_LENGTH,
  COUPON_CODE_REGEX,
  COUPON_DESCRIPTION_MAX_LENGTH,
  COUPON_NAME_MAX_LENGTH,
  COUPON_NAME_MIN_LENGTH,
  COUPON_SORT_FIELDS,
  COUPON_SORT_ORDERS,
  COUPON_STATUS_FILTERS,
  COUPON_TYPES,
  COUPON_TYPE_VALUES,
  DEFAULT_COUPON_LIMIT,
  DEFAULT_COUPON_PAGE,
  MAX_COUPON_LIMIT,
  MAX_MONETARY_PAISE,
  MAX_PERCENT_VALUE,
  MIN_PERCENT_VALUE,
  TIMEZONE_AWARE_ISO_REGEX,
} from '../constants/coupon-constants.js';

const emptyObject = z.object({}).strict();

const objectIdSchema = z
  .string({ required_error: 'ID is required' })
  .trim()
  .regex(/^[0-9a-fA-F]{24}$/, 'Invalid ID format');

const couponCodeSchema = z
  .string({ required_error: 'Coupon code is required' })
  .trim()
  .min(COUPON_CODE_MIN_LENGTH, `Coupon code must be at least ${COUPON_CODE_MIN_LENGTH} characters`)
  .max(COUPON_CODE_MAX_LENGTH, `Coupon code cannot exceed ${COUPON_CODE_MAX_LENGTH} characters`)
  .transform((val) => val.toUpperCase())
  .refine((val) => COUPON_CODE_REGEX.test(val), {
    message: 'Coupon code must contain only letters, numbers, hyphens, or underscores',
  });

const isValidCalendarDatePart = (isoString) => {
  const [datePart] = isoString.split('T');
  const [year, month, day] = datePart.split('-').map(Number);
  const check = new Date(Date.UTC(year, month - 1, day));
  return (
    check.getUTCFullYear() === year &&
    check.getUTCMonth() === month - 1 &&
    check.getUTCDate() === day
  );
};

const requiredTimezoneAwareDateSchema = z
  .union([z.string({ required_error: 'Timestamp is required' }), z.date()])
  .transform((val, ctx) => {
    if (val instanceof Date) {
      if (Number.isNaN(val.getTime())) {
        ctx.addIssue({ code: z.ZodIssueCode.custom, message: 'Invalid date value' });
        return z.NEVER;
      }
      return val;
    }

    const trimmed = val.trim();
    if (!TIMEZONE_AWARE_ISO_REGEX.test(trimmed) || !isValidCalendarDatePart(trimmed)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message:
          'Timestamp must be a valid timezone-aware ISO 8601 string (e.g. 2026-12-08T10:00:00+05:30 or 2026-12-08T04:30:00Z)',
      });
      return z.NEVER;
    }

    const parsed = new Date(trimmed);
    if (Number.isNaN(parsed.getTime())) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: 'Invalid ISO 8601 timestamp' });
      return z.NEVER;
    }

    return parsed;
  });

const validateCouponCrossFields = (data, ctx) => {
  if (data.type === COUPON_TYPES.PERCENT && data.value !== undefined) {
    if (data.value < MIN_PERCENT_VALUE || data.value > MAX_PERCENT_VALUE) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['value'],
        message: `Percent coupon value must be between ${MIN_PERCENT_VALUE} and ${MAX_PERCENT_VALUE}`,
      });
    }
  }

  if (data.startsAt && data.expiresAt && data.expiresAt <= data.startsAt) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['expiresAt'],
      message: 'Expiry timestamp must be later than start timestamp',
    });
  }
};

export const createCouponRequestSchema = z.object({
  body: z
    .object({
      name: z
        .string({ required_error: 'Coupon name is required' })
        .trim()
        .min(
          COUPON_NAME_MIN_LENGTH,
          `Coupon name must be at least ${COUPON_NAME_MIN_LENGTH} characters`,
        )
        .max(
          COUPON_NAME_MAX_LENGTH,
          `Coupon name cannot exceed ${COUPON_NAME_MAX_LENGTH} characters`,
        ),
      description: z
        .string()
        .trim()
        .max(
          COUPON_DESCRIPTION_MAX_LENGTH,
          `Coupon description cannot exceed ${COUPON_DESCRIPTION_MAX_LENGTH} characters`,
        )
        .default(''),
      code: couponCodeSchema,
      type: z.enum(COUPON_TYPE_VALUES, {
        errorMap: () => ({
          message: `Coupon type must be one of: ${COUPON_TYPE_VALUES.join(', ')}`,
        }),
      }),
      value: z
        .number({ required_error: 'Coupon value is required' })
        .int('Coupon value must be an integer')
        .min(1, 'Coupon value must be at least 1')
        .max(MAX_MONETARY_PAISE, `Coupon value cannot exceed ${MAX_MONETARY_PAISE}`),
      minOrderAmount: z
        .number()
        .int('Minimum order amount must be an integer in paise')
        .min(0, 'Minimum order amount cannot be negative')
        .max(MAX_MONETARY_PAISE, `Minimum order amount cannot exceed ${MAX_MONETARY_PAISE}`)
        .default(0),
      maxDiscount: z
        .number()
        .int('Maximum discount must be an integer in paise')
        .min(1, 'Maximum discount must be at least 1 paise')
        .max(MAX_MONETARY_PAISE, `Maximum discount cannot exceed ${MAX_MONETARY_PAISE}`)
        .nullable()
        .optional(),
      startsAt: requiredTimezoneAwareDateSchema,
      expiresAt: requiredTimezoneAwareDateSchema,
      totalUsageLimit: z
        .number()
        .int('Total usage limit must be an integer')
        .min(1, 'Total usage limit must be at least 1')
        .max(1_000_000, 'Total usage limit cannot exceed 1,000,000')
        .nullable()
        .optional(),
      perUserLimit: z
        .number()
        .int('Per-user usage limit must be an integer')
        .min(1, 'Per-user usage limit must be at least 1')
        .max(100_000, 'Per-user usage limit cannot exceed 100,000')
        .nullable()
        .optional(),
      isActive: z.boolean().default(true),
    })
    .strict()
    .superRefine(validateCouponCrossFields),
  params: emptyObject,
  query: emptyObject,
});

export const updateCouponRequestSchema = z.object({
  body: z
    .object({
      name: z
        .string()
        .trim()
        .min(
          COUPON_NAME_MIN_LENGTH,
          `Coupon name must be at least ${COUPON_NAME_MIN_LENGTH} characters`,
        )
        .max(
          COUPON_NAME_MAX_LENGTH,
          `Coupon name cannot exceed ${COUPON_NAME_MAX_LENGTH} characters`,
        )
        .optional(),
      description: z
        .string()
        .trim()
        .max(
          COUPON_DESCRIPTION_MAX_LENGTH,
          `Coupon description cannot exceed ${COUPON_DESCRIPTION_MAX_LENGTH} characters`,
        )
        .optional(),
      code: couponCodeSchema.optional(),
      type: z
        .enum(COUPON_TYPE_VALUES, {
          errorMap: () => ({
            message: `Coupon type must be one of: ${COUPON_TYPE_VALUES.join(', ')}`,
          }),
        })
        .optional(),
      value: z
        .number()
        .int('Coupon value must be an integer')
        .min(1, 'Coupon value must be at least 1')
        .max(MAX_MONETARY_PAISE, `Coupon value cannot exceed ${MAX_MONETARY_PAISE}`)
        .optional(),
      minOrderAmount: z
        .number()
        .int('Minimum order amount must be an integer in paise')
        .min(0, 'Minimum order amount cannot be negative')
        .max(MAX_MONETARY_PAISE, `Minimum order amount cannot exceed ${MAX_MONETARY_PAISE}`)
        .optional(),
      maxDiscount: z
        .number()
        .int('Maximum discount must be an integer in paise')
        .min(1, 'Maximum discount must be at least 1 paise')
        .max(MAX_MONETARY_PAISE, `Maximum discount cannot exceed ${MAX_MONETARY_PAISE}`)
        .nullable()
        .optional(),
      startsAt: requiredTimezoneAwareDateSchema.optional(),
      expiresAt: requiredTimezoneAwareDateSchema.optional(),
      totalUsageLimit: z
        .number()
        .int('Total usage limit must be an integer')
        .min(1, 'Total usage limit must be at least 1')
        .max(1_000_000, 'Total usage limit cannot exceed 1,000,000')
        .nullable()
        .optional(),
      perUserLimit: z
        .number()
        .int('Per-user usage limit must be an integer')
        .min(1, 'Per-user usage limit must be at least 1')
        .max(100_000, 'Per-user usage limit cannot exceed 100,000')
        .nullable()
        .optional(),
      isActive: z.boolean().optional(),
    })
    .strict()
    .refine((data) => Object.keys(data).length > 0, {
      message: 'At least one field must be provided for update',
    })
    .superRefine(validateCouponCrossFields),
  params: z
    .object({
      id: objectIdSchema,
    })
    .strict(),
  query: emptyObject,
});

export const couponIdParamSchema = z.object({
  body: emptyObject,
  params: z
    .object({
      id: objectIdSchema,
    })
    .strict(),
  query: emptyObject,
});

export const listCouponsAdminQuerySchema = z.object({
  body: emptyObject,
  params: emptyObject,
  query: z
    .object({
      page: z
        .string()
        .optional()
        .transform((val) => (val !== undefined ? Number.parseInt(val, 10) : DEFAULT_COUPON_PAGE))
        .refine((val) => Number.isInteger(val) && val >= 1, {
          message: 'Page must be an integer greater than or equal to 1',
        }),
      limit: z
        .string()
        .optional()
        .transform((val) => (val !== undefined ? Number.parseInt(val, 10) : DEFAULT_COUPON_LIMIT))
        .refine((val) => Number.isInteger(val) && val >= 1 && val <= MAX_COUPON_LIMIT, {
          message: `Limit must be an integer between 1 and ${MAX_COUPON_LIMIT}`,
        }),
      search: z
        .string()
        .trim()
        .max(COUPON_CODE_MAX_LENGTH, `Search query cannot exceed ${COUPON_CODE_MAX_LENGTH} chars`)
        .optional()
        .transform((val) => (val ? val.toUpperCase() : undefined)),
      status: z
        .enum(COUPON_STATUS_FILTERS, {
          errorMap: () => ({
            message: `Status filter must be one of: ${COUPON_STATUS_FILTERS.join(', ')}`,
          }),
        })
        .optional(),
      sortBy: z
        .enum(COUPON_SORT_FIELDS, {
          errorMap: () => ({
            message: `sortBy must be one of: ${COUPON_SORT_FIELDS.join(', ')}`,
          }),
        })
        .default('createdAt'),
      sortOrder: z
        .enum(COUPON_SORT_ORDERS, {
          errorMap: () => ({
            message: `sortOrder must be one of: ${COUPON_SORT_ORDERS.join(', ')}`,
          }),
        })
        .default('desc'),
    })
    .strict(),
});

export const validateCouponRequestSchema = z.object({
  body: z
    .object({
      code: couponCodeSchema,
    })
    .strict(),
  params: emptyObject,
  query: emptyObject,
});

export default {
  createCouponRequestSchema,
  updateCouponRequestSchema,
  couponIdParamSchema,
  listCouponsAdminQuerySchema,
  validateCouponRequestSchema,
};
