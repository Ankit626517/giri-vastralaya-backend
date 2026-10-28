import { z } from 'zod';

import { ALLOWED_MIME_TYPES, MAX_UPLOAD_FILE_SIZE_BYTES } from '../services/s3-service.js';

import { STAGING_PRODUCT_IMAGE_REGEX } from '../utils/product-image-helper.js';

const emptyObject = z.object({}).strict();

export const avatarUploadRequestSchema = z.object({
  body: z
    .object({
      fileType: z.enum(ALLOWED_MIME_TYPES, {
        errorMap: () => ({
          message: 'Invalid file type. Allowed types: image/jpeg, image/png, image/webp',
        }),
      }),
      fileSize: z
        .number({ required_error: 'fileSize is required' })
        .int('fileSize must be an integer')
        .positive('fileSize must be greater than 0')
        .max(
          MAX_UPLOAD_FILE_SIZE_BYTES,
          `fileSize cannot exceed ${MAX_UPLOAD_FILE_SIZE_BYTES / (1024 * 1024)} MB`,
        ),
    })
    .strict(),
  params: emptyObject,
  query: emptyObject,
});

export const productImageUploadRequestSchema = z.object({
  body: z
    .object({
      fileType: z.enum(ALLOWED_MIME_TYPES, {
        errorMap: () => ({
          message: 'Invalid file type. Allowed types: image/jpeg, image/png, image/webp',
        }),
      }),
      fileSize: z
        .number({ required_error: 'fileSize is required' })
        .int('fileSize must be an integer')
        .positive('fileSize must be greater than 0')
        .max(
          MAX_UPLOAD_FILE_SIZE_BYTES,
          `fileSize cannot exceed ${MAX_UPLOAD_FILE_SIZE_BYTES / (1024 * 1024)} MB`,
        ),
    })
    .strict(),
  params: emptyObject,
  query: emptyObject,
});

export const processProductImageRequestSchema = z.object({
  body: z
    .object({
      stagingKey: z
        .string()
        .trim()
        .min(1, 'stagingKey is required')
        .max(500)
        .refine((val) => !val.includes('..') && !val.includes('\\'), {
          message: 'stagingKey must not contain path traversal (..) or backslashes',
        })
        .refine(
          (val) => STAGING_PRODUCT_IMAGE_REGEX.test(val),
          {
            message:
              'stagingKey must match products/incoming/<adminId>/<uuid>.(jpg|jpeg|png|webp)',
          },
        ),
    })
    .strict(),
  params: emptyObject,
  query: emptyObject,
});

export default {
  avatarUploadRequestSchema,
  productImageUploadRequestSchema,
  processProductImageRequestSchema,
};
