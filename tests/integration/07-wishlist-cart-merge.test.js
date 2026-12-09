import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';

import mongoose from 'mongoose';

import { migrateIndexes } from '../../scripts/migrate-indexes.js';
import { MAX_DISTINCT_LINES } from '../../src/constants/cart-constants.js';
import Cart from '../../src/models/cart-model.js';
import Category from '../../src/models/category-model.js';
import Product from '../../src/models/product-model.js';
import User from '../../src/models/user-model.js';
import Wishlist from '../../src/models/wishlist-model.js';
import { getCartWithLivePrices, mergeGuestCart } from '../../src/services/cart-service.js';
import { createCategory } from '../../src/services/category-admin-service.js';
import {
  addProductToWishlist,
  ensureUserWishlist,
  getWishlist,
  moveWishlistItemToCart,
  removeProductFromWishlist,
} from '../../src/services/wishlist-service.js';

describe('Integration 07: Wishlist & Guest Cart Merge', () => {
  let testCategory;
  let testProduct1;
  let testProduct2;
  const createdUserIds = [];
  const createdProductIds = [];

  const createTestUser = async () => {
    const user = await User.create({
      name: 'Wishlist IT Tester',
      email: `wishlist.it.${Date.now()}.${Math.random().toString(36).substring(2, 8)}@example.test`,
      password: 'HashedTestPassword123!',
      role: 'user',
      emailVerified: true,
      isDeleted: false,
    });
    createdUserIds.push(user._id);
    return user;
  };

  before(async () => {
    // 0. Ensure schema indexes including Wishlist unique user index are active
    await migrateIndexes({ apply: true });

    // 1. Setup category
    testCategory = await Category.findOne({ isDeleted: false, parent: { $ne: null } });
    if (!testCategory) {
      const root = await createCategory({ name: 'Wishlist Root Cat', description: 'Root' });
      testCategory = await createCategory({
        name: 'Wishlist Leaf Cat',
        parent: root._id,
        description: 'Leaf',
      });
    }

    // 2. Setup standard test products
    const timestamp = Date.now();
    testProduct1 = await Product.create({
      title: `Pure Handloom Silk Saree ${timestamp}`,
      slug: `pure-handloom-silk-saree-${timestamp}`,
      description: 'Handcrafted premium ethnic saree.',
      hsnCode: '6205',
      fit: 'regular',
      category: testCategory._id,
      basePrice: 500000,
      discountPrice: 400000,
      minEffectivePrice: 400000,
      maxEffectivePrice: 400000,
      isActive: true,
      isDeleted: false,
      gender: 'women',
      fabric: 'Silk',
      variants: [
        {
          sku: `WISH-SKU-1-${timestamp}`,
          size: 'FREE',
          color: 'Maroon',
          colorHex: '#800000',
          colorKey: 'maroon',
          stock: 20,
        },
      ],
    });
    createdProductIds.push(testProduct1._id);

    testProduct2 = await Product.create({
      title: `Chanderi Cotton Kurta ${timestamp}`,
      slug: `chanderi-cotton-kurta-${timestamp}`,
      description: 'Handcrafted cotton kurta.',
      hsnCode: '6205',
      fit: 'regular',
      category: testCategory._id,
      basePrice: 200000,
      discountPrice: 150000,
      minEffectivePrice: 150000,
      maxEffectivePrice: 150000,
      isActive: true,
      isDeleted: false,
      gender: 'men',
      fabric: 'Cotton',
      variants: [
        {
          sku: `WISH-SKU-2-${timestamp}`,
          size: 'L',
          color: 'Beige',
          colorHex: '#F5F5DC',
          colorKey: 'beige',
          stock: 5,
        },
      ],
    });
    createdProductIds.push(testProduct2._id);
  });

  after(async () => {
    if (createdUserIds.length > 0) {
      await Wishlist.deleteMany({ user: { $in: createdUserIds } });
      await Cart.deleteMany({ user: { $in: createdUserIds } });
      await User.deleteMany({ _id: { $in: createdUserIds } });
    }
    if (createdProductIds.length > 0) {
      await Product.deleteMany({ _id: { $in: createdProductIds } });
    }
  });

  it('30. Parallel wishlist creation for same user is idempotent on Atlas', async () => {
    const user = await createTestUser();

    // 5 concurrent calls to ensureUserWishlist
    const results = await Promise.all([
      ensureUserWishlist(user._id),
      ensureUserWishlist(user._id),
      ensureUserWishlist(user._id),
      ensureUserWishlist(user._id),
      ensureUserWishlist(user._id),
    ]);

    for (const r of results) {
      assert.ok(r);
      assert.equal(r.user.toString(), user._id.toString());
    }

    const count = await Wishlist.countDocuments({ user: user._id });
    assert.equal(count, 1, 'Exactly one wishlist document must exist per user');
  });

  it('31. Adding same product to wishlist multiple times is idempotent without duplicates', async () => {
    const user = await createTestUser();

    // Add product1 twice concurrently
    await Promise.all([
      addProductToWishlist({ userId: user._id, productId: testProduct1._id }),
      addProductToWishlist({ userId: user._id, productId: testProduct1._id }),
    ]);

    const wishlist = await getWishlist(user._id);
    assert.equal(wishlist.items.length, 1);
    assert.equal(wishlist.items[0].productId, testProduct1._id.toString());
    assert.equal(wishlist.items[0].product.title, testProduct1.title);
    assert.equal(wishlist.items[0].product.effectivePricePaise, 400000);
  });

  it('32. Removing item from wishlist atomically pulls document from collection', async () => {
    const user = await createTestUser();

    // Add both products
    await addProductToWishlist({ userId: user._id, productId: testProduct1._id });
    await addProductToWishlist({ userId: user._id, productId: testProduct2._id });

    const beforeRemove = await getWishlist(user._id);
    assert.equal(beforeRemove.items.length, 2);

    // Remove product1
    const afterRemove = await removeProductFromWishlist({
      userId: user._id,
      productId: testProduct1._id,
    });
    assert.equal(afterRemove.items.length, 1);
    assert.equal(afterRemove.items[0].productId, testProduct2._id.toString());

    // Verify raw Atlas document
    const rawDoc = await Wishlist.findOne({ user: user._id }).lean();
    assert.equal(rawDoc.products.length, 1);
    assert.equal(rawDoc.products[0].product.toString(), testProduct2._id.toString());
  });

  it('33. Move wishlisted product to cart adds to cart and removes from wishlist', async () => {
    const user = await createTestUser();

    await addProductToWishlist({ userId: user._id, productId: testProduct2._id });

    const result = await moveWishlistItemToCart({
      userId: user._id,
      productId: testProduct2._id,
      variantSku: testProduct2.variants[0].sku,
      quantity: 2,
    });

    // Wishlist should now be empty
    assert.equal(result.wishlist.items.length, 0);

    // Cart should contain the item
    assert.equal(result.cart.items.length, 1);
    assert.equal(result.cart.items[0].quantity, 2);
    assert.equal(result.cart.summary.subtotalPaise, 150000 * 2);

    // Verify underlying collections
    const rawWishlist = await Wishlist.findOne({ user: user._id }).lean();
    assert.equal(rawWishlist.products.length, 0);

    const rawCart = await Cart.findOne({ user: user._id }).lean();
    assert.equal(rawCart.items.length, 1);
    assert.equal(rawCart.items[0].variantSku, testProduct2.variants[0].sku);
  });

  it('34. Guest cart merge combines existing lines, adds new lines, and reports merge summary on Atlas', async () => {
    const user = await createTestUser();
    const sku1 = testProduct1.variants[0].sku;
    const sku2 = testProduct2.variants[0].sku;

    // User already has 1 unit of Product 1 in cart
    await Cart.updateOne(
      { user: user._id },
      {
        $setOnInsert: { user: user._id },
        $push: {
          items: {
            product: testProduct1._id,
            variantSku: sku1,
            quantity: 3,
            addedAt: new Date(),
          },
        },
      },
      { upsert: true },
    );

    // Guest cart has:
    // - 2 units of Product 1 (existing line -> should become 3 + 2 = 5)
    // - 2 units of Product 2 (new line)
    // - 1 unit of a non-existent product ID (should be skipped with warning)
    const fakeProdId = new mongoose.Types.ObjectId();

    const guestItems = [
      { productId: testProduct1._id.toString(), variantSku: sku1, quantity: 2 },
      { productId: testProduct2._id.toString(), variantSku: sku2, quantity: 2 },
      { productId: fakeProdId.toString(), variantSku: 'NON-EXISTENT', quantity: 1 },
    ];

    const result = await mergeGuestCart({
      userId: user._id,
      items: guestItems,
    });

    assert.equal(result.mergeSummary.updatedLines, 1);
    assert.equal(result.mergeSummary.mergedLines, 1);
    assert.equal(result.mergeSummary.skippedLines, 1);
    assert.equal(result.mergeSummary.warnings.length, 1);

    // Verify final cart on Atlas
    const finalCart = await getCartWithLivePrices(user._id);
    assert.equal(finalCart.items.length, 2);

    const line1 = finalCart.items.find((i) => i.variantSku === sku1);
    assert.equal(line1.quantity, 5);

    const line2 = finalCart.items.find((i) => i.variantSku === sku2);
    assert.equal(line2.quantity, 2);

    // Subtotal: (5 * 400000) + (2 * 150000) = 2000000 + 300000 = 2300000
    assert.equal(finalCart.summary.subtotalPaise, 2300000);
  });

  it('35. Guest cart merge strictly enforces 30-line capacity cap without overflow', async () => {
    const user = await createTestUser();
    const timestamp = Date.now();

    // Create a product with 35 variants
    const variants35 = Array.from({ length: 35 }, (_, i) => ({
      sku: `MERGE-CAP-${i}-${timestamp}`,
      size: `${i}`,
      color: 'Navy',
      colorHex: '#000080',
      colorKey: 'navy',
      stock: 50,
    }));

    const bulkProduct = await Product.create({
      title: `Merge Cap Product ${timestamp}`,
      slug: `merge-cap-product-${timestamp}`,
      description: 'Testing merge distinct capacity.',
      hsnCode: '6205',
      fit: 'regular',
      category: testCategory._id,
      basePrice: 100000,
      minEffectivePrice: 100000,
      maxEffectivePrice: 100000,
      isActive: true,
      isDeleted: false,
      gender: 'unisex',
      fabric: 'Cotton',
      variants: variants35,
    });
    createdProductIds.push(bulkProduct._id);

    // Pre-populate user cart with 27 lines
    const items27 = Array.from({ length: 27 }, (_, i) => ({
      product: bulkProduct._id,
      variantSku: variants35[i].sku,
      quantity: 1,
      addedAt: new Date(),
    }));

    await Cart.updateOne(
      { user: user._id },
      { $setOnInsert: { user: user._id }, $set: { items: items27 } },
      { upsert: true },
    );

    // Guest cart attempts to merge 6 new distinct lines (27 + 6 = 33 lines, cap is 30)
    const guestItems = Array.from({ length: 6 }, (_, i) => ({
      productId: bulkProduct._id.toString(),
      variantSku: variants35[27 + i].sku,
      quantity: 1,
    }));

    const result = await mergeGuestCart({
      userId: user._id,
      items: guestItems,
    });

    // Exactly 3 lines should be merged (reaching 30), and 3 lines skipped due to capacity
    assert.equal(result.mergeSummary.mergedLines, 3);
    assert.equal(result.mergeSummary.skippedLines, 3);

    const rawCartDoc = await Cart.findOne({ user: user._id }).lean();
    assert.equal(rawCartDoc.items.length, MAX_DISTINCT_LINES);
  });

  it('36. Guest cart merge pre-consolidates duplicate SKUs within one request payload on Atlas', async () => {
    const user = await createTestUser();
    const sku = testProduct1.variants[0].sku;

    // Send payload with 3 separate entries for the same SKU: 2 + 3 + 4 = 9 units
    const duplicatePayload = [
      { productId: testProduct1._id.toString(), variantSku: sku, quantity: 2 },
      { productId: testProduct1._id.toString(), variantSku: sku, quantity: 3 },
      { productId: testProduct1._id.toString(), variantSku: sku, quantity: 4 },
    ];

    const result = await mergeGuestCart({
      userId: user._id,
      items: duplicatePayload,
    });

    assert.equal(result.mergeSummary.mergedLines, 1);
    assert.equal(result.mergeSummary.updatedLines, 0);

    const finalCart = await getCartWithLivePrices(user._id);
    assert.equal(finalCart.items.length, 1);
    assert.equal(finalCart.items[0].quantity, 9);
  });

  it('37. Repeated additive merge calls increment quantities up to 10 and then skip safely', async () => {
    const user = await createTestUser();
    const sku = testProduct1.variants[0].sku;

    const payload = [{ productId: testProduct1._id.toString(), variantSku: sku, quantity: 6 }];

    // 1st call: new line -> 6 units
    const firstResult = await mergeGuestCart({ userId: user._id, items: payload });
    assert.equal(firstResult.mergeSummary.mergedLines, 1);

    const cart1 = await getCartWithLivePrices(user._id);
    assert.equal(cart1.items[0].quantity, 6);

    // 2nd call: existing line -> 6 + 6 = 12, capped at 10
    const secondResult = await mergeGuestCart({ userId: user._id, items: payload });
    assert.equal(secondResult.mergeSummary.updatedLines, 1);

    const cart2 = await getCartWithLivePrices(user._id);
    assert.equal(cart2.items[0].quantity, 10);

    // 3rd call: already at 10 -> skipped with warning
    const thirdResult = await mergeGuestCart({ userId: user._id, items: payload });
    assert.equal(thirdResult.mergeSummary.updatedLines, 0);
    assert.equal(thirdResult.mergeSummary.skippedLines, 1);
    assert.ok(thirdResult.mergeSummary.warnings[0].reason.includes('maximum quantity'));

    const cart3 = await getCartWithLivePrices(user._id);
    assert.equal(cart3.items[0].quantity, 10);
  });
});
