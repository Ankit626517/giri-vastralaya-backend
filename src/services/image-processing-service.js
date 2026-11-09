import { randomUUID } from 'node:crypto';
import sharp from 'sharp';

const uuidv4 = randomUUID;

import ProcessedImage from '../models/processed-image-model.js';
import { deleteObject, getPublicUrl, uploadObject } from './s3-service.js';
import { AppError } from '../utils/app-error.js';
import logger from '../utils/logger.js';

export const MAX_CONCURRENT_PROCESSING = 2;
export const SHARP_INPUT_PIXEL_LIMIT = 25000000; // 25 million pixels

let activeProcessingCount = 0;

export const getActiveProcessingCount = () => activeProcessingCount;
export const resetActiveProcessingCount = () => {
  activeProcessingCount = 0;
};
export const acquireProcessingSlot = () => {
  if (activeProcessingCount >= MAX_CONCURRENT_PROCESSING) {
    return false;
  }
  activeProcessingCount += 1;
  return true;
};
export const releaseProcessingSlot = () => {
  activeProcessingCount = Math.max(0, activeProcessingCount - 1);
};

export const UPLOAD_PROFILES = Object.freeze({
  product: {
    minWidth: 600,
    minHeight: 1,
    maxWidth: 5000,
    maxHeight: 5000,
    checkAspectRatio: true,
    variants: [
      { name: 'thumb', width: 320, fit: 'inside', withoutEnlargement: true, quality: 80 },
      { name: 'medium', width: 640, fit: 'inside', withoutEnlargement: true, quality: 80 },
      { name: 'large', width: 1280, fit: 'inside', withoutEnlargement: true, quality: 85 },
    ],
    generateKeys: (id) => ({
      thumb: `products/prod-img-${id}-thumb.webp`,
      medium: `products/prod-img-${id}-medium.webp`,
      large: `products/prod-img-${id}-large.webp`,
    }),
    primaryVariant: 'large',
    recordDimensions: true,
  },
  category: {
    minWidth: 300,
    minHeight: 300,
    maxWidth: 3000,
    maxHeight: 3000,
    checkAspectRatio: false,
    variants: [
      { name: 'thumb', width: 240, height: 240, fit: 'cover', quality: 80 },
      { name: 'medium', width: 480, height: 480, fit: 'cover', quality: 85 },
    ],
    generateKeys: (id) => ({
      thumb: `categories/cat-img-${id}-thumb.webp`,
      medium: `categories/cat-img-${id}-medium.webp`,
    }),
    primaryVariant: 'medium',
    recordDimensions: true,
  },
  avatar: {
    minWidth: 128,
    minHeight: 128,
    maxWidth: 2000,
    maxHeight: 2000,
    checkAspectRatio: false,
    variants: [{ name: 'avatar', width: 256, height: 256, fit: 'cover', quality: 85 }],
    generateKeys: (id, userId) => ({
      avatar: `avatars/${userId}/${id}.webp`,
    }),
    primaryVariant: 'avatar',
    recordDimensions: false,
  },
});

