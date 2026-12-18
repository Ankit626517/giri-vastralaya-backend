import mongoose from 'mongoose';
import { z } from 'zod';

const objectIdString = z
  .string()
  .trim()
  .refine((val) => mongoose.isValidObjectId(val), { message: 'Invalid ObjectId format' });

const emptyObject = z.object({}).strict();

export const verifyRazorpayPaymentRequestSchema = z.object({
  body: z
    .object({
      orderId: objectIdString,
      razorpayOrderId: z
        .string()
        .trim()
        .min(6)
        .max(100)
        .regex(/^order_[A-Za-z0-9_]+$/, 'Invalid razorpayOrderId format'),
      razorpayPaymentId: z
        .string()
        .trim()
        .min(6)
        .max(100)
        .regex(/^pay_[A-Za-z0-9_]+$/, 'Invalid razorpayPaymentId format'),
      razorpaySignature: z
        .string()
        .trim()
        .min(32)
        .max(256)
        .regex(/^[a-f0-9]+$/i, 'Invalid razorpaySignature format'),
    })
    .strict(),
  params: emptyObject,
  query: emptyObject,
});

export default {
  verifyRazorpayPaymentRequestSchema,
};
