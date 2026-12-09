import mongoose from 'mongoose';

import Product from '../models/product-model.js';
import Wishlist from '../models/wishlist-model.js';
import { AppError } from '../utils/app-error.js';
import { deriveProductImageVariants } from '../utils/product-image-helper.js';
import { addItemToCart } from './cart-service.js';
import { getPublicUrl } from './s3-service.js';

export const MAX_WISHLIST_ITEMS = 100;

export const ensureUserWishlist = async (userId) => {
  try {
    await Wishlist.updateOne(
      { user: userId },
      { $setOnInsert: { user: userId, products: [] } },
      { upsert: true },
    );
  } catch (err) {
    if (err.code !== 11000) {
      throw err;
    }
  }
  return Wishlist.findOne({ user: userId });
};

export const getWishlist = async (userId) => {
  const wishlist = await Wishlist.findOne({ user: userId }).lean();

  if (!wishlist || !wishlist.products || wishlist.products.length === 0) {
    return {
      items: [],
      totalItems: 0,
    };
  }

  const productIds = [
    ...new Set(
      wishlist.products
        .map((p) => (p.product ? p.product.toString() : null))
        .filter((id) => id && mongoose.isValidObjectId(id)),
    ),
  ];

  const products = await Product.find({ _id: { $in: productIds } }).lean();
  const productMap = new Map();
  for (const prod of products) {
    productMap.set(prod._id.toString(), prod);
  }

  const items = [];
  for (const item of wishlist.products) {
    const prodIdStr = item.product.toString();
    const product = productMap.get(prodIdStr);

    if (!product || product.isDeleted || !product.isActive) {
      // Retain with unavailable status or skip
      items.push({
        wishlistItemId: item._id ? item._id.toString() : prodIdStr,
        productId: prodIdStr,
        isAvailable: false,
        addedAt: item.addedAt,
        product: null,
      });
      continue;
    }

    // Resolve primary image
    const primaryKey = product.primaryImageKey || (product.imageKeys && product.imageKeys[0]);
    let imageDetails = null;

    if (primaryKey) {
      try {
        const derived = deriveProductImageVariants(primaryKey);
        const [thumbUrl, mediumUrl] = await Promise.all([
          getPublicUrl(derived.thumb),
          getPublicUrl(derived.medium),
        ]);
        imageDetails = {
          key: primaryKey,
          thumbUrl,
          mediumUrl,
        };
      } catch {
        imageDetails = null;
      }
    }

    // Check overall inStock
    const totalStock = (product.variants || []).reduce((acc, v) => acc + (v.stock || 0), 0);
    const inStock = totalStock > 0;

    const effectivePrice = product.discountPrice ?? product.basePrice;
    const discountPercent =
      product.basePrice > effectivePrice
        ? Math.round(((product.basePrice - effectivePrice) / product.basePrice) * 100)
        : 0;

    items.push({
      wishlistItemId: item._id ? item._id.toString() : prodIdStr,
      productId: prodIdStr,
      isAvailable: true,
      addedAt: item.addedAt,
      product: {
        id: prodIdStr,
        title: product.title,
        slug: product.slug,
        basePricePaise: product.basePrice,
        discountPricePaise: product.discountPrice || null,
        effectivePricePaise: effectivePrice,
        discountPercent,
        inStock,
        image: imageDetails,
        variantsCount: (product.variants || []).length,
      },
    });
  }

  return {
    items,
    totalItems: items.length,
  };
};

export const addProductToWishlist = async ({ userId, productId }) => {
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

  await ensureUserWishlist(userId);

  // Check capacity
  const currentWishlist = await Wishlist.findOne({ user: userId }).lean();
  if ((currentWishlist?.products || []).length >= MAX_WISHLIST_ITEMS) {
    throw new AppError(
      `Wishlist cannot contain more than ${MAX_WISHLIST_ITEMS} items`,
      400,
      'WISHLIST_CAPACITY_EXCEEDED',
    );
  }

  // Atomic conditional add if not already present
  await Wishlist.findOneAndUpdate(
    {
      user: userId,
      'products.product': { $ne: productId },
    },
    {
      $push: {
        products: {
          product: productId,
          addedAt: new Date(),
        },
      },
    },
    { returnDocument: 'after' },
  );

  return getWishlist(userId);
};

export const removeProductFromWishlist = async ({ userId, productId }) => {
  await Wishlist.findOneAndUpdate(
    { user: userId },
    {
      $pull: {
        products: { product: productId },
      },
    },
    { returnDocument: 'after' },
  );

  return getWishlist(userId);
};

export const moveWishlistItemToCart = async ({ userId, productId, variantSku, quantity = 1 }) => {
  // 1. Add item to cart (validates product, variant, and stock atomically)
  const cart = await addItemToCart({
    userId,
    productId,
    variantSku,
    quantity,
  });

  // 2. Remove from wishlist
  await Wishlist.findOneAndUpdate(
    { user: userId },
    {
      $pull: {
        products: { product: productId },
      },
    },
    { returnDocument: 'after' },
  );

  const wishlist = await getWishlist(userId);

  return {
    cart,
    wishlist,
  };
};

export default {
  ensureUserWishlist,
  getWishlist,
  addProductToWishlist,
  removeProductFromWishlist,
  moveWishlistItemToCart,
};
