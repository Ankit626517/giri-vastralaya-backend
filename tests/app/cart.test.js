import assert from 'node:assert/strict';
import test from 'node:test';

import mongoose from 'mongoose';
import request from 'supertest';

process.env.ADMIN_URL = 'http://admin.example.test';
process.env.AUTH_RATE_LIMIT_MAX_REQUESTS = '100';
process.env.AUTH_RATE_LIMIT_WINDOW_MS = '60000';
process.env.CLIENT_URL = 'http://client.example.test';
process.env.JWT_ACCESS_EXPIRES_IN = '15m';
process.env.JWT_ACCESS_SECRET = 'test-access-secret';
process.env.JWT_REFRESH_EXPIRES_IN = '7d';
process.env.JWT_REFRESH_SECRET = 'test-refresh-secret';

const { default: app } = await import('../../src/app/app.js');
const { default: Cart } = await import('../../src/models/cart-model.js');
const { default: Product } = await import('../../src/models/product-model.js');
const { default: User } = await import('../../src/models/user-model.js');
const { createAccessToken } = await import('../../src/utils/token.js');
const { MAX_DISTINCT_LINES } = await import('../../src/constants/cart-constants.js');

const userId = new mongoose.Types.ObjectId();
const testUser = {
  _id: userId,
  id: userId.toString(),
  name: 'Cart Tester',
  email: 'cart.tester@example.test',
  role: 'user',
  emailVerified: true,
  isDeleted: false,
  blocked: false,
};

const userToken = createAccessToken(testUser);
const authHeader = `Bearer ${userToken}`;

const originalUserFindOne = User.findOne;
const originalUserFindById = User.findById;
const originalProductFindOne = Product.findOne;
const originalProductFind = Product.find;
const originalCartFindOne = Cart.findOne;
const originalCartUpdateOne = Cart.updateOne;
const originalCartFindOneAndUpdate = Cart.findOneAndUpdate;

const restoreAllMocks = () => {
  User.findOne = originalUserFindOne;
  User.findById = originalUserFindById;
  Product.findOne = originalProductFindOne;
  Product.find = originalProductFind;
  Cart.findOne = originalCartFindOne;
  Cart.updateOne = originalCartUpdateOne;
  Cart.findOneAndUpdate = originalCartFindOneAndUpdate;
};

const setupUserAuthMock = () => {
  User.findOne = async () => testUser;
  User.findById = () => ({
    select: () => testUser,
  });
  Cart.findOne = () => ({
    lean: async () => ({
      user: userId,
      items: [],
    }),
  });
  Cart.updateOne = async () => ({ acknowledged: true });
};

test.after(() => {
  restoreAllMocks();
});

test('Cart routes require authentication', async () => {
  const getRes = await request(app).get('/api/v1/cart');
  assert.equal(getRes.status, 401);
  assert.equal(getRes.body.code, 'AUTHENTICATION_REQUIRED');

  const postRes = await request(app).post('/api/v1/cart/items').send({});
  assert.equal(postRes.status, 401);

  const patchRes = await request(app)
    .patch('/api/v1/cart/items/507f1f77bcf86cd799439011')
    .send({ quantity: 2 });
  assert.equal(patchRes.status, 401);

  const deleteItemRes = await request(app).delete('/api/v1/cart/items/507f1f77bcf86cd799439011');
  assert.equal(deleteItemRes.status, 401);

  const clearRes = await request(app).delete('/api/v1/cart');
  assert.equal(clearRes.status, 401);
});

