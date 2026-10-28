import Category from '../models/category-model.js';
import Product from '../models/product-model.js';
import { AppError } from '../utils/app-error.js';
import { slugify } from '../utils/slugify.js';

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

  // 3. Global SKU uniqueness pre-check across non-deleted products
  const skus = productData.variants.map((v) => v.sku);
  const existingProductWithSku = await Product.findOne({
    'variants.sku': { $in: skus },
    isDeleted: false,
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

  // 4. Generate candidate slug with Unicode support
  const baseSlug = slugify(productData.title, 100);
  const candidateSlug = await generateUniqueProductSlug(baseSlug);

  const product = new Product({
    ...productData,
    slug: candidateSlug,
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

  return product;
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
