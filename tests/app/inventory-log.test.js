import assert from 'node:assert/strict';
import test from 'node:test';

import mongoose from 'mongoose';
import request from 'supertest';

process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = 'test-jwt-secret-that-is-at-least-32-chars-long';
process.env.JWT_REFRESH_SECRET = 'test-jwt-refresh-secret-at-least-32-chars-long';
process.env.RATE_LIMIT_MAX_REQUESTS = '1000';
process.env.ADMIN_UPLOAD_RATE_LIMIT_MAX_REQUESTS = '1000';

const { default: app } = await import('../../src/app/app.js');
const { default: InventoryLog } = await import('../../src/models/inventory-log-model.js');
const { default: Product } = await import('../../src/models/product-model.js');
const { default: Category } = await import('../../src/models/category-model.js');
const { default: ProcessedImage } = await import('../../src/models/processed-image-model.js');
const { default: User } = await import('../../src/models/user-model.js');
const { createAccessToken } = await import('../../src/utils/token.js');
const { createProduct } = await import('../../src/services/product-admin-service.js');
const { updateVariantStock, applyProductVariantStockUpdate } =
  await import('../../src/services/product-stock-service.js');

const adminId = '507f191e810c19729de860ea';
const customerId = '507f191e810c19729de860eb';

const adminUser = {
  _id: adminId,
  id: adminId,
  name: 'Admin User',
  email: 'admin@example.test',
  role: 'admin',
  blocked: false,
  isDeleted: false,
  emailVerified: true,
};

const customerUser = {
  _id: customerId,
  id: customerId,
  name: 'Customer User',
  email: 'customer@example.test',
  role: 'user',
  blocked: false,
  isDeleted: false,
  emailVerified: true,
};

const adminToken = createAccessToken(adminUser);
const customerToken = createAccessToken(customerUser);

const originalUserFindOne = User.findOne;
const originalCategoryFindOne = Category.findOne;
const originalCategoryCountDocuments = Category.countDocuments;
const originalProcessedImageFind = ProcessedImage.find;
const originalProcessedImageUpdateMany = ProcessedImage.updateMany;
const originalProductFindOne = Product.findOne;
const originalProductFindOneAndUpdate = Product.findOneAndUpdate;
const originalProductSave = Product.prototype.save;
const originalInventoryLogCreate = InventoryLog.create;
const originalInventoryLogFind = InventoryLog.find;
const originalInventoryLogCountDocuments = InventoryLog.countDocuments;

test.beforeEach(() => {
  User.findOne = async () => adminUser;
  Category.findOne = async () => ({ _id: '507f191e810c19729de860aa', isActive: true });
  Category.countDocuments = async () => 0;
  Product.findOne = async () => null;
  Product.prototype.save = async function () {
    return this;
  };
  ProcessedImage.find = () => ({
    lean: async () => [
      {
        key: 'products/prod-img-11111111-1111-1111-1111-111111111111-large.webp',
        profile: 'product',
        width: 1200,
        height: 1600,
        format: 'webp',
      },
    ],
  });
  ProcessedImage.updateMany = async () => ({ modifiedCount: 1 });
});

test.after(() => {
  User.findOne = originalUserFindOne;
  Category.findOne = originalCategoryFindOne;
  Category.countDocuments = originalCategoryCountDocuments;
  ProcessedImage.find = originalProcessedImageFind;
  ProcessedImage.updateMany = originalProcessedImageUpdateMany;
  Product.findOne = originalProductFindOne;
  Product.findOneAndUpdate = originalProductFindOneAndUpdate;
  Product.prototype.save = originalProductSave;
  InventoryLog.create = originalInventoryLogCreate;
  InventoryLog.find = originalInventoryLogFind;
  InventoryLog.countDocuments = originalInventoryLogCountDocuments;
});

// 1. Inventory log written on product create with reason 'initial'
test('Inventory log is written with reason initial when a product with variants is created', async () => {
  const createdLogs = [];
  InventoryLog.create = async (entries) => {
    createdLogs.push(...entries);
    return entries;
  };

  const productData = {
    title: 'Test Handloom Saree',
    category: '507f191e810c19729de860aa',
    gender: 'women',
    fabric: 'Silk',
    fit: 'regular',
    hsnCode: '5007',
    basePrice: 499900,
    description: 'Authentic silk saree with traditional border.',
    imageKeys: ['products/prod-img-11111111-1111-1111-1111-111111111111-large.webp'],
    variants: [
      { sku: 'TEST-SKU-001', size: 'FREE', color: 'Red', colorHex: '#FF0000', stock: 15 },
      { sku: 'TEST-SKU-002', size: 'FREE', color: 'Blue', colorHex: '#0000FF', stock: 20 },
    ],
    adminId,
  };

  const product = await createProduct(productData);
  assert.ok(product);
  assert.equal(createdLogs.length, 2, 'Must create 2 inventory log entries for the 2 variants');
  assert.equal(createdLogs[0].reason, 'initial');
  assert.equal(createdLogs[0].beforeStock, 0);
  assert.equal(createdLogs[0].afterStock, 15);
  assert.equal(createdLogs[0].changeAmount, 15);
  assert.equal(createdLogs[1].afterStock, 20);
});

