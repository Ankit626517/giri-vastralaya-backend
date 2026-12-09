import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';

import mongoose from 'mongoose';

import { MAX_DISTINCT_LINES } from '../../src/constants/cart-constants.js';
import { migrateIndexes } from '../../scripts/migrate-indexes.js';
import Cart from '../../src/models/cart-model.js';
import Category from '../../src/models/category-model.js';
import Product from '../../src/models/product-model.js';
import User from '../../src/models/user-model.js';
import { createCategory } from '../../src/services/category-admin-service.js';
import {
  addItemToCart,
  clearCart,
  ensureUserCart,
  getCartWithLivePrices,
  removeItemFromCart,
  updateItemQuantity,
} from '../../src/services/cart-service.js';

describe('Integration 06: Shopping Cart Core & Atlas Concurrency', () => {
  let testCategory;
  let testProduct;
  const createdProductIds = [];
  const createdUserIds = [];

  const createTestUser = async () => {
    const user = await User.create({
      name: 'Cart Integration Tester',
      email: `cart.it.${Date.now()}.${Math.random().toString(36).substring(2, 8)}@example.test`,
      password: 'HashedTestPassword123!',
      role: 'user',
      emailVerified: true,
      isDeleted: false,
    });
    createdUserIds.push(user._id);
    return user;
  };

  before(async () => {
    // 0. Ensure all schema indexes (including Cart unique user index) are active
    await migrateIndexes({ apply: true });

    // 1. Setup test category
    testCategory = await Category.findOne({ isDeleted: false, parent: { $ne: null } });
    if (!testCategory) {
      const root = await createCategory({ name: 'Cart Root Cat', description: 'Root' });
      testCategory = await createCategory({
        name: 'Cart Leaf Cat',
        parent: root._id,
        description: 'Leaf',
      });
    }

    // 2. Setup standard test product with multiple variants
    const prodTimestamp = Date.now();
    testProduct = await Product.create({
      title: `Pure Handloom Silk Kurta ${prodTimestamp}`,
      slug: `pure-handloom-silk-kurta-${prodTimestamp}`,
      description: 'Handcrafted premium ethnic apparel designed for celebration and comfort.',
      hsnCode: '6205',
      fit: 'regular',
      category: testCategory._id,
      basePrice: 199900, // Rs 1,999.00
      discountPrice: 149900, // Rs 1,499.00 (25% off)
      minEffectivePrice: 149900,
      maxEffectivePrice: 149900,
      isActive: true,
      isDeleted: false,
      gender: 'men',
      fabric: 'Cotton',
      variants: [
        {
          sku: `CART-IT-M-${prodTimestamp}`,
          size: 'M',
          color: 'Royal Blue',
          colorHex: '#4169E1',
          colorKey: 'royal-blue',
          stock: 50,
        },
        {
          sku: `CART-IT-L-${prodTimestamp}`,
          size: 'L',
          color: 'Royal Blue',
          colorHex: '#4169E1',
          colorKey: 'royal-blue',
          stock: 5,
        },
        {
          sku: `CART-IT-XL-${prodTimestamp}`,
          size: 'XL',
          color: 'Crimson Red',
          colorHex: '#DC143C',
          colorKey: 'crimson-red',
          stock: 100,
          priceOverride: {
            basePrice: 249900, // Rs 2,499.00
            discountPrice: 199900, // Rs 1,999.00
          },
        },
      ],
    });
    createdProductIds.push(testProduct._id);
  });

  after(async () => {
    if (createdUserIds.length > 0) {
      await Cart.deleteMany({ user: { $in: createdUserIds } });
      await User.deleteMany({ _id: { $in: createdUserIds } });
    }
    if (createdProductIds.length > 0) {
      await Product.deleteMany({ _id: { $in: createdProductIds } });
    }
  });

  it('20. Parallel cart creation for the same user is idempotent and concurrency-safe', async () => {
    const user = await createTestUser();

    // Fire 5 parallel calls to ensureUserCart for the same user
    const results = await Promise.all([
      ensureUserCart(user._id),
      ensureUserCart(user._id),
      ensureUserCart(user._id),
      ensureUserCart(user._id),
      ensureUserCart(user._id),
    ]);

    // All should resolve to a valid cart document
    for (const r of results) {
      assert.ok(r);
      assert.equal(r.user.toString(), user._id.toString());
    }

    // Verify exactly ONE document exists in Atlas carts collection
    const cartCount = await Cart.countDocuments({ user: user._id });
    assert.equal(cartCount, 1, 'Exactly one cart document must exist per user');
  });

  it('21. Concurrent additions to the same line increment atomically without lost updates', async () => {
    const user = await createTestUser();
    const variantSku = testProduct.variants[0].sku;

    // 1. Initial add: 1 unit
    await addItemToCart({
      userId: user._id,
      productId: testProduct._id,
      variantSku,
      quantity: 1,
    });

    // 2. Fire 5 concurrent additions of 1 unit each to the same variant line
    const parallelAdds = Array.from({ length: 5 }, () =>
      addItemToCart({
        userId: user._id,
        productId: testProduct._id,
        variantSku,
        quantity: 1,
      }),
    );

    await Promise.all(parallelAdds);

    // 3. Verify final quantity: exactly 1 + 5 = 6 units
    const finalCart = await getCartWithLivePrices(user._id);
    assert.equal(finalCart.items.length, 1);
    assert.equal(finalCart.items[0].quantity, 6);
    assert.equal(finalCart.summary.totalItems, 6);
    assert.equal(finalCart.summary.subtotalPaise, 149900 * 6);
  });

  it('22. Concurrent additions near 30-line limit are strictly capped at MAX_DISTINCT_LINES', async () => {
    const user = await createTestUser();
    const prodTimestamp = Date.now();

    // Create a product with 35 distinct variants
    const variants35 = Array.from({ length: 35 }, (_, i) => ({
      sku: `CAP-IT-${i}-${prodTimestamp}`,
      size: `${i}`,
      color: 'Gold',
      colorHex: '#FFD700',
      colorKey: 'gold',
      stock: 50,
    }));

    const bulkProduct = await Product.create({
      title: `Bulk 35-Variant Product ${prodTimestamp}`,
      slug: `bulk-35-variant-product-${prodTimestamp}`,
      description: 'Handcrafted premium ethnic apparel designed for celebration and comfort.',
      hsnCode: '6205',
      fit: 'regular',
      category: testCategory._id,
      basePrice: 100000,
      minEffectivePrice: 100000,
      maxEffectivePrice: 100000,
      isActive: true,
      isDeleted: false,
      gender: 'women',
      fabric: 'Silk',
      variants: variants35,
    });
    createdProductIds.push(bulkProduct._id);

    // Populate user cart with 28 lines sequentially
    for (let i = 0; i < 28; i++) {
      await addItemToCart({
        userId: user._id,
        productId: bulkProduct._id,
        variantSku: variants35[i].sku,
        quantity: 1,
      });
    }

    const cart28 = await Cart.findOne({ user: user._id }).lean();
    assert.equal(cart28.items.length, 28);

    // Concurrently attempt to add lines 28, 29, 30, 31, 32 (5 lines; only 2 can fit under max 30)
    const results = await Promise.allSettled([
      addItemToCart({
        userId: user._id,
        productId: bulkProduct._id,
        variantSku: variants35[28].sku,
        quantity: 1,
      }),
      addItemToCart({
        userId: user._id,
        productId: bulkProduct._id,
        variantSku: variants35[29].sku,
        quantity: 1,
      }),
      addItemToCart({
        userId: user._id,
        productId: bulkProduct._id,
        variantSku: variants35[30].sku,
        quantity: 1,
      }),
      addItemToCart({
        userId: user._id,
        productId: bulkProduct._id,
        variantSku: variants35[31].sku,
        quantity: 1,
      }),
      addItemToCart({
        userId: user._id,
        productId: bulkProduct._id,
        variantSku: variants35[32].sku,
        quantity: 1,
      }),
    ]);

    // Inspect database state: length must NEVER exceed MAX_DISTINCT_LINES (30)
    const finalCartDoc = await Cart.findOne({ user: user._id }).lean();
    assert.equal(
      finalCartDoc.items.length,
      MAX_DISTINCT_LINES,
      `Cart must contain exactly ${MAX_DISTINCT_LINES} items, but got ${finalCartDoc.items.length}`,
    );

    // Exactly 2 promises succeeded and 3 rejected with CART_CAPACITY_EXCEEDED
    const fulfilled = results.filter((r) => r.status === 'fulfilled');
    const rejected = results.filter((r) => r.status === 'rejected');
    assert.equal(fulfilled.length, 2);
    assert.equal(rejected.length, 3);
    for (const r of rejected) {
      assert.equal(r.reason.code, 'CART_CAPACITY_EXCEEDED');
    }
  });

  it('23. Concurrent updates and removals maintain consistency without orphan data', async () => {
    const user = await createTestUser();
    const sku1 = testProduct.variants[0].sku;
    const sku2 = testProduct.variants[1].sku;

    // Add 2 items
    await addItemToCart({
      userId: user._id,
      productId: testProduct._id,
      variantSku: sku1,
      quantity: 1,
    });
    const cartWithTwo = await addItemToCart({
      userId: user._id,
      productId: testProduct._id,
      variantSku: sku2,
      quantity: 1,
    });

    const item1 = cartWithTwo.items.find((i) => i.variantSku === sku1);
    const item2 = cartWithTwo.items.find((i) => i.variantSku === sku2);

    // Concurrently remove item1 and update item2 quantity to 3
    const [removeResult, updateResult] = await Promise.all([
      removeItemFromCart({ userId: user._id, itemId: item1.itemId }),
      updateItemQuantity({ userId: user._id, itemId: item2.itemId, quantity: 3 }),
    ]);

    assert.ok(removeResult);
    assert.ok(updateResult);

    // Check final cart: item1 is gone, item2 has quantity 3
    const finalCart = await getCartWithLivePrices(user._id);
    assert.equal(finalCart.items.length, 1);
    assert.equal(finalCart.items[0].itemId, item2.itemId);
    assert.equal(finalCart.items[0].quantity, 3);

    // Attempting to remove item1 again fails with 404
    await assert.rejects(
      () => removeItemFromCart({ userId: user._id, itemId: item1.itemId }),
      (err) => err.code === 'CART_ITEM_NOT_FOUND',
    );
  });

  it('24. Stock reductions dynamically flag items as insufficient stock without cart mutation', async () => {
    const user = await createTestUser();
    const variantSku = testProduct.variants[1].sku; // stock: 5

    // Add 4 units to cart
    await addItemToCart({
      userId: user._id,
      productId: testProduct._id,
      variantSku,
      quantity: 4,
    });

    // Check before reduction: stock is sufficient
    const cartBefore = await getCartWithLivePrices(user._id);
    assert.equal(cartBefore.items[0].isStockSufficient, true);
    assert.equal(cartBefore.summary.allStockAvailable, true);
    assert.equal(cartBefore.summary.hasUnavailableItems, false);
    assert.equal(cartBefore.summary.subtotalPaise, 149900 * 4);

    // Directly reduce stock to 2 in Product collection (simulating concurrent purchases)
    await Product.updateOne(
      { _id: testProduct._id, 'variants.sku': variantSku },
      { $set: { 'variants.$.stock': 2 } },
    );

    // Read cart again: immediately reflects insufficient stock on live read
    const cartAfter = await getCartWithLivePrices(user._id);
    assert.equal(cartAfter.items[0].stockAvailable, 2);
    assert.equal(cartAfter.items[0].isStockSufficient, false);
    assert.equal(cartAfter.summary.allStockAvailable, false);
    assert.equal(cartAfter.summary.hasUnavailableItems, true);
    assert.equal(
      cartAfter.summary.subtotalPaise,
      0,
      'Insufficient stock line must be excluded from subtotal',
    );

    // Restore stock
    await Product.updateOne(
      { _id: testProduct._id, 'variants.sku': variantSku },
      { $set: { 'variants.$.stock': 5 } },
    );
  });

  it('25. Product deactivation flags line item as unavailable and excludes it from subtotal', async () => {
    const user = await createTestUser();
    const prodTimestamp = Date.now();

    const deactProd = await Product.create({
      title: `Temporary Product ${prodTimestamp}`,
      slug: `temporary-product-${prodTimestamp}`,
      description: 'Handcrafted premium ethnic apparel designed for celebration and comfort.',
      hsnCode: '6205',
      fit: 'regular',
      category: testCategory._id,
      basePrice: 50000,
      minEffectivePrice: 50000,
      maxEffectivePrice: 50000,
      isActive: true,
      isDeleted: false,
      gender: 'unisex',
      fabric: 'Cotton',
      variants: [
        {
          sku: `DEACT-SKU-${prodTimestamp}`,
          size: 'Free',
          color: 'White',
          colorHex: '#FFFFFF',
          colorKey: 'white',
          stock: 20,
        },
      ],
    });
    createdProductIds.push(deactProd._id);

    await addItemToCart({
      userId: user._id,
      productId: deactProd._id,
      variantSku: deactProd.variants[0].sku,
      quantity: 2,
    });

    const activeCart = await getCartWithLivePrices(user._id);
    assert.equal(activeCart.items[0].isAvailable, true);
    assert.equal(activeCart.summary.subtotalPaise, 100000);

    // Deactivate product
    await Product.updateOne({ _id: deactProd._id }, { $set: { isActive: false } });

    const deactCart = await getCartWithLivePrices(user._id);
    assert.equal(deactCart.items[0].isAvailable, false);
    assert.equal(deactCart.items[0].unavailableReason, 'Product no longer available');
    assert.equal(deactCart.summary.hasUnavailableItems, true);
    assert.equal(deactCart.summary.subtotalPaise, 0);
  });

  it('26. Live price adjustments reflect in cart subtotal without cart document mutations', async () => {
    const user = await createTestUser();
    const prodTimestamp = Date.now();

    const priceProd = await Product.create({
      title: `Pricing Dynamic Test ${prodTimestamp}`,
      slug: `pricing-dynamic-test-${prodTimestamp}`,
      description: 'Handcrafted premium ethnic apparel designed for celebration and comfort.',
      hsnCode: '6205',
      fit: 'regular',
      category: testCategory._id,
      basePrice: 200000, // Rs 2,000.00
      minEffectivePrice: 200000,
      maxEffectivePrice: 200000,
      isActive: true,
      isDeleted: false,
      gender: 'men',
      fabric: 'Linen',
      variants: [
        {
          sku: `PRICE-SKU-${prodTimestamp}`,
          size: 'M',
          color: 'Black',
          colorHex: '#000000',
          colorKey: 'black',
          stock: 10,
        },
      ],
    });
    createdProductIds.push(priceProd._id);

    await addItemToCart({
      userId: user._id,
      productId: priceProd._id,
      variantSku: `PRICE-SKU-${prodTimestamp}`,
      quantity: 2,
    });

    // 1. Initial price: 2 * 200000 = 400000
    const initialCart = await getCartWithLivePrices(user._id);
    assert.equal(initialCart.items[0].pricing.unitPricePaise, 200000);
    assert.equal(initialCart.summary.subtotalPaise, 400000);

    // 2. Put product on sale: discountPrice = 150000 (Rs 1,500.00)
    await Product.updateOne(
      { _id: priceProd._id },
      { $set: { discountPrice: 150000, minEffectivePrice: 150000 } },
    );

    const saleCart = await getCartWithLivePrices(user._id);
    assert.equal(saleCart.items[0].pricing.unitPricePaise, 150000);
    assert.equal(saleCart.items[0].pricing.originalPricePaise, 200000);
    assert.equal(saleCart.items[0].pricing.discountPercent, 25);
    assert.equal(saleCart.summary.subtotalPaise, 300000);

    // 3. Verify underlying Cart collection in Atlas: still has NO prices stored
    const rawCartDoc = await Cart.findOne({ user: user._id }).lean();
    assert.equal(rawCartDoc.items[0].unitPricePaise, undefined);
    assert.equal(rawCartDoc.items[0].subtotalPaise, undefined);
    assert.equal(rawCartDoc.items[0].price, undefined);
  });

  it('27. Cross-user cart mutation and access isolation prevents data leakages', async () => {
    const userA = await createTestUser();
    const userB = await createTestUser();

    // User A adds item
    const cartA = await addItemToCart({
      userId: userA._id,
      productId: testProduct._id,
      variantSku: testProduct.variants[0].sku,
      quantity: 1,
    });
    const itemAId = cartA.items[0].itemId;

    // User B attempts to mutate User A's cart item -> 404
    await assert.rejects(
      () => updateItemQuantity({ userId: userB._id, itemId: itemAId, quantity: 5 }),
      (err) => err.code === 'CART_ITEM_NOT_FOUND',
    );

    // User B attempts to remove User A's cart item -> 404
    await assert.rejects(
      () => removeItemFromCart({ userId: userB._id, itemId: itemAId }),
      (err) => err.code === 'CART_ITEM_NOT_FOUND',
    );

    // Verify User A's cart item remained unchanged
    const cartAVerify = await getCartWithLivePrices(userA._id);
    assert.equal(cartAVerify.items.length, 1);
    assert.equal(cartAVerify.items[0].quantity, 1);

    // User B's cart remains completely empty
    const cartB = await getCartWithLivePrices(userB._id);
    assert.equal(cartB.items.length, 0);
  });

  it('28. Validation prevents invalid product IDs, non-existent SKUs, and over-stock requests', async () => {
    const user = await createTestUser();

    // Non-existent product ID
    const fakeProdId = new mongoose.Types.ObjectId();
    await assert.rejects(
      () =>
        addItemToCart({
          userId: user._id,
          productId: fakeProdId,
          variantSku: 'ANY-SKU',
          quantity: 1,
        }),
      (err) => err.code === 'PRODUCT_UNAVAILABLE',
    );

    // Non-existent SKU on existing product
    await assert.rejects(
      () =>
        addItemToCart({
          userId: user._id,
          productId: testProduct._id,
          variantSku: 'NON-EXISTENT-SKU',
          quantity: 1,
        }),
      (err) => err.code === 'VARIANT_NOT_FOUND',
    );

    // Quantity > 10
    await assert.rejects(
      () =>
        addItemToCart({
          userId: user._id,
          productId: testProduct._id,
          variantSku: testProduct.variants[0].sku,
          quantity: 11,
        }),
      (err) => err.code === 'LINE_QUANTITY_LIMIT_EXCEEDED',
    );

    // Quantity exceeding stock (L size has stock 5, request 6)
    await assert.rejects(
      () =>
        addItemToCart({
          userId: user._id,
          productId: testProduct._id,
          variantSku: testProduct.variants[1].sku,
          quantity: 6,
        }),
      (err) => err.code === 'INSUFFICIENT_STOCK',
    );
  });

  it('29. Index uniqueness on carts.user enforces single-cart invariant and clearCart resets items', async () => {
    const user = await createTestUser();

    // Ensure cart exists
    await ensureUserCart(user._id);

    // Direct duplicate insert into Atlas collection must violate unique index
    await assert.rejects(
      () => Cart.collection.insertOne({ user: user._id, items: [] }),
      (err) => err.code === 11000,
    );

    // Add item and then clear cart
    await addItemToCart({
      userId: user._id,
      productId: testProduct._id,
      variantSku: testProduct.variants[0].sku,
      quantity: 2,
    });

    const cleared = await clearCart(user._id);
    assert.deepEqual(cleared.items, []);
    assert.equal(cleared.summary.totalItems, 0);

    const docAfterClear = await Cart.findOne({ user: user._id }).lean();
    assert.equal(docAfterClear.items.length, 0);
  });
});
