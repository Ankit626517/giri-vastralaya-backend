import { z } from 'zod';

import { MAX_QUANTITY_PER_LINE } from '../constants/cart-constants.js';

const emptyObject = z.object({}).strict();
const mongoIdRegex = /^[0-9a-fA-F]{24}$/;

export const addItemSchema = z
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
  .strict();

export const updateItemQuantitySchema = z
  .object({
    quantity: z
      .number({
        required_error: 'Quantity is required',
        invalid_type_error: 'Quantity must be a number',
      })
      .int('Quantity must be an integer')
      .min(1, 'Quantity must be at least 1')
      .max(MAX_QUANTITY_PER_LINE, `Quantity cannot exceed ${MAX_QUANTITY_PER_LINE}`),
  })
  .strict();

export const cartItemParamSchema = z
  .object({
    itemId: z
      .string({ required_error: 'Item ID is required' })
      .trim()
      .regex(mongoIdRegex, 'Item ID must be a valid 24-character hexadecimal ObjectId'),
  })
  .strict();

export const addItemRequestSchema = z.object({
  body: addItemSchema,
  params: emptyObject,
  query: emptyObject,
});

export const updateItemQuantityRequestSchema = z.object({
  body: updateItemQuantitySchema,
  params: cartItemParamSchema,
  query: emptyObject,
});

export const removeItemRequestSchema = z.object({
  body: emptyObject,
  params: cartItemParamSchema,
  query: emptyObject,
});

export const emptyCartRequestSchema = z.object({
  body: emptyObject,
  params: emptyObject,
  query: emptyObject,
});

export const mergeGuestCartRequestSchema = z.object({
  body: z
    .object({
      items: z
        .array(
          z
            .object({
              productId: z
                .string({ required_error: 'Product ID is required' })
                .trim()
                .regex(
                  mongoIdRegex,
                  'Product ID must be a valid 24-character hexadecimal ObjectId',
                ),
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
                .default(1),
            })
            .strict(),
        )
        .max(30, 'Cannot merge more than 30 guest items at once'),
    })
    .strict(),
  params: emptyObject,
  query: emptyObject,
});

export default {
  addItemSchema,
  updateItemQuantitySchema,
  cartItemParamSchema,
  addItemRequestSchema,
  updateItemQuantityRequestSchema,
  removeItemRequestSchema,
  emptyCartRequestSchema,
  mergeGuestCartRequestSchema,
};