// 2. Inventory log written on manual variant stock adjustment
test('Inventory log is written with reason manual when variant stock is updated', async () => {
  const createdLogs = [];
  InventoryLog.create = async (entries) => {
    createdLogs.push(...entries);
    return entries;
  };

  const mockProduct = {
    _id: '607f1f77bcf86cd799439001',
    variants: [
      {
        _id: '607f1f77bcf86cd799439002',
        sku: 'TEST-SKU-ADJ',
        stock: 10,
      },
    ],
  };
  mockProduct.variants.id = (id) => mockProduct.variants.find((v) => v._id === id);

  Product.findOne = async () => mockProduct;
  Product.findOneAndUpdate = async (_filter, update, options) => {
    const preDoc = {
      _id: mockProduct._id,
      variants: [
        {
          _id: mockProduct.variants[0]._id,
          sku: mockProduct.variants[0].sku,
          stock: mockProduct.variants[0].stock,
        },
      ],
    };
    preDoc.variants.id = (id) => preDoc.variants.find((v) => v._id === id);
    if (update.$inc?.['variants.$.stock'] !== undefined) {
      mockProduct.variants[0].stock += update.$inc['variants.$.stock'];
    }
    return options?.returnDocument === 'before' ? preDoc : mockProduct;
  };

  const result = await updateVariantStock({
    productId: mockProduct._id,
    variantId: mockProduct.variants[0]._id,
    adjustment: 5,
    reason: 'manual',
    adminId,
    notes: 'Restocked from warehouse',
  });

  assert.ok(result);
  assert.equal(createdLogs.length, 1);
  const log = createdLogs[0];
  assert.equal(log.sku, 'TEST-SKU-ADJ');
  assert.equal(log.changeAmount, 5);
  assert.equal(log.beforeStock, 10);
  assert.equal(log.afterStock, 15);
  assert.equal(log.reason, 'manual');
  assert.equal(log.notes, 'Restocked from warehouse');
});

// 3. Atomicity: stock update and inventory log rollback together on failure using session.withTransaction
test('Atomicity: session.withTransaction rolls back when inventory log creation fails', async () => {
  let withTransactionCalled = false;
  let transactionAborted = false;

  const mockSession = {
    withTransaction: async (fn) => {
      withTransactionCalled = true;
      try {
        return await fn();
      } catch (err) {
        transactionAborted = true;
        throw err;
      }
    },
    endSession: async () => {},
  };

  const originalStartSession = mongoose.startSession;
  mongoose.startSession = async () => mockSession;

  const mockProduct = {
    _id: '607f1f77bcf86cd799439001',
    variants: [
      {
        _id: '607f1f77bcf86cd799439002',
        sku: 'TEST-SKU-FAIL',
        stock: 20,
      },
    ],
  };
  mockProduct.variants.id = (id) => mockProduct.variants.find((v) => v._id === id);

  Product.findOne = async () => mockProduct;
  Product.findOneAndUpdate = async () => mockProduct;

  // Simulate fatal database write failure during InventoryLog.create
  InventoryLog.create = async () => {
    throw new Error('Simulated database failure during inventory log write');
  };

  try {
    await assert.rejects(
      async () =>
        applyProductVariantStockUpdate({
          productId: mockProduct._id,
          variantId: mockProduct.variants[0]._id,
          adjustment: -5,
          reason: 'manual',
          adminId,
        }),
      /Simulated database failure during inventory log write/,
    );

    assert.equal(withTransactionCalled, true, 'session.withTransaction must be called');
    assert.equal(transactionAborted, true, 'Transaction must be aborted when log write fails');
  } finally {
    mongoose.startSession = originalStartSession;
  }
});

