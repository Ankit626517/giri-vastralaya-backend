import { AppError } from './app-error.js';

export const PROCESSED_PRODUCT_IMAGE_REGEX =
  /^products\/prod-img-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}-large\.webp$/i;

export const STAGING_PRODUCT_IMAGE_REGEX =
  /^products\/incoming\/([0-9a-fA-F]{24})\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\.(jpg|jpeg|png|webp)$/i;

export const deriveProductImageVariants = (largeKey) => {
  if (!largeKey || typeof largeKey !== 'string') {
    throw new AppError(
      'Product image key is required and must be a string',
      400,
      'INVALID_IMAGE_KEY_FORMAT',
    );
  }

  const trimmedKey = largeKey.trim();

  if (!PROCESSED_PRODUCT_IMAGE_REGEX.test(trimmedKey)) {
    throw new AppError(
      'Invalid product image key format; must match products/prod-img-<uuid>-large.webp',
      400,
      'INVALID_IMAGE_KEY_FORMAT',
    );
  }

  const thumbKey = trimmedKey.replace(/-large\.webp$/i, '-thumb.webp');
  const mediumKey = trimmedKey.replace(/-large\.webp$/i, '-medium.webp');

  return {
    thumb: thumbKey,
    medium: mediumKey,
    large: trimmedKey,
  };
};

export default {
  PROCESSED_PRODUCT_IMAGE_REGEX,
  STAGING_PRODUCT_IMAGE_REGEX,
  deriveProductImageVariants,
};
