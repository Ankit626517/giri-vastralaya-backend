import { z } from 'zod';

import { MAX_QUANTITY_PER_LINE } from '../constants/cart-constants.js';

const emptyObject = z.object({}).strict();
const mongoIdRegex = /^[0-9a-fA-F]{24}$/;

export const addToWishlistRequestSchema = z.object({
  body: z
    .object({
      productId: z
        .string({ required_error: 'Product ID is required' })
        .trim()
        .regex(mongoIdRegex, 'Product ID must be a valid 24-character hexadecimal ObjectId'),
    })
    .strict(),
  params: emptyObject,
  query: emptyObject,
});

export const removeWishlistItemRequestSchema = z.object({
  body: emptyObject,
  params: z
    .object({
      productId: z
        .string({ required_error: 'Product ID is required' })
        .trim()
        .regex(mongoIdRegex, 'Product ID must be a valid 24-character hexadecimal ObjectId'),
    })
    .strict(),
  query: emptyObject,
});

export const moveToCartRequestSchema = z.object({
  body: z
    .object({
      productId: z
        .string({ required_error: 'Product ID is required' })
        .trim()
        .regex(mongoIdRegex, 'Product ID must be a valid 24-character hexadecimal ObjectId'),
      variantSku: z
        .string({ required_error: 'Variant SKU is required' })
        .trim()
        .min(1, 'Variant SKU cannot be empty')
        .max(50, 'Variant SKU cannot exceed 50 characters'),
      quantity: z
        .number({ invalid_type_error: 'Quantity must be a number' })
        .int('Quantity must be an integer')
        .min(1, 'Quantity must be at least 1')
        .max(MAX_QUANTITY_PER_LINE, `Quantity cannot exceed ${MAX_QUANTITY_PER_LINE}`)
        .default(1)
        .optional(),
    })
    .strict(),
  params: emptyObject,
  query: emptyObject,
});

export const emptyWishlistRequestSchema = z.object({
  body: emptyObject,
  params: emptyObject,
  query: emptyObject,
});

export default {
  addToWishlistRequestSchema,
  removeWishlistItemRequestSchema,
  moveToCartRequestSchema,
  emptyWishlistRequestSchema,
};
