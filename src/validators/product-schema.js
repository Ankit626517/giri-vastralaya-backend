import { z } from 'zod';

import {
  ALLOWED_GST_PERCENTS,
  COLOR_HEX_REGEX,
  HSN_CODE_REGEX,
  MAX_PRODUCT_DIMENSION_CM,
  MAX_PRODUCT_IMAGES,
  MAX_PRODUCT_WEIGHT_GRAMS,
  PRODUCT_FIT,
  PRODUCT_GENDER,
  SIZE_FORMAT_REGEX,
} from '../constants/product-constants.js';
import { PROCESSED_PRODUCT_IMAGE_REGEX } from '../utils/product-image-helper.js';

const emptyObject = z.object({}).strict();
const mongoIdRegex = /^[0-9a-fA-F]{24}$/;

const productImageKeySchema = z
  .string()
  .trim()
  .min(1)
  .max(500)
  .refine((val) => !val.includes('..') && !val.includes('\\'), {
    message: 'imageKey must not contain path traversal (..) or backslashes',
  })
  .refine((val) => PROCESSED_PRODUCT_IMAGE_REGEX.test(val), {
    message:
      'imageKey must match processed product image format: products/prod-img-<uuid>-large.webp',
  });

const imageDetailItemSchema = z
  .object({
    key: productImageKeySchema,
    width: z
      .number()
      .int('Image width must be an integer')
      .positive('Image width must be positive')
      .max(1280, 'Large image width cannot exceed 1280 pixels')
      .nullable()
      .optional(),
    height: z
      .number()
      .int('Image height must be an integer')
      .positive('Image height must be positive')
      .max(5000, 'Image height cannot exceed 5000 pixels')
      .nullable()
      .optional(),
  })
  .strict();

const sizeSchema = z
  .string()
  .trim()
  .min(1, 'Size is required')
  .max(10, 'Size must not exceed 10 characters')
  .transform((val) => val.toUpperCase())
  .refine((val) => SIZE_FORMAT_REGEX.test(val), {
    message: 'Size must be 1 to 10 characters consisting of letters, numbers, hyphen, or slash',
  });

const colorHexSchema = z
  .string()
  .trim()
  .transform((val) => val.toUpperCase())
  .refine((val) => COLOR_HEX_REGEX.test(val), {
    message: 'colorHex must match #RRGGBB format (e.g. #FFFFFF)',
  })
  .nullable()
  .optional();

const variantPriceOverrideSchema = z
  .object({
    basePrice: z
      .number({ required_error: 'Variant base price is required' })
      .int('Variant base price must be an integer in paise')
      .positive('Variant base price must be greater than zero'),
    discountPrice: z
      .number()
      .int('Variant discount price must be an integer in paise')
      .min(0, 'Variant discount price must be non-negative')
      .nullable()
      .optional(),
  })
  .strict()
  .refine(
    (data) =>
      data.discountPrice === undefined ||
      data.discountPrice === null ||
      data.discountPrice < data.basePrice,
    {
      message: 'Variant discount price must be lower than variant base price',
      path: ['discountPrice'],
    },
  );

const optionalWeightGramsSchema = z
  .number()
  .refine(Number.isSafeInteger, 'weightGrams must be a safe integer in grams')
  .refine(
    (val) => val >= 1 && val <= MAX_PRODUCT_WEIGHT_GRAMS,
    `weightGrams must be between 1 and ${MAX_PRODUCT_WEIGHT_GRAMS} grams`,
  )
  .nullable()
  .optional();

const optionalDimensionCmSchema = z
  .number()
  .refine(Number.isFinite, 'Dimension must be a finite number in centimeters')
  .refine(
    (val) => val > 0 && val <= MAX_PRODUCT_DIMENSION_CM,
    `Dimension must be greater than 0 and at most ${MAX_PRODUCT_DIMENSION_CM} cm`,
  )
  .nullable()
  .optional();

