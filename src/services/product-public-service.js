import Product from '../models/product-model.js';
import { getActiveCategoryBranchIds } from './category-service.js';
import { mapProductListingCard } from './product-shared-helper.js';

export const listProductsPublic = async ({
  page = 1,
  limit = 20,
  sort = 'newest',
  category,
  size,
  color,
  minPrice,
  maxPrice,
  gender,
  minRating,
  inStock,
  q,
} = {}) => {
  const filter = {
    isActive: true,
    isDeleted: false,
  };

  // 1. Category filter: category and all active descendants in chain
  if (category) {
    const branchCategoryIds = await getActiveCategoryBranchIds(category);
    if (!branchCategoryIds || branchCategoryIds.length === 0) {
      return {
        products: [],
        total: 0,
        page,
        limit,
        totalPages: 0,
        pagination: {
          page,
          limit,
          total: 0,
          totalPages: 0,
        },
        appliedFilters: {
          category,
          size: size || null,
          color: color || null,
          minPrice: minPrice ?? null,
          maxPrice: maxPrice ?? null,
          gender: gender || null,
          minRating: minRating ?? null,
          inStock: inStock ?? null,
          q: q || null,
          sort,
        },
      };
    }

    filter.category = { $in: branchCategoryIds };
  }

  // 2. Variant filters matching the SAME variant ($elemMatch)
  const variantCriteria = {};
  if (size && size.length > 0) {
    variantCriteria.size = { $in: size };
  }
  if (color && color.length > 0) {
    const normalizedColors = color.map((c) => c.trim().toLowerCase());
    const regexes = color.map(
      (c) => new RegExp(`^${c.replace(/[-/\\^$*+?.()|[\]{}]/g, '\\$&')}$`, 'i'),
    );
    variantCriteria.$or = [
      { colorKey: { $in: normalizedColors } },
      { colorKey: { $exists: false }, color: { $in: regexes } },
      { colorKey: null, color: { $in: regexes } },
    ];
  }
  if (inStock === true) {
    variantCriteria.stock = { $gt: 0 };
  }

  if (Object.keys(variantCriteria).length > 0) {
    filter.variants = { $elemMatch: variantCriteria };
  }

  // 3. Price range filtering based on effective prices
  if (minPrice !== undefined && maxPrice !== undefined) {
    filter.$and = filter.$and || [];
    filter.$and.push({
      $or: [
        { maxEffectivePrice: { $gte: minPrice } },
        { maxEffectivePrice: { $exists: false }, basePrice: { $gte: minPrice } },
      ],
    });
    filter.$and.push({
      $or: [
        { minEffectivePrice: { $lte: maxPrice } },
        {
          minEffectivePrice: { $exists: false },
          $or: [
            { discountPrice: { $ne: null, $lte: maxPrice } },
            { discountPrice: null, basePrice: { $lte: maxPrice } },
          ],
        },
      ],
    });
  } else if (minPrice !== undefined) {
    filter.$or = [
      { maxEffectivePrice: { $gte: minPrice } },
      { maxEffectivePrice: { $exists: false }, basePrice: { $gte: minPrice } },
    ];
  } else if (maxPrice !== undefined) {
    filter.$or = [
      { minEffectivePrice: { $lte: maxPrice } },
      {
        minEffectivePrice: { $exists: false },
        $or: [
          { discountPrice: { $ne: null, $lte: maxPrice } },
          { discountPrice: null, basePrice: { $lte: maxPrice } },
        ],
      },
    ];
  }

  // 4. Gender filter
  if (gender) {
    filter.gender = gender;
  }

  // 5. Rating filter
  if (minRating !== undefined) {
    filter['ratingsSummary.average'] = { $gte: minRating };
  }

  // 6. Text search query
  let projection = {};
  if (q) {
    filter.$text = { $search: q };
    if (sort === 'relevance') {
      projection = { score: { $meta: 'textScore' } };
    }
  }

  // 7. Deterministic sorting with _id tie-breaker
  let sortCriteria;
  switch (sort) {
    case 'price_asc':
      sortCriteria = { minEffectivePrice: 1, _id: 1 };
      break;
    case 'price_desc':
      sortCriteria = { minEffectivePrice: -1, _id: -1 };
      break;
    case 'rating':
      sortCriteria = {
        'ratingsSummary.average': -1,
        'ratingsSummary.count': -1,
        _id: -1,
      };
      break;
    case 'popular':
      sortCriteria = {
        'ratingsSummary.count': -1,
        'ratingsSummary.average': -1,
        _id: -1,
      };
      break;
    case 'relevance':
      sortCriteria = { score: { $meta: 'textScore' }, _id: -1 };
      break;
    case 'newest':
    default:
      sortCriteria = { createdAt: -1, _id: -1 };
      break;
  }

  const skip = (page - 1) * limit;

  const [products, total] = await Promise.all([
    Product.find(filter, projection).sort(sortCriteria).skip(skip).limit(limit).lean(),
    Product.countDocuments(filter),
  ]);

  const now = Date.now();
  const mappedProducts = await Promise.all(products.map((doc) => mapProductListingCard(doc, now)));

  return {
    products: mappedProducts,
    total,
    page,
    limit,
    totalPages: Math.ceil(total / limit) || 1,
    pagination: {
      page,
      limit,
      total,
      totalPages: Math.ceil(total / limit) || 1,
    },
    appliedFilters: {
      category: category || null,
      size: size || null,
      color: color || null,
      minPrice: minPrice ?? null,
      maxPrice: maxPrice ?? null,
      gender: gender || null,
      minRating: minRating ?? null,
      inStock: inStock ?? null,
      q: q || null,
      sort,
    },
  };
};
