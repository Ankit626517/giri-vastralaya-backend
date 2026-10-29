import Product from '../models/product-model.js';
import { getActiveTopLevelCategoriesWithSubtreeIds } from './category-service.js';
import { getPublicUrl } from './s3-service.js';
import { mapProductListingCard } from './product-shared-helper.js';

export const getHomePageData = async () => {
  const now = Date.now();

  // 1. Trending: isFeatured = true, fill with popular
  const featured = await Product.find({
    isActive: true,
    isDeleted: false,
    isFeatured: true,
  })
    .sort({ featuredRank: 1, 'ratingsSummary.count': -1, _id: -1 })
    .limit(8)
    .lean();

  let trendingProducts = [...featured];
  if (trendingProducts.length < 8) {
    const excludeIds = trendingProducts.map((p) => p._id);
    const popularFill = await Product.find({
      isActive: true,
      isDeleted: false,
      _id: { $nin: excludeIds },
    })
      .sort({ 'ratingsSummary.count': -1, 'ratingsSummary.average': -1, _id: -1 })
      .limit(8 - trendingProducts.length)
      .lean();

    trendingProducts = [...trendingProducts, ...popularFill];
  }

  // 2. New Arrivals: 8 newest products where variants have stock > 0
  const newArrivalsProducts = await Product.find({
    isActive: true,
    isDeleted: false,
    'variants.stock': { $gt: 0 },
  })
    .sort({ createdAt: -1, _id: -1 })
    .limit(8)
    .lean();

  // 3. Categories: top-level active categories with image and product count
  const topCategoriesWithSubtrees = await getActiveTopLevelCategoriesWithSubtreeIds();
  const counts = await Product.aggregate([
    { $match: { isActive: true, isDeleted: false } },
    { $group: { _id: '$category', count: { $sum: 1 } } },
  ]);

  const countMap = new Map(counts.map((c) => [c._id.toString(), c.count]));

  const categories = await Promise.all(
    topCategoriesWithSubtrees.map(async ({ category, allCategoryIds }) => {
      const productCount = allCategoryIds.reduce(
        (sum, catId) => sum + (countMap.get(catId) || 0),
        0,
      );
      const imageUrl = category.imageKey
        ? await getPublicUrl(category.imageKey)
        : null;

      return {
        id: category._id.toString(),
        name: category.name,
        slug: category.slug,
        imageUrl,
        productCount,
      };
    }),
  );

  const [trending, newArrivals] = await Promise.all([
    Promise.all(trendingProducts.map((p) => mapProductListingCard(p, now))),
    Promise.all(newArrivalsProducts.map((p) => mapProductListingCard(p, now))),
  ]);

  return {
    trending,
    newArrivals,
    categories,
  };
};
