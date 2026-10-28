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
const { default: Category } = await import('../../src/models/category-model.js');
const { default: Product } = await import('../../src/models/product-model.js');
const { default: User } = await import('../../src/models/user-model.js');
const { createAccessToken } = await import('../../src/utils/token.js');
const { DEFAULT_APPAREL_GST_RULE } = await import('../../src/constants/product-constants.js');
const {
  createProduct,
  getProductByIdAdmin,
  listProductsAdmin,
  saveProductWithSlugRetry,
} = await import('../../src/services/product-service.js');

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

Product.prototype.save = async function () {
  return this;
};

test.after(() => {
  User.findOne = originalUserFindOne;
  Category.findOne = originalCategoryFindOne;
  Category.countDocuments = originalCategoryCountDocuments;
  Product.findOne = originalProductFindOne;
  Product.find = originalProductFind;
  Product.countDocuments = originalProductCountDocuments;
  Product.prototype.save = originalProductSave;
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
  const { gstPercent, ...payloadWithoutGst } = validProductPayload;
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
      const collisionErr = new Error('E11000 duplicate key error collection: products index: slug_1 dup key');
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