test('POST /api/v1/cart/items validates request body strictly', async () => {
  setupUserAuthMock();

  // Missing fields
  const missingRes = await request(app)
    .post('/api/v1/cart/items')
    .set('Authorization', authHeader)
    .send({});
  assert.equal(missingRes.status, 400);
  assert.equal(missingRes.body.code, 'VALIDATION_ERROR');

  // Invalid ObjectId
  const invalidIdRes = await request(app)
    .post('/api/v1/cart/items')
    .set('Authorization', authHeader)
    .send({ productId: 'invalid-id', variantSku: 'SKU-01', quantity: 1 });
  assert.equal(invalidIdRes.status, 400);

  // Invalid quantity (0, negative, > 10, non-integer)
  const zeroQtyRes = await request(app)
    .post('/api/v1/cart/items')
    .set('Authorization', authHeader)
    .send({
      productId: '507f1f77bcf86cd799439011',
      variantSku: 'SKU-01',
      quantity: 0,
    });
  assert.equal(zeroQtyRes.status, 400);

  const overQtyRes = await request(app)
    .post('/api/v1/cart/items')
    .set('Authorization', authHeader)
    .send({
      productId: '507f1f77bcf86cd799439011',
      variantSku: 'SKU-01',
      quantity: 11,
    });
  assert.equal(overQtyRes.status, 400);

  // Unknown fields rejected (strict schema)
  const unknownFieldRes = await request(app)
    .post('/api/v1/cart/items')
    .set('Authorization', authHeader)
    .send({
      productId: '507f1f77bcf86cd799439011',
      variantSku: 'SKU-01',
      quantity: 1,
      price: 50000, // Client attempting to send price
    });
  assert.equal(unknownFieldRes.status, 400);
  assert.equal(unknownFieldRes.body.code, 'VALIDATION_ERROR');

  restoreAllMocks();
});

test('GET /api/v1/cart returns empty cart when user has no cart', async () => {
  setupUserAuthMock();
  Cart.findOne = () => ({ lean: async () => null });

  const res = await request(app).get('/api/v1/cart').set('Authorization', authHeader);

  assert.equal(res.status, 200);
  assert.equal(res.body.success, true);
  assert.deepEqual(res.body.data.cart.items, []);
  assert.equal(res.body.data.cart.summary.totalItems, 0);
  assert.equal(res.body.data.cart.summary.subtotalPaise, 0);
  assert.equal(res.body.data.cart.summary.hasUnavailableItems, false);

  restoreAllMocks();
});

test('POST /api/v1/cart/items rejects unavailable product or SKU or insufficient stock', async () => {
  setupUserAuthMock();

  const mockProdId = new mongoose.Types.ObjectId();

  // 1. Product not found
  Product.findOne = () => ({ lean: async () => null });
  Cart.updateOne = async () => ({ acknowledged: true });

  const notFoundRes = await request(app)
    .post('/api/v1/cart/items')
    .set('Authorization', authHeader)
    .send({
      productId: mockProdId.toString(),
      variantSku: 'SKU-NONE',
      quantity: 1,
    });
  assert.equal(notFoundRes.status, 400);
  assert.equal(notFoundRes.body.code, 'PRODUCT_UNAVAILABLE');

  // 2. Variant SKU not found on product
  Product.findOne = () => ({
    lean: async () => ({
      _id: mockProdId,
      isActive: true,
      isDeleted: false,
      variants: [{ sku: 'SKU-EXIST', stock: 10 }],
    }),
  });

  const variantNotFoundRes = await request(app)
    .post('/api/v1/cart/items')
    .set('Authorization', authHeader)
    .send({
      productId: mockProdId.toString(),
      variantSku: 'SKU-WRONG',
      quantity: 1,
    });
  assert.equal(variantNotFoundRes.status, 400);
  assert.equal(variantNotFoundRes.body.code, 'VARIANT_NOT_FOUND');

  // 3. Requested quantity exceeds stock
  Product.findOne = () => ({
    lean: async () => ({
      _id: mockProdId,
      isActive: true,
      isDeleted: false,
      variants: [{ sku: 'SKU-LOW', stock: 2 }],
    }),
  });

  const insufficientStockRes = await request(app)
    .post('/api/v1/cart/items')
    .set('Authorization', authHeader)
    .send({
      productId: mockProdId.toString(),
      variantSku: 'SKU-LOW',
      quantity: 5,
    });
  assert.equal(insufficientStockRes.status, 400);
  assert.equal(insufficientStockRes.body.code, 'INSUFFICIENT_STOCK');

  restoreAllMocks();
});

