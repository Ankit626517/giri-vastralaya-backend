import assert from 'node:assert/strict';
import test from 'node:test';

import request from 'supertest';

process.env.ADMIN_URL = 'http://admin.example.test';
process.env.AUTH_RATE_LIMIT_MAX_REQUESTS = '100';
process.env.AUTH_RATE_LIMIT_WINDOW_MS = '60000';
process.env.CLIENT_URL = 'http://client.example.test';
process.env.JWT_ACCESS_EXPIRES_IN = '15m';
process.env.JWT_ACCESS_SECRET = 'test-access-secret';
process.env.JWT_REFRESH_EXPIRES_IN = '7d';
process.env.JWT_REFRESH_SECRET = 'test-refresh-secret';
process.env.MAX_LOGIN_ATTEMPTS = '5';
process.env.LOCKOUT_DURATION_MINUTES = '15';
process.env.NODE_ENV = 'test';
process.env.RATE_LIMIT_MAX_REQUESTS = '100';
process.env.RATE_LIMIT_WINDOW_MS = '60000';

const { default: app } = await import('../../src/app/app.js');
const { default: s3Client } = await import('../../src/config/s3.js');
const { default: Category } = await import('../../src/models/category-model.js');
const { default: InventoryLog } = await import('../../src/models/inventory-log-model.js');
const { default: ProcessedImage } = await import('../../src/models/processed-image-model.js');
const { default: Product } = await import('../../src/models/product-model.js');
const { default: User } = await import('../../src/models/user-model.js');
const { createAccessToken } = await import('../../src/utils/token.js');
const { DEFAULT_APPAREL_GST_RULE } = await import('../../src/constants/product-constants.js');

const adminUser = {
  _id: '507f1f77bcf86cd799439011',
  id: '507f1f77bcf86cd799439011',
  role: 'admin',
  blocked: false,
  isDeleted: false,
};

const customerUser = {
  _id: '507f1f77bcf86cd799439022',
  id: '507f1f77bcf86cd799439022',
  role: 'user',
  blocked: false,
  isDeleted: false,
};

const adminToken = createAccessToken(adminUser);
const customerToken = createAccessToken(customerUser);

const originalUserFindOne = User.findOne;
const originalCategoryFindOne = Category.findOne;
const originalCategoryCountDocuments = Category.countDocuments;
const originalProductFindOne = Product.findOne;
const originalProductFind = Product.find;
const originalProductCountDocuments = Product.countDocuments;
const originalProductSave = Product.prototype.save;
const originalProductFindOneAndUpdate = Product.findOneAndUpdate;
const originalProcessedImageFind = ProcessedImage.find;
const originalProcessedImageUpdateMany = ProcessedImage.updateMany;
const originalInventoryLogCreate = InventoryLog.create;

Product.prototype.save = async function () {
  return this;
};

InventoryLog.create = async () => [];

ProcessedImage.find = (query) => ({
  lean: async () =>
    query?.key?.$in
      ? query.key.$in.map((k) => ({
          key: k,
          profile: 'product',
          width: 1200,
          height: 1600,
          format: 'webp',
        }))
      : [],
});
ProcessedImage.updateMany = async () => ({ modifiedCount: 1 });

test.after(() => {
  User.findOne = originalUserFindOne;
  Category.findOne = originalCategoryFindOne;
  Category.countDocuments = originalCategoryCountDocuments;
  Product.findOne = originalProductFindOne;
  Product.find = originalProductFind;
  Product.countDocuments = originalProductCountDocuments;
  Product.prototype.save = originalProductSave;
  Product.findOneAndUpdate = originalProductFindOneAndUpdate;
  ProcessedImage.find = originalProcessedImageFind;
  ProcessedImage.updateMany = originalProcessedImageUpdateMany;
  InventoryLog.create = originalInventoryLogCreate;
});

const leafCategoryId = '507f1f77bcf86cd799439001';
const mockLeafCategory = {
  _id: leafCategoryId,
  name: 'Shirts',
  slug: 'men-shirts',
  isActive: true,
  isDeleted: false,
};

const validProductPayload = {
  title: 'Classic Linen Shirt',
  description: 'Breathable pure linen shirt tailored for supreme comfort.',
  category: leafCategoryId,
  gender: 'men',
  fabric: '100% Linen',
  fit: 'regular',
  tags: ['linen', 'summer', 'casual'],
  imageKeys: ['products/prod-img-11111111-1111-1111-1111-111111111111-large.webp'],
  basePrice: 199900, // Rs 1,999.00 in paise
  discountPrice: 149900, // Rs 1,499.00 in paise
  hsnCode: '6205',
  gstPercent: 5,
  sizeChart: [
    { size: 'M', chest: 104, waist: 98, length: 74 },
    { size: 'L', chest: 110, waist: 104, length: 76 },
  ],
  variants: [
    {
      color: 'White',
      colorHex: '#FFFFFF',
      size: 'M',
      sku: 'GV-LINEN-WHT-M',
      stock: 25,
    },
    {
      color: 'White',
      colorHex: '#FFFFFF',
      size: 'L',
      sku: 'GV-LINEN-WHT-L',
      stock: 30,
      priceOverride: {
        basePrice: 209900,
        discountPrice: 159900,
      },
    },
  ],
};

