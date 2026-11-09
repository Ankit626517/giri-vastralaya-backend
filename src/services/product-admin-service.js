import Category from '../models/category-model.js';
import Product from '../models/product-model.js';
import { AppError } from '../utils/app-error.js';
import { slugify } from '../utils/slugify.js';
import {
  computeProductEffectivePrices,
  generateUniqueProductSlug,
  saveProductWithSlugRetry,
} from './product-shared-helper.js';
import { cleanRemovedProductImages, resolveProductImageDetails } from './product-image-service.js';
import { applyProductVariantStockUpdate } from './product-stock-service.js';
import { attachProcessedImages } from './image-processing-service.js';

export const validateProductActivationRequirements = ({ imageKeys, variants, basePrice }) => {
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

  // 4. Route variant initialization and stock through the stock choke point
  const validatedVariants = await applyProductVariantStockUpdate({
    productId: null,
    existingVariants: [],
    incomingVariants: productData.variants,
  });

  // 5. Generate candidate slug with Unicode support
  const baseSlug = slugify(productData.title, 100);
  const candidateSlug = await generateUniqueProductSlug(baseSlug);

  const { minEffectivePrice, maxEffectivePrice } = computeProductEffectivePrices({
    ...productData,
    variants: validatedVariants,
  });

  const resolvedImageDetails = await resolveProductImageDetails(
    productData.imageKeys,
    productData.imageDetails,
  );

  const product = new Product({
    ...productData,
    variants: validatedVariants,
    slug: candidateSlug,
    imageDetails: resolvedImageDetails,
    minEffectivePrice,
    maxEffectivePrice,
  });

  const savedProduct = await saveProductWithSlugRetry(product, baseSlug);
  if (productData.imageKeys && productData.imageKeys.length > 0) {
    await attachProcessedImages({
      keys: productData.imageKeys,
      entityType: 'product',
      entityId: savedProduct._id,
    }).catch(() => {});
  }

  // Record initial stock log for created variants through the single choke point
  await applyProductVariantStockUpdate({
    productId: savedProduct._id,
    initialVariants: savedProduct.variants,
    adminId: productData.adminId,
  }).catch(() => {});

  return savedProduct;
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

export const listProductsAdmin = async ({ page = 1, limit = 20, isActive, category } = {}) => {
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

export const updateProduct = async (id, updateData, adminId) => {
  const existingProduct = await Product.findOne({ _id: id, isDeleted: false });
  if (!existingProduct) {
    throw new AppError('Product not found', 404, 'PRODUCT_NOT_FOUND');
  }

  const setFields = {};

  // 1. Category validation if updating category
  if (updateData.category && updateData.category !== existingProduct.category.toString()) {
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
    throw new AppError('Discount price must be lower than base price', 400, 'INVALID_PRICE');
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
    setFields.imageDetails = await resolveProductImageDetails(targetImageKeys, clientDetails);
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

  if (updateData.imageKeys && updateData.imageKeys.length > 0) {
    await attachProcessedImages({
      keys: updateData.imageKeys,
      entityType: 'product',
      entityId: updatedProduct._id,
    }).catch(() => {});
  }

  // Record initial stock for any newly added variants
  if (updateData.variants && Array.isArray(updateData.variants)) {
    const existingVariantIds = new Set(
      (existingProduct.variants || []).map((v) => v._id?.toString()).filter(Boolean),
    );
    const addedVariants = (updatedProduct.variants || []).filter(
      (v) => v._id && !existingVariantIds.has(v._id.toString()),
    );
    if (addedVariants.length > 0) {
      await applyProductVariantStockUpdate({
        productId: updatedProduct._id,
        initialVariants: addedVariants,
        adminId,
      }).catch(() => {});
    }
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

  const targetActive = explicitIsActive !== undefined ? explicitIsActive : !product.isActive;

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
