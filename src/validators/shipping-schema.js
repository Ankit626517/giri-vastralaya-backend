import { z } from 'zod';

import { COUPON_CODE_REGEX } from '../constants/coupon-constants.js';
import {
  CALCULATION_TYPES,
  CALCULATION_TYPE_VALUES,
  DEFAULT_SHIPPING_LIMIT,
  DEFAULT_SHIPPING_PAGE,
  DELIVERY_TYPE_VALUES,
  INDIAN_PINCODE_REGEX,
  MAX_DELIVERY_DAYS,
  MAX_MONETARY_PAISE,
  MAX_SHIPPING_LIMIT,
  MAX_WEIGHT_GRAMS,
  MAX_ZONE_PRIORITY,
  SHIPPING_CODE_REGEX,
  SHIPPING_ZONE_SCOPES,
  SHIPPING_ZONE_SCOPE_VALUES,
  SUPPORTED_COUNTRY_CODE,
} from '../constants/shipping-constants.js';

const emptyObject = z.object({}).strict();

const objectIdSchema = z
  .string({ required_error: 'ID is required' })
  .trim()
  .regex(/^[0-9a-fA-F]{24}$/, 'Invalid ID format');

const shippingCodeSchema = z
  .string({ required_error: 'Code is required' })
  .trim()
  .transform((v) => v.toUpperCase())
  .refine((v) => SHIPPING_CODE_REGEX.test(v), {
    message: 'Code must be 2-32 characters of letters, numbers, hyphens, or underscores',
  });

const pincodeSchema = z
  .string({ required_error: 'Pincode is required' })
  .trim()
  .regex(INDIAN_PINCODE_REGEX, 'Pincode must be a valid 6-digit Indian PIN code');

const safePaiseSchema = z
  .number({ required_error: 'Amount is required' })
  .refine(Number.isSafeInteger, 'Amount must be a safe integer in paise')
  .refine((v) => v >= 0 && v <= MAX_MONETARY_PAISE, 'Amount out of valid paise range');

const positiveWeightSchema = z
  .number()
  .int('Weight must be an integer in grams')
  .min(1, 'Weight must be at least 1 gram')
  .max(MAX_WEIGHT_GRAMS, `Weight cannot exceed ${MAX_WEIGHT_GRAMS} grams`);

const paginationQueryShape = {
  page: z
    .string()
    .optional()
    .transform((v) => (v !== undefined ? Number.parseInt(v, 10) : DEFAULT_SHIPPING_PAGE))
    .refine((v) => Number.isInteger(v) && v >= 1, 'Page must be >= 1'),
  limit: z
    .string()
    .optional()
    .transform((v) => (v !== undefined ? Number.parseInt(v, 10) : DEFAULT_SHIPPING_LIMIT))
    .refine(
      (v) => Number.isInteger(v) && v >= 1 && v <= MAX_SHIPPING_LIMIT,
      `Limit must be between 1 and ${MAX_SHIPPING_LIMIT}`,
    ),
};

const booleanQueryParam = z
  .enum(['true', 'false'])
  .transform((v) => v === 'true')
  .optional();

// --- Shipping Zones ---
export const createShippingZoneSchema = z.object({
  body: z
    .object({
      name: z.string().trim().min(2).max(100),
      code: shippingCodeSchema,
      description: z.string().trim().max(500).default(''),
      countryCode: z.literal(SUPPORTED_COUNTRY_CODE).default(SUPPORTED_COUNTRY_CODE),
      scope: z.enum(SHIPPING_ZONE_SCOPE_VALUES),
      states: z.array(z.string().trim().min(1).max(100)).max(50).default([]),
      priority: z.number().int().min(0).max(MAX_ZONE_PRIORITY).default(100),
      isActive: z.boolean().default(true),
    })
    .strict()
    .superRefine((data, ctx) => {
      if (data.scope === SHIPPING_ZONE_SCOPES.STATES && data.states.length === 0) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['states'],
          message: 'At least one state is required when scope is states',
        });
      }
    }),
  params: emptyObject,
  query: emptyObject,
});

