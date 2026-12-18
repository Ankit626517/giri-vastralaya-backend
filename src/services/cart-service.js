import mongoose from 'mongoose';

import {
  CART_MUTATION_MAX_RETRIES,
  MAX_DISTINCT_LINES,
  MAX_QUANTITY_PER_LINE,
} from '../constants/cart-constants.js';
import Cart from '../models/cart-model.js';
import Product from '../models/product-model.js';
import { AppError } from '../utils/app-error.js';
import { deriveProductImageVariants } from '../utils/product-image-helper.js';
import { getPublicUrl } from './s3-service.js';

export const ensureUserCart = async (userId) => {
  try {
    await Cart.updateOne(
      { user: userId },
      { $setOnInsert: { user: userId, items: [] } },
      { upsert: true },
    );
  } catch (err) {
    if (err.code !== 11000) {
      throw err;
    }
  }
  return Cart.findOne({ user: userId });
};

export const validateProductAndVariantAvailability = async ({
  productId,
  variantSku,
  requestedQuantity,
}) => {
  const product = await Product.findOne({
    _id: productId,
    isActive: true,
    isDeleted: false,
  }).lean();

  if (!product) {
    throw new AppError(
      'Product not found, inactive, or has been deleted',
      400,
      'PRODUCT_UNAVAILABLE',
    );
  }

  const normalizedSku = variantSku.trim().toUpperCase();
  const variant = (product.variants || []).find((v) => v.sku?.toUpperCase() === normalizedSku);

  if (!variant) {
    throw new AppError(
      `Product variant with SKU '${variantSku}' not found on product`,
      400,
      'VARIANT_NOT_FOUND',
    );
  }

  if (variant.stock < requestedQuantity) {
    throw new AppError(
      `Requested quantity (${requestedQuantity}) exceeds available stock (${variant.stock}) for SKU '${variantSku}'`,
      400,
      'INSUFFICIENT_STOCK',
    );
  }

  return { product, variant };
};

export const resolveLiveItemDetails = async (cartItem, product) => {
  const normalizedSku = cartItem.variantSku?.trim().toUpperCase();

  if (!product || product.isDeleted || !product.isActive) {
    return {
      itemId: cartItem._id.toString(),
      productId: cartItem.product.toString(),
      variantSku: cartItem.variantSku,
      quantity: cartItem.quantity,
      addedAt: cartItem.addedAt,
      isAvailable: false,
      unavailableReason: 'Product no longer available',
      stockAvailable: 0,
      isStockSufficient: false,
      title: product?.title || 'Unavailable Product',
      slug: product?.slug || null,
      images: [],
      variant: null,
      pricing: {
        unitPricePaise: 0,
        originalPricePaise: 0,
        discountPercent: 0,
        lineTotalPaise: 0,
      },
    };
  }

  const variant = (product.variants || []).find((v) => v.sku?.toUpperCase() === normalizedSku);

  if (!variant) {
    return {
      itemId: cartItem._id.toString(),
      productId: cartItem.product.toString(),
      variantSku: cartItem.variantSku,
      quantity: cartItem.quantity,
      addedAt: cartItem.addedAt,
      isAvailable: false,
      unavailableReason: 'Variant no longer available',
      stockAvailable: 0,
      isStockSufficient: false,
      title: product.title,
      slug: product.slug,
      images: [],
      variant: null,
      pricing: {
        unitPricePaise: 0,
        originalPricePaise: 0,
        discountPercent: 0,
        lineTotalPaise: 0,
      },
    };
  }

  const stockAvailable = variant.stock ?? 0;
  const isStockSufficient = stockAvailable >= cartItem.quantity;
  const isAvailable = stockAvailable > 0;

  // Resolve live pricing
  let unitPricePaise = product.discountPrice ?? product.basePrice;
  let originalPricePaise = product.basePrice;

  if (variant.priceOverride && variant.priceOverride.basePrice) {
    originalPricePaise = variant.priceOverride.basePrice;
    unitPricePaise = variant.priceOverride.discountPrice ?? variant.priceOverride.basePrice;
  }

  const discountPercent =
    originalPricePaise > unitPricePaise
      ? Math.round(((originalPricePaise - unitPricePaise) / originalPricePaise) * 100)
      : 0;

  const lineTotalPaise = unitPricePaise * cartItem.quantity;

  // Resolve primary image thumbnail and medium URL
  const primaryImageKey = product.primaryImageKey || (product.imageKeys && product.imageKeys[0]);
  let imageDetails = null;

  if (primaryImageKey) {
    try {
      const derived = deriveProductImageVariants(primaryImageKey);
      const [thumbUrl, mediumUrl] = await Promise.all([
        getPublicUrl(derived.thumb),
        getPublicUrl(derived.medium),
      ]);
      imageDetails = {
        key: primaryImageKey,
        thumbUrl,
        mediumUrl,
      };
    } catch {
      imageDetails = null;
    }
  }

  return {
    itemId: cartItem._id.toString(),
    productId: cartItem.product.toString(),
    variantSku: variant.sku,
    quantity: cartItem.quantity,
    addedAt: cartItem.addedAt,
    isAvailable,
    unavailableReason: !isAvailable
      ? 'Out of stock'
      : !isStockSufficient
        ? `Only ${stockAvailable} available in stock`
        : null,
    stockAvailable,
    isStockSufficient,
    title: product.title,
    slug: product.slug,
    image: imageDetails,
    variant: {
      sku: variant.sku,
      size: variant.size,
      color: variant.color,
      colorHex: variant.colorHex,
      colorKey: variant.colorKey,
    },
    pricing: {
      unitPricePaise,
      originalPricePaise,
      discountPercent,
      lineTotalPaise,
    },
  };
};

