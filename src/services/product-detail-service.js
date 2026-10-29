import Product from '../models/product-model.js';
import ProcessedImage from '../models/processed-image-model.js';
import { AppError } from '../utils/app-error.js';
import { deriveProductImageVariants } from '../utils/product-image-helper.js';
import { getPublicUrl } from './s3-service.js';
import {
  getActiveCategoryBranchIds,
  getActiveCategoryBreadcrumbs,
} from './category-service.js';
import { PRODUCT_LOW_STOCK_THRESHOLD } from '../constants/product-constants.js';
import { mapProductListingCard } from './product-shared-helper.js';

export const getProductBySlugPublic = async (slug) => {
  const product = await Product.findOne({
    slug,
    isActive: true,
    isDeleted: false,
  }).lean();

  if (!product || !product.isActive || product.isDeleted) {
    throw new AppError('Product not found', 404, 'NOT_FOUND');
  }

  // Validate category ancestor chain
  const breadcrumbs = await getActiveCategoryBreadcrumbs(product.category);
  if (!breadcrumbs) {
    throw new AppError('Product not found', 404, 'NOT_FOUND');
  }

  const imageDetailsMap = new Map(
    (product.imageDetails || []).map((d) => [d.key, d]),
  );

  const missingDimensionKeys = (product.imageKeys || []).filter(
    (k) => !imageDetailsMap.get(k)?.width,
  );
  if (missingDimensionKeys.length > 0) {
    try {
      const serverRecords = await ProcessedImage.find({
        key: { $in: missingDimensionKeys },
      }).lean();
      for (const rec of serverRecords) {
        imageDetailsMap.set(rec.key, {
          key: rec.key,
          width: rec.width,
          height: rec.height,
        });
      }
    } catch {
      // Best-effort lookup for dimensions; fallback gracefully if lookup fails
    }
  }

  const images = await Promise.all(
    (product.imageKeys || []).map(async (key) => {
      const variants = deriveProductImageVariants(key);
      const [thumb, medium, large] = await Promise.all([
        getPublicUrl(variants.thumb),
        getPublicUrl(variants.medium),
        getPublicUrl(variants.large),
      ]);
      const detail = imageDetailsMap.get(key);
      return {
        key,
        thumb,
        medium,
        large,
        width: detail?.width ?? null,
        height: detail?.height ?? null,
      };
    }),
  );

  const formattedVariants = (product.variants || []).map((v) => {
    const price = v.priceOverride
      ? (v.priceOverride.discountPrice ?? v.priceOverride.basePrice)
      : (product.discountPrice ?? product.basePrice);
    const originalPrice = v.priceOverride
      ? v.priceOverride.basePrice
      : product.basePrice;

    return {
      id: v._id.toString(),
      color: v.color,
      colorHex: v.colorHex || null,
      size: v.size,
      price,
      originalPrice,
      in_stock: v.stock > 0,
      lowStockCount:
        v.stock > 0 && v.stock <= PRODUCT_LOW_STOCK_THRESHOLD ? v.stock : null,
    };
  });

  const ratingsSummary = {
    average: product.ratingsSummary?.average || 0,
    count: product.ratingsSummary?.count || 0,
  };

  const ratingBreakdown = {
    1: 0,
    2: 0,
    3: 0,
    4: 0,
    5: 0,
  };

  const seo = {
    title: `${product.title} | Giri Vastralaya`,
    description: (product.description || '').slice(0, 160).trim(),
    canonicalPath: `/products/${product.slug}`,
  };

  return {
    id: product._id.toString(),
    title: product.title,
    slug: product.slug,
    description: product.description,
    fabric: product.fabric,
    fit: product.fit,
    gender: product.gender,
    tags: product.tags || [],
    brand: product.brand || null,
    images,
    categoryPath: breadcrumbs,
    variants: formattedVariants,
    sizeChart: product.sizeChart || [],
    ratingsSummary,
    ratingBreakdown,
    updatedAt: product.updatedAt,
    seo,
  };
};

export const getRelatedProductsPublic = async (slug) => {
  const targetProduct = await Product.findOne({
    slug,
    isActive: true,
    isDeleted: false,
  }).lean();

  if (!targetProduct || !targetProduct.isActive || targetProduct.isDeleted) {
    throw new AppError('Product not found', 404, 'NOT_FOUND');
  }

  const breadcrumbs = await getActiveCategoryBreadcrumbs(targetProduct.category);
  if (!breadcrumbs) {
    throw new AppError('Product not found', 404, 'NOT_FOUND');
  }

  const targetCategory = targetProduct.category;
  const targetTags = targetProduct.tags || [];

  const sameCategoryProducts = await Product.find({
    category: targetCategory,
    _id: { $ne: targetProduct._id },
    isActive: true,
    isDeleted: false,
  })
    .sort({ 'ratingsSummary.count': -1, _id: -1 })
    .limit(20)
    .lean();

  const rankBySharedTags = (items) => {
    return items
      .map((item) => {
        const itemTags = item.tags || [];
        const shared = itemTags.filter((t) => targetTags.includes(t)).length;
        return { item, shared };
      })
      .sort((a, b) => {
        if (b.shared !== a.shared) return b.shared - a.shared;
        const bCount = b.item.ratingsSummary?.count || 0;
        const aCount = a.item.ratingsSummary?.count || 0;
        if (bCount !== aCount) return bCount - aCount;
        return a.item._id < b.item._id ? 1 : -1;
      })
      .map((entry) => entry.item);
  };

  let related = rankBySharedTags(sameCategoryProducts);

  if (related.length < 4 && breadcrumbs.length > 1) {
    const parentBreadcrumb = breadcrumbs[breadcrumbs.length - 2];
    const parentBranchIds = await getActiveCategoryBranchIds(parentBreadcrumb.slug);
    const alreadyIncludedIds = new Set([
      targetProduct._id.toString(),
      ...related.map((p) => p._id.toString()),
    ]);

    const parentCandidates = await Product.find({
      category: { $in: parentBranchIds },
      _id: { $nin: Array.from(alreadyIncludedIds) },
      isActive: true,
      isDeleted: false,
    })
      .sort({ 'ratingsSummary.count': -1, _id: -1 })
      .limit(20)
      .lean();

    const rankedParent = rankBySharedTags(parentCandidates);
    related = [...related, ...rankedParent];
  }

  const finalRelated = related.slice(0, 8);
  const now = Date.now();
  return Promise.all(finalRelated.map((p) => mapProductListingCard(p, now)));
};
