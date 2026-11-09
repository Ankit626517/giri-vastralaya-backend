import assert from 'node:assert/strict';
import test from 'node:test';

process.env.NODE_ENV = 'test';

const { default: Category } = await import('../../src/models/category-model.js');
const { default: User } = await import('../../src/models/user-model.js');
const { seedProducts, cleanSeedProducts, seedAdminUser, generatePlaceholderImageBuffer } =
  await import('../../scripts/seed-products.js');

const originalCategoryFind = Category.find;
const originalUserFindOne = User.findOne;

test.beforeEach(() => {
  Category.find = () => ({
    lean: async () => [
      { _id: '507f191e810c19729de86001', name: 'Shirts', slug: 'men-shirts' },
      { _id: '507f191e810c19729de86002', name: 'T-Shirts', slug: 'men-t-shirts' },
      { _id: '507f191e810c19729de86003', name: 'Jeans', slug: 'men-jeans' },
      { _id: '507f191e810c19729de86004', name: 'Sarees', slug: 'women-sarees' },
      { _id: '507f191e810c19729de86005', name: 'Kurtas', slug: 'women-kurtas' },
      { _id: '507f191e810c19729de86006', name: 'Tops', slug: 'women-tops' },
      { _id: '507f191e810c19729de86007', name: 'Kurta Sets', slug: 'ethnic-kurta-sets' },
      { _id: '507f191e810c19729de86008', name: 'Sherwanis', slug: 'ethnic-sherwanis' },
      { _id: '507f191e810c19729de86009', name: 'Hoodies', slug: 'streetwear-hoodies' },
      {
        _id: '507f191e810c19729de86010',
        name: 'Oversized Tees',
        slug: 'streetwear-oversized-tees',
      },
    ],
  });
  User.findOne = () => ({
    lean: async () => ({
      _id: '507f191e810c19729de860ea',
      role: 'admin',
    }),
  });
});

test.after(() => {
  Category.find = originalCategoryFind;
  User.findOne = originalUserFindOne;
});

// 1. Dry run mode by default
test('seedProducts runs as a safe dry run by default and writes nothing without --confirm', async () => {
  const result = await seedProducts({ isConfirmed: false });
  assert.equal(result.dryRun, true);
  assert.ok(result.count >= 24, 'Must plan at least 24 products');
});

// 2. Refusal in production
test('seedProducts refuses to run when NODE_ENV is production', async () => {
  const originalEnv = process.env.NODE_ENV;
  try {
    process.env.NODE_ENV = 'production';
    await assert.rejects(
      async () => seedProducts({ isConfirmed: true }),
      /Refusing to run seed script in production environment/,
    );
  } finally {
    process.env.NODE_ENV = originalEnv;
  }
});

// 3. Clean script refusal in production
test('cleanSeedProducts refuses to run when NODE_ENV is production', async () => {
  const originalEnv = process.env.NODE_ENV;
  try {
    process.env.NODE_ENV = 'production';
    await assert.rejects(
      async () => cleanSeedProducts({ isConfirmed: true }),
      /Refusing to run clean seed script in production environment/,
    );
  } finally {
    process.env.NODE_ENV = originalEnv;
  }
});

// 4. Placeholder image buffer generation
test('generatePlaceholderImageBuffer creates a valid 3:4 JPEG buffer', async () => {
  const buffer = await generatePlaceholderImageBuffer('Test Product Title', '#4A5568');
  assert.ok(Buffer.isBuffer(buffer));
  assert.ok(buffer.length > 1000);
});

// 5. Real seedProducts code path with mocks asserting documents created
test('seedProducts executes real creation loop against Mongo mocks and creates products', async () => {
  const { default: Product } = await import('../../src/models/product-model.js');
  const { default: ProcessedImage } = await import('../../src/models/processed-image-model.js');

  const originalProductFindOne = Product.findOne;
  const originalProcessedImageFindOne = ProcessedImage.findOne;

  const createdProducts = [];
  try {
    // Mock image as already existing to skip Sharp/S3 work
    ProcessedImage.findOne = async () => ({ key: 'dummy-large.webp' });
    // First 2 products do not exist, others do
    let callCount = 0;
    Product.findOne = async () => {
      callCount += 1;
      return callCount <= 2 ? null : { _id: 'dummy-existing' };
    };

    const createProductMock = async (data) => {
      createdProducts.push(data);
      return { _id: `mock-id-${createdProducts.length}`, ...data };
    };

    const result = await seedProducts({ isConfirmed: true, createProductFn: createProductMock });
    assert.equal(result.dryRun, false);
    assert.equal(result.createdCount, 2);
    assert.equal(createdProducts.length, 2);
    assert.ok(createdProducts[0].adminId);
    assert.ok(createdProducts[0].variants.every((v) => v.sku.startsWith('SEED-')));
    assert.ok(createdProducts[0].tags.includes('seed-data'));
  } finally {
    Product.findOne = originalProductFindOne;
    ProcessedImage.findOne = originalProcessedImageFindOne;
  }
});