const variantItemSchema = z
  .object({
    color: z.string().trim().min(1, 'Variant color is required').max(50),
    colorHex: colorHexSchema,
    size: sizeSchema,
    sku: z
      .string()
      .trim()
      .min(1, 'Variant SKU is required')
      .max(50)
      .transform((val) => val.toUpperCase()),
    stock: z
      .number({ required_error: 'Variant stock is required' })
      .int('Variant stock must be an integer')
      .min(0, 'Variant stock must be zero or positive'),
    priceOverride: variantPriceOverrideSchema.nullable().optional(),
    weightGrams: optionalWeightGramsSchema,
    lengthCm: optionalDimensionCmSchema,
    widthCm: optionalDimensionCmSchema,
    heightCm: optionalDimensionCmSchema,
  })
  .strict();

const sizeChartItemSchema = z
  .object({
    size: sizeSchema,
    chest: z.number().min(0, 'Chest measurement must be positive or zero'),
    waist: z.number().min(0, 'Waist measurement must be positive or zero'),
    length: z.number().min(0, 'Length measurement must be positive or zero'),
    shoulder: z.number().min(0, 'Shoulder measurement must be positive or zero').optional(),
    hip: z.number().min(0, 'Hip measurement must be positive or zero').optional(),
  })
  .strict();

export const createProductRequestSchema = z.object({
  body: z
    .object({
      title: z.string().trim().min(1, 'Title is required').max(200),
      description: z.string().trim().min(1, 'Description is required').max(5000),
      category: z.string().regex(mongoIdRegex, 'Category must be a valid 24-character hex ID'),
      brand: z.string().trim().max(100).optional(),
      gender: z.enum(PRODUCT_GENDER, {
        errorMap: () => ({
          message: `Gender must be one of: ${PRODUCT_GENDER.join(', ')}`,
        }),
      }),
      fabric: z.string().trim().min(1, 'Fabric is required').max(100),
      fit: z.enum(PRODUCT_FIT, {
        errorMap: () => ({
          message: `Fit must be one of: ${PRODUCT_FIT.join(', ')}`,
        }),
      }),
      tags: z.array(z.string().trim().min(1).max(50)).optional(),
      imageKeys: z
        .array(productImageKeySchema)
        .min(1, 'At least one product image is required')
        .max(MAX_PRODUCT_IMAGES, `A product cannot have more than ${MAX_PRODUCT_IMAGES} images`),
      basePrice: z
        .number({ required_error: 'Base price is required' })
        .int('Base price must be an integer in paise')
        .positive('Base price must be greater than zero'),
      discountPrice: z
        .number()
        .int('Discount price must be an integer in paise')
        .min(0, 'Discount price cannot be negative')
        .nullable()
        .optional(),
      sizeChart: z.array(sizeChartItemSchema).optional(),
      weightGrams: optionalWeightGramsSchema,
      lengthCm: optionalDimensionCmSchema,
      widthCm: optionalDimensionCmSchema,
      heightCm: optionalDimensionCmSchema,
      hsnCode: z
        .string()
        .trim()
        .refine((val) => HSN_CODE_REGEX.test(val), {
          message: 'HSN code must be 4, 6, or 8 digits',
        }),
      gstPercent: z
        .number()
        .refine((val) => ALLOWED_GST_PERCENTS.includes(val), {
          message: `GST percent must be one of: ${ALLOWED_GST_PERCENTS.join(', ')}`,
        })
        .nullable()
        .optional(),
      variants: z
        .array(variantItemSchema)
        .min(1, 'At least one product variant is required')
        .refine(
          (variants) => {
            const skus = variants.map((v) => v.sku);
            return new Set(skus).size === skus.length;
          },
          {
            message: 'All variant SKUs in a product must be unique',
          },
        ),
      imageDetails: z.array(imageDetailItemSchema).optional(),
      isFeatured: z.boolean().optional(),
      featuredRank: z.number().int().min(0).optional(),
      isActive: z.boolean().optional(),
    })
    .strict()
    .refine(
      (data) =>
        data.discountPrice === undefined ||
        data.discountPrice === null ||
        data.discountPrice < data.basePrice,
      {
        message: 'Discount price must be lower than base price',
        path: ['discountPrice'],
      },
    )
    .refine(
      (data) => {
        if (!data.imageDetails || data.imageDetails.length === 0) return true;
        const keysSet = new Set(data.imageKeys);
        return data.imageDetails.every((d) => keysSet.has(d.key));
      },
      {
        message: 'Every image in imageDetails must exist in imageKeys',
        path: ['imageDetails'],
      },
    ),
  params: emptyObject,
  query: emptyObject,
});