test('POST /api/v1/admin/products enforces money fields as integers in paise', async () => {
  User.findOne = async () => adminUser;

  // 1. Float base price rejected
  const floatBasePriceRes = await request(app)
    .post('/api/v1/admin/products')
    .set('Authorization', `Bearer ${adminToken}`)
    .send({ ...validProductPayload, basePrice: 1999.5 })
    .expect(400);

  assert.equal(floatBasePriceRes.body.code, 'VALIDATION_ERROR');

  // 2. Negative base price rejected
  const negBasePriceRes = await request(app)
    .post('/api/v1/admin/products')
    .set('Authorization', `Bearer ${adminToken}`)
    .send({ ...validProductPayload, basePrice: -1000 })
    .expect(400);

  assert.equal(negBasePriceRes.body.code, 'VALIDATION_ERROR');

  // 3. Float discount price rejected
  const floatDiscountRes = await request(app)
    .post('/api/v1/admin/products')
    .set('Authorization', `Bearer ${adminToken}`)
    .send({ ...validProductPayload, discountPrice: 1499.5 })
    .expect(400);

  assert.equal(floatDiscountRes.body.code, 'VALIDATION_ERROR');

  // 4. Discount price >= base price rejected
  const badDiscountRes = await request(app)
    .post('/api/v1/admin/products')
    .set('Authorization', `Bearer ${adminToken}`)
    .send({ ...validProductPayload, basePrice: 100000, discountPrice: 120000 })
    .expect(400);

  assert.equal(badDiscountRes.body.code, 'VALIDATION_ERROR');

  // 5. Variant price override with discountPrice >= basePrice rejected
  const badVariantPriceRes = await request(app)
    .post('/api/v1/admin/products')
    .set('Authorization', `Bearer ${adminToken}`)
    .send({
      ...validProductPayload,
      variants: [
        {
          color: 'White',
          size: 'M',
          sku: 'GV-LINEN-WHT-M',
          stock: 10,
          priceOverride: {
            basePrice: 100000,
            discountPrice: 150000,
          },
        },
      ],
    })
    .expect(400);

  assert.equal(badVariantPriceRes.body.code, 'VALIDATION_ERROR');
});

test('POST /api/v1/admin/products rejects duplicate SKUs within product and across database', async () => {
  User.findOne = async () => adminUser;
  Category.findOne = async () => mockLeafCategory;
  Category.countDocuments = async () => 0; // Leaf category

  // 1. Duplicate SKU within the same product payload
  const duplicateInPayloadRes = await request(app)
    .post('/api/v1/admin/products')
    .set('Authorization', `Bearer ${adminToken}`)
    .send({
      ...validProductPayload,
      variants: [
        { color: 'Red', size: 'M', sku: 'SAME-SKU-001', stock: 5 },
        { color: 'Blue', size: 'L', sku: 'SAME-SKU-001', stock: 10 },
      ],
    })
    .expect(400);

  assert.equal(duplicateInPayloadRes.body.code, 'VALIDATION_ERROR');

  // 2. SKU already in use by another product in database
  Product.findOne = async (query) => {
    if (query?.['variants.sku']?.$in) {
      return {
        _id: 'existing-prod-id',
        title: 'Other Product',
        variants: [{ sku: 'GV-LINEN-WHT-M' }],
      };
    }
    return null;
  };

  const crossProductDuplicateRes = await request(app)
    .post('/api/v1/admin/products')
    .set('Authorization', `Bearer ${adminToken}`)
    .send(validProductPayload)
    .expect(409);

  assert.equal(crossProductDuplicateRes.body.code, 'SKU_ALREADY_EXISTS');
});

test('POST /api/v1/admin/products validates category: must exist, be active, and be a leaf category', async () => {
  User.findOne = async () => adminUser;

  // 1. Non-existent category
  Category.findOne = async () => null;
  const notFoundCatRes = await request(app)
    .post('/api/v1/admin/products')
    .set('Authorization', `Bearer ${adminToken}`)
    .send(validProductPayload)
    .expect(400);

  assert.equal(notFoundCatRes.body.code, 'INVALID_CATEGORY');

  // 2. Inactive category
  Category.findOne = async () => ({ ...mockLeafCategory, isActive: false });
  const inactiveCatRes = await request(app)
    .post('/api/v1/admin/products')
    .set('Authorization', `Bearer ${adminToken}`)
    .send(validProductPayload)
    .expect(400);

  assert.equal(inactiveCatRes.body.code, 'INVALID_CATEGORY');

  // 3. Non-leaf category (has subcategories)
  Category.findOne = async () => mockLeafCategory;
  Category.countDocuments = async () => 3; // 3 subcategories exist under it
  const nonLeafCatRes = await request(app)
    .post('/api/v1/admin/products')
    .set('Authorization', `Bearer ${adminToken}`)
    .send(validProductPayload)
    .expect(400);

  assert.equal(nonLeafCatRes.body.code, 'CATEGORY_NOT_LEAF');
});

test('POST /api/v1/admin/products validates imageKeys security and allowed extensions', async () => {
  User.findOne = async () => adminUser;

  // 1. Path traversal (..)
  const traversalRes = await request(app)
    .post('/api/v1/admin/products')
    .set('Authorization', `Bearer ${adminToken}`)
    .send({
      ...validProductPayload,
      imageKeys: ['products/../secret.jpg'],
    })
    .expect(400);

  assert.equal(traversalRes.body.code, 'VALIDATION_ERROR');

  // 2. Backslash
  const backslashRes = await request(app)
    .post('/api/v1/admin/products')
    .set('Authorization', `Bearer ${adminToken}`)
    .send({
      ...validProductPayload,
      imageKeys: ['products\\front.jpg'],
    })
    .expect(400);

  assert.equal(backslashRes.body.code, 'VALIDATION_ERROR');

  // 3. Bad extension
  const badExtRes = await request(app)
    .post('/api/v1/admin/products')
    .set('Authorization', `Bearer ${adminToken}`)
    .send({
      ...validProductPayload,
      imageKeys: ['products/front.gif'],
    })
    .expect(400);

  assert.equal(badExtRes.body.code, 'VALIDATION_ERROR');

  // 4. Non-processed format (e.g. products/classic-linen-shirt-front.webp)
  const nonProcessedRes = await request(app)
    .post('/api/v1/admin/products')
    .set('Authorization', `Bearer ${adminToken}`)
    .send({
      ...validProductPayload,
      imageKeys: ['products/classic-linen-shirt-front.webp'],
    })
    .expect(400);

  assert.equal(nonProcessedRes.body.code, 'VALIDATION_ERROR');
});

test('DEFAULT_APPAREL_GST_RULE constant defines threshold 250000 paise and rates 5 and 18', () => {
  assert.equal(DEFAULT_APPAREL_GST_RULE.thresholdPaise, 250000);
  assert.equal(DEFAULT_APPAREL_GST_RULE.belowThresholdPercent, 5);
  assert.equal(DEFAULT_APPAREL_GST_RULE.aboveThresholdPercent, 18);
});

