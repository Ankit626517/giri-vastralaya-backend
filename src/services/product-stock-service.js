import Product from '../models/product-model.js';
import { AppError } from '../utils/app-error.js';
import logger from '../utils/logger.js';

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