export const processDirectImageUpload = async ({
  buffer,
  profileName,
  userId = null,
  skipConcurrencyGate = false,
  customId = null,
}) => {
  const profile = UPLOAD_PROFILES[profileName];
  if (!profile) {
    throw new AppError(`Unknown upload profile: ${profileName}`, 500, 'INVALID_PROFILE');
  }

  // 1. Strict concurrency gate (unless already acquired by upstream upload middleware)
  if (!skipConcurrencyGate) {
    const acquired = acquireProcessingSlot();
    if (!acquired) {
      const err = new AppError(
        'Server is busy processing images. Please try again shortly.',
        429,
        'PROCESSING_CONCURRENCY_LIMIT',
      );
      err.retryAfter = 2;
      throw err;
    }
  }

  try {
    // 2. Fast explicit rejection of GIF, TIFF, AVIF, HEIC, and SVG
    const isGif =
      buffer.length >= 6 &&
      (buffer.toString('ascii', 0, 6) === 'GIF87a' || buffer.toString('ascii', 0, 6) === 'GIF89a');
    const isTiff =
      buffer.length >= 4 &&
      ((buffer[0] === 0x49 && buffer[1] === 0x49 && buffer[2] === 0x2a && buffer[3] === 0x00) ||
        (buffer[0] === 0x4d && buffer[1] === 0x4d && buffer[2] === 0x00 && buffer[3] === 0x2a));
    const isAvifOrHeic =
      buffer.length >= 12 &&
      buffer.toString('ascii', 4, 8) === 'ftyp' &&
      ['avif', 'mif1', 'msf1', 'heic', 'heix', 'hevc'].includes(
        buffer.toString('ascii', 8, 12).toLowerCase(),
      );
    const isSvg = buffer.subarray(0, 100).toString('utf8').toLowerCase().includes('<svg');

    if (isGif || isTiff || isAvifOrHeic || isSvg) {
      throw new AppError(
        'Unsupported image format. Only JPG, PNG, and WebP are allowed.',
        400,
        'UNSUPPORTED_IMAGE_FORMAT',
      );
    }

    // Validate image structure and format via Sharp
    let metadata;
    try {
      const probe = sharp(buffer, {
        pages: 1,
        page: 0,
        limitInputPixels: SHARP_INPUT_PIXEL_LIMIT,
      });
      metadata = await probe.metadata();
    } catch {
      throw new AppError(
        'Uploaded file is corrupted or not a valid image',
        400,
        'INVALID_IMAGE_CONTENT',
      );
    }

    // 3. Explicit allowed format whitelist: JPEG, PNG, WebP
    // Explicitly rejects any other formats
    const allowedFormats = ['jpeg', 'png', 'webp'];
    if (!metadata?.format || !allowedFormats.includes(metadata.format)) {
      throw new AppError(
        `Unsupported image format (${metadata?.format || 'unknown'}). Only JPG, PNG, and WebP are allowed.`,
        400,
        'UNSUPPORTED_IMAGE_FORMAT',
      );
    }

    // 4. Dimension bounds validation
    if (
      (metadata.width && metadata.width > profile.maxWidth) ||
      (metadata.height && metadata.height > profile.maxHeight)
    ) {
      throw new AppError(
        `Image dimensions exceed maximum allowed size of ${profile.maxWidth}x${profile.maxHeight} pixels`,
        400,
        'IMAGE_DIMENSIONS_EXCEEDED',
      );
    }

    if (
      (metadata.width && metadata.width < profile.minWidth) ||
      (metadata.height && metadata.height < profile.minHeight)
    ) {
      throw new AppError(
        `Image is too small. Minimum required dimensions for ${profileName} are ${profile.minWidth}x${profile.minHeight} pixels`,
        400,
        'IMAGE_TOO_SMALL',
      );
    }

    // 5. Aspect ratio check
    let warning = null;
    if (profile.checkAspectRatio && metadata.width && metadata.height) {
      const ratio = metadata.width / metadata.height;
      if (ratio < 0.65 || ratio > 0.85) {
        warning = `Image aspect ratio (${metadata.width}x${metadata.height}, ~${ratio.toFixed(2)}) is far from the recommended 3:4 portrait ratio (0.75). It may be cropped or padded in product cards.`;
      }
    }

    // 6. Generate server-controlled UUID keys (never trust client filename)
    const imageId = customId || uuidv4();
    const keyMap = profile.generateKeys(imageId, userId);

    // 7. Process variants in parallel with auto-orient and EXIF stripping
    const variantEntries = await Promise.all(
      profile.variants.map(async (v) => {
        let pipeline = sharp(buffer, {
          pages: 1,
          page: 0,
          limitInputPixels: SHARP_INPUT_PIXEL_LIMIT,
        }).rotate(); // auto-orient by EXIF orientation; Sharp strips all EXIF/metadata by default unless withMetadata() is called

        if (v.fit === 'cover') {
          pipeline = pipeline.resize(v.width, v.height, {
            fit: 'cover',
            position: 'centre',
          });
        } else {
          pipeline = pipeline.resize(v.width, null, {
            fit: v.fit || 'inside',
            withoutEnlargement: v.withoutEnlargement !== false,
          });
        }

        pipeline = pipeline.webp({
          quality: v.quality || 80,
          effort: 4,
        });

        const { data: outputBuffer, info } = await pipeline.toBuffer({ resolveWithObject: true });

        return {
          name: v.name,
          key: keyMap[v.name],
          buffer: outputBuffer,
          width: info.width,
          height: info.height,
          sizeBytes: outputBuffer.length,
        };
      }),
    );

    // 8. Upload variants to S3 with partial-failure rollback
    const writtenKeys = [];
    try {
      for (const entry of variantEntries) {
        await uploadObject({
          key: entry.key,
          body: entry.buffer,
          contentType: 'image/webp',
          isPrivate: false,
        });
        writtenKeys.push(entry.key);
      }
    } catch (uploadError) {
      logger.error({
        code: 'S3_UPLOAD_FAILED',
        message: `Failed uploading variants to S3: ${uploadError.message}`,
      });
      await Promise.all(
        writtenKeys.map((k) => deleteObject({ key: k, isPrivate: false }).catch(() => {})),
      );
      throw uploadError;
    }

    const primaryEntry =
      variantEntries.find((e) => e.name === profile.primaryVariant) || variantEntries[0];

    // 9. Record in ProcessedImage collection if required (source of truth)
    if (profile.recordDimensions) {
      try {
        await ProcessedImage.findOneAndUpdate(
          { key: primaryEntry.key },
          {
            key: primaryEntry.key,
            baseKey:
              profileName === 'product'
                ? `products/prod-img-${imageId}`
                : profileName === 'category'
                  ? `categories/cat-img-${imageId}`
                  : null,
            profile: profileName,
            uploadedBy: userId || null,
            variants: keyMap,
            width: primaryEntry.width,
            height: primaryEntry.height,
            format: 'webp',
            isAttached: profileName === 'avatar',
            attachedTo:
              profileName === 'avatar' && userId ? [{ entityType: 'user', entityId: userId }] : [],
            attachedAt: profileName === 'avatar' ? new Date() : null,
          },
          { upsert: true, returnDocument: 'after', setDefaultsOnInsert: true },
        );
      } catch (dbError) {
        logger.error({
          code: 'PROCESSED_IMAGE_PERSIST_FAILED',
          message: `Failed to record processed image in database: ${dbError.message}`,
        });
        // Rollback uploaded S3 variants on database failure
        await Promise.all(
          writtenKeys.map((k) => deleteObject({ key: k, isPrivate: false }).catch(() => {})),
        );
        throw new AppError(
          'Failed to record processed image in database',
          500,
          'PROCESSED_IMAGE_PERSIST_FAILED',
        );
      }
    }

    // 10. Generate preview URLs
    const previewUrls = {};
    for (const entry of variantEntries) {
      previewUrls[entry.name] = await getPublicUrl(entry.key);
    }

    return {
      primaryKey: primaryEntry.key,
      baseKey:
        profileName === 'product'
          ? `products/prod-img-${imageId}`
          : profileName === 'category'
            ? `categories/cat-img-${imageId}`
            : undefined,
      keys: keyMap,
      previewUrls,
      dimensions: {
        width: primaryEntry.width,
        height: primaryEntry.height,
      },
      warning,
    };
  } finally {
    if (!skipConcurrencyGate) {
      releaseProcessingSlot();
    }
  }
};

export const attachProcessedImages = async ({ keys = [], entityType, entityId }) => {
  if (!Array.isArray(keys) || keys.length === 0) return;
  await ProcessedImage.updateMany(
    { key: { $in: keys } },
    {
      $set: { isAttached: true, attachedAt: new Date() },
      $addToSet: {
        attachedTo: { entityType, entityId },
      },
    },
  );
};

export const detachProcessedImages = async ({ keys = [], entityType, entityId }) => {
  if (!Array.isArray(keys) || keys.length === 0) return;
  await ProcessedImage.updateMany(
    { key: { $in: keys } },
    {
      $pull: {
        attachedTo: { entityType, entityId },
      },
    },
  );
  await ProcessedImage.updateMany(
    { key: { $in: keys }, attachedTo: { $size: 0 } },
    {
      $set: { isAttached: false, attachedAt: null },
    },
  );
};

export default {
  processDirectImageUpload,
  UPLOAD_PROFILES,
  MAX_CONCURRENT_PROCESSING,
  SHARP_INPUT_PIXEL_LIMIT,
  getActiveProcessingCount,
  resetActiveProcessingCount,
  acquireProcessingSlot,
  releaseProcessingSlot,
  attachProcessedImages,
  detachProcessedImages,
};