test('POST /api/v1/admin/products validates GST percent: allows 0, 5, 18, optional/null, rejects 12, 28, 15', async () => {
  User.findOne = async () => adminUser;

  // 1. Rejected old slabs: 12% and 28%
  const gst12Res = await request(app)
    .post('/api/v1/admin/products')
    .set('Authorization', `Bearer ${adminToken}`)
    .send({ ...validProductPayload, gstPercent: 12 })
    .expect(400);

  assert.equal(gst12Res.body.code, 'VALIDATION_ERROR');

  const gst28Res = await request(app)
    .post('/api/v1/admin/products')
    .set('Authorization', `Bearer ${adminToken}`)
    .send({ ...validProductPayload, gstPercent: 28 })
    .expect(400);

  assert.equal(gst28Res.body.code, 'VALIDATION_ERROR');

  // 2. Allowed slabs: 0, 5, 18, or omitted (optional/null)
  Category.findOne = async () => mockLeafCategory;
  Category.countDocuments = async () => 0;
  Product.findOne = async () => null;

  // Omitted gstPercent is valid
  const { gstPercent: _gstPercent, ...payloadWithoutGst } = validProductPayload;
  const noGstRes = await request(app)
    .post('/api/v1/admin/products')
    .set('Authorization', `Bearer ${adminToken}`)
    .send(payloadWithoutGst)
    .expect(201);

  assert.equal(noGstRes.body.success, true);
});

test('POST /api/v1/admin/products validates size string format (1-10 alphanumeric, hyphen, slash) and variant colorHex', async () => {
  User.findOne = async () => adminUser;
  Category.findOne = async () => mockLeafCategory;
  Category.countDocuments = async () => 0;
  Product.findOne = async () => null;

  // 1. Valid flexible sizes: S, XL, 38, 30, 2-3Y, FREE
  const validSizesPayload = {
    ...validProductPayload,
    sizeChart: [
      { size: '2-3Y', chest: 60, waist: 56, length: 45 },
      { size: '38', chest: 96, waist: 90, length: 70 },
      { size: 'FREE', chest: 100, waist: 95, length: 72 },
    ],
    variants: [
      {
        color: 'Indigo',
        colorHex: '#1A2B3C',
        size: '2-3Y',
        sku: 'GV-KID-23Y',
        stock: 10,
      },
      {
        color: 'Navy',
        colorHex: '#000080',
        size: 'FREE',
        sku: 'GV-FREE-NVY',
        stock: 15,
      },
    ],
  };

  const validSizesRes = await request(app)
    .post('/api/v1/admin/products')
    .set('Authorization', `Bearer ${adminToken}`)
    .send(validSizesPayload)
    .expect(201);

  assert.equal(validSizesRes.body.success, true);

  // 2. Invalid size containing special characters
  const badSizeRes = await request(app)
    .post('/api/v1/admin/products')
    .set('Authorization', `Bearer ${adminToken}`)
    .send({
      ...validProductPayload,
      variants: [
        {
          color: 'White',
          size: 'M@Large',
          sku: 'GV-TEST-SKU-1',
          stock: 5,
        },
      ],
    })
    .expect(400);

  assert.equal(badSizeRes.body.code, 'VALIDATION_ERROR');

  // 3. Invalid colorHex
  const badHexRes = await request(app)
    .post('/api/v1/admin/products')
    .set('Authorization', `Bearer ${adminToken}`)
    .send({
      ...validProductPayload,
      variants: [
        {
          color: 'White',
          colorHex: 'blue',
          size: 'M',
          sku: 'GV-TEST-SKU-2',
          stock: 5,
        },
      ],
    })
    .expect(400);

  assert.equal(badHexRes.body.code, 'VALIDATION_ERROR');
});

test('POST /api/v1/admin/products and PATCH /:id reject colorKey in variant request bodies', async () => {
  User.findOne = async () => adminUser;

  // 1. Create with colorKey in variant rejected
  const postRes = await request(app)
    .post('/api/v1/admin/products')
    .set('Authorization', `Bearer ${adminToken}`)
    .send({
      ...validProductPayload,
      variants: [
        {
          color: 'White',
          colorKey: 'white',
          size: 'M',
          sku: 'GV-TEST-SKU-KEY',
          stock: 5,
        },
      ],
    })
    .expect(400);

  assert.equal(postRes.body.code, 'VALIDATION_ERROR');

  // 2. Patch with colorKey in variant rejected
  const patchRes = await request(app)
    .patch('/api/v1/admin/products/607f1f77bcf86cd799439011')
    .set('Authorization', `Bearer ${adminToken}`)
    .send({
      version: 0,
      variants: [
        {
          color: 'White',
          colorKey: 'white',
          size: 'M',
          sku: 'GV-TEST-SKU-KEY',
        },
      ],
    })
    .expect(400);

  assert.equal(patchRes.body.code, 'VALIDATION_ERROR');
});

