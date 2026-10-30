import ProcessedImage from '../models/processed-image-model.js';
import Product from '../models/product-model.js';
import { deleteObject } from './s3-service.js';
import { detachProcessedImages } from './image-processing-service.js';
import { AppError } from '../utils/app-error.js';
import logger from '../utils/logger.js';
import { deriveProductImageVariants } from '../utils/product-image-helper.js';

export const resolveProductImageDetails = async (imageKeys = [], _clientImageDetails = []) => {
  if (!Array.isArray(imageKeys) || imageKeys.length === 0) {
    return [];
  }

  // 1. Fetch server-recorded processed image dimensions
  const serverRecords = await ProcessedImage.find({
    key: { $in: imageKeys },
  }).lean();

  if (serverRecords.length !== imageKeys.length) {
    const foundKeys = new Set(serverRecords.map((r) => r.key));
    const missing = imageKeys.filter((k) => !foundKeys.has(k));
    throw new AppError(
      `One or more image keys were not found in processed images: ${missing.join(', ')}`,
      400,
      'IMAGE_NOT_FOUND',
    );
  }

  // 2. Profile check: product image keys must have profile === 'product'
  const invalidProfile = serverRecords.find((r) => r.profile && r.profile !== 'product');
  if (invalidProfile) {
    throw new AppError(
      `Image key '${invalidProfile.key}' belongs to the '${invalidProfile.profile}' profile, not 'product'`,
      400,
      'INVALID_IMAGE_PROFILE',
    );
  }

  const recordMap = new Map();
  for (const record of serverRecords) {
    recordMap.set(record.key, {
      key: record.key,
      width: record.width,
      height: record.height,
    });
  }

  return imageKeys.map((key) => recordMap.get(key));
};

export const cleanRemovedProductImages = async ({ productId, currentImageKeys, newImageKeys }) => {
  if (!currentImageKeys || !Array.isArray(currentImageKeys)) return;
  const removedKeys = currentImageKeys.filter((k) => !newImageKeys.includes(k));

  if (removedKeys.length > 0) {
    await detachProcessedImages({
      keys: removedKeys,
      entityType: 'product',
      entityId: productId,
    }).catch(() => {});
  }

  for (const removedKey of removedKeys) {
    try {
      const isReferencedByOther = await Product.exists({
        _id: { $ne: productId },
        imageKeys: removedKey,
      });

      if (!isReferencedByOther) {
        const variants = deriveProductImageVariants(removedKey);
        await Promise.all([
          deleteObject({ key: variants.thumb, isPrivate: false }).catch(() => {}),
          deleteObject({ key: variants.medium, isPrivate: false }).catch(() => {}),
          deleteObject({ key: variants.large, isPrivate: false }).catch(() => {}),
        ]);
      }
    } catch (cleanupError) {
      logger.error({
        code: 'S3_IMAGE_CLEANUP_FAILED',
        message: `Failed to clean up removed image ${removedKey}: ${cleanupError.message}`,
      });
    }
  }
};

export default {
  resolveProductImageDetails,
  cleanRemovedProductImages,
};