test('Atomic stock derivation: beforeStock and afterStock come from atomic update result, and never goes below 0', async () => {
  const createdLogs = [];
  InventoryLog.create = async (entries) => {
    createdLogs.push(...entries);
    return entries;
  };

  let currentStock = 12;
  const mockProduct = {
    _id: '607f1f77bcf86cd799439001',
    variants: [
      {
        _id: '607f1f77bcf86cd799439002',
        sku: 'TEST-SKU-CONC',
        get stock() {
          return currentStock;
        },
        set stock(v) {
          currentStock = v;
        },
      },
    ],
  };
  mockProduct.variants.id = (id) => mockProduct.variants.find((v) => v._id === id);

  Product.findOne = async () => mockProduct;
  Product.findOneAndUpdate = async (filter, update, options) => {
    if (update.$inc?.['variants.$.stock'] !== undefined) {
      const adj = update.$inc['variants.$.stock'];
      if (filter.variants?.$elemMatch?.stock?.$gte !== undefined) {
        if (currentStock < filter.variants.$elemMatch.stock.$gte) {
          return null; // Atomic condition failed: stock below 0 prevented
        }
      }
      const preStock = currentStock;
      currentStock += adj;
      const preDoc = {
        _id: mockProduct._id,
        variants: [
          {
            _id: mockProduct.variants[0]._id,
            sku: mockProduct.variants[0].sku,
            stock: preStock,
          },
        ],
      };
      preDoc.variants.id = (id) => preDoc.variants.find((v) => v._id === id);
      return options?.returnDocument === 'before' ? preDoc : mockProduct;
    }
    return mockProduct;
  };

  // 1. Valid reduction: 12 - 4 = 8
  const res1 = await applyProductVariantStockUpdate({
    productId: mockProduct._id,
    variantId: mockProduct.variants[0]._id,
    adjustment: -4,
    reason: 'sale',
    adminId,
  });

  assert.equal(res1.variant.stock, 8);
  assert.equal(createdLogs.length, 1);
  assert.equal(createdLogs[0].beforeStock, 12);
  assert.equal(createdLogs[0].afterStock, 8);
  assert.equal(createdLogs[0].changeAmount, -4);

  // 2. Reduction exceeding stock: 8 - 10 < 0 -> rejected by pre-check
  await assert.rejects(
    () =>
      applyProductVariantStockUpdate({
        productId: mockProduct._id,
        variantId: mockProduct.variants[0]._id,
        adjustment: -10,
        reason: 'sale',
        adminId,
      }),
    { code: 'INSUFFICIENT_STOCK', statusCode: 400 },
  );

  // Stock remained 8, no second log created
  assert.equal(currentStock, 8);
  assert.equal(createdLogs.length, 1);
});

test('Absolute-stock mode: beforeStock comes atomically from returnDocument: before and is never stale under concurrent updates', async () => {
  const createdLogs = [];
  InventoryLog.create = async (entries) => {
    createdLogs.push(...entries);
    return entries;
  };

  // Initial read saw stock = 10
  const initialDoc = {
    _id: '607f1f77bcf86cd799439001',
    variants: [{ _id: '607f1f77bcf86cd799439002', sku: 'TEST-SKU-ABS', stock: 10 }],
  };
  initialDoc.variants.id = (id) => initialDoc.variants.find((v) => v._id === id);

  Product.findOne = async () => initialDoc;

  // Suppose between the initial findOne and the atomic findOneAndUpdate,
  // another transaction changed the variant stock to 15.
  // The atomic findOneAndUpdate with { returnDocument: 'before' } returns the true pre-update document with stock = 15.
  const atomicPreUpdateDoc = {
    _id: '607f1f77bcf86cd799439001',
    variants: [{ _id: '607f1f77bcf86cd799439002', sku: 'TEST-SKU-ABS', stock: 15 }],
  };
  atomicPreUpdateDoc.variants.id = (id) => atomicPreUpdateDoc.variants.find((v) => v._id === id);

  Product.findOneAndUpdate = async (_filter, _update, options) => {
    assert.equal(options.returnDocument, 'before', 'Must request returnDocument: before');
    return atomicPreUpdateDoc;
  };

  // Admin sets absolute stock to 25
  const result = await applyProductVariantStockUpdate({
    productId: initialDoc._id,
    variantId: initialDoc.variants[0]._id,
    stock: 25,
    reason: 'manual',
    adminId,
  });

  assert.equal(result.variant.stock, 25);
  assert.equal(createdLogs.length, 1);
  // Crucial: beforeStock is 15 (from the atomic state), NOT the stale 10!
  assert.equal(
    createdLogs[0].beforeStock,
    15,
    'beforeStock must be 15 from atomic update, not stale 10',
  );
  assert.equal(createdLogs[0].afterStock, 25);
  assert.equal(createdLogs[0].changeAmount, 10, 'changeAmount must be 25 - 15 = 10');
});