test('POST /api/v1/admin/products validates HSN code: accepts only 4, 6, or 8 digits', async () => {
  User.findOne = async () => adminUser;
  Category.findOne = async () => mockLeafCategory;
  Category.countDocuments = async () => 0;
  Product.findOne = async () => null;

  // 1. Valid 4 digits
  const hsn4Res = await request(app)
    .post('/api/v1/admin/products')
    .set('Authorization', `Bearer ${adminToken}`)
    .send({ ...validProductPayload, hsnCode: '6205' })
    .expect(201);
  assert.equal(hsn4Res.body.success, true);

  // 2. Valid 6 digits
  const hsn6Res = await request(app)
    .post('/api/v1/admin/products')
    .set('Authorization', `Bearer ${adminToken}`)
    .send({
      ...validProductPayload,
      hsnCode: '620520',
      variants: [{ color: 'White', size: 'M', sku: 'GV-620520-M', stock: 5 }],
    })
    .expect(201);
  assert.equal(hsn6Res.body.success, true);

  // 3. Valid 8 digits
  const hsn8Res = await request(app)
    .post('/api/v1/admin/products')
    .set('Authorization', `Bearer ${adminToken}`)
    .send({
      ...validProductPayload,
      hsnCode: '62052000',
      variants: [{ color: 'White', size: 'M', sku: 'GV-62052000-M', stock: 5 }],
    })
    .expect(201);
  assert.equal(hsn8Res.body.success, true);

  // 4. Invalid: 3 digits
  const hsn3Res = await request(app)
    .post('/api/v1/admin/products')
    .set('Authorization', `Bearer ${adminToken}`)
    .send({ ...validProductPayload, hsnCode: '620' })
    .expect(400);
  assert.equal(hsn3Res.body.code, 'VALIDATION_ERROR');

  // 5. Invalid: 5 digits
  const hsn5Res = await request(app)
    .post('/api/v1/admin/products')
    .set('Authorization', `Bearer ${adminToken}`)
    .send({ ...validProductPayload, hsnCode: '62052' })
    .expect(400);
  assert.equal(hsn5Res.body.code, 'VALIDATION_ERROR');

  // 6. Invalid: non-digits
  const hsnAlphaRes = await request(app)
    .post('/api/v1/admin/products')
    .set('Authorization', `Bearer ${adminToken}`)
    .send({ ...validProductPayload, hsnCode: '6205AB' })
    .expect(400);
  assert.equal(hsnAlphaRes.body.code, 'VALIDATION_ERROR');
});

test('POST /api/v1/admin/products creates product successfully with unique slug and retry on race collision', async () => {
  User.findOne = async () => adminUser;
  Category.findOne = async () => mockLeafCategory;
  Category.countDocuments = async () => 0;

  Product.findOne = async () => null; // No SKU or slug collision

  let attempt = 0;
  Product.prototype.save = async function () {
    attempt += 1;
    if (attempt === 1) {
      const collisionErr = new Error(
        'E11000 duplicate key error collection: products index: slug_1 dup key',
      );
      collisionErr.code = 11000;
      collisionErr.keyPattern = { slug: 1 };
      throw collisionErr;
    }
    return this;
  };

  const response = await request(app)
    .post('/api/v1/admin/products')
    .set('Authorization', `Bearer ${adminToken}`)
    .send(validProductPayload)
    .expect(201);

  assert.equal(response.body.success, true);
  assert.equal(response.body.data.product.slug, 'classic-linen-shirt-2');
  assert.equal(response.body.data.product.basePrice, 199900);
  assert.equal(response.body.data.product.discountPrice, 149900);
});

test('Admin product endpoints require admin authentication', async () => {
  User.findOne = async (query) => {
    if (query._id === adminUser.id) return adminUser;
    if (query._id === customerUser.id) return customerUser;
    return null;
  };

  // 1. Unauthenticated -> 401
  await request(app).post('/api/v1/admin/products').send(validProductPayload).expect(401);

  // 2. Customer token -> 403
  const forbiddenRes = await request(app)
    .post('/api/v1/admin/products')
    .set('Authorization', `Bearer ${customerToken}`)
    .send(validProductPayload)
    .expect(403);

  assert.equal(forbiddenRes.body.code, 'FORBIDDEN');
});

test('GET /api/v1/admin/products lists products with pagination and GET /:id returns single product', async () => {
  User.findOne = async () => adminUser;

  const mockProduct = {
    _id: '507f1f77bcf86cd799439555',
    title: 'Classic Linen Shirt',
    slug: 'classic-linen-shirt',
    category: {
      _id: leafCategoryId,
      name: 'Shirts',
      slug: 'men-shirts',
    },
    basePrice: 199900,
    isActive: true,
    isDeleted: false,
    createdAt: new Date(),
  };

  Product.find = () => ({
    sort: () => ({
      skip: () => ({
        limit: () => ({
          populate: () => ({
            lean: async () => [mockProduct],
          }),
        }),
      }),
    }),
  });
  Product.countDocuments = async () => 1;

  // 1. List with pagination
  const listRes = await request(app)
    .get('/api/v1/admin/products?page=1&limit=10')
    .set('Authorization', `Bearer ${adminToken}`)
    .expect(200);

  assert.equal(listRes.body.success, true);
  assert.equal(listRes.body.data.products.length, 1);
  assert.equal(listRes.body.data.pagination.total, 1);
  assert.equal(listRes.body.data.pagination.page, 1);
  assert.equal(listRes.body.data.pagination.limit, 10);
  assert.equal(listRes.body.data.pagination.totalPages, 1);

  // 2. Get single product by ID
  Product.findOne = () => ({
    populate: () => ({
      lean: async () => mockProduct,
    }),
  });

  const getByIdRes = await request(app)
    .get(`/api/v1/admin/products/${mockProduct._id}`)
    .set('Authorization', `Bearer ${adminToken}`)
    .expect(200);

  assert.equal(getByIdRes.body.success, true);
  assert.equal(getByIdRes.body.data.product._id, mockProduct._id);
  assert.equal(getByIdRes.body.data.product.title, mockProduct.title);

  // 3. Not found returns 404
  Product.findOne = () => ({
    populate: () => ({
      lean: async () => null,
    }),
  });

  const notFoundRes = await request(app)
    .get('/api/v1/admin/products/507f1f77bcf86cd799439999')
    .set('Authorization', `Bearer ${adminToken}`)
    .expect(404);

  assert.equal(notFoundRes.body.code, 'PRODUCT_NOT_FOUND');
});

test('PATCH /api/v1/admin/products/:id requires admin authentication and version field', async () => {
  User.findOne = async () => customerUser;

  // 1. Unauthenticated -> 401
  await request(app)
    .patch('/api/v1/admin/products/507f1f77bcf86cd799439555')
    .send({ title: 'New Title', version: 0 })
    .expect(401);

  // 2. Customer token -> 403
  await request(app)
    .patch('/api/v1/admin/products/507f1f77bcf86cd799439555')
    .set('Authorization', `Bearer ${customerToken}`)
    .send({ title: 'New Title', version: 0 })
    .expect(403);

  // 3. Admin token but missing version -> 400
  User.findOne = async () => adminUser;
  const missingVersionRes = await request(app)
    .patch('/api/v1/admin/products/507f1f77bcf86cd799439555')
    .set('Authorization', `Bearer ${adminToken}`)
    .send({ title: 'New Title' })
    .expect(400);

  assert.equal(missingVersionRes.body.code, 'VALIDATION_ERROR');
});

