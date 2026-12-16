import mongoose from 'mongoose';
import { z } from 'zod';

import { COUPON_CODE_REGEX } from '../constants/coupon-constants.js';
import { PAYMENT_METHOD_VALUES } from '../constants/order-constants.js';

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

export default {
  idempotencyKeySchema,
  placeOrderRequestSchema,
};
