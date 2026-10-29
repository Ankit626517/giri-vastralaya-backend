import Category from '../models/category-model.js';
import Product from '../models/product-model.js';
import ProcessedImage from '../models/processed-image-model.js';
import { deleteObject, getPublicUrl } from './s3-service.js';
import {
  getActiveCategoryBranchIds,
  getActiveCategoryBreadcrumbs,
  getActiveTopLevelCategoriesWithSubtreeIds,
} from './category-service.js';
import {
  PRODUCT_LOW_STOCK_THRESHOLD,
  PRODUCT_NEW_THRESHOLD_DAYS,
} from '../constants/product-constants.js';
import { AppError } from '../utils/app-error.js';
import logger from '../utils/logger.js';
import { deriveProductImageVariants } from '../utils/product-image-helper.js';
import { slugify } from '../utils/slugify.js';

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

export const validateProductActivationRequirements = ({
  imageKeys,
  variants,
  basePrice,
}) => {
  if (!imageKeys || !Array.isArray(imageKeys) || imageKeys.length === 0) {
    throw new AppError(
      'An active product must have at least one product image',
      400,
      'INCOMPLETE_PRODUCT_ACTIVATION',
    );
  }

  if (!variants || !Array.isArray(variants) || variants.length === 0) {
    throw new AppError(
      'An active product must have at least one variant',
      400,
      'INCOMPLETE_PRODUCT_ACTIVATION',
    );
  }

  if (basePrice === undefined || basePrice === null || basePrice <= 0) {
    throw new AppError(
      'An active product must have a valid base price greater than zero',
      400,
      'INCOMPLETE_PRODUCT_ACTIVATION',
    );
  }
};

export const createProduct = async (productData) => {
  // 1. Verify Category exists, is active, and is not deleted
  const category = await Category.findOne({
    _id: productData.category,
    isDeleted: false,
  });

  if (!category || !category.isActive) {
    throw new AppError(
      'Category not found, inactive, or has been deleted',
      400,
      'INVALID_CATEGORY',
    );
  }

  // 2. Leaf category check: products must belong to leaf categories only
  const subcategoryCount = await Category.countDocuments({
    parent: category._id,
    isDeleted: false,
  });

  if (subcategoryCount > 0) {
    throw new AppError(
      'Products must be assigned to a leaf category with no subcategories',
      400,
      'CATEGORY_NOT_LEAF',
    );
  }

  // 3. Activation check: active products must satisfy activation gate
  if (productData.isActive !== false) {
    validateProductActivationRequirements({
      imageKeys: productData.imageKeys,
      variants: productData.variants,
      basePrice: productData.basePrice,
    });
  }

  // 4. Global SKU uniqueness across ALL products (including soft-deleted)
  const skus = productData.variants.map((v) => v.sku);
  const existingProductWithSku = await Product.findOne({
    'variants.sku': { $in: skus },
  });

  if (existingProductWithSku) {
    const conflictingVariant = existingProductWithSku.variants.find((v) =>
      skus.includes(v.sku),
    );
    throw new AppError(
      `Variant SKU '${conflictingVariant?.sku || 'unknown'}' is already in use by another product`,
      409,
      'SKU_ALREADY_EXISTS',
    );
  }

  // 5. Generate candidate slug with Unicode support
  const baseSlug = slugify(productData.title, 100);
  const candidateSlug = await generateUniqueProductSlug(baseSlug);

  const { minEffectivePrice, maxEffectivePrice } =
    computeProductEffectivePrices(productData);

  const resolvedImageDetails = await resolveProductImageDetails(
    productData.imageKeys,
    productData.imageDetails,
  );

  const product = new Product({
    ...productData,
    slug: candidateSlug,
    imageDetails: resolvedImageDetails,
    minEffectivePrice,
    maxEffectivePrice,
  });

  return saveProductWithSlugRetry(product, baseSlug);
};

export const getProductByIdAdmin = async (id) => {
  const product = await Product.findOne({
    _id: id,
    isDeleted: false,
  })
    .populate('category', 'name slug')
    .lean();

  if (!product) {
    throw new AppError('Product not found', 404, 'PRODUCT_NOT_FOUND');
  }

  return {
    ...product,
    version: product.__v,
  };
};

export const listProductsAdmin = async ({
  page = 1,
  limit = 20,
  isActive,
  category,
} = {}) => {
  const filter = { isDeleted: false };

  if (isActive !== undefined) {
    filter.isActive = isActive;
  }

  if (category) {
    filter.category = category;
  }

  const skip = (page - 1) * limit;

  const [products, total] = await Promise.all([
    Product.find(filter)
      .sort({ createdAt: -1 })
      .skip(skip)
      .limit(limit)
      .populate('category', 'name slug')
      .lean(),
    Product.countDocuments(filter),
  ]);

  return {
    products,
    pagination: {
      total,
      page,
      limit,
      totalPages: Math.ceil(total / limit) || 1,
    },
  };
};

