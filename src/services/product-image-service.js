import ProcessedImage from '../models/processed-image-model.js';
import Product from '../models/product-model.js';
import { deleteObject } from './s3-service.js';
import logger from '../utils/logger.js';
import { deriveProductImageVariants } from '../utils/product-image-helper.js';

export const resolveProductImageDetails = async (imageKeys = [], clientImageDetails = []) => {
  if (!Array.isArray(imageKeys) || imageKeys.length === 0) {
    return [];
  }

  // 1. Fetch server-recorded processed image dimensions
  let serverRecords = [];
  try {
    serverRecords = await ProcessedImage.find({
      key: { $in: imageKeys },
    }).lean();
  } catch (err) {
    logger.warn({
      code: 'PROCESSED_IMAGE_LOOKUP_FAILED',
      message: `Failed to query processed images from DB: ${err.message}`,
    });
  }

  const recordMap = new Map();
  for (const record of serverRecords) {
    recordMap.set(record.key, {
      key: record.key,
      width: record.width,
      height: record.height,
    });
  }

  // 2. Map existing or validated client details
  const clientMap = new Map();
  if (Array.isArray(clientImageDetails)) {
    for (const item of clientImageDetails) {
      if (
        item &&
        typeof item.key === 'string' &&
        imageKeys.includes(item.key) &&
        Number.isInteger(item.width) &&
        item.width > 0 &&
        item.width <= 1280 &&
        Number.isInteger(item.height) &&
        item.height > 0 &&
        item.height <= 5000
      ) {
        clientMap.set(item.key, {
          key: item.key,
          width: item.width,
          height: item.height,
        });
      }
    }
  }

  // 3. For every key in imageKeys, prefer server-side record, then valid client details, else null
  return imageKeys.map((key) => {
    if (recordMap.has(key)) {
      return recordMap.get(key);
    }
    if (clientMap.has(key)) {
      return clientMap.get(key);
    }
    return {
      key,
      width: null,
      height: null,
    };
  });
};

export const cleanRemovedProductImages = async ({
  productId,
  currentImageKeys,
  newImageKeys,
}) => {
  if (!currentImageKeys || !Array.isArray(currentImageKeys)) return;
  const removedKeys = currentImageKeys.filter((k) => !newImageKeys.includes(k));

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