export const productIdParamSchema = z.object({
  body: emptyObject,
  params: z
    .object({
      id: z.string().regex(mongoIdRegex, 'Invalid product ID format'),
    })
    .strict(),
  query: emptyObject,
});

export const listProductsAdminQuerySchema = z.object({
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
        .refine((val) => !Number.isNaN(val) && val >= 1 && val <= 100, {
          message: 'Limit must be an integer between 1 and 100',
        }),
      isActive: z
        .enum(['true', 'false'])
        .optional()
        .transform((val) => (val !== undefined ? val === 'true' : undefined)),
      category: z.string().regex(mongoIdRegex, 'Invalid category ID').optional(),
    })
    .strict(),
});

const updateVariantItemSchema = z
  .object({
    _id: z.string().regex(mongoIdRegex, 'Invalid variant ID format').optional(),
    color: z.string().trim().min(1, 'Variant color is required').max(50),
    colorHex: colorHexSchema,
    size: sizeSchema,
    sku: z
      .string()
      .trim()
      .min(1, 'Variant SKU is required')
      .max(50)
      .transform((val) => val.toUpperCase()),
    stock: z
      .number()
      .int('Variant stock must be an integer')
      .min(0, 'Variant stock must be zero or positive')
      .optional(),
    priceOverride: variantPriceOverrideSchema.nullable().optional(),
    weightGrams: optionalWeightGramsSchema,
    lengthCm: optionalDimensionCmSchema,
    widthCm: optionalDimensionCmSchema,
    heightCm: optionalDimensionCmSchema,
  })
  .strict();