export const updateShippingZoneSchema = z.object({
  body: z
    .object({
      name: z.string().trim().min(2).max(100).optional(),
      code: shippingCodeSchema.optional(),
      description: z.string().trim().max(500).optional(),
      countryCode: z.literal(SUPPORTED_COUNTRY_CODE).optional(),
      scope: z.enum(SHIPPING_ZONE_SCOPE_VALUES).optional(),
      states: z.array(z.string().trim().min(1).max(100)).max(50).optional(),
      priority: z.number().int().min(0).max(MAX_ZONE_PRIORITY).optional(),
      isActive: z.boolean().optional(),
    })
    .strict()
    .refine((d) => Object.keys(d).length > 0, 'At least one field is required for update'),
  params: z.object({ id: objectIdSchema }).strict(),
  query: emptyObject,
});

export const listShippingZonesQuerySchema = z.object({
  body: emptyObject,
  params: emptyObject,
  query: z
    .object({
      ...paginationQueryShape,
      search: z.string().trim().max(100).optional(),
      scope: z.enum(SHIPPING_ZONE_SCOPE_VALUES).optional(),
      isActive: booleanQueryParam,
    })
    .strict(),
});

// --- Shipping Pincodes ---
export const createShippingPincodeSchema = z.object({
  body: z
    .object({
      pincode: pincodeSchema,
      city: z.string().trim().min(1).max(100),
      district: z.string().trim().max(100).nullable().optional(),
      state: z.string().trim().min(1).max(100),
      countryCode: z.literal(SUPPORTED_COUNTRY_CODE).default(SUPPORTED_COUNTRY_CODE),
      shippingZone: objectIdSchema,
      isServiceable: z.boolean().default(true),
      codAvailable: z.boolean().default(true),
      isActive: z.boolean().default(true),
    })
    .strict(),
  params: emptyObject,
  query: emptyObject,
});

export const updateShippingPincodeSchema = z.object({
  body: z
    .object({
      pincode: pincodeSchema.optional(),
      city: z.string().trim().min(1).max(100).optional(),
      district: z.string().trim().max(100).nullable().optional(),
      state: z.string().trim().min(1).max(100).optional(),
      countryCode: z.literal(SUPPORTED_COUNTRY_CODE).optional(),
      shippingZone: objectIdSchema.optional(),
      isServiceable: z.boolean().optional(),
      codAvailable: z.boolean().optional(),
      isActive: z.boolean().optional(),
    })
    .strict()
    .refine((d) => Object.keys(d).length > 0, 'At least one field is required for update'),
  params: z.object({ id: objectIdSchema }).strict(),
  query: emptyObject,
});

export const listShippingPincodesQuerySchema = z.object({
  body: emptyObject,
  params: emptyObject,
  query: z
    .object({
      ...paginationQueryShape,
      search: z.string().trim().max(100).optional(),
      shippingZone: objectIdSchema.optional(),
      isServiceable: booleanQueryParam,
      codAvailable: booleanQueryParam,
      isActive: booleanQueryParam,
    })
    .strict(),
});

export const bulkImportPincodesSchema = z.object({
  body: z
    .object({
      csv: z.string().min(1, 'CSV content is required').optional(),
      dryRun: z
        .union([z.boolean(), z.enum(['true', 'false'])])
        .transform((v) => v === true || v === 'true')
        .default(true),
    })
    .strict(),
  params: emptyObject,
  query: emptyObject,
});

