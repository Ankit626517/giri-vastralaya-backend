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
const { default: Wishlist } = await import('../../src/models/wishlist-model.js');
const { createAccessToken } = await import('../../src/utils/token.js');
const { MAX_WISHLIST_ITEMS } = await import('../../src/services/wishlist-service.js');

const userId = new mongoose.Types.ObjectId();
const testUser = {
  _id: userId,
  id: userId.toString(),
  name: 'Wishlist Tester',
  email: 'wishlist.tester@example.test',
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
const originalWishlistFindOne = Wishlist.findOne;
const originalWishlistUpdateOne = Wishlist.updateOne;
const originalWishlistFindOneAndUpdate = Wishlist.findOneAndUpdate;
const originalCartFindOne = Cart.findOne;
const originalCartUpdateOne = Cart.updateOne;
const originalCartFindOneAndUpdate = Cart.findOneAndUpdate;

const restoreAllMocks = () => {
  User.findOne = originalUserFindOne;
  User.findById = originalUserFindById;
  Product.findOne = originalProductFindOne;
  Product.find = originalProductFind;
  Wishlist.findOne = originalWishlistFindOne;
  Wishlist.updateOne = originalWishlistUpdateOne;
  Wishlist.findOneAndUpdate = originalWishlistFindOneAndUpdate;
  Cart.findOne = originalCartFindOne;
  Cart.updateOne = originalCartUpdateOne;
  Cart.findOneAndUpdate = originalCartFindOneAndUpdate;
};

const setupUserAuthMock = () => {
  User.findOne = async () => testUser;
  User.findById = () => ({
    select: () => testUser,
  });
  Wishlist.findOne = () => ({
    lean: async () => ({
      user: userId,
      products: [],
    }),
  });
  Wishlist.updateOne = async () => ({ acknowledged: true });
};

test.after(() => {
  restoreAllMocks();
});

test('Wishlist routes require authentication', async () => {
  const getRes = await request(app).get('/api/v1/wishlist');
  assert.equal(getRes.status, 401);
  assert.equal(getRes.body.code, 'AUTHENTICATION_REQUIRED');

  const postRes = await request(app).post('/api/v1/wishlist/products').send({});
  assert.equal(postRes.status, 401);

  const deleteRes = await request(app).delete('/api/v1/wishlist/products/507f1f77bcf86cd799439011');
  assert.equal(deleteRes.status, 401);

  const moveRes = await request(app).post('/api/v1/wishlist/move-to-cart').send({});
  assert.equal(moveRes.status, 401);
});

test('POST /api/v1/wishlist/products validates input strictly', async () => {
  setupUserAuthMock();

  // Missing productId
  const missingRes = await request(app)
    .post('/api/v1/wishlist/products')
    .set('Authorization', authHeader)
    .send({});
  assert.equal(missingRes.status, 400);
  assert.equal(missingRes.body.code, 'VALIDATION_ERROR');

  // Invalid ObjectId format
  const invalidRes = await request(app)
    .post('/api/v1/wishlist/products')
    .set('Authorization', authHeader)
    .send({ productId: 'invalid-id' });
  assert.equal(invalidRes.status, 400);

  // Unknown extra field rejected
  const extraRes = await request(app)
    .post('/api/v1/wishlist/products')
    .set('Authorization', authHeader)
    .send({
      productId: '507f1f77bcf86cd799439011',
      extra: true,
    });
  assert.equal(extraRes.status, 400);
  assert.equal(extraRes.body.code, 'VALIDATION_ERROR');

  restoreAllMocks();
});

test('GET /api/v1/wishlist returns empty list when user has no items', async () => {
  setupUserAuthMock();
  Wishlist.findOne = () => ({ lean: async () => null });

  const res = await request(app).get('/api/v1/wishlist').set('Authorization', authHeader);

  assert.equal(res.status, 200);
  assert.equal(res.body.success, true);
  assert.deepEqual(res.body.data.wishlist.items, []);
  assert.equal(res.body.data.wishlist.totalItems, 0);

  restoreAllMocks();
});

test('POST /api/v1/wishlist/products rejects unavailable or deleted products', async () => {
  setupUserAuthMock();
  const fakeId = new mongoose.Types.ObjectId();

  Product.findOne = () => ({ lean: async () => null });

  const res = await request(app)
    .post('/api/v1/wishlist/products')
    .set('Authorization', authHeader)
    .send({ productId: fakeId.toString() });

  assert.equal(res.status, 400);
  assert.equal(res.body.code, 'PRODUCT_UNAVAILABLE');

  restoreAllMocks();
});

test('POST /api/v1/wishlist/products adds product to wishlist and GET resolves product cards', async () => {
  setupUserAuthMock();
  const prodId = new mongoose.Types.ObjectId();

  const mockProduct = {
    _id: prodId,
    title: 'Festive Banarasi Silk Saree',
    slug: 'festive-banarasi-silk-saree',
    basePrice: 500000,
    discountPrice: 399900,
    isActive: true,
    isDeleted: false,
    imageKeys: ['products/prod-img-00000000-0000-0000-0000-000000000001-large.webp'],
    variants: [{ sku: 'BAN-RED-FREE', stock: 12 }],
  };

  Product.findOne = () => ({ lean: async () => mockProduct });
  Product.find = () => ({ lean: async () => [mockProduct] });

  const inMemoryWishlist = {
    user: userId,
    products: [{ product: prodId, addedAt: new Date() }],
  };

  Wishlist.findOne = () => ({ lean: async () => inMemoryWishlist });
  Wishlist.findOneAndUpdate = async () => inMemoryWishlist;

  const res = await request(app)
    .post('/api/v1/wishlist/products')
    .set('Authorization', authHeader)
    .send({ productId: prodId.toString() });

  assert.equal(res.status, 200);
  assert.equal(res.body.data.wishlist.items.length, 1);
  assert.equal(res.body.data.wishlist.items[0].product.title, 'Festive Banarasi Silk Saree');
  assert.equal(res.body.data.wishlist.items[0].product.effectivePricePaise, 399900);
  assert.equal(res.body.data.wishlist.items[0].product.discountPercent, 20);
  assert.equal(res.body.data.wishlist.items[0].product.inStock, true);

  restoreAllMocks();
});

test('Wishlist enforces maximum capacity limit of 100 items', async () => {
  setupUserAuthMock();
  const prodId = new mongoose.Types.ObjectId();

  Product.findOne = () => ({
    lean: async () => ({ _id: prodId, isActive: true, isDeleted: false }),
  });

  // 100 items already in wishlist
  const fullProducts = Array.from({ length: MAX_WISHLIST_ITEMS }, () => ({
    product: new mongoose.Types.ObjectId(),
    addedAt: new Date(),
  }));

  Wishlist.findOne = () => ({
    lean: async () => ({
      user: userId,
      products: fullProducts,
    }),
  });

  const res = await request(app)
    .post('/api/v1/wishlist/products')
    .set('Authorization', authHeader)
    .send({ productId: prodId.toString() });

  assert.equal(res.status, 400);
  assert.equal(res.body.code, 'WISHLIST_CAPACITY_EXCEEDED');

  restoreAllMocks();
});

test('DELETE /api/v1/wishlist/products/:productId removes item from wishlist', async () => {
  setupUserAuthMock();
  const prodId = new mongoose.Types.ObjectId();

  const emptyWishlist = {
    user: userId,
    products: [],
  };

  Wishlist.findOneAndUpdate = async () => emptyWishlist;
  Wishlist.findOne = () => ({ lean: async () => emptyWishlist });

  const res = await request(app)
    .delete(`/api/v1/wishlist/products/${prodId.toString()}`)
    .set('Authorization', authHeader);

  assert.equal(res.status, 200);
  assert.equal(res.body.data.wishlist.items.length, 0);

  restoreAllMocks();
});

test('POST /api/v1/wishlist/move-to-cart adds item to cart and removes from wishlist', async () => {
  setupUserAuthMock();
  const prodId = new mongoose.Types.ObjectId();
  const variantSku = 'MOVE-SKU-01';

  const mockProduct = {
    _id: prodId,
    title: 'Pure Linen Shirt',
    slug: 'pure-linen-shirt',
    basePrice: 150000,
    isActive: true,
    isDeleted: false,
    variants: [{ sku: variantSku, stock: 10 }],
  };

  Product.findOne = () => ({ lean: async () => mockProduct });
  Product.find = () => ({ lean: async () => [mockProduct] });

  Cart.findOne = () => ({ lean: async () => ({ user: userId, items: [] }) });
  Cart.updateOne = async () => ({ acknowledged: true });
  Cart.findOneAndUpdate = async () => ({
    user: userId,
    items: [{ product: prodId, variantSku, quantity: 1 }],
  });

  Wishlist.findOneAndUpdate = async () => ({ user: userId, products: [] });
  Wishlist.findOne = () => ({ lean: async () => ({ user: userId, products: [] }) });

  const res = await request(app)
    .post('/api/v1/wishlist/move-to-cart')
    .set('Authorization', authHeader)
    .send({
      productId: prodId.toString(),
      variantSku,
      quantity: 1,
    });

  assert.equal(res.status, 200);
  assert.ok(res.body.data.cart);
  assert.ok(res.body.data.wishlist);
  assert.equal(res.body.data.wishlist.items.length, 0);

  restoreAllMocks();
});