export const updateProductRequestSchema = z.object({
  body: z
    .object({
      version: z
        .number({ required_error: 'version is required' })
        .int('Version must be an integer')
        .min(0, 'Version cannot be negative'),
      regenerateSlug: z.boolean().optional(),
      title: z.string().trim().min(1, 'Title cannot be empty').max(200).optional(),
      description: z.string().trim().min(1, 'Description cannot be empty').max(5000).optional(),
      category: z.string().regex(mongoIdRegex, 'Invalid category ID format').optional(),
      brand: z.string().trim().max(100).optional(),
      gender: z
        .enum(PRODUCT_GENDER, {
          errorMap: () => ({
            message: `Gender must be one of: ${PRODUCT_GENDER.join(', ')}`,
          }),
        })
        .optional(),
      fabric: z.string().trim().min(1, 'Fabric cannot be empty').max(100).optional(),
      fit: z
        .enum(PRODUCT_FIT, {
          errorMap: () => ({
            message: `Fit must be one of: ${PRODUCT_FIT.join(', ')}`,
          }),
        })
        .optional(),
      tags: z.array(z.string().trim().min(1).max(50)).optional(),
      imageKeys: z
        .array(productImageKeySchema)
        .min(1, 'At least one product image is required if updating imageKeys')
        .max(MAX_PRODUCT_IMAGES, `A product cannot have more than ${MAX_PRODUCT_IMAGES} images`)
        .optional(),
      basePrice: z
        .number()
        .int('Base price must be an integer in paise')
        .positive('Base price must be greater than zero')
        .optional(),
      discountPrice: z
        .number()
        .int('Discount price must be an integer in paise')
        .min(0, 'Discount price cannot be negative')
        .nullable()
        .optional(),
      sizeChart: z.array(sizeChartItemSchema).optional(),
      weightGrams: optionalWeightGramsSchema,
      lengthCm: optionalDimensionCmSchema,
      widthCm: optionalDimensionCmSchema,
      heightCm: optionalDimensionCmSchema,
      hsnCode: z
        .string()
        .trim()
        .refine((val) => HSN_CODE_REGEX.test(val), {
          message: 'HSN code must be 4, 6, or 8 digits',
        })
        .optional(),
      gstPercent: z
        .number()
        .refine((val) => ALLOWED_GST_PERCENTS.includes(val), {
          message: `GST percent must be one of: ${ALLOWED_GST_PERCENTS.join(', ')}`,
        })
        .nullable()
        .optional(),
      variants: z
        .array(updateVariantItemSchema)
        .min(1, 'At least one product variant is required if updating variants')
        .refine(
          (variants) => {
            const skus = variants.map((v) => v.sku);
            return new Set(skus).size === skus.length;
          },
          {
            message: 'All variant SKUs in a product must be unique',
          },
        )
        .optional(),
      imageDetails: z.array(imageDetailItemSchema).optional(),
      isFeatured: z.boolean().optional(),
      featuredRank: z.number().int().min(0).optional(),
      isActive: z.boolean().optional(),
    })
    .strict()
    .refine(
      (data) => {
        if (
          data.discountPrice !== undefined &&
          data.discountPrice !== null &&
          data.basePrice !== undefined
        ) {
          return data.discountPrice < data.basePrice;
        }
        return true;
      },
      {
        message: 'Discount price must be lower than base price',
        path: ['discountPrice'],
      },
    )
    .refine(
      (data) => {
        const bodyKeys = Object.keys(data).filter((k) => k !== 'version');
        return bodyKeys.length > 0;
      },
      {
        message: 'At least one field other than version must be provided for update',
      },
    )
    .refine(
      (data) => {
        if (!data.imageDetails || data.imageDetails.length === 0 || !data.imageKeys) return true;
        const keysSet = new Set(data.imageKeys);
        return data.imageDetails.every((d) => keysSet.has(d.key));
      },
      {
        message: 'Every image in imageDetails must exist in imageKeys',
        path: ['imageDetails'],
      },
    ),
  params: z
    .object({
      id: z.string().regex(mongoIdRegex, 'Invalid product ID format'),
    })
    .strict(),
  query: emptyObject,
});

export const toggleProductActiveRequestSchema = z.object({
  body: z
    .object({
      isActive: z.boolean().optional(),
    })
    .strict(),
  params: z
    .object({
      id: z.string().regex(mongoIdRegex, 'Invalid product ID format'),
    })
    .strict(),
  query: emptyObject,
});

export const updateVariantStockRequestSchema = z.object({
  body: z
    .object({
      stock: z
        .number()
        .int('Stock must be an integer')
        .min(0, 'Stock cannot be negative')
        .optional(),
      adjustment: z.number().int('Adjustment must be an integer').optional(),
      reason: z
        .string({ required_error: 'Reason is required' })
        .trim()
        .min(1, 'Reason cannot be empty')
        .max(200, 'Reason must not exceed 200 characters'),
    })
    .strict()
    .refine(
      (data) =>
        (data.stock !== undefined && data.adjustment === undefined) ||
        (data.stock === undefined && data.adjustment !== undefined),
      {
        message: 'Must provide either stock (absolute) or adjustment (delta), not both',
      },
    ),
  params: z
    .object({
      id: z.string().regex(mongoIdRegex, 'Invalid product ID format'),
      variantId: z.string().regex(mongoIdRegex, 'Invalid variant ID format'),
    })
    .strict(),
  query: emptyObject,
});