export const getCartWithLivePrices = async (userId, { session = null } = {}) => {
  const sessionOpt = session ? { session } : undefined;
  const cart = await Cart.findOne({ user: userId }, null, sessionOpt).lean();

  if (!cart || !cart.items || cart.items.length === 0) {
    return {
      items: [],
      summary: {
        totalItems: 0,
        distinctLinesCount: 0,
        subtotalPaise: 0,
        hasUnavailableItems: false,
        allStockAvailable: true,
      },
    };
  }

  // Batch-fetch all referenced products
  const productIds = [
    ...new Set(
      cart.items.map((i) => i.product.toString()).filter((id) => mongoose.isValidObjectId(id)),
    ),
  ];

  const products = await Product.find({ _id: { $in: productIds } }, null, sessionOpt).lean();
  const productMap = new Map();
  for (const p of products) {
    productMap.set(p._id.toString(), p);
  }

  const liveItems = await Promise.all(
    cart.items.map((item) => resolveLiveItemDetails(item, productMap.get(item.product.toString()))),
  );

  let totalItems = 0;
  let subtotalPaise = 0;
  let hasUnavailableItems = false;
  let allStockAvailable = true;

  for (const item of liveItems) {
    totalItems += item.quantity;
    if (item.isAvailable && item.isStockSufficient) {
      subtotalPaise += item.pricing.lineTotalPaise;
    } else {
      hasUnavailableItems = true;
      allStockAvailable = false;
    }
  }

  return {
    items: liveItems,
    summary: {
      totalItems,
      distinctLinesCount: liveItems.length,
      subtotalPaise,
      hasUnavailableItems,
      allStockAvailable,
    },
  };
};

