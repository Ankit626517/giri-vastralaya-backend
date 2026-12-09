import { z } from 'zod';

import {
  ADDRESS_TYPES,
  INDIAN_PHONE_REGEX,
  PINCODE_REGEX,
} from '../constants/address-constants.js';

const emptyObject = z.object({}).strict();
const objectIdSchema = z
  .string()
  .trim()
  .regex(/^[0-9a-fA-F]{24}$/, 'Invalid address ID format');

const phoneSchema = z
  .string()
  .trim()
  .regex(
    INDIAN_PHONE_REGEX,
    'Phone must be a valid 10-digit Indian mobile number (e.g. 9876543210)',
  );

const pincodeSchema = z
  .string()
  .trim()
  .regex(PINCODE_REGEX, 'Pincode must be a valid 6-digit Indian PIN code (e.g. 110001)');

const addressTypeSchema = z.enum(ADDRESS_TYPES);

export const createAddressRequestSchema = z.object({
  body: z
    .object({
      name: z.string().trim().min(2, 'Name must contain at least 2 characters').max(100),
      phone: phoneSchema,
      alternatePhone: phoneSchema.optional(),
      line1: z.string().trim().min(3, 'Address line 1 must contain at least 3 characters').max(200),
      line2: z.string().trim().max(200).optional(),
      city: z.string().trim().min(2, 'City must contain at least 2 characters').max(100),
      state: z.string().trim().min(2, 'State must contain at least 2 characters').max(100),
      pincode: pincodeSchema,
      country: z.string().trim().max(100).optional().default('India'),
      type: addressTypeSchema.optional().default('home'),
      isDefault: z.boolean().optional().default(false),
    })
    .strict(),
  params: emptyObject,
  query: emptyObject,
});

export const updateAddressRequestSchema = z.object({
  body: z
    .object({
      name: z.string().trim().min(2, 'Name must contain at least 2 characters').max(100).optional(),
      phone: phoneSchema.optional(),
      alternatePhone: phoneSchema.optional().nullable(),
      line1: z
        .string()
        .trim()
        .min(3, 'Address line 1 must contain at least 3 characters')
        .max(200)
        .optional(),
      line2: z.string().trim().max(200).optional().nullable(),
      city: z.string().trim().min(2, 'City must contain at least 2 characters').max(100).optional(),
      state: z
        .string()
        .trim()
        .min(2, 'State must contain at least 2 characters')
        .max(100)
        .optional(),
      pincode: pincodeSchema.optional(),
      country: z.string().trim().max(100).optional(),
      type: addressTypeSchema.optional(),
      isDefault: z.boolean().optional(),
    })
    .strict()
    .refine((data) => Object.keys(data).length > 0, {
      message: 'At least one field must be provided for update',
    }),
  params: z.object({ id: objectIdSchema }).strict(),
  query: emptyObject,
});

export const addressIdParamSchema = z.object({
  body: emptyObject,
  params: z.object({ id: objectIdSchema }).strict(),
  query: emptyObject,
});

export const emptyAddressRequestSchema = z.object({
  body: emptyObject,
  params: emptyObject,
  query: emptyObject,
});