test('POST /api/v1/cart/items successfully adds new item and increments existing item without storing prices', async () => {
  setupUserAuthMock();

  const prodId = new mongoose.Types.ObjectId();
  const itemId = new mongoose.Types.ObjectId();
  const variantSku = 'MSH-COT-BLU-M';

  const mockProduct = {
    _id: prodId,
    title: 'Pure Cotton Handloom Shirt',
    slug: 'pure-cotton-handloom-shirt',
    basePrice: 199900,
    discountPrice: 149900,
    isActive: true,
    isDeleted: false,
    imageKeys: ['products/prod-img-00000000-0000-0000-0000-000000000001-large.webp'],
    variants: [
      {
        sku: variantSku,
        size: 'M',
        color: 'Sky Blue',
        colorHex: '#87CEEB',
        stock: 25,
      },
    ],
  };

  Product.findOne = () => ({ lean: async () => mockProduct });
  Product.find = () => ({ lean: async () => [mockProduct] });
  Cart.updateOne = async () => ({ acknowledged: true });

  // 1. Initial add: new line
  const inMemoryCart = {
    user: userId,
    items: [],
  };

  Cart.findOne = () => ({ lean: async () => inMemoryCart });
  Cart.findOneAndUpdate = async (_query, update) => {
    if (update.$push) {
      const pushed = update.$push.items;
      inMemoryCart.items = [{ _id: itemId, ...pushed }];
      return inMemoryCart;
    }
    if (update.$inc) {
      inMemoryCart.items[0].quantity += update.$inc['items.$.quantity'];
      return inMemoryCart;
    }
    return inMemoryCart;
  };

  const addRes = await request(app)
    .post('/api/v1/cart/items')
    .set('Authorization', authHeader)
    .send({
      productId: prodId.toString(),
      variantSku,
      quantity: 2,
    });

  assert.equal(addRes.status, 200);
  assert.equal(addRes.body.success, true);
  const cartData = addRes.body.data.cart;
  assert.equal(cartData.items.length, 1);
  assert.equal(cartData.items[0].variantSku, variantSku);
  assert.equal(cartData.items[0].quantity, 2);
  assert.equal(cartData.items[0].pricing.unitPricePaise, 149900);
  assert.equal(cartData.items[0].pricing.lineTotalPaise, 299800);
  assert.equal(cartData.summary.subtotalPaise, 299800);
  assert.equal(cartData.summary.totalItems, 2);

  // Assert stored item in database has NO price, discount, or title fields
  const storedItem = inMemoryCart.items[0];
  assert.equal(storedItem.price, undefined);
  assert.equal(storedItem.unitPrice, undefined);
  assert.equal(storedItem.title, undefined);
  assert.equal(storedItem.discountPrice, undefined);

  // 2. Increment line quantity
  const incRes = await request(app)
    .post('/api/v1/cart/items')
    .set('Authorization', authHeader)
    .send({
      productId: prodId.toString(),
      variantSku,
      quantity: 3,
    });

  assert.equal(incRes.status, 200);
  assert.equal(incRes.body.data.cart.items[0].quantity, 5);
  assert.equal(incRes.body.data.cart.summary.totalItems, 5);
  assert.equal(incRes.body.data.cart.summary.subtotalPaise, 149900 * 5);

  restoreAllMocks();
});

test('Line quantity limit (10) and distinct lines limit (30) are strictly enforced', async () => {
  setupUserAuthMock();

  const prodId = new mongoose.Types.ObjectId();
  const mockProduct = {
    _id: prodId,
    title: 'Test Garment',
    slug: 'test-garment',
    basePrice: 100000,
    isActive: true,
    isDeleted: false,
    variants: [{ sku: 'SKU-TEST', stock: 100 }],
  };

  Product.findOne = () => ({ lean: async () => mockProduct });
  Product.find = () => ({ lean: async () => [mockProduct] });
  Cart.updateOne = async () => ({ acknowledged: true });

  // A. Line quantity limit exceeded
  const cartWith8Items = {
    user: userId,
    items: [
      {
        _id: new mongoose.Types.ObjectId(),
        product: prodId,
        variantSku: 'SKU-TEST',
        quantity: 8,
      },
    ],
  };

  Cart.findOne = () => ({ lean: async () => cartWith8Items });

  const lineExceedRes = await request(app)
    .post('/api/v1/cart/items')
    .set('Authorization', authHeader)
    .send({
      productId: prodId.toString(),
      variantSku: 'SKU-TEST',
      quantity: 3, // 8 + 3 = 11 > MAX_QUANTITY_PER_LINE
    });

  assert.equal(lineExceedRes.status, 400);
  assert.equal(lineExceedRes.body.code, 'LINE_QUANTITY_LIMIT_EXCEEDED');

  // B. Distinct lines limit (30) exceeded
  const items30 = Array.from({ length: MAX_DISTINCT_LINES }, (_, i) => ({
    _id: new mongoose.Types.ObjectId(),
    product: prodId,
    variantSku: `SKU-LINE-${i}`,
    quantity: 1,
  }));

  const fullCart = {
    user: userId,
    items: items30,
  };

  Cart.findOne = () => ({ lean: async () => fullCart });

  const capacityExceedRes = await request(app)
    .post('/api/v1/cart/items')
    .set('Authorization', authHeader)
    .send({
      productId: prodId.toString(),
      variantSku: 'SKU-LINE-NEW',
      quantity: 1,
    });

  assert.equal(capacityExceedRes.status, 400);
  assert.equal(capacityExceedRes.body.code, 'CART_CAPACITY_EXCEEDED');

  restoreAllMocks();
});