export const addItemToCart = async ({ userId, productId, variantSku, quantity = 1 }) => {
  if (!quantity || !Number.isInteger(quantity) || quantity < 1) {
    throw new AppError('Quantity must be an integer greater than zero', 400, 'INVALID_QUANTITY');
  }

  if (quantity > MAX_QUANTITY_PER_LINE) {
    throw new AppError(
      `Cannot add more than ${MAX_QUANTITY_PER_LINE} items in a single line`,
      400,
      'LINE_QUANTITY_LIMIT_EXCEEDED',
    );
  }

  const normalizedSku = variantSku.trim().toUpperCase();

  // 1. Ensure user cart exists
  await ensureUserCart(userId);

  // 2. Retry loop for atomic conditional mutation
  let attempts = 0;
  while (attempts < CART_MUTATION_MAX_RETRIES) {
    attempts += 1;
    const cart = await Cart.findOne({ user: userId }).lean();

    if (!cart) {
      await ensureUserCart(userId);
      continue;
    }

    const existingItem = (cart.items || []).find(
      (i) => i.variantSku?.toUpperCase() === normalizedSku,
    );

    if (existingItem) {
      // Line already exists: increment quantity
      const newQuantity = existingItem.quantity + quantity;

      if (newQuantity > MAX_QUANTITY_PER_LINE) {
        throw new AppError(
          `Adding ${quantity} would exceed maximum of ${MAX_QUANTITY_PER_LINE} per line (currently ${existingItem.quantity})`,
          400,
          'LINE_QUANTITY_LIMIT_EXCEEDED',
        );
      }

      // Check dynamic stock for the new total quantity
      await validateProductAndVariantAvailability({
        productId,
        variantSku: normalizedSku,
        requestedQuantity: newQuantity,
      });

      const updated = await Cart.findOneAndUpdate(
        {
          user: userId,
          'items._id': existingItem._id,
          'items.quantity': existingItem.quantity, // OCC check on item quantity
        },
        {
          $inc: { 'items.$.quantity': quantity },
        },
        { returnDocument: 'after' },
      );

      if (updated) {
        return getCartWithLivePrices(userId);
      }
      // Small randomized jitter backoff on OCC conflict
      await new Promise((resolve) =>
        setTimeout(resolve, Math.floor(Math.random() * 20 + 10) * attempts),
      );
    } else {
      // New line to push: check line count limit
      if ((cart.items || []).length >= MAX_DISTINCT_LINES) {
        throw new AppError(
          `Cart cannot contain more than ${MAX_DISTINCT_LINES} distinct items`,
          400,
          'CART_CAPACITY_EXCEEDED',
        );
      }

      // Check dynamic stock for the requested quantity
      await validateProductAndVariantAvailability({
        productId,
        variantSku: normalizedSku,
        requestedQuantity: quantity,
      });

      const updated = await Cart.findOneAndUpdate(
        {
          user: userId,
          'items.variantSku': { $ne: normalizedSku },
          $expr: { $lt: [{ $size: '$items' }, MAX_DISTINCT_LINES] },
        },
        {
          $push: {
            items: {
              product: productId,
              variantSku: normalizedSku,
              quantity,
              addedAt: new Date(),
            },
          },
        },
        { returnDocument: 'after' },
      );

      if (updated) {
        return getCartWithLivePrices(userId);
      }
      // Small randomized jitter backoff on OCC conflict
      await new Promise((resolve) =>
        setTimeout(resolve, Math.floor(Math.random() * 20 + 10) * attempts),
      );
    }
  }

  throw new AppError(
    'Unable to update cart due to high concurrency. Please try again.',
    409,
    'CONCURRENT_CART_MUTATION',
  );
};

export const updateItemQuantity = async ({ userId, itemId, quantity }) => {
  if (!quantity || !Number.isInteger(quantity) || quantity < 1) {
    throw new AppError('Quantity must be an integer of at least 1', 400, 'INVALID_QUANTITY');
  }

  if (quantity > MAX_QUANTITY_PER_LINE) {
    throw new AppError(
      `Quantity cannot exceed maximum of ${MAX_QUANTITY_PER_LINE} per item`,
      400,
      'LINE_QUANTITY_LIMIT_EXCEEDED',
    );
  }

  const cart = await Cart.findOne({ user: userId }).lean();
  if (!cart) {
    throw new AppError('Cart item not found', 404, 'CART_ITEM_NOT_FOUND');
  }

  const item = (cart.items || []).find((i) => i._id.toString() === itemId.toString());
  if (!item) {
    throw new AppError('Cart item not found', 404, 'CART_ITEM_NOT_FOUND');
  }

  // Check dynamic stock for the new quantity
  await validateProductAndVariantAvailability({
    productId: item.product,
    variantSku: item.variantSku,
    requestedQuantity: quantity,
  });

  const updated = await Cart.findOneAndUpdate(
    {
      user: userId,
      'items._id': item._id,
    },
    {
      $set: { 'items.$.quantity': quantity },
    },
    { returnDocument: 'after' },
  );

  if (!updated) {
    throw new AppError('Cart item not found', 404, 'CART_ITEM_NOT_FOUND');
  }

  return getCartWithLivePrices(userId);
};