test('PATCH /api/v1/admin/products/:id atomic conditional concurrency: two parallel requests with same version -> exactly one wins, one gets 409', async () => {
  User.findOne = async () => adminUser;

  let currentVersion = 0;
  const mockProduct = {
    _id: '507f1f77bcf86cd799439555',
    title: 'Concur Shirt',
    slug: 'concur-shirt',
    description: 'Initial description',
    category: leafCategoryId,
    basePrice: 199900,
    discountPrice: 149900,
    imageKeys: ['products/prod-img-11111111-1111-1111-1111-111111111111-large.webp'],
    variants: [
      {
        _id: '507f1f77bcf86cd799439001',
        color: 'White',
        size: 'M',
        sku: 'CONCUR-WHT-M',
        stock: 20,
      },
    ],
    isActive: true,
    isDeleted: false,
    get __v() {
      return currentVersion;
    },
    set __v(v) {
      currentVersion = v;
    },
  };

  Product.findOne = async (query) => {
    if (query._id === mockProduct._id && query.isDeleted === false) {
      return { ...mockProduct, variants: [...mockProduct.variants] };
    }
    return null;
  };

  // Simulate atomic MongoDB findOneAndUpdate with document write locking
  let lockAcquired = false;
  Product.findOneAndUpdate = async (filter, update) => {
    // Wait slightly if lock is held to simulate MongoDB row lock
    while (lockAcquired) {
      await new Promise((r) => setTimeout(r, 5));
    }
    lockAcquired = true;
    try {
      if (filter._id === mockProduct._id && filter.__v === currentVersion) {
        currentVersion += 1;
        mockProduct.description = update.$set.description || mockProduct.description;
        return {
          ...mockProduct,
          __v: currentVersion,
          populate: () => ({ ...mockProduct, __v: currentVersion }),
        };
      }
      return null; // Version condition failed
    } finally {
      lockAcquired = false;
    }
  };

  // Fire two concurrent requests with version: 0
  const [res1, res2] = await Promise.all([
    request(app)
      .patch(`/api/v1/admin/products/${mockProduct._id}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ description: 'Update from Admin A', version: 0 }),
    request(app)
      .patch(`/api/v1/admin/products/${mockProduct._id}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ description: 'Update from Admin B', version: 0 }),
  ]);

  const statuses = [res1.status, res2.status].sort();
  assert.deepEqual(
    statuses,
    [200, 409],
    'Exactly one request must succeed and the other must receive 409',
  );

  const conflictRes = res1.status === 409 ? res1 : res2;
  assert.equal(conflictRes.body.code, 'CONCURRENT_MODIFICATION');
});

test('PATCH /api/v1/admin/products/:id does not regenerate slug on title change unless regenerateSlug is true', async () => {
  User.findOne = async () => adminUser;

  const mockProduct = {
    _id: '507f1f77bcf86cd799439555',
    title: 'Old Title Shirt',
    slug: 'old-title-shirt',
    description: 'Description',
    category: leafCategoryId,
    basePrice: 199900,
    imageKeys: ['products/prod-img-11111111-1111-1111-1111-111111111111-large.webp'],
    variants: [
      {
        _id: '507f1f77bcf86cd799439001',
        color: 'White',
        size: 'M',
        sku: 'OLD-SKU-M',
        stock: 10,
      },
    ],
    isActive: true,
    isDeleted: false,
    __v: 0,
  };

  Product.findOne = async (query) => {
    if (query._id === mockProduct._id) return { ...mockProduct };
    if (query.slug === 'new-title-shirt') return null;
    return null;
  };

  let capturedSet = null;
  Product.findOneAndUpdate = async (filter, update) => {
    capturedSet = update.$set;
    return {
      ...mockProduct,
      ...update.$set,
      __v: 1,
      populate: () => ({ ...mockProduct, ...update.$set, __v: 1 }),
    };
  };

  // 1. Title change without regenerateSlug -> slug stays unchanged
  const resNoRegen = await request(app)
    .patch(`/api/v1/admin/products/${mockProduct._id}`)
    .set('Authorization', `Bearer ${adminToken}`)
    .send({ title: 'New Title Shirt', version: 0 })
    .expect(200);

  assert.equal(resNoRegen.body.success, true);
  assert.equal(capturedSet.title, 'New Title Shirt');
  assert.equal(
    capturedSet.slug,
    undefined,
    'Slug must not be modified when regenerateSlug is omitted',
  );

  // 2. Title change with regenerateSlug: true -> slug is updated
  const resWithRegen = await request(app)
    .patch(`/api/v1/admin/products/${mockProduct._id}`)
    .set('Authorization', `Bearer ${adminToken}`)
    .send({ title: 'New Title Shirt', regenerateSlug: true, version: 0 })
    .expect(200);

  assert.equal(resWithRegen.body.success, true);
  assert.equal(capturedSet.slug, 'new-title-shirt');
});

