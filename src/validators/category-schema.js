import { z } from 'zod';

const emptyObject = z.object({}).strict();
const mongoIdRegex = /^[0-9a-fA-F]{24}$/;

const categoryImageKeySchema = z
  .string()
  .trim()
  .min(1)
  .max(500)
  .refine((val) => !val.includes('..') && !val.includes('\\'), {
    message: 'imageKey must not contain path traversal (..) or backslashes',
  })
  .refine(
    (val) => /^categories\/[a-zA-Z0-9_\-\/]+\.(jpg|jpeg|png|webp)$/i.test(val),
    {
      message:
        'imageKey must start with categories/ and have a valid image extension (.jpg, .jpeg, .png, .webp)',
    },
  )
  .nullable()
  .optional();

const parentIdSchema = z
  .string()
  .trim()
  .refine((val) => val === '' || mongoIdRegex.test(val), {
    message: 'Parent must be a valid 24-character hex ID or null',
  })
  .transform((val) => (val === '' ? null : val))
  .nullable()
  .optional();

export const createCategoryRequestSchema = z.object({
  body: z
    .object({
      name: z.string().trim().min(1, 'Category name is required').max(100),
      parent: parentIdSchema,
      imageKey: categoryImageKeySchema,
      isActive: z.boolean().optional(),
      sortOrder: z.number().int().min(0).optional(),
    })
    .strict(),
  params: emptyObject,
  query: emptyObject,
});

export const updateCategoryRequestSchema = z.object({
  body: z
    .object({
      name: z.string().trim().min(1).max(100).optional(),
      parent: parentIdSchema,
      imageKey: categoryImageKeySchema,
      isActive: z.boolean().optional(),
      sortOrder: z.number().int().min(0).optional(),
    })
    .strict()
    .refine((data) => Object.keys(data).length > 0, {
      message: 'At least one field must be provided for update',
    }),
  params: z
    .object({
      id: z.string().regex(mongoIdRegex, 'Invalid category ID format'),
    })
    .strict(),
  query: emptyObject,
});

export const toggleActiveCategoryRequestSchema = z.object({
  body: z
    .object({
      isActive: z.boolean({ required_error: 'isActive is required' }),
    })
    .strict(),
  params: z
    .object({
      id: z.string().regex(mongoIdRegex, 'Invalid category ID format'),
    })
    .strict(),
  query: emptyObject,
});

export const categoryIdParamSchema = z.object({
  body: emptyObject,
  params: z
    .object({
      id: z.string().regex(mongoIdRegex, 'Invalid category ID format'),
    })
    .strict(),
  query: emptyObject,
});

export const categorySlugParamSchema = z.object({
  body: emptyObject,
  params: z
    .object({
      slug: z.string().trim().min(1).max(80),
    })
    .strict(),
  query: emptyObject,
});

export const listCategoriesQuerySchema = z.object({
  body: emptyObject,
  params: emptyObject,
  query: z
    .object({
      includeInactive: z
        .enum(['true', 'false'])
        .optional()
        .transform((val) => val === 'true'),
    })
    .strict(),
});

export const getCategoryTreeRequestSchema = z.object({
  body: emptyObject,
  params: emptyObject,
  query: emptyObject,
});