export const removeItemFromCart = async ({ userId, itemId }) => {
  const updated = await Cart.findOneAndUpdate(
    {
      user: userId,
      'items._id': itemId,
    },
    {
      $pull: { items: { _id: itemId } },
    },
    { returnDocument: 'after' },
  );

  if (!updated) {
    throw new AppError('Cart item not found', 404, 'CART_ITEM_NOT_FOUND');
  }

  return getCartWithLivePrices(userId);
};

export const clearCart = async (userId) => {
  await Cart.findOneAndUpdate(
    { user: userId },
    { $set: { items: [] } },
    { returnDocument: 'after' },
  );

  return {
    items: [],
    summary: {
      totalItems: 0,
      distinctLinesCount: 0,
      subtotalPaise: 0,
      hasUnavailableItems: false,
      allStockAvailable: true,
    },
  };
};

/**
 * Removes only the purchased quantities from the customer's cart inside a transaction,
 * preserving unrelated items and any extra quantities added after order placement.
 */
export const consumePurchasedCartItems = async ({
  userId,
  purchasedItems = [],
  session = null,
}) => {
  if (!Array.isArray(purchasedItems) || purchasedItems.length === 0) {
    return { modified: false };
  }

  const sessionOpt = session ? { session } : {};
  const cart = await Cart.findOne({ user: userId }, null, sessionOpt).lean();
  if (!cart || !Array.isArray(cart.items) || cart.items.length === 0) {
    return { modified: false };
  }

  const remainingByKey = new Map();
  for (const purchased of purchasedItems) {
    const productId = (purchased.product || purchased.productId)?.toString();
    const sku = (purchased.sku || purchased.variantSku)?.trim().toUpperCase();
    const qty = purchased.quantity;
    if (!productId || !sku || !Number.isInteger(qty) || qty < 1) continue;
    const key = `${productId}:${sku}`;
    remainingByKey.set(key, (remainingByKey.get(key) || 0) + qty);
  }

  const nextItems = [];
  let modified = false;

  for (const item of cart.items) {
    const key = `${item.product?.toString()}:${item.variantSku?.trim().toUpperCase()}`;
    const toConsume = remainingByKey.get(key) || 0;
    if (toConsume > 0) {
      modified = true;
      if (item.quantity > toConsume) {
        nextItems.push({ ...item, quantity: item.quantity - toConsume });
        remainingByKey.set(key, 0);
      } else {
        remainingByKey.set(key, toConsume - item.quantity);
      }
    } else {
      nextItems.push(item);
    }
  }

  if (modified) {
    await Cart.findOneAndUpdate(
      { _id: cart._id },
      { $set: { items: nextItems } },
      { returnDocument: 'after', ...sessionOpt },
    );
  }

  return { modified };
};

