import { z } from 'zod';

import {
  ALLOWED_PUBLIC_PRODUCT_SORTS,
  PRODUCT_GENDER,
} from '../constants/product-constants.js';

const emptyObject = z.object({}).strict();

export const sanitizeSearchQuery = (q) => {
  if (!q || typeof q !== 'string') return '';
  return q
    .replace(/["\u201C\u201D]/g, ' ') // Neutralize double quotes
    .replace(/(^|\s)-+/g, '$1') // Neutralize leading minus search negation operators
    // eslint-disable-next-line no-control-regex
    .replace(/[\x00-\x1F\x7F]/g, '') // Strip control characters
    .replace(/\s+/g, ' ')
    .trim();
};

export const listPublicProductsQuerySchema = z.object({
  body: emptyObject,
  params: emptyObject,
  query: z
    .object({
      page: z
        .string()
        .optional()
        .transform((val) => (val ? Number.parseInt(val, 10) : 1))
        .refine((val) => !Number.isNaN(val) && val >= 1, {
          message: 'Page must be an integer greater than or equal to 1',
        }),
      limit: z
        .string()
        .optional()
        .transform((val) => (val ? Number.parseInt(val, 10) : 20))
        .refine((val) => !Number.isNaN(val) && val >= 1 && val <= 50, {
          message: 'Limit must be an integer between 1 and 50',
        }),
      sort: z
        .enum(ALLOWED_PUBLIC_PRODUCT_SORTS, {
          errorMap: () => ({
            message: `Sort must be one of: ${ALLOWED_PUBLIC_PRODUCT_SORTS.join(', ')}`,
          }),
        })
        .default('newest'),
      category: z.string().trim().min(1).max(100).optional(),
      size: z
        .union([z.string(), z.array(z.string())])
        .optional()
        .transform((val) => {
          if (!val) return undefined;
          const items = Array.isArray(val) ? val : val.split(',');
          return items
            .map((s) => s.trim().toUpperCase())
            .filter((s) => s.length > 0);
        })
        .refine(
          (items) => !items || items.length <= 10,
          { message: 'At most 10 sizes can be specified per request' }
        )
        .refine(
          (items) => !items || items.every((s) => s.length <= 10),
          { message: 'Each size filter must be at most 10 characters' }
        ),
      color: z
        .union([z.string(), z.array(z.string())])
        .optional()
        .transform((val) => {
          if (!val) return undefined;
          const items = Array.isArray(val) ? val : val.split(',');
          return items.map((c) => c.trim()).filter((c) => c.length > 0);
        })
        .refine(
          (items) => !items || items.length <= 10,
          { message: 'At most 10 colors can be specified per request' }
        )
        .refine(
          (items) => !items || items.every((c) => c.length <= 30),
          { message: 'Each color filter must be at most 30 characters' }
        ),
      minPrice: z
        .string()
        .optional()
        .transform((val) => (val !== undefined ? Number.parseInt(val, 10) : undefined))
        .refine((val) => val === undefined || (!Number.isNaN(val) && val >= 0), {
          message: 'minPrice must be a non-negative integer in paise',
        }),
      maxPrice: z
        .string()
        .optional()
        .transform((val) => (val !== undefined ? Number.parseInt(val, 10) : undefined))
        .refine((val) => val === undefined || (!Number.isNaN(val) && val >= 0), {
          message: 'maxPrice must be a non-negative integer in paise',
        }),
      gender: z
        .enum(PRODUCT_GENDER, {
          errorMap: () => ({
            message: `Gender must be one of: ${PRODUCT_GENDER.join(', ')}`,
          }),
        })
        .optional(),
      minRating: z
        .string()
        .optional()
        .transform((val) => (val !== undefined ? Number.parseFloat(val) : undefined))
        .refine(
          (val) => val === undefined || (!Number.isNaN(val) && val >= 0 && val <= 5),
          {
            message: 'minRating must be a number between 0 and 5',
          },
        ),
      inStock: z
        .enum(['true', 'false'])
        .optional()
        .transform((val) => (val !== undefined ? val === 'true' : undefined)),
      q: z
        .string()
        .trim()
        .optional()
        .transform((val) => (val ? sanitizeSearchQuery(val) : undefined))
        .refine(
          (val) => val === undefined || (val.length >= 2 && val.length <= 80),
          {
            message: 'Search query q must be between 2 and 80 characters after sanitization',
          },
        ),
    })
    .strict()
    .refine(
      (data) => data.page * data.limit <= 10000,
      {
        message: 'Page and limit combination too large (maximum total offset is 10,000)',
        path: ['page'],
      },
    )
    .refine(
      (data) => {
        if (data.minPrice !== undefined && data.maxPrice !== undefined) {
          return data.minPrice <= data.maxPrice;
        }
        return true;
      },
      {
        message: 'minPrice cannot be greater than maxPrice',
        path: ['minPrice'],
      },
    )
    .refine(
      (data) => {
        if (data.sort === 'relevance' && !data.q) {
          return false;
        }
        return true;
      },
      {
        message: "Sort by 'relevance' is only valid when a search query q is provided",
        path: ['sort'],
      },
    ),
});

export const productSlugParamSchema = z.object({
  body: emptyObject,
  params: z
    .object({
      slug: z.string().trim().min(1, 'Slug is required').max(100),
    })
    .strict(),
  query: emptyObject,
});

export const homeDataRequestSchema = z.object({
  body: emptyObject,
  params: emptyObject,
  query: emptyObject,
});