// 4. Append-only model enforcement: rejects update and delete mutations
test('InventoryLog model is append-only and rejects update and delete mutations', async () => {
  const dummyDoc = new InventoryLog({
    product: '607f1f77bcf86cd799439001',
    variantId: '607f1f77bcf86cd799439002',
    sku: 'TEST-APPEND-ONLY',
    changeAmount: 10,
    reason: 'manual',
    beforeStock: 0,
    afterStock: 10,
  });

  // Test mutation hooks throw AppError
  await assert.rejects(
    async () => InventoryLog.updateOne({ _id: dummyDoc._id }, { $set: { changeAmount: 20 } }),
    (err) => err.statusCode === 403 && err.code === 'IMMUTABLE_LOG_RECORD',
  );

  await assert.rejects(
    async () => InventoryLog.deleteOne({ _id: dummyDoc._id }),
    (err) => err.statusCode === 403 && err.code === 'IMMUTABLE_LOG_RECORD',
  );

  await assert.rejects(
    async () => InventoryLog.findOneAndUpdate({ _id: dummyDoc._id }, { $set: { notes: 'edited' } }),
    (err) => err.statusCode === 403 && err.code === 'IMMUTABLE_LOG_RECORD',
  );
});

// 5. GET /api/v1/admin/inventory-logs: authentication and authorization
test('GET /api/v1/admin/inventory-logs requires authentication and admin privileges', async () => {
  // 1. Unauthenticated -> 401
  await request(app).get('/api/v1/admin/inventory-logs').expect(401);

  // 2. Regular customer -> 403
  User.findOne = async () => customerUser;
  await request(app)
    .get('/api/v1/admin/inventory-logs')
    .set('Authorization', `Bearer ${customerToken}`)
    .expect(403);
});

// 6. GET /api/v1/admin/inventory-logs: filters and pagination
test('GET /api/v1/admin/inventory-logs supports pagination and filters (sku, product, reason, date range)', async () => {
  User.findOne = async () => adminUser;

  const sampleLogs = [
    {
      _id: '607f1f77bcf86cd799439010',
      product: { _id: '607f1f77bcf86cd799439001', title: 'Silk Saree', slug: 'silk-saree' },
      variantId: '607f1f77bcf86cd799439002',
      sku: 'SEED-WSA-001-RED-FREE',
      changeAmount: 15,
      reason: 'initial',
      beforeStock: 0,
      afterStock: 15,
      createdAt: new Date('2026-10-30T10:00:00.000Z'),
    },
    {
      _id: '607f1f77bcf86cd799439011',
      product: { _id: '607f1f77bcf86cd799439001', title: 'Silk Saree', slug: 'silk-saree' },
      variantId: '607f1f77bcf86cd799439002',
      sku: 'SEED-WSA-001-RED-FREE',
      changeAmount: -1,
      reason: 'sale',
      beforeStock: 15,
      afterStock: 14,
      createdAt: new Date('2026-10-30T11:00:00.000Z'),
    },
  ];

  let capturedQuery = null;
  InventoryLog.countDocuments = async (q) => {
    capturedQuery = q;
    return sampleLogs.length;
  };
  InventoryLog.find = (q) => {
    capturedQuery = q;
    return {
      sort: () => ({
        skip: () => ({
          limit: () => ({
            populate: () => ({
              lean: async () => sampleLogs,
            }),
          }),
        }),
      }),
    };
  };

  const res = await request(app)
    .get(
      '/api/v1/admin/inventory-logs?sku=SEED-WSA-001-RED-FREE&reason=sale&startDate=2026-10-01&endDate=2026-10-31&page=1&limit=20',
    )
    .set('Authorization', `Bearer ${adminToken}`)
    .expect(200);

  assert.equal(res.body.success, true);
  assert.equal(res.body.data.logs.length, 2);
  assert.equal(res.body.data.pagination.page, 1);
  assert.equal(res.body.data.pagination.limit, 20);
  assert.equal(res.body.data.pagination.total, 2);
  assert.equal(res.body.data.pagination.pages, 1);

  // Verify captured query filters
  assert.equal(capturedQuery.sku, 'SEED-WSA-001-RED-FREE');
  assert.equal(capturedQuery.reason, 'sale');
  assert.ok(capturedQuery.createdAt.$gte instanceof Date);
  assert.ok(capturedQuery.createdAt.$lte instanceof Date);
});