export const mergeGuestCart = async ({ userId, items = [] }) => {
  await ensureUserCart(userId);

  if (!Array.isArray(items) || items.length === 0) {
    const cart = await getCartWithLivePrices(userId);
    return {
      cart,
      mergeSummary: {
        mergedLines: 0,
        updatedLines: 0,
        skippedLines: 0,
        warnings: [],
      },
    };
  }

  // 1. Pre-consolidate duplicate SKUs within incoming guest payload
  const consolidatedMap = new Map();
  for (const item of items) {
    const normalizedSku = item.variantSku?.trim().toUpperCase();
    if (!normalizedSku) continue;

    if (consolidatedMap.has(normalizedSku)) {
      const existing = consolidatedMap.get(normalizedSku);
      existing.quantity = Math.min(existing.quantity + (item.quantity || 1), MAX_QUANTITY_PER_LINE);
    } else {
      consolidatedMap.set(normalizedSku, {
        productId: item.productId,
        variantSku: normalizedSku,
        quantity: Math.min(item.quantity || 1, MAX_QUANTITY_PER_LINE),
      });
    }
  }

  const consolidatedItems = Array.from(consolidatedMap.values());

  // 2. Batch fetch products referenced by consolidated guest items
  const validProductIds = [
    ...new Set(
      consolidatedItems.map((i) => i.productId).filter((id) => id && mongoose.isValidObjectId(id)),
    ),
  ];

  const products = await Product.find({
    _id: { $in: validProductIds },
    isActive: true,
    isDeleted: false,
  }).lean();

  const productMap = new Map();
  for (const p of products) {
    productMap.set(p._id.toString(), p);
  }

  let mergedLines = 0;
  let updatedLines = 0;
  let skippedLines = 0;
  const warnings = [];

  for (const guestItem of consolidatedItems) {
    const { productId, variantSku, quantity = 1 } = guestItem;
    const normalizedSku = variantSku;

    const product = productMap.get(productId?.toString());
    if (!product) {
      skippedLines += 1;
      warnings.push({
        sku: variantSku,
        reason: 'Product not found, inactive, or deleted',
      });
      continue;
    }

    const variant = (product.variants || []).find((v) => v.sku?.toUpperCase() === normalizedSku);

    if (!variant) {
      skippedLines += 1;
      warnings.push({
        sku: variantSku,
        reason: 'Variant SKU not found on product',
      });
      continue;
    }

    const availableStock = variant.stock ?? 0;
    if (availableStock <= 0) {
      skippedLines += 1;
      warnings.push({
        sku: variantSku,
        reason: 'Out of stock',
      });
      continue;
    }

    // Read current user cart
    const currentCart = await Cart.findOne({ user: userId }).lean();
    const existingItem = (currentCart?.items || []).find(
      (i) => i.variantSku?.toUpperCase() === normalizedSku,
    );

    if (existingItem) {
      // Increment line quantity: cap at min(MAX_QUANTITY_PER_LINE, availableStock)
      const targetQuantity = Math.min(
        existingItem.quantity + quantity,
        MAX_QUANTITY_PER_LINE,
        availableStock,
      );

      if (targetQuantity > existingItem.quantity) {
        await Cart.updateOne(
          { user: userId, 'items._id': existingItem._id },
          { $set: { 'items.$.quantity': targetQuantity } },
        );
        updatedLines += 1;
      } else {
        skippedLines += 1;
        warnings.push({
          sku: variantSku,
          reason: 'Line already at maximum quantity or stock limit',
        });
      }
    } else {
      // New line to push: check 30-distinct-line capacity
      if ((currentCart?.items || []).length >= MAX_DISTINCT_LINES) {
        skippedLines += 1;
        warnings.push({
          sku: variantSku,
          reason: `Cart capacity of ${MAX_DISTINCT_LINES} distinct lines reached`,
        });
        continue;
      }

      const lineQuantity = Math.min(quantity, MAX_QUANTITY_PER_LINE, availableStock);

      const pushResult = await Cart.findOneAndUpdate(
        {
          user: userId,
          'items.variantSku': { $ne: normalizedSku },
          $expr: { $lt: [{ $size: '$items' }, MAX_DISTINCT_LINES] },
        },
        {
          $push: {
            items: {
              product: productId,
              variantSku: normalizedSku,
              quantity: lineQuantity,
              addedAt: new Date(),
            },
          },
        },
        { returnDocument: 'after' },
      );

      if (pushResult) {
        mergedLines += 1;
      } else {
        skippedLines += 1;
        warnings.push({
          sku: variantSku,
          reason: 'Concurrent capacity or duplicate line collision',
        });
      }
    }
  }

  const finalCart = await getCartWithLivePrices(userId);

  return {
    cart: finalCart,
    mergeSummary: {
      mergedLines,
      updatedLines,
      skippedLines,
      warnings,
    },
  };
};

export default {
  ensureUserCart,
  validateProductAndVariantAvailability,
  resolveLiveItemDetails,
  getCartWithLivePrices,
  addItemToCart,
  updateItemQuantity,
  removeItemFromCart,
  clearCart,
  mergeGuestCart,
};