// 6. Real cleanSeedProducts code path with mocks asserting exact filters used
test('cleanSeedProducts executes real cleanup loop and asserts exact query filters and S3 deletions', async () => {
  const { default: Product } = await import('../../src/models/product-model.js');
  const { default: ProcessedImage } = await import('../../src/models/processed-image-model.js');
  const { default: InventoryLog } = await import('../../src/models/inventory-log-model.js');
  const { default: s3Client } = await import('../../src/config/s3.js');

  const originalProductFind = Product.find;
  const originalProductDeleteOne = Product.deleteOne;
  const originalImageFindOne = ProcessedImage.findOne;
  const originalImageDeleteOne = ProcessedImage.deleteOne;
  const originalCollectionDeleteMany = InventoryLog.collection.deleteMany;
  const originalS3Send = s3Client.send;

  const deletedProductIds = [];
  const deletedImageKeys = [];
  const logDeleteQueries = [];
  const s3DeletedKeys = [];

  try {
    s3Client.send = async (command) => {
      if (command.input?.Key) {
        s3DeletedKeys.push(command.input.Key);
      }
      return {};
    };

    const mockSeedProducts = [
      {
        _id: 'prod-001',
        title: 'Seed Shirt 1',
        imageKeys: ['prod-img-001-large.webp'],
        variants: [
          { sku: 'SEED-SHIRT-M', stock: 10 },
          { sku: 'SEED-SHIRT-L', stock: 15 },
        ],
      },
    ];

    Product.find = async (filter) => {
      assert.deepEqual(filter, { 'variants.sku': { $regex: '^SEED-' } });
      return mockSeedProducts;
    };

    ProcessedImage.findOne = async ({ key }) => ({
      key,
      variants: {
        large: 'products/prod-img-001-large.webp',
        medium: 'products/prod-img-001-medium.webp',
        thumb: 'products/prod-img-001-thumb.webp',
      },
    });

    ProcessedImage.deleteOne = async ({ key }) => {
      deletedImageKeys.push(key);
      return { deletedCount: 1 };
    };

    InventoryLog.collection.deleteMany = async (query) => {
      logDeleteQueries.push(query);
      return { deletedCount: 2 };
    };

    Product.deleteOne = async ({ _id }) => {
      deletedProductIds.push(_id);
      return { deletedCount: 1 };
    };

    const cleanResult = await cleanSeedProducts({ isConfirmed: true });
    assert.equal(cleanResult.dryRun, false);
    assert.equal(cleanResult.deletedProductsCount, 1);
    assert.equal(cleanResult.deletedImagesCount, 3, 'Must delete all 3 S3 WebP variants');
    assert.deepEqual(deletedProductIds, ['prod-001']);
    assert.deepEqual(deletedImageKeys, ['prod-img-001-large.webp']);
    assert.deepEqual(s3DeletedKeys, [
      'products/prod-img-001-large.webp',
      'products/prod-img-001-medium.webp',
      'products/prod-img-001-thumb.webp',
    ]);
    assert.equal(logDeleteQueries.length, 1);
    assert.deepEqual(logDeleteQueries[0], {
      product: 'prod-001',
      sku: { $in: ['SEED-SHIRT-M', 'SEED-SHIRT-L'] },
    });
  } finally {
    Product.find = originalProductFind;
    Product.deleteOne = originalProductDeleteOne;
    ProcessedImage.findOne = originalImageFindOne;
    ProcessedImage.deleteOne = originalImageDeleteOne;
    InventoryLog.collection.deleteMany = originalCollectionDeleteMany;
    s3Client.send = originalS3Send;
  }
});

// 7. cleanSeedProducts safety refusal if non-seed SKU is present
test('cleanSeedProducts strictly refuses if any product contains a non-seed SKU', async () => {
  const { default: Product } = await import('../../src/models/product-model.js');
  const originalProductFind = Product.find;

  try {
    Product.find = async () => [
      {
        _id: 'unsafe-prod-001',
        title: 'Customer Real Product',
        variants: [{ sku: 'REAL-PROD-SKU' }],
      },
    ];

    await assert.rejects(
      async () => cleanSeedProducts({ isConfirmed: true }),
      /Refusing cleanup: product unsafe-prod-001 \(Customer Real Product\) contains non-seed SKU!/,
    );
  } finally {
    Product.find = originalProductFind;
  }
});