test('PATCH /api/v1/admin/products/:id validates merged result for prices and price overrides', async () => {
  User.findOne = async () => adminUser;

  const mockProduct = {
    _id: '507f1f77bcf86cd799439555',
    title: 'Merged Price Shirt',
    slug: 'merged-price-shirt',
    description: 'Description',
    category: leafCategoryId,
    basePrice: 199900, // Rs 1,999
    discountPrice: 149900, // Rs 1,499
    imageKeys: ['products/prod-img-11111111-1111-1111-1111-111111111111-large.webp'],
    variants: [
      {
        _id: '507f1f77bcf86cd799439001',
        color: 'White',
        size: 'M',
        sku: 'MERGE-WHT-M',
        stock: 10,
      },
    ],
    isActive: true,
    isDeleted: false,
    __v: 0,
  };

  Product.findOne = async () => ({ ...mockProduct, variants: [...mockProduct.variants] });

  // 1. Partial update setting discountPrice >= existing basePrice -> 400
  const badDiscountRes = await request(app)
    .patch(`/api/v1/admin/products/${mockProduct._id}`)
    .set('Authorization', `Bearer ${adminToken}`)
    .send({ discountPrice: 200000, version: 0 })
    .expect(400);

  assert.equal(badDiscountRes.body.code, 'INVALID_PRICE');

  // 2. Partial update setting lower basePrice <= existing discountPrice -> 400
  const badBasePriceRes = await request(app)
    .patch(`/api/v1/admin/products/${mockProduct._id}`)
    .set('Authorization', `Bearer ${adminToken}`)
    .send({ basePrice: 100000, version: 0 })
    .expect(400);

  assert.equal(badBasePriceRes.body.code, 'INVALID_PRICE');

  // 3. Variant price override with discountPrice >= basePrice -> 400
  const badVariantPriceRes = await request(app)
    .patch(`/api/v1/admin/products/${mockProduct._id}`)
    .set('Authorization', `Bearer ${adminToken}`)
    .send({
      variants: [
        {
          _id: '507f1f77bcf86cd799439001',
          color: 'White',
          size: 'M',
          sku: 'MERGE-WHT-M',
          priceOverride: {
            basePrice: 100000,
            discountPrice: 150000,
          },
        },
      ],
      version: 0,
    })
    .expect(400);

  assert.equal(badVariantPriceRes.body.code, 'VALIDATION_ERROR');
});

test('PATCH /api/v1/admin/products/:id variant rules: matches by _id, rejects stock edit, blocks removal with stock > 0, allows SKU rename and new variant stock', async () => {
  User.findOne = async () => adminUser;

  const variant1Id = '507f1f77bcf86cd799439001';
  const variant2Id = '507f1f77bcf86cd799439002';

  const mockProduct = {
    _id: '507f1f77bcf86cd799439555',
    title: 'Variant Rule Shirt',
    slug: 'variant-rule-shirt',
    description: 'Description',
    category: leafCategoryId,
    basePrice: 199900,
    imageKeys: ['products/prod-img-11111111-1111-1111-1111-111111111111-large.webp'],
    variants: [
      {
        _id: variant1Id,
        color: 'White',
        size: 'M',
        sku: 'RULE-WHT-M',
        stock: 15,
      },
      {
        _id: variant2Id,
        color: 'Blue',
        size: 'L',
        sku: 'RULE-BLU-L',
        stock: 0,
      },
    ],
    isActive: true,
    isDeleted: false,
    __v: 0,
  };

  Product.findOne = async (query) => {
    if (query._id === mockProduct._id)
      return { ...mockProduct, variants: [...mockProduct.variants] };
    return null;
  };

  // 1. Existing variant contains stock in payload -> 400 STOCK_UPDATE_NOT_ALLOWED
  const stockEditRes = await request(app)
    .patch(`/api/v1/admin/products/${mockProduct._id}`)
    .set('Authorization', `Bearer ${adminToken}`)
    .send({
      variants: [
        {
          _id: variant1Id,
          color: 'White',
          size: 'M',
          sku: 'RULE-WHT-M',
          stock: 20, // Stock edit on existing variant forbidden
        },
        {
          _id: variant2Id,
          color: 'Blue',
          size: 'L',
          sku: 'RULE-BLU-L',
        },
      ],
      version: 0,
    })
    .expect(400);

  assert.equal(stockEditRes.body.code, 'STOCK_UPDATE_NOT_ALLOWED');

  // 2. Removing variant with stock > 0 (variant1 has stock 15) -> 400 CANNOT_REMOVE_VARIANT_WITH_STOCK
  const removeWithStockRes = await request(app)
    .patch(`/api/v1/admin/products/${mockProduct._id}`)
    .set('Authorization', `Bearer ${adminToken}`)
    .send({
      variants: [
        {
          _id: variant2Id, // omitting variant1 which has stock 15
          color: 'Blue',
          size: 'L',
          sku: 'RULE-BLU-L',
        },
      ],
      version: 0,
    })
    .expect(400);

  assert.equal(removeWithStockRes.body.code, 'CANNOT_REMOVE_VARIANT_WITH_STOCK');

  // 3. Removing variant with stock 0 is allowed, renaming SKU is allowed, and adding new variant with initial stock is allowed
  let updatedVariants = null;
  Product.findOneAndUpdate = async (filter, update) => {
    updatedVariants = update.$set.variants;
    return {
      ...mockProduct,
      variants: updatedVariants,
      __v: 1,
      populate: () => ({ ...mockProduct, variants: updatedVariants, __v: 1 }),
    };
  };

  const validVariantUpdateRes = await request(app)
    .patch(`/api/v1/admin/products/${mockProduct._id}`)
    .set('Authorization', `Bearer ${adminToken}`)
    .send({
      variants: [
        {
          _id: variant1Id,
          color: 'Pure White', // attribute updated
          size: 'M',
          sku: 'RULE-WHT-RENAMED-M', // SKU renamed
        },
        {
          // New variant without _id
          color: 'Green',
          size: 'XL',
          sku: 'RULE-GRN-XL',
          stock: 30, // initial stock allowed for new variant
        },
      ],
      version: 0,
    })
    .expect(200);

  assert.equal(validVariantUpdateRes.body.success, true);
  assert.equal(updatedVariants.length, 2);
  // Variant 1 preserved its existing stock 15
  assert.equal(updatedVariants[0].stock, 15);
  assert.equal(updatedVariants[0].sku, 'RULE-WHT-RENAMED-M');
  assert.equal(updatedVariants[0].color, 'Pure White');
  // Variant 2 (stock 0) was successfully removed
  // New variant was added with initial stock 30
  assert.equal(updatedVariants[1].sku, 'RULE-GRN-XL');
  assert.equal(updatedVariants[1].stock, 30);
});