test('PATCH /api/v1/cart/items/:itemId updates quantity with dynamic stock check', async () => {
  setupUserAuthMock();

  const prodId = new mongoose.Types.ObjectId();
  const itemId = new mongoose.Types.ObjectId();
  const variantSku = 'MSH-COT-BLU-L';

  const mockProduct = {
    _id: prodId,
    title: 'Pure Linen Shirt',
    slug: 'pure-linen-shirt',
    basePrice: 200000,
    isActive: true,
    isDeleted: false,
    variants: [{ sku: variantSku, size: 'L', stock: 5 }],
  };

  const inMemoryCart = {
    user: userId,
    items: [{ _id: itemId, product: prodId, variantSku, quantity: 2 }],
  };

  Product.findOne = () => ({ lean: async () => mockProduct });
  Product.find = () => ({ lean: async () => [mockProduct] });
  Cart.findOne = () => ({ lean: async () => inMemoryCart });

  // Stock check failure
  const stockFailRes = await request(app)
    .patch(`/api/v1/cart/items/${itemId.toString()}`)
    .set('Authorization', authHeader)
    .send({ quantity: 6 }); // Stock is 5
  assert.equal(stockFailRes.status, 400);
  assert.equal(stockFailRes.body.code, 'INSUFFICIENT_STOCK');

  // Stock check pass
  Cart.findOneAndUpdate = async () => {
    inMemoryCart.items[0].quantity = 4;
    return inMemoryCart;
  };

  const successRes = await request(app)
    .patch(`/api/v1/cart/items/${itemId.toString()}`)
    .set('Authorization', authHeader)
    .send({ quantity: 4 });

  assert.equal(successRes.status, 200);
  assert.equal(successRes.body.data.cart.items[0].quantity, 4);
  assert.equal(successRes.body.data.cart.summary.subtotalPaise, 800000);

  // Non-existent item yields 404
  const notFoundRes = await request(app)
    .patch(`/api/v1/cart/items/${new mongoose.Types.ObjectId().toString()}`)
    .set('Authorization', authHeader)
    .send({ quantity: 1 });
  assert.equal(notFoundRes.status, 404);
  assert.equal(notFoundRes.body.code, 'CART_ITEM_NOT_FOUND');

  restoreAllMocks();
});