// --- Shipping Rates ---
export const createShippingRateSchema = z.object({
  body: z
    .object({
      shippingZone: objectIdSchema,
      name: z.string().trim().min(2).max(100),
      code: shippingCodeSchema,
      deliveryType: z.enum(DELIVERY_TYPE_VALUES),
      calculationType: z.enum(CALCULATION_TYPE_VALUES),
      baseCharge: safePaiseSchema,
      baseWeightGrams: positiveWeightSchema.nullable().optional(),
      additionalWeightStepGrams: positiveWeightSchema.nullable().optional(),
      additionalWeightCharge: safePaiseSchema.nullable().optional(),
      maxSupportedWeightGrams: positiveWeightSchema.nullable().optional(),
      freeShippingEligible: z.boolean().default(false),
      codAvailable: z.boolean().default(true),
      minDeliveryDays: z.number().int().min(0).max(MAX_DELIVERY_DAYS),
      maxDeliveryDays: z.number().int().min(0).max(MAX_DELIVERY_DAYS),
      isActive: z.boolean().default(true),
    })
    .strict()
    .superRefine((data, ctx) => {
      if (data.maxDeliveryDays < data.minDeliveryDays) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['maxDeliveryDays'],
          message: 'maxDeliveryDays must be >= minDeliveryDays',
        });
      }
      if (data.calculationType === CALCULATION_TYPES.WEIGHT_BASED) {
        if (!data.baseWeightGrams) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            path: ['baseWeightGrams'],
            message: 'baseWeightGrams is required for weight_based rates',
          });
        }
        if (!data.additionalWeightStepGrams) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            path: ['additionalWeightStepGrams'],
            message: 'additionalWeightStepGrams is required for weight_based rates',
          });
        }
        if (data.additionalWeightCharge === null || data.additionalWeightCharge === undefined) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            path: ['additionalWeightCharge'],
            message: 'additionalWeightCharge is required for weight_based rates',
          });
        }
        if (
          data.maxSupportedWeightGrams !== null &&
          data.maxSupportedWeightGrams !== undefined &&
          data.baseWeightGrams &&
          data.maxSupportedWeightGrams < data.baseWeightGrams
        ) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            path: ['maxSupportedWeightGrams'],
            message: 'maxSupportedWeightGrams cannot be less than baseWeightGrams',
          });
        }
      }
    }),
  params: emptyObject,
  query: emptyObject,
});

export const updateShippingRateSchema = z.object({
  body: z
    .object({
      shippingZone: objectIdSchema.optional(),
      name: z.string().trim().min(2).max(100).optional(),
      code: shippingCodeSchema.optional(),
      deliveryType: z.enum(DELIVERY_TYPE_VALUES).optional(),
      calculationType: z.enum(CALCULATION_TYPE_VALUES).optional(),
      baseCharge: safePaiseSchema.optional(),
      baseWeightGrams: positiveWeightSchema.nullable().optional(),
      additionalWeightStepGrams: positiveWeightSchema.nullable().optional(),
      additionalWeightCharge: safePaiseSchema.nullable().optional(),
      maxSupportedWeightGrams: positiveWeightSchema.nullable().optional(),
      freeShippingEligible: z.boolean().optional(),
      codAvailable: z.boolean().optional(),
      minDeliveryDays: z.number().int().min(0).max(MAX_DELIVERY_DAYS).optional(),
      maxDeliveryDays: z.number().int().min(0).max(MAX_DELIVERY_DAYS).optional(),
      isActive: z.boolean().optional(),
    })
    .strict()
    .refine((d) => Object.keys(d).length > 0, 'At least one field is required for update'),
  params: z.object({ id: objectIdSchema }).strict(),
  query: emptyObject,
});

export const listShippingRatesQuerySchema = z.object({
  body: emptyObject,
  params: emptyObject,
  query: z
    .object({
      ...paginationQueryShape,
      shippingZone: objectIdSchema.optional(),
      deliveryType: z.enum(DELIVERY_TYPE_VALUES).optional(),
      calculationType: z.enum(CALCULATION_TYPE_VALUES).optional(),
      isActive: booleanQueryParam,
    })
    .strict(),
});

export const shippingIdParamSchema = z.object({
  body: emptyObject,
  params: z.object({ id: objectIdSchema }).strict(),
  query: emptyObject,
});

// --- Public & Customer ---
export const serviceabilityParamSchema = z.object({
  body: emptyObject,
  params: z.object({ pincode: pincodeSchema }).strict(),
  query: emptyObject,
});

export const shippingQuoteRequestSchema = z.object({
  body: z
    .object({
      addressId: objectIdSchema,
      couponCode: z
        .string()
        .trim()
        .transform((v) => v.toUpperCase())
        .refine((v) => COUPON_CODE_REGEX.test(v), 'Invalid coupon code format')
        .optional(),
    })
    .strict(),
  params: emptyObject,
  query: emptyObject,
});

export default {
  createShippingZoneSchema,
  updateShippingZoneSchema,
  listShippingZonesQuerySchema,
  createShippingPincodeSchema,
  updateShippingPincodeSchema,
  listShippingPincodesQuerySchema,
  bulkImportPincodesSchema,
  createShippingRateSchema,
  updateShippingRateSchema,
  listShippingRatesQuerySchema,
  shippingIdParamSchema,
  serviceabilityParamSchema,
  shippingQuoteRequestSchema,
};
