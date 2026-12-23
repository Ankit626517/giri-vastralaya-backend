import { z } from 'zod';

import {
  GSTIN_REGEX,
  INDIAN_PHONE_REGEX,
  INDIAN_PINCODE_REGEX,
  MAX_EXCHANGE_WINDOW_DAYS,
  MAX_MONETARY_PAISE,
  MAX_RETURN_WINDOW_DAYS,
  SUPPORTED_CURRENCY,
  TAX_PRICING_MODES,
} from '../constants/store-settings-constants.js';
import {
  INDIAN_STATE_MAP,
  SAC_CODE_REGEX,
  SHIPPING_COD_TAX_MODES,
  TAX_ROUNDING_MODES,
} from '../constants/tax-constants.js';

const emptyObject = z.object({}).strict();

const isValidIanaTimezone = (tz) => {
  try {
    Intl.DateTimeFormat(undefined, { timeZone: tz });
    return true;
  } catch {
    return false;
  }
};

const isValidHttpUrl = (val) => {
  try {
    const parsed = new URL(val);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
};

const nullableTrimmedString = (max) => z.string().trim().max(max).nullable().optional();

const nullablePaiseSchema = z
  .number()
  .refine(Number.isSafeInteger, 'Monetary value must be a safe integer in paise')
  .refine((val) => val >= 0, 'Monetary value cannot be negative')
  .refine((val) => val <= MAX_MONETARY_PAISE, `Monetary value cannot exceed ${MAX_MONETARY_PAISE}`)
  .nullable()
  .optional();

const nonNegativePaiseSchema = z
  .number()
  .refine(Number.isSafeInteger, 'Monetary value must be a safe integer in paise')
  .refine((val) => val >= 0, 'Monetary value cannot be negative')
  .refine((val) => val <= MAX_MONETARY_PAISE, `Monetary value cannot exceed ${MAX_MONETARY_PAISE}`)
  .optional();

const nullableIndianPhoneSchema = z
  .string()
  .trim()
  .regex(INDIAN_PHONE_REGEX, 'Phone number must be a valid 10-digit Indian mobile number')
  .nullable()
  .optional();

const nullableHttpUrlSchema = z
  .string()
  .trim()
  .max(300)
  .refine(isValidHttpUrl, 'URL must use http:// or https:// protocol')
  .nullable()
  .optional();

const businessAddressPatchSchema = z
  .object({
    line1: nullableTrimmedString(200),
    line2: nullableTrimmedString(200),
    city: nullableTrimmedString(100),
    state: nullableTrimmedString(100),
    pincode: z
      .string()
      .trim()
      .regex(INDIAN_PINCODE_REGEX, 'Pincode must be a valid 6-digit Indian PIN code')
      .nullable()
      .optional(),
    country: z.string().trim().min(2).max(100).optional(),
  })
  .strict();

const generalPatchSchema = z
  .object({
    storeName: z.string().trim().min(2).max(100).optional(),
    storeDescription: z.string().trim().max(500).optional(),
    supportEmail: z
      .string()
      .trim()
      .toLowerCase()
      .email('Invalid support email address')
      .max(254)
      .nullable()
      .optional(),
    supportPhone: nullableIndianPhoneSchema,
    whatsappNumber: nullableIndianPhoneSchema,
    businessAddress: businessAddressPatchSchema.optional(),
    currency: z
      .literal(SUPPORTED_CURRENCY, {
        errorMap: () => ({ message: `Currency must be ${SUPPORTED_CURRENCY}` }),
      })
      .optional(),
    timezone: z.string().trim().refine(isValidIanaTimezone, 'Invalid IANA timezone').optional(),
  })
  .strict();

const orderPatchSchema = z
  .object({
    acceptOrders: z.boolean().optional(),
    minOrderAmount: nonNegativePaiseSchema,
    maxOrderAmount: nullablePaiseSchema,
    allowCancellation: z.boolean().optional(),
  })
  .strict();

const shippingPatchSchema = z
  .object({
    standardShippingCharge: nonNegativePaiseSchema,
    freeShippingEnabled: z.boolean().optional(),
    freeShippingThreshold: nullablePaiseSchema,
  })
  .strict();

const paymentPatchSchema = z
  .object({
    codEnabled: z.boolean().optional(),
    onlinePaymentEnabled: z.boolean().optional(),
    codExtraCharge: nonNegativePaiseSchema,
  })
  .strict();

const returnPolicyPatchSchema = z
  .object({
    returnEnabled: z.boolean().optional(),
    returnWindowDays: z.number().int().min(0).max(MAX_RETURN_WINDOW_DAYS).optional(),
    exchangeEnabled: z.boolean().optional(),
    exchangeWindowDays: z.number().int().min(0).max(MAX_EXCHANGE_WINDOW_DAYS).optional(),
  })
  .strict();

const nullableGstRateSchema = z.number().min(0).max(28).nullable().optional();

const taxPatchSchema = z
  .object({
    legalBusinessName: nullableTrimmedString(200),
    gstRegistered: z.boolean().optional(),
    gstin: z
      .string()
      .trim()
      .toUpperCase()
      .regex(GSTIN_REGEX, 'GSTIN must be a valid 15-character Indian GSTIN')
      .nullable()
      .optional(),
    taxPricingMode: z.enum(TAX_PRICING_MODES).optional(),
    taxPolicyApproved: z.boolean().optional(),
    sellerStateCode: z
      .string()
      .trim()
      .refine((v) => Boolean(INDIAN_STATE_MAP[v]), 'Invalid 2-digit Indian GST state code')
      .nullable()
      .optional(),
    apparelRule: z
      .object({
        enabled: z.boolean().optional(),
        thresholdPaise: nullablePaiseSchema,
        belowThresholdPercent: nullableGstRateSchema,
        aboveThresholdPercent: nullableGstRateSchema,
      })
      .strict()
      .optional(),
    shippingTaxMode: z.enum(SHIPPING_COD_TAX_MODES).optional(),
    shippingTaxRatePercent: nullableGstRateSchema,
    shippingSacCode: z
      .string()
      .trim()
      .regex(SAC_CODE_REGEX, 'SAC code must be 4 to 8 digits')
      .nullable()
      .optional(),
    codTaxMode: z.enum(SHIPPING_COD_TAX_MODES).optional(),
    codTaxRatePercent: nullableGstRateSchema,
    codSacCode: z
      .string()
      .trim()
      .regex(SAC_CODE_REGEX, 'SAC code must be 4 to 8 digits')
      .nullable()
      .optional(),
    roundingMode: z.enum(TAX_ROUNDING_MODES).optional(),
    invoicePrefix: z
      .string()
      .trim()
      .toUpperCase()
      .regex(/^[A-Z0-9]{2,10}$/, 'invoicePrefix must be 2 to 10 alphanumeric characters')
      .optional(),
  })
  .strict();

const availabilityPatchSchema = z
  .object({
    maintenanceMode: z.boolean().optional(),
    maintenanceMessage: z.string().trim().max(500).optional(),
  })
  .strict();

const socialLinksPatchSchema = z
  .object({
    instagram: nullableHttpUrlSchema,
    facebook: nullableHttpUrlSchema,
    youtube: nullableHttpUrlSchema,
    website: nullableHttpUrlSchema,
  })
  .strict();

const SETTINGS_GROUP_KEYS = [
  'general',
  'order',
  'shipping',
  'payment',
  'returnPolicy',
  'tax',
  'availability',
  'socialLinks',
];

export const getStoreSettingsRequestSchema = z.object({
  body: emptyObject,
  params: emptyObject,
  query: emptyObject,
});

export const updateStoreSettingsRequestSchema = z.object({
  body: z
    .object({
      version: z
        .number({ required_error: 'Configuration version is required for updates' })
        .int('Version must be an integer')
        .min(0, 'Version cannot be negative'),
      general: generalPatchSchema.optional(),
      order: orderPatchSchema.optional(),
      shipping: shippingPatchSchema.optional(),
      payment: paymentPatchSchema.optional(),
      returnPolicy: returnPolicyPatchSchema.optional(),
      tax: taxPatchSchema.optional(),
      availability: availabilityPatchSchema.optional(),
      socialLinks: socialLinksPatchSchema.optional(),
    })
    .strict()
    .refine(
      (data) =>
        SETTINGS_GROUP_KEYS.some(
          (key) => data[key] && typeof data[key] === 'object' && Object.keys(data[key]).length > 0,
        ),
      {
        message: 'At least one settings field must be provided for update',
      },
    ),
  params: emptyObject,
  query: emptyObject,
});

export default {
  getStoreSettingsRequestSchema,
  updateStoreSettingsRequestSchema,
};