export const applyProductVariantStockUpdate = async (params) => {
  // Mode 1: Dedicated single variant stock update
  if (params.variantId) {
    const { productId, variantId, stock, adjustment, reason } = params;

    let updatedProduct;

    if (stock !== undefined) {
      updatedProduct = await Product.findOneAndUpdate(
        {
          _id: productId,
          isDeleted: false,
          'variants._id': variantId,
        },
        {
          $set: { 'variants.$.stock': stock },
          $inc: { __v: 1 },
        },
        { returnDocument: 'after', runValidators: true },
      );
    } else if (adjustment !== undefined) {
      if (adjustment >= 0) {
        updatedProduct = await Product.findOneAndUpdate(
          {
            _id: productId,
            isDeleted: false,
            'variants._id': variantId,
          },
          {
            $inc: { 'variants.$.stock': adjustment, __v: 1 },
          },
          { returnDocument: 'after', runValidators: true },
        );
      } else {
        updatedProduct = await Product.findOneAndUpdate(
          {
            _id: productId,
            isDeleted: false,
            variants: {
              $elemMatch: {
                _id: variantId,
                stock: { $gte: Math.abs(adjustment) },
              },
            },
          },
          {
            $inc: { 'variants.$.stock': adjustment, __v: 1 },
          },
          { returnDocument: 'after', runValidators: true },
        );
      }
    }

    if (!updatedProduct) {
      const existingProduct = await Product.findOne({
        _id: productId,
        isDeleted: false,
      });

      if (!existingProduct) {
        throw new AppError('Product not found', 404, 'PRODUCT_NOT_FOUND');
      }

      const variant = existingProduct.variants.id(variantId);
      if (!variant) {
        throw new AppError(
          'Variant not found on this product',
          404,
          'VARIANT_NOT_FOUND',
        );
      }

      throw new AppError(
        `Insufficient stock: current stock is ${variant.stock}, cannot reduce by ${Math.abs(adjustment)}`,
        400,
        'INSUFFICIENT_STOCK',
      );
    }

    logger.info({
      code: 'PRODUCT_VARIANT_STOCK_UPDATED',
      productId,
      variantId,
      stock,
      adjustment,
      reason,
    });

    return {
      product: updatedProduct,
      variant: updatedProduct.variants.id(variantId),
    };
  }

  // Mode 2: Multi-variant sync during normal product PATCH
  const { productId, existingVariants = [], incomingVariants = [] } = params;

  const incomingSkus = incomingVariants.map((v) => v.sku);
  const skuSet = new Set(incomingSkus);
  if (skuSet.size !== incomingSkus.length) {
    throw new AppError(
      'All variant SKUs in a product must be unique',
      400,
      'SKU_DUPLICATE_IN_PAYLOAD',
    );
  }

  // Global SKU uniqueness across ALL products (including soft-deleted ones)
  const conflictingProduct = await Product.findOne({
    _id: { $ne: productId },
    'variants.sku': { $in: incomingSkus },
  });

  if (conflictingProduct) {
    const conflictingVariant = conflictingProduct.variants.find((v) =>
      incomingSkus.includes(v.sku),
    );
    throw new AppError(
      `Variant SKU '${conflictingVariant?.sku || 'unknown'}' is already in use by another product`,
      409,
      'SKU_ALREADY_EXISTS',
    );
  }

  const existingMap = new Map();
  for (const ev of existingVariants) {
    existingMap.set(ev._id.toString(), ev);
  }

  const matchedExistingIds = new Set();
  const mergedVariants = [];

  for (const incoming of incomingVariants) {
    if (incoming._id) {
      const existing = existingMap.get(incoming._id.toString());
      if (!existing) {
        throw new AppError(
          `Variant with ID '${incoming._id}' not found on this product`,
          400,
          'INVALID_VARIANT_ID',
        );
      }

      if (incoming.stock !== undefined) {
        throw new AppError(
          'Stock cannot be changed via product PATCH. Use PATCH /api/v1/admin/products/:id/variants/:variantId/stock',
          400,
          'STOCK_UPDATE_NOT_ALLOWED',
        );
      }

      mergedVariants.push({
        _id: existing._id,
        color: incoming.color,
        colorHex: incoming.colorHex ?? null,
        size: incoming.size,
        sku: incoming.sku,
        stock: existing.stock, // Preserve existing stock
        priceOverride: incoming.priceOverride ?? null,
      });

      matchedExistingIds.add(existing._id.toString());
    } else {
      // New variant: initial stock is allowed
      mergedVariants.push({
        color: incoming.color,
        colorHex: incoming.colorHex ?? null,
        size: incoming.size,
        sku: incoming.sku,
        stock: incoming.stock ?? 0,
        priceOverride: incoming.priceOverride ?? null,
      });
    }
  }

  // Ensure removed variants have stock === 0
  for (const ev of existingVariants) {
    if (!matchedExistingIds.has(ev._id.toString())) {
      if (ev.stock > 0) {
        throw new AppError(
          `Cannot remove variant '${ev.sku}' because it has ${ev.stock} in stock. Stock must be 0 to remove a variant.`,
          400,
          'CANNOT_REMOVE_VARIANT_WITH_STOCK',
        );
      }
    }
  }

  // Validate variant price overrides
  for (const variant of mergedVariants) {
    if (
      variant.priceOverride &&
      variant.priceOverride.discountPrice !== null &&
      variant.priceOverride.discountPrice !== undefined
    ) {
      if (variant.priceOverride.discountPrice >= variant.priceOverride.basePrice) {
        throw new AppError(
          'Variant discount price must be lower than variant base price',
          400,
          'INVALID_PRICE',
        );
      }
    }
  }

  return mergedVariants;
};

