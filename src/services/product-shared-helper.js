import Product from '../models/product-model.js';
import {
  PRODUCT_LOW_STOCK_THRESHOLD,
  PRODUCT_NEW_THRESHOLD_DAYS,
} from '../constants/product-constants.js';
import { AppError } from '../utils/app-error.js';
import { deriveProductImageVariants } from '../utils/product-image-helper.js';
import { getPublicUrl } from './s3-service.js';

export const computeProductEffectivePrices = (product) => {
  const baseEffective = product.discountPrice ?? product.basePrice;
  const variantPrices = (product.variants || []).map((v) => {
    if (v.priceOverride) {
      return v.priceOverride.discountPrice ?? v.priceOverride.basePrice;
    }
    return baseEffective;
  });
  const allPrices = variantPrices.length > 0 ? variantPrices : [baseEffective];
  return {
    minEffectivePrice: Math.min(...allPrices),
    maxEffectivePrice: Math.max(...allPrices),
  };
};

const formatProductSlugWithCounter = (baseSlug, counter) => {
  const suffix = `-${counter}`;
  const maxBaseLen = 100 - suffix.length;
  const truncatedBase =
    baseSlug.length > maxBaseLen
      ? baseSlug.slice(0, maxBaseLen).replace(/-+$/, '')
      : baseSlug;

  return `${truncatedBase}${suffix}`;
};

export const generateUniqueProductSlug = async (baseSlug, excludeId = null) => {
  let candidate = baseSlug;
  let counter = 1;

  while (counter < 100) {
    const query = { slug: candidate, isDeleted: false };
    if (excludeId) {
      query._id = { $ne: excludeId };
    }

    const existing = await Product.findOne(query);
    if (!existing) {
      return candidate;
    }

    counter += 1;
    candidate = formatProductSlugWithCounter(baseSlug, counter);
  }

  throw new AppError('Unable to generate unique product slug', 409, 'SLUG_CONFLICT');
};

export const saveProductWithSlugRetry = async (productDoc, baseSlug) => {
  let attempts = 0;
  let counter = 1;

  while (attempts < 10) {
    try {
      return await productDoc.save();
    } catch (error) {
      if (
        error.code === 11000 &&
        (error.keyPattern?.slug || error.message?.includes('slug'))
      ) {
        attempts += 1;
        counter += 1;
        productDoc.slug = formatProductSlugWithCounter(baseSlug, counter);
      } else if (
        error.code === 11000 &&
        (error.keyPattern?.['variants.sku'] || error.message?.includes('sku'))
      ) {
        throw new AppError(
          'One or more variant SKUs are already in use',
          409,
          'SKU_ALREADY_EXISTS',
        );
      } else {
        throw error;
      }
    }
  }

  throw new AppError(
    'Unable to generate unique slug due to high concurrency. Please try again.',
    409,
    'SLUG_CONFLICT',
  );
};

export const mapProductListingCard = async (doc, now = Date.now()) => {
  const newThresholdMs = PRODUCT_NEW_THRESHOLD_DAYS * 24 * 60 * 60 * 1000;

  // First 2 images only; thumb and medium URLs only
  const imageKeys = Array.isArray(doc.imageKeys) ? doc.imageKeys.slice(0, 2) : [];

  const images = await Promise.all(
    imageKeys.map(async (key) => {
      const variants = deriveProductImageVariants(key);
      const [thumb, medium] = await Promise.all([
        getPublicUrl(variants.thumb),
        getPublicUrl(variants.medium),
      ]);
      return { key, thumb, medium };
    }),
  );

  // Price calculation
  const effectivePrice =
    doc.minEffectivePrice ?? (doc.discountPrice ?? doc.basePrice);
  const originalPrice = doc.basePrice;
  const hasVariantPricing =
    doc.minEffectivePrice !== undefined && doc.maxEffectivePrice !== undefined
      ? doc.minEffectivePrice !== doc.maxEffectivePrice
      : false;

  const discountPercent =
    originalPrice > effectivePrice
      ? Math.round(((originalPrice - effectivePrice) / originalPrice) * 100)
      : 0;

  // Variants summary
  const variants = Array.isArray(doc.variants) ? doc.variants : [];
  const totalStock = variants.reduce((sum, v) => sum + (v.stock || 0), 0);
  const availableSizes = [...new Set(variants.map((v) => v.size))];

  const availableColorsMap = new Map();
  for (const v of variants) {
    if (v.color && !availableColorsMap.has(v.color.toLowerCase())) {
      availableColorsMap.set(v.color.toLowerCase(), {
        name: v.color,
        colorHex: v.colorHex || null,
      });
    }
  }
  const availableColors = Array.from(availableColorsMap.values());

  let stockStatus = 'in_stock';
  if (totalStock === 0) {
    stockStatus = 'out_of_stock';
  } else if (totalStock <= PRODUCT_LOW_STOCK_THRESHOLD) {
    stockStatus = 'low_stock';
  }

  const lowStockCount =
    totalStock > 0 && totalStock <= PRODUCT_LOW_STOCK_THRESHOLD
      ? totalStock
      : null;

  const isNew = doc.createdAt
    ? now - new Date(doc.createdAt).getTime() <= newThresholdMs
    : false;

  return {
    id: doc._id.toString(),
    title: doc.title,
    slug: doc.slug,
    images,
    price: effectivePrice,
    minPrice: doc.minEffectivePrice ?? effectivePrice,
    maxPrice: doc.maxEffectivePrice ?? effectivePrice,
    originalPrice,
    discountPercent,
    hasVariantPricing,
    prices: {
      effectivePrice,
      originalPrice,
      discountPercent,
      hasVariantPricing,
      minPrice: doc.minEffectivePrice ?? effectivePrice,
      maxPrice: doc.maxEffectivePrice ?? effectivePrice,
    },
    rating: {
      average: doc.ratingsSummary?.average || 0,
      count: doc.ratingsSummary?.count || 0,
    },
    gender: doc.gender,
    fit: doc.fit,
    colors: availableColors,
    sizes: availableSizes,
    variantsSummary: {
      sizes: availableSizes,
      colors: availableColors,
      inStock: totalStock > 0,
      isLowStock: totalStock > 0 && totalStock <= PRODUCT_LOW_STOCK_THRESHOLD,
    },
    stockStatus,
    lowStockCount,
    isNew,
  };
};