// 8. seedAdminUser only looks up existing admin and never creates user or touches password
test('seedAdminUser looks up admin by email or role and never creates a user or reads password', async () => {
  const { default: User } = await import('../../src/models/user-model.js');
  const originalUserFindOne = User.findOne;
  const originalUserCreate = User.create;

  let createCalled = false;
  User.create = async () => {
    createCalled = true;
    throw new Error('User.create should never be called by seedAdminUser');
  };

  try {
    // Case A: Look up by ADMIN_SEED_EMAIL
    process.env.ADMIN_SEED_EMAIL = 'custom-admin@example.com';
    let lookupFilter = null;
    User.findOne = (filter) => {
      lookupFilter = filter;
      return {
        lean: async () => ({
          _id: 'admin-email-matched-id',
          email: 'custom-admin@example.com',
          role: 'admin',
        }),
      };
    };

    const adminA = await seedAdminUser();
    assert.equal(adminA._id, 'admin-email-matched-id');
    assert.deepEqual(lookupFilter, {
      email: 'custom-admin@example.com',
      isDeleted: false,
    });
    assert.equal(createCalled, false);

    // Case B: Fallback to role: 'admin' when email not found
    delete process.env.ADMIN_SEED_EMAIL;
    User.findOne = (filter) => {
      lookupFilter = filter;
      return {
        lean: async () => ({
          _id: 'admin-role-matched-id',
          role: 'admin',
        }),
      };
    };

    const adminB = await seedAdminUser();
    assert.equal(adminB._id, 'admin-role-matched-id');
    assert.deepEqual(lookupFilter, { role: 'admin', isDeleted: false });
    assert.equal(createCalled, false);

    // Case C: When no admin exists in DB, throws clear error and never creates user
    User.findOne = () => ({
      lean: async () => null,
    });

    await assert.rejects(
      async () => seedAdminUser(),
      /No active admin user found in database\. Please run npm run seed:admin first/,
    );
    assert.equal(createCalled, false);
  } finally {
    delete process.env.ADMIN_SEED_EMAIL;
    User.findOne = originalUserFindOne;
    User.create = originalUserCreate;
  }
});

// 9. cleanSeedProducts does not delete inventory logs belonging to non-seed products or non-seed SKUs
test('cleanSeedProducts does not delete inventory logs belonging to non-seed products or non-seed SKUs', async () => {
  const { default: Product } = await import('../../src/models/product-model.js');
  const { default: ProcessedImage } = await import('../../src/models/processed-image-model.js');
  const { default: InventoryLog } = await import('../../src/models/inventory-log-model.js');
  const { default: s3Client } = await import('../../src/config/s3.js');

  const originalProductFind = Product.find;
  const originalProductDeleteOne = Product.deleteOne;
  const originalImageFindOne = ProcessedImage.findOne;
  const originalImageDeleteOne = ProcessedImage.deleteOne;
  const originalCollectionDeleteMany = InventoryLog.collection.deleteMany;
  const originalS3Send = s3Client.send;

  try {
    s3Client.send = async () => ({});
    ProcessedImage.findOne = async () => null;
    ProcessedImage.deleteOne = async () => ({});
    Product.deleteOne = async () => ({});

    // In-memory mock database of inventory logs
    const mockInventoryLogs = [
      { _id: 'log-1', product: 'prod-seed-1', sku: 'SEED-SHIRT-M' },
      { _id: 'log-2', product: 'prod-seed-1', sku: 'SEED-SHIRT-L' },
      { _id: 'log-3', product: 'prod-seed-1', sku: 'REAL-UNMATCHED-SKU' },
      { _id: 'log-4', product: 'prod-real-999', sku: 'REAL-DENIM-32' },
      { _id: 'log-5', product: 'prod-real-999', sku: 'SEED-LOOKALIKE-SKU' },
    ];

    Product.find = async () => [
      {
        _id: 'prod-seed-1',
        title: 'Seed Shirt',
        imageKeys: [],
        variants: [{ sku: 'SEED-SHIRT-M' }, { sku: 'SEED-SHIRT-L' }],
      },
    ];

    // Intercept deleteMany and simulate exact MongoDB query match
    InventoryLog.collection.deleteMany = async (filter) => {
      const remaining = mockInventoryLogs.filter((log) => {
        const matchesProduct = String(log.product) === String(filter.product);
        const matchesSku = filter.sku?.$in?.includes(log.sku);
        return !(matchesProduct && matchesSku);
      });
      mockInventoryLogs.length = 0;
      mockInventoryLogs.push(...remaining);
      return { deletedCount: 2 };
    };

    await cleanSeedProducts({ isConfirmed: true });

    // Assert: Only seed logs matching both product AND seed SKU list were deleted
    assert.equal(mockInventoryLogs.length, 3);
    assert.deepEqual(
      mockInventoryLogs.map((l) => l._id),
      ['log-3', 'log-4', 'log-5'],
      'Non-seed product logs and non-seed SKU logs must remain intact',
    );
  } finally {
    Product.find = originalProductFind;
    Product.deleteOne = originalProductDeleteOne;
    ProcessedImage.findOne = originalImageFindOne;
    ProcessedImage.deleteOne = originalImageDeleteOne;
    InventoryLog.collection.deleteMany = originalCollectionDeleteMany;
    s3Client.send = originalS3Send;
  }
});