export const updateVariantStock = async ({
  productId,
  variantId,
  stock,
  adjustment,
  reason,
}) => {
  return applyProductVariantStockUpdate({
    productId,
    variantId,
    stock,
    adjustment,
    reason,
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

export const updateProduct = async (id, updateData) => {
  const existingProduct = await Product.findOne({ _id: id, isDeleted: false });
  if (!existingProduct) {
    throw new AppError('Product not found', 404, 'PRODUCT_NOT_FOUND');
  }

  const setFields = {};

  // 1. Category validation if updating category
  if (
    updateData.category &&
    updateData.category !== existingProduct.category.toString()
  ) {
    const category = await Category.findOne({
      _id: updateData.category,
      isDeleted: false,
    });

    if (!category || !category.isActive) {
      throw new AppError(
        'Category not found, inactive, or has been deleted',
        400,
        'INVALID_CATEGORY',
      );
    }

    const subcategoryCount = await Category.countDocuments({
      parent: category._id,
      isDeleted: false,
    });

    if (subcategoryCount > 0) {
      throw new AppError(
        'Products must be assigned to a leaf category with no subcategories',
        400,
        'CATEGORY_NOT_LEAF',
      );
    }

    setFields.category = category._id;
  }

  // 2. Merged price validation: discountPrice must be lower than basePrice
  const effectiveBasePrice = updateData.basePrice ?? existingProduct.basePrice;
  const effectiveDiscountPrice =
    updateData.discountPrice !== undefined
      ? updateData.discountPrice
      : existingProduct.discountPrice;

  if (
    effectiveDiscountPrice !== null &&
    effectiveDiscountPrice !== undefined &&
    effectiveDiscountPrice >= effectiveBasePrice
  ) {
    throw new AppError(
      'Discount price must be lower than base price',
      400,
      'INVALID_PRICE',
    );
  }

  if (updateData.basePrice !== undefined) {
    setFields.basePrice = updateData.basePrice;
  }
  if (updateData.discountPrice !== undefined) {
    setFields.discountPrice = updateData.discountPrice;
  }

  // 3. Slug update: slug remains stable unless regenerateSlug is true
  if (updateData.title && updateData.title.trim() !== existingProduct.title) {
    setFields.title = updateData.title.trim();
  }

  if (updateData.regenerateSlug === true) {
    const titleForSlug = updateData.title?.trim() || existingProduct.title;
    const baseSlug = slugify(titleForSlug, 100);
    setFields.slug = await generateUniqueProductSlug(baseSlug, existingProduct._id);
  }

  // 4. Image cleanup if imageKeys changed
  let effectiveImageKeys = existingProduct.imageKeys;
  if (updateData.imageKeys) {
    effectiveImageKeys = updateData.imageKeys;
    setFields.imageKeys = updateData.imageKeys;
    await cleanRemovedProductImages({
      productId: existingProduct._id,
      currentImageKeys: existingProduct.imageKeys,
      newImageKeys: updateData.imageKeys,
    });
  }

  // 5. Variants update through applyProductVariantStockUpdate
  let effectiveVariants = existingProduct.variants;
  if (updateData.variants) {
    effectiveVariants = await applyProductVariantStockUpdate({
      productId: existingProduct._id,
      existingVariants: existingProduct.variants,
      incomingVariants: updateData.variants,
    });
    setFields.variants = effectiveVariants;
  }

  // 6. Scalar fields
  if (updateData.description !== undefined) setFields.description = updateData.description;
  if (updateData.brand !== undefined) setFields.brand = updateData.brand;
  if (updateData.gender !== undefined) setFields.gender = updateData.gender;
  if (updateData.fabric !== undefined) setFields.fabric = updateData.fabric;
  if (updateData.fit !== undefined) setFields.fit = updateData.fit;
  if (updateData.tags !== undefined) setFields.tags = updateData.tags;
  if (updateData.sizeChart !== undefined) setFields.sizeChart = updateData.sizeChart;
  if (updateData.hsnCode !== undefined) setFields.hsnCode = updateData.hsnCode;
  if (updateData.gstPercent !== undefined) setFields.gstPercent = updateData.gstPercent;
  if (updateData.isActive !== undefined) setFields.isActive = updateData.isActive;
  if (updateData.imageKeys || updateData.imageDetails !== undefined) {
    const targetImageKeys = updateData.imageKeys ?? existingProduct.imageKeys;
    const clientDetails =
      updateData.imageDetails !== undefined
        ? updateData.imageDetails
        : existingProduct.imageDetails;
    setFields.imageDetails = await resolveProductImageDetails(
      targetImageKeys,
      clientDetails,
    );
  }
  if (updateData.isFeatured !== undefined) setFields.isFeatured = updateData.isFeatured;
  if (updateData.featuredRank !== undefined) setFields.featuredRank = updateData.featuredRank;

  // 7. Activation requirement validation on merged state
  const effectiveIsActive =
    updateData.isActive !== undefined ? updateData.isActive : existingProduct.isActive;

  if (effectiveIsActive) {
    validateProductActivationRequirements({
      imageKeys: effectiveImageKeys,
      variants: effectiveVariants,
      basePrice: effectiveBasePrice,
    });
  }

  // 8. Recalculate effective prices from merged prices and variants
  const priceStats = computeProductEffectivePrices({
    basePrice: effectiveBasePrice,
    discountPrice: effectiveDiscountPrice,
    variants: effectiveVariants,
  });
  setFields.minEffectivePrice = priceStats.minEffectivePrice;
  setFields.maxEffectivePrice = priceStats.maxEffectivePrice;

  // 9. Atomic conditional update: match on _id, isDeleted: false, and __v: version
  const updatedProduct = await Product.findOneAndUpdate(
    {
      _id: id,
      isDeleted: false,
      __v: updateData.version,
    },
    {
      $set: setFields,
      $inc: { __v: 1 },
    },
    { returnDocument: 'after', runValidators: true },
  );

  if (!updatedProduct) {
    const stillExists = await Product.findOne({ _id: id, isDeleted: false });
    if (!stillExists) {
      throw new AppError('Product not found', 404, 'PRODUCT_NOT_FOUND');
    }
    throw new AppError(
      'Product has been modified by another admin since it was loaded. Please reload and try again.',
      409,
      'CONCURRENT_MODIFICATION',
    );
  }

  if (typeof updatedProduct.populate === 'function') {
    await updatedProduct.populate('category', 'name slug');
  }

  return updatedProduct;
};

export const softDeleteProduct = async (id) => {
  const product = await Product.findOne({ _id: id, isDeleted: false });
  if (!product) {
    throw new AppError('Product not found', 404, 'PRODUCT_NOT_FOUND');
  }

  product.isDeleted = true;
  product.deletedAt = new Date();
  product.isActive = false;
  product.__v += 1;

  await product.save();
  return { success: true };
};

export const toggleProductActive = async (id, explicitIsActive) => {
  const product = await Product.findOne({ _id: id, isDeleted: false });
  if (!product) {
    throw new AppError('Product not found', 404, 'PRODUCT_NOT_FOUND');
  }

  const targetActive =
    explicitIsActive !== undefined ? explicitIsActive : !product.isActive;

  if (targetActive) {
    validateProductActivationRequirements({
      imageKeys: product.imageKeys,
      variants: product.variants,
      basePrice: product.basePrice,
    });
  }

  product.isActive = targetActive;
  product.__v += 1;

  return product.save();
};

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
    variantCriteria.color = {
      $in: color.map(
        (c) => new RegExp(`^${c.replace(/[-/\\^$*+?.()|[\]{}]/g, '\\$&')}$`, 'i'),
      ),
    };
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
  let sortCriteria = {};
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
    Product.find(filter, projection)
      .sort(sortCriteria)
      .skip(skip)
      .limit(limit)
      .lean(),
    Product.countDocuments(filter),
  ]);

  const now = Date.now();
  const mappedProducts = await Promise.all(
    products.map((doc) => mapProductListingCard(doc, now)),
  );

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
    } catch {}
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


