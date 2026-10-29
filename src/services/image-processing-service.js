import sharp from 'sharp';

import {
  deleteObject,
  getObjectBuffer,
  headObject,
  MAX_UPLOAD_FILE_SIZE_BYTES,
  putObject,
} from './s3-service.js';
import { AppError } from '../utils/app-error.js';
import logger from '../utils/logger.js';
import ProcessedImage from '../models/processed-image-model.js';
import { STAGING_PRODUCT_IMAGE_REGEX } from '../utils/product-image-helper.js';

export const MAX_CONCURRENT_PROCESSING = 2;
export const SHARP_INPUT_PIXEL_LIMIT = 25000000; // 25 million pixels
export const MIN_IMAGE_WIDTH = 600;
export const MAX_IMAGE_DIMENSION = 5000;

let activeProcessingCount = 0;

export const getActiveProcessingCount = () => activeProcessingCount;
export const resetActiveProcessingCount = () => {
  activeProcessingCount = 0;
};

export const processStagedProductImage = async ({ stagingKey, adminId }) => {
  // 1. Enforce strict concurrency limit (at most 2 images processed simultaneously)
  if (activeProcessingCount >= MAX_CONCURRENT_PROCESSING) {
    throw new AppError(
      'Server is busy processing images. Please try again shortly.',
      429,
      'PROCESSING_CONCURRENCY_LIMIT',
    );
  }

  activeProcessingCount += 1;

  try {
    // 2. Validate staging key format and ensure it belongs to the current admin
    const keyMatch = stagingKey.match(STAGING_PRODUCT_IMAGE_REGEX);

    if (!keyMatch || keyMatch[1] !== adminId) {
      throw new AppError(
        'Invalid staging key or permission denied',
        400,
        'INVALID_STAGING_KEY',
      );
    }

    const imageId = keyMatch[2]; // Deterministic UUID from staged file

    // 3. Head check on staged object before downloading
    let headData;
    try {
      headData = await headObject({ key: stagingKey, isPrivate: false });
    } catch (error) {
      if (
        error.name === 'NotFound' ||
        error.$metadata?.httpStatusCode === 404
      ) {
        throw new AppError(
          'Staged image not found or has already been processed',
          404,
          'STAGED_IMAGE_NOT_FOUND',
        );
      }
      throw error;
    }

    const contentLength = headData.ContentLength ?? 0;
    if (contentLength > MAX_UPLOAD_FILE_SIZE_BYTES) {
      // Over 5 MB: do not download, delete it, return 400
      await deleteObject({ key: stagingKey, isPrivate: false }).catch(() => {});
      throw new AppError(
        'Staged image exceeds maximum allowed size of 5 MB',
        400,
        'FILE_TOO_LARGE',
      );
    }

    // 4. Download staged image buffer into memory
    const rawBuffer = await getObjectBuffer({ key: stagingKey, isPrivate: false });

    // 5. Inspect image content using sharp with 25M pixel limit
    let metadata;
    try {
      const probe = sharp(rawBuffer, { limitInputPixels: SHARP_INPUT_PIXEL_LIMIT });
      metadata = await probe.metadata();
    } catch {
      await deleteObject({ key: stagingKey, isPrivate: false }).catch(() => {});
      throw new AppError(
        'Uploaded file is corrupted or not a valid image',
        400,
        'INVALID_IMAGE_CONTENT',
      );
    }

    // Verify format by content
    const allowedFormats = ['jpeg', 'png', 'webp'];
    if (!metadata?.format || !allowedFormats.includes(metadata.format)) {
      await deleteObject({ key: stagingKey, isPrivate: false }).catch(() => {});
      throw new AppError(
        `Unsupported image format (${metadata?.format || 'unknown'}). Only JPG, PNG, and WebP are allowed.`,
        400,
        'INVALID_IMAGE_CONTENT',
      );
    }

    // Verify maximum dimensions
    if (
      (metadata.width && metadata.width > MAX_IMAGE_DIMENSION) ||
      (metadata.height && metadata.height > MAX_IMAGE_DIMENSION)
    ) {
      await deleteObject({ key: stagingKey, isPrivate: false }).catch(() => {});
      throw new AppError(
        `Image dimensions exceed maximum allowed size of ${MAX_IMAGE_DIMENSION}x${MAX_IMAGE_DIMENSION} pixels`,
        400,
        'IMAGE_DIMENSIONS_EXCEEDED',
      );
    }

    // Reject images narrower than 600px
    if (!metadata.width || metadata.width < MIN_IMAGE_WIDTH) {
      await deleteObject({ key: stagingKey, isPrivate: false }).catch(() => {});
      throw new AppError(
        `Image width (${metadata.width || 0}px) is too small; minimum required width is ${MIN_IMAGE_WIDTH}px`,
        400,
        'IMAGE_TOO_SMALL',
      );
    }

    // Aspect ratio check (ideal portrait is 3:4 = 0.75)
    let warning = null;
    const aspectRatio = metadata.width / metadata.height;
    if (aspectRatio < 0.65 || aspectRatio > 0.85) {
      warning = `Image aspect ratio (${aspectRatio.toFixed(2)}) deviates significantly from standard 3:4 portrait ratio (recommended ~0.75)`;
    }

    // 6. Generate 3 variants in WebP (thumb 320, medium 640, large 1280) with 25M pixel limit
    // .rotate() auto-orients based on EXIF and strips EXIF tags during WebP export
    const [thumbBuffer, mediumBuffer, largeBuffer] = await Promise.all([
      sharp(rawBuffer, { limitInputPixels: SHARP_INPUT_PIXEL_LIMIT })
        .rotate()
        .resize({ width: 320, fit: 'inside', withoutEnlargement: true })
        .webp({ quality: 80 })
        .toBuffer(),
      sharp(rawBuffer, { limitInputPixels: SHARP_INPUT_PIXEL_LIMIT })
        .rotate()
        .resize({ width: 640, fit: 'inside', withoutEnlargement: true })
        .webp({ quality: 80 })
        .toBuffer(),
      sharp(rawBuffer, { limitInputPixels: SHARP_INPUT_PIXEL_LIMIT })
        .rotate()
        .resize({ width: 1280, fit: 'inside', withoutEnlargement: true })
        .webp({ quality: 85 })
        .toBuffer(),
    ]);

    const largeMetadata = await sharp(largeBuffer, {
      limitInputPixels: SHARP_INPUT_PIXEL_LIMIT,
    }).metadata();

    const thumbKey = `products/prod-img-${imageId}-thumb.webp`;
    const mediumKey = `products/prod-img-${imageId}-medium.webp`;
    const largeKey = `products/prod-img-${imageId}-large.webp`;

    // 7. Upload all 3 variants with partial-failure cleanup
    const writtenKeys = [];
    try {
      await putObject({
        key: thumbKey,
        body: thumbBuffer,
        contentType: 'image/webp',
        isPrivate: false,
      });
      writtenKeys.push(thumbKey);

      await putObject({
        key: mediumKey,
        body: mediumBuffer,
        contentType: 'image/webp',
        isPrivate: false,
      });
      writtenKeys.push(mediumKey);

      await putObject({
        key: largeKey,
        body: largeBuffer,
        contentType: 'image/webp',
        isPrivate: false,
      });
      writtenKeys.push(largeKey);
    } catch (uploadError) {
      // If anything fails midway, delete any variants already written and keep the staged file
      logger.error({
        code: 'PRODUCT_IMAGE_VARIANT_UPLOAD_FAILED',
        message: `Failed to upload product image variants: ${uploadError.message}`,
      });
      await Promise.all(
        writtenKeys.map((key) => deleteObject({ key, isPrivate: false }).catch(() => {})),
      );
      throw uploadError;
    }

    // 8. Record processed image dimensions server-side for product detail / sitemaps
    const finalWidth = largeMetadata.width ?? metadata.width;
    const finalHeight = largeMetadata.height ?? metadata.height;

    try {
      await ProcessedImage.findOneAndUpdate(
        { key: largeKey },
        {
          key: largeKey,
          width: finalWidth,
          height: finalHeight,
          format: 'webp',
        },
        { upsert: true, returnDocument: 'after', setDefaultsOnInsert: true },
      );
    } catch (dbError) {
      logger.warn({
        code: 'PROCESSED_IMAGE_PERSIST_FAILED',
        message: `Failed to record processed image dimensions in DB: ${dbError.message}`,
      });
    }

    // 9. Delete staged original ONLY after all 3 variants uploaded successfully
    try {
      await deleteObject({ key: stagingKey, isPrivate: false });
    } catch (cleanupError) {
      logger.warn({
        code: 'STAGED_IMAGE_CLEANUP_FAILED',
        message: `Failed to delete staged image ${stagingKey}: ${cleanupError.message}`,
      });
    }

    return {
      baseKey: `products/prod-img-${imageId}`,
      keys: {
        thumb: thumbKey,
        medium: mediumKey,
        large: largeKey,
      },
      dimensions: {
        width: largeMetadata.width ?? metadata.width,
        height: largeMetadata.height ?? metadata.height,
      },
      warning,
    };
  } finally {
    activeProcessingCount -= 1;
  }
};

export default {
  processStagedProductImage,
  MAX_CONCURRENT_PROCESSING,
  SHARP_INPUT_PIXEL_LIMIT,
};