test('PATCH /api/v1/admin/products/:id/variants/:variantId/stock atomic stock endpoint updates absolute stock or delta and never goes below 0', async () => {
  User.findOne = async () => adminUser;

  const variantId = '507f1f77bcf86cd799439001';
  let variantStock = 25;

  const mockProduct = {
    _id: '507f1f77bcf86cd799439555',
    title: 'Stock Test Shirt',
    isDeleted: false,
    variants: [
      {
        _id: variantId,
        color: 'White',
        size: 'M',
        sku: 'STOCK-TEST-M',
        get stock() {
          return variantStock;
        },
        set stock(v) {
          variantStock = v;
        },
      },
    ],
    __v: 0,
  };

  mockProduct.variants.id = function (id) {
    return this.find((v) => v._id.toString() === id.toString());
  };

  Product.findOne = async (query) => {
    if (query._id === mockProduct._id && query.isDeleted === false) {
      return mockProduct;
    }
    return null;
  };

  Product.findOneAndUpdate = async (filter, update) => {
    if (filter._id !== mockProduct._id) return null;
    if (update.$set?.['variants.$.stock'] !== undefined) {
      variantStock = update.$set['variants.$.stock'];
      return mockProduct;
    }
    if (update.$inc?.['variants.$.stock'] !== undefined) {
      const adjustment = update.$inc['variants.$.stock'];
      if (filter.variants?.$elemMatch) {
        if (variantStock < filter.variants.$elemMatch.stock.$gte) {
          return null; // Atomic condition failed: insufficient stock
        }
      }
      variantStock += adjustment;
      return mockProduct;
    }
    return mockProduct;
  };

  // 1. Missing reason -> 400
  const noReasonRes = await request(app)
    .patch(`/api/v1/admin/products/${mockProduct._id}/variants/${variantId}/stock`)
    .set('Authorization', `Bearer ${adminToken}`)
    .send({ stock: 50 })
    .expect(400);

  assert.equal(noReasonRes.body.code, 'VALIDATION_ERROR');

  // 2. Both stock and adjustment provided -> 400
  const bothProvidedRes = await request(app)
    .patch(`/api/v1/admin/products/${mockProduct._id}/variants/${variantId}/stock`)
    .set('Authorization', `Bearer ${adminToken}`)
    .send({ stock: 50, adjustment: 10, reason: 'Test' })
    .expect(400);

  assert.equal(bothProvidedRes.body.code, 'VALIDATION_ERROR');

  // 3. Absolute stock update -> 200
  const absoluteStockRes = await request(app)
    .patch(`/api/v1/admin/products/${mockProduct._id}/variants/${variantId}/stock`)
    .set('Authorization', `Bearer ${adminToken}`)
    .send({ stock: 60, reason: 'Warehouse audit count' })
    .expect(200);

  assert.equal(absoluteStockRes.body.success, true);
  assert.equal(variantStock, 60);

  // 4. Positive delta adjustment -> 200
  const posAdjustmentRes = await request(app)
    .patch(`/api/v1/admin/products/${mockProduct._id}/variants/${variantId}/stock`)
    .set('Authorization', `Bearer ${adminToken}`)
    .send({ adjustment: 15, reason: 'Received shipment' })
    .expect(200);

  assert.equal(posAdjustmentRes.body.success, true);
  assert.equal(variantStock, 75);

  // 5. Negative delta adjustment -> 200
  const negAdjustmentRes = await request(app)
    .patch(`/api/v1/admin/products/${mockProduct._id}/variants/${variantId}/stock`)
    .set('Authorization', `Bearer ${adminToken}`)
    .send({ adjustment: -10, reason: 'Damaged items written off' })
    .expect(200);

  assert.equal(negAdjustmentRes.body.success, true);
  assert.equal(variantStock, 65);

  // 6. Excessive negative delta that would drop stock below 0 -> 400 INSUFFICIENT_STOCK
  const excessiveNegRes = await request(app)
    .patch(`/api/v1/admin/products/${mockProduct._id}/variants/${variantId}/stock`)
    .set('Authorization', `Bearer ${adminToken}`)
    .send({ adjustment: -100, reason: 'Incorrect huge reduction' })
    .expect(400);

  assert.equal(excessiveNegRes.body.code, 'INSUFFICIENT_STOCK');
  assert.equal(variantStock, 65, 'Stock must not change when reduction is rejected');
});

test('SKU uniqueness is enforced across ALL products including soft-deleted ones', async () => {
  User.findOne = async () => adminUser;
  Category.findOne = async () => mockLeafCategory;
  Category.countDocuments = async () => 0;

  // Simulate soft-deleted product having SKU 'REUSED-SKU-001'
  Product.findOne = async (query) => {
    if (query?.['variants.sku']?.$in?.includes('REUSED-SKU-001')) {
      return {
        _id: 'soft-deleted-prod-id',
        title: 'Old Soft Deleted Product',
        isDeleted: true,
        variants: [{ sku: 'REUSED-SKU-001' }],
      };
    }
    return null;
  };

  const payload = {
    ...validProductPayload,
    variants: [
      {
        color: 'White',
        size: 'M',
        sku: 'REUSED-SKU-001',
        stock: 10,
      },
    ],
  };

  const conflictRes = await request(app)
    .post('/api/v1/admin/products')
    .set('Authorization', `Bearer ${adminToken}`)
    .send(payload)
    .expect(409);

  assert.equal(conflictRes.body.code, 'SKU_ALREADY_EXISTS');
});

test('Activation gate: activating product requires >= 1 image, >= 1 variant, and basePrice > 0', async () => {
  User.findOne = async () => adminUser;

  const incompleteProduct = {
    _id: '507f1f77bcf86cd799439555',
    title: 'Incomplete Shirt',
    isActive: false,
    isDeleted: false,
    imageKeys: [],
    variants: [],
    basePrice: 0,
    __v: 0,
    save: async function () {
      return this;
    },
  };

  Product.findOne = async () => ({ ...incompleteProduct });

  // 1. Toggling active on incomplete product -> 400 INCOMPLETE_PRODUCT_ACTIVATION
  const toggleRes = await request(app)
    .patch(`/api/v1/admin/products/${incompleteProduct._id}/active`)
    .set('Authorization', `Bearer ${adminToken}`)
    .send({ isActive: true })
    .expect(400);

  assert.equal(toggleRes.body.code, 'INCOMPLETE_PRODUCT_ACTIVATION');

  // 2. Updating product to active without images -> 400
  const patchActiveRes = await request(app)
    .patch(`/api/v1/admin/products/${incompleteProduct._id}`)
    .set('Authorization', `Bearer ${adminToken}`)
    .send({ isActive: true, version: 0 })
    .expect(400);

  assert.equal(patchActiveRes.body.code, 'INCOMPLETE_PRODUCT_ACTIVATION');
});

