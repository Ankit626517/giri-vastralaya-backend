import { z } from 'zod';

import { COUPON_CODE_REGEX } from '../constants/coupon-constants.js';

const emptyObject = z.object({}).strict();
const objectIdSchema = z
  .string({ required_error: 'ID is required' })
  .trim()
  .regex(/^[0-9a-fA-F]{24}$/, 'Invalid ID format');

const baseCheckoutFields = {
  addressId: objectIdSchema,
  billingAddressId: objectIdSchema.optional().nullable(),
  shippingRateId: objectIdSchema,
  couponCode: z
    .string()
    .trim()
    .transform((val) => val.toUpperCase())
    .refine((val) => COUPON_CODE_REGEX.test(val), 'Invalid coupon code format')
    .optional(),
  paymentMethod: z.enum(['online', 'cod'], {
    errorMap: () => ({ message: 'paymentMethod must be either online or cod' }),
  }),
};

export const checkoutPreviewRequestSchema = z.object({
  body: z.object(baseCheckoutFields).strict(),
  params: emptyObject,
  query: emptyObject,
});

export const checkoutValidateRequestSchema = z.object({
  body: z
    .object({
      ...baseCheckoutFields,
      checkoutFingerprint: z
        .string({ required_error: 'checkoutFingerprint is required' })
        .trim()
        .min(1, 'checkoutFingerprint is required')
        .max(128, 'Invalid checkoutFingerprint length'),
    })
    .strict(),
  params: emptyObject,
  query: emptyObject,
});

export default {
  checkoutPreviewRequestSchema,
  checkoutValidateRequestSchema,
};
