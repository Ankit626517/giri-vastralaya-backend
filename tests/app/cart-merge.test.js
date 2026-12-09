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
  name: 'Cart Merge Tester',
  email: 'cart.merge@example.test',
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

test('POST /api/v1/cart/merge requires authentication', async () => {
  const res = await request(app).post('/api/v1/cart/merge').send({ items: [] });
  assert.equal(res.status, 401);
  assert.equal(res.body.code, 'AUTHENTICATION_REQUIRED');
});

test('POST /api/v1/cart/merge validates request body strictly', async () => {
  setupUserAuthMock();

  // Missing items field
  const missingRes = await request(app)
    .post('/api/v1/cart/merge')
    .set('Authorization', authHeader)
    .send({});
  assert.equal(missingRes.status, 400);

  // Invalid ObjectId in items
  const invalidIdRes = await request(app)
    .post('/api/v1/cart/merge')
    .set('Authorization', authHeader)
    .send({
      items: [{ productId: 'bad-id', variantSku: 'SKU-01', quantity: 1 }],
    });
  assert.equal(invalidIdRes.status, 400);

  // Invalid quantity (0 or > 10)
  const invalidQtyRes = await request(app)
    .post('/api/v1/cart/merge')
    .set('Authorization', authHeader)
    .send({
      items: [
        {
          productId: '507f1f77bcf86cd799439011',
          variantSku: 'SKU-01',
          quantity: 15,
        },
      ],
    });
  assert.equal(invalidQtyRes.status, 400);

  restoreAllMocks();
});

test('POST /api/v1/cart/merge with empty items returns existing cart', async () => {
  setupUserAuthMock();

  const res = await request(app)
    .post('/api/v1/cart/merge')
    .set('Authorization', authHeader)
    .send({ items: [] });

  assert.equal(res.status, 200);
  assert.equal(res.body.success, true);
  assert.equal(res.body.data.mergeSummary.mergedLines, 0);
  assert.equal(res.body.data.mergeSummary.updatedLines, 0);

  restoreAllMocks();
});

test('POST /api/v1/cart/merge adds new line and skips out-of-stock or missing items with warnings', async () => {
  setupUserAuthMock();

  const prod1Id = new mongoose.Types.ObjectId();
  const prod2Id = new mongoose.Types.ObjectId();
  const prod3Id = new mongoose.Types.ObjectId();

  const validProduct = {
    _id: prod1Id,
    title: 'Handloom Cotton Kurta',
    slug: 'handloom-cotton-kurta',
    basePrice: 150000,
    isActive: true,
    isDeleted: false,
    variants: [{ sku: 'KURTA-M', stock: 10 }],
  };

  const oosProduct = {
    _id: prod2Id,
    title: 'Out of Stock Sherwani',
    slug: 'out-of-stock-sherwani',
    basePrice: 800000,
    isActive: true,
    isDeleted: false,
    variants: [{ sku: 'SHERWANI-XL', stock: 0 }],
  };

  Product.find = () => ({
    lean: async () => [validProduct, oosProduct],
  });

  const inMemoryCart = {
    user: userId,
    items: [],
  };

  Cart.findOne = () => ({ lean: async () => inMemoryCart });
  Cart.findOneAndUpdate = async (_query, update) => {
    if (update.$push) {
      inMemoryCart.items.push({
        _id: new mongoose.Types.ObjectId(),
        ...update.$push.items,
      });
      return inMemoryCart;
    }
    return inMemoryCart;
  };

  const res = await request(app)
    .post('/api/v1/cart/merge')
    .set('Authorization', authHeader)
    .send({
      items: [
        { productId: prod1Id.toString(), variantSku: 'KURTA-M', quantity: 2 },
        { productId: prod2Id.toString(), variantSku: 'SHERWANI-XL', quantity: 1 },
        { productId: prod3Id.toString(), variantSku: 'NONE-SKU', quantity: 1 }, // missing from DB
      ],
    });

  assert.equal(res.status, 200);
  assert.equal(res.body.data.mergeSummary.mergedLines, 1);
  assert.equal(res.body.data.mergeSummary.skippedLines, 2);
  assert.equal(res.body.data.mergeSummary.warnings.length, 2);

  restoreAllMocks();
});

test('POST /api/v1/cart/merge increments quantity for existing lines capped at max line limit', async () => {
  setupUserAuthMock();

  const prodId = new mongoose.Types.ObjectId();
  const existingItemId = new mongoose.Types.ObjectId();
  const variantSku = 'JEANS-32';

  const product = {
    _id: prodId,
    title: 'Slim Fit Denim',
    slug: 'slim-fit-denim',
    basePrice: 249900,
    isActive: true,
    isDeleted: false,
    variants: [{ sku: variantSku, stock: 25 }],
  };

  Product.find = () => ({
    lean: async () => [product],
  });

  const inMemoryCart = {
    user: userId,
    items: [{ _id: existingItemId, product: prodId, variantSku, quantity: 7 }],
  };

  Cart.findOne = () => ({ lean: async () => inMemoryCart });
  Cart.updateOne = async (_query, update) => {
    if (update.$set) {
      inMemoryCart.items[0].quantity = update.$set['items.$.quantity'];
    }
    return { acknowledged: true };
  };

  // Guest had 5 units of same SKU -> 7 + 5 = 12, but capped at MAX_QUANTITY_PER_LINE (10)
  const res = await request(app)
    .post('/api/v1/cart/merge')
    .set('Authorization', authHeader)
    .send({
      items: [{ productId: prodId.toString(), variantSku, quantity: 5 }],
    });

  assert.equal(res.status, 200);
  assert.equal(res.body.data.mergeSummary.updatedLines, 1);
  assert.equal(inMemoryCart.items[0].quantity, 10);

  restoreAllMocks();
});