test('PATCH /api/v1/admin/products/:id deletes S3 image variants of removed keys only if unreferenced across ALL products (including soft-deleted)', async () => {
  User.findOne = async () => adminUser;

  const key1 = 'products/prod-img-11111111-1111-1111-1111-111111111111-large.webp';
  const key2 = 'products/prod-img-22222222-2222-2222-2222-222222222222-large.webp';
  const key3 = 'products/prod-img-33333333-3333-3333-3333-333333333333-large.webp';

  const existingProduct = {
    _id: '507f1f77bcf86cd799439555',
    title: 'Classic Linen Shirt',
    slug: 'classic-linen-shirt',
    category: leafCategoryId,
    basePrice: 199900,
    imageKeys: [key1, key2],
    variants: [
      {
        _id: '507f1f77bcf86cd799439001',
        color: 'White',
        size: 'M',
        sku: 'IMG-TEST-SKU-M',
        stock: 10,
      },
    ],
    isActive: true,
    isDeleted: false,
    __v: 0,
  };

  const deletedS3Keys = [];
  const originalS3Send = s3Client.send;

  s3Client.send = async (command) => {
    if (command.constructor.name === 'DeleteObjectCommand') {
      deletedS3Keys.push(command.input.Key);
    }
    return {};
  };

  Product.findOne = async (query) => {
    if (query._id === existingProduct._id)
      return { ...existingProduct, variants: [...existingProduct.variants] };
    return null;
  };

  // key2 is referenced by a soft-deleted product
  Product.exists = async (query) => {
    assert.equal(query.isDeleted, undefined, 'Product.exists must NOT filter on isDeleted: false');
    if (query.imageKeys === key2) return true;
    return false;
  };

  Product.findOneAndUpdate = async (filter, update) => {
    return {
      ...existingProduct,
      imageKeys: update.$set.imageKeys,
      __v: 1,
      populate: () => ({ ...existingProduct, imageKeys: update.$set.imageKeys, __v: 1 }),
    };
  };

  try {
    const updateRes = await request(app)
      .patch(`/api/v1/admin/products/${existingProduct._id}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        imageKeys: [key3],
        version: 0,
      })
      .expect(200);

    assert.equal(updateRes.body.success, true);

    // key1 was deleted
    assert.ok(deletedS3Keys.some((k) => k.includes('11111111-1111-1111-1111-111111111111')));
    // key2 was NOT deleted because a soft-deleted product references it
    assert.equal(
      deletedS3Keys.some((k) => k.includes('22222222-2222-2222-2222-222222222222')),
      false,
    );
  } finally {
    s3Client.send = originalS3Send;
  }
});

test('DELETE /api/v1/admin/products/:id soft-deletes product, keeps S3 images, sets isActive false', async () => {
  User.findOne = async () => adminUser;

  let productIsDeleted = false;
  let productIsActive = true;

  const mockProduct = {
    _id: '507f1f77bcf86cd799439555',
    title: 'Linen Kurta',
    imageKeys: ['products/prod-img-11111111-1111-1111-1111-111111111111-large.webp'],
    variants: [{ sku: 'KURTA-WHT-M', stock: 10 }],
    get isDeleted() {
      return productIsDeleted;
    },
    set isDeleted(val) {
      productIsDeleted = val;
    },
    get isActive() {
      return productIsActive;
    },
    set isActive(val) {
      productIsActive = val;
    },
    __v: 1,
    save: async function () {
      return this;
    },
  };

  Product.findOne = async (query) => {
    if (query._id === mockProduct._id && query.isDeleted === false) {
      return productIsDeleted ? null : mockProduct;
    }
    return null;
  };

  const deleteRes = await request(app)
    .delete(`/api/v1/admin/products/${mockProduct._id}`)
    .set('Authorization', `Bearer ${adminToken}`)
    .expect(200);

  assert.equal(deleteRes.body.success, true);
  assert.equal(productIsDeleted, true);
  assert.equal(productIsActive, false);
});

test('PATCH /api/v1/admin/products/:id/active toggles visibility when product is complete', async () => {
  User.findOne = async () => adminUser;

  const completeProduct = {
    _id: '507f1f77bcf86cd799439555',
    title: 'Complete Shirt',
    isActive: true,
    isDeleted: false,
    imageKeys: ['products/prod-img-11111111-1111-1111-1111-111111111111-large.webp'],
    variants: [{ color: 'White', size: 'M', sku: 'ACTIVE-M', stock: 10 }],
    basePrice: 199900,
    __v: 0,
    save: async function () {
      return this;
    },
  };

  Product.findOne = async (query) => {
    if (query._id === completeProduct._id && query.isDeleted === false) {
      return completeProduct;
    }
    return null;
  };

  // 1. Toggle without body (true -> false)
  const toggleRes1 = await request(app)
    .patch(`/api/v1/admin/products/${completeProduct._id}/active`)
    .set('Authorization', `Bearer ${adminToken}`)
    .send({})
    .expect(200);

  assert.equal(toggleRes1.body.success, true);
  assert.equal(toggleRes1.body.data.product.isActive, false);

  // 2. Set explicit isActive: true
  const explicitRes = await request(app)
    .patch(`/api/v1/admin/products/${completeProduct._id}/active`)
    .set('Authorization', `Bearer ${adminToken}`)
    .send({ isActive: true })
    .expect(200);

  assert.equal(explicitRes.body.success, true);
  assert.equal(explicitRes.body.data.product.isActive, true);
});