test('DELETE /api/v1/cart/items/:itemId removes item and DELETE /api/v1/cart clears cart', async () => {
  setupUserAuthMock();

  const prodId = new mongoose.Types.ObjectId();
  const itemId = new mongoose.Types.ObjectId();

  const mockProduct = {
    _id: prodId,
    title: 'Denim Jeans',
    slug: 'denim-jeans',
    basePrice: 150000,
    isActive: true,
    isDeleted: false,
    variants: [{ sku: 'JNS-32', stock: 10 }],
  };

  const inMemoryCart = {
    user: userId,
    items: [
      {
        _id: itemId,
        product: prodId,
        variantSku: 'JNS-32',
        quantity: 2,
      },
    ],
  };

  Product.find = () => ({ lean: async () => [mockProduct] });
  Cart.findOne = () => ({ lean: async () => inMemoryCart });
  Cart.findOneAndUpdate = async (_query, update) => {
    if (update.$pull) {
      inMemoryCart.items = inMemoryCart.items.filter(
        (i) => i._id.toString() !== update.$pull.items._id.toString(),
      );
      return inMemoryCart;
    }
    if (update.$set) {
      inMemoryCart.items = [];
      return inMemoryCart;
    }
    return inMemoryCart;
  };

  // 1. Remove item
  const removeRes = await request(app)
    .delete(`/api/v1/cart/items/${itemId.toString()}`)
    .set('Authorization', authHeader);

  assert.equal(removeRes.status, 200);
  assert.equal(removeRes.body.data.cart.items.length, 0);
  assert.equal(removeRes.body.data.cart.summary.subtotalPaise, 0);

  // 2. Remove again -> 404
  Cart.findOneAndUpdate = async () => null;
  const notFoundRes = await request(app)
    .delete(`/api/v1/cart/items/${itemId.toString()}`)
    .set('Authorization', authHeader);
  assert.equal(notFoundRes.status, 404);
  assert.equal(notFoundRes.body.code, 'CART_ITEM_NOT_FOUND');

  // 3. Clear entire cart
  Cart.findOneAndUpdate = async () => {
    inMemoryCart.items = [];
    return inMemoryCart;
  };

  const clearRes = await request(app).delete('/api/v1/cart').set('Authorization', authHeader);

  assert.equal(clearRes.status, 200);
  assert.equal(clearRes.body.data.cart.items.length, 0);
  assert.equal(clearRes.body.data.cart.summary.totalItems, 0);

  restoreAllMocks();
});

test('Live pricing handles variant price override and detects out-of-stock items', async () => {
  setupUserAuthMock();

  const prodAId = new mongoose.Types.ObjectId();
  const prodBId = new mongoose.Types.ObjectId();
  const itemAId = new mongoose.Types.ObjectId();
  const itemBId = new mongoose.Types.ObjectId();

  const prodA = {
    _id: prodAId,
    title: 'Silk Saree Festive',
    slug: 'silk-saree-festive',
    basePrice: 500000,
    discountPrice: 400000,
    isActive: true,
    isDeleted: false,
    variants: [
      {
        sku: 'SAR-GOLD',
        stock: 10,
        priceOverride: {
          basePrice: 600000,
          discountPrice: 450000, // Variant specific discount price
        },
      },
    ],
  };

  const prodB = {
    _id: prodBId,
    title: 'Out of Stock Kurta',
    slug: 'out-of-stock-kurta',
    basePrice: 150000,
    isActive: true,
    isDeleted: false,
    variants: [
      {
        sku: 'KUR-OUT',
        stock: 0, // Out of stock!
      },
    ],
  };

  const cartWith2Items = {
    user: userId,
    items: [
      { _id: itemAId, product: prodAId, variantSku: 'SAR-GOLD', quantity: 1 },
      { _id: itemBId, product: prodBId, variantSku: 'KUR-OUT', quantity: 2 },
    ],
  };

  Cart.findOne = () => ({ lean: async () => cartWith2Items });
  Product.find = () => ({ lean: async () => [prodA, prodB] });

  const res = await request(app).get('/api/v1/cart').set('Authorization', authHeader);

  assert.equal(res.status, 200);
  const cart = res.body.data.cart;
  assert.equal(cart.items.length, 2);

  // Item A: variant price override applied
  const itemA = cart.items.find((i) => i.variantSku === 'SAR-GOLD');
  assert.equal(itemA.pricing.unitPricePaise, 450000);
  assert.equal(itemA.pricing.originalPricePaise, 600000);
  assert.equal(itemA.isAvailable, true);

  // Item B: out of stock
  const itemB = cart.items.find((i) => i.variantSku === 'KUR-OUT');
  assert.equal(itemB.isAvailable, false);
  assert.equal(itemB.unavailableReason, 'Out of stock');

  // Summary excludes unavailable item total and flags hasUnavailableItems
  assert.equal(cart.summary.hasUnavailableItems, true);
  assert.equal(cart.summary.allStockAvailable, false);
  assert.equal(cart.summary.subtotalPaise, 450000); // Only item A is counted

  restoreAllMocks();
});