test('POST /api/v1/cart/merge stops adding distinct lines when 30-line capacity is reached', async () => {
  setupUserAuthMock();

  const prodId = new mongoose.Types.ObjectId();
  const product = {
    _id: prodId,
    title: 'Test Product',
    slug: 'test-product',
    basePrice: 100000,
    isActive: true,
    isDeleted: false,
    variants: [{ sku: 'SKU-EXTRA', stock: 10 }],
  };

  Product.find = () => ({ lean: async () => [product] });

  // 30 items already in cart
  const fullItems = Array.from({ length: MAX_DISTINCT_LINES }, (_, i) => ({
    _id: new mongoose.Types.ObjectId(),
    product: prodId,
    variantSku: `SKU-EXISTING-${i}`,
    quantity: 1,
  }));

  const fullCart = {
    user: userId,
    items: fullItems,
  };

  Cart.findOne = () => ({ lean: async () => fullCart });

  const res = await request(app)
    .post('/api/v1/cart/merge')
    .set('Authorization', authHeader)
    .send({
      items: [{ productId: prodId.toString(), variantSku: 'SKU-EXTRA', quantity: 1 }],
    });

  assert.equal(res.status, 200);
  assert.equal(res.body.data.mergeSummary.mergedLines, 0);
  assert.equal(res.body.data.mergeSummary.skippedLines, 1);
  assert.equal(res.body.data.mergeSummary.warnings[0].reason.includes('capacity'), true);

  restoreAllMocks();
});

test('POST /api/v1/cart/merge pre-consolidates duplicate SKUs within one guest payload', async () => {
  setupUserAuthMock();

  const prodId = new mongoose.Types.ObjectId();
  const variantSku = 'CONSOLIDATE-SKU-01';

  const product = {
    _id: prodId,
    title: 'Consolidated Shirt',
    slug: 'consolidated-shirt',
    basePrice: 100000,
    isActive: true,
    isDeleted: false,
    variants: [{ sku: variantSku, stock: 20 }],
  };

  Product.find = () => ({ lean: async () => [product] });

  const inMemoryCart = {
    user: userId,
    items: [],
  };

  Cart.findOne = () => ({ lean: async () => inMemoryCart });
  Cart.findOneAndUpdate = async (_query, update) => {
    if (update.$push) {
      inMemoryCart.items.push({
        _id: new mongoose.Types.ObjectId(),
        ...update.$push.items,
      });
      return inMemoryCart;
    }
    return inMemoryCart;
  };

  // Duplicate entries for CONSOLIDATE-SKU-01 (3 units + 4 units = 7 units)
  const res = await request(app)
    .post('/api/v1/cart/merge')
    .set('Authorization', authHeader)
    .send({
      items: [
        { productId: prodId.toString(), variantSku, quantity: 3 },
        { productId: prodId.toString(), variantSku, quantity: 4 },
      ],
    });

  assert.equal(res.status, 200);
  assert.equal(res.body.data.mergeSummary.mergedLines, 1);
  assert.equal(inMemoryCart.items.length, 1);
  assert.equal(inMemoryCart.items[0].quantity, 7);

  restoreAllMocks();
});

test('POST /api/v1/cart/merge skips lines already at maximum quantity (10) with clear warning', async () => {
  setupUserAuthMock();

  const prodId = new mongoose.Types.ObjectId();
  const existingItemId = new mongoose.Types.ObjectId();
  const variantSku = 'MAX-SKU-01';

  const product = {
    _id: prodId,
    title: 'Max Quantity Shirt',
    slug: 'max-quantity-shirt',
    basePrice: 100000,
    isActive: true,
    isDeleted: false,
    variants: [{ sku: variantSku, stock: 20 }],
  };

  Product.find = () => ({ lean: async () => [product] });

  const inMemoryCart = {
    user: userId,
    items: [{ _id: existingItemId, product: prodId, variantSku, quantity: 10 }],
  };

  Cart.findOne = () => ({ lean: async () => inMemoryCart });

  // Guest attempts to merge 2 units into a line that is already at 10
  const res = await request(app)
    .post('/api/v1/cart/merge')
    .set('Authorization', authHeader)
    .send({
      items: [{ productId: prodId.toString(), variantSku, quantity: 2 }],
    });

  assert.equal(res.status, 200);
  assert.equal(res.body.data.mergeSummary.updatedLines, 0);
  assert.equal(res.body.data.mergeSummary.skippedLines, 1);
  assert.equal(res.body.data.mergeSummary.warnings[0].reason.includes('maximum quantity'), true);

  restoreAllMocks();
});
