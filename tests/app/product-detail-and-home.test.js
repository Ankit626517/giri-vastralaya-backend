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
process.env.RATE_LIMIT_MAX_REQUESTS = '500';
process.env.RATE_LIMIT_WINDOW_MS = '60000';

const { default: app } = await import('../../src/app/app.js');
const { default: Category } = await import('../../src/models/category-model.js');
const { default: Product } = await import('../../src/models/product-model.js');
const { default: ProcessedImage } = await import('../../src/models/processed-image-model.js');
const {
  getProductBySlugPublic,
  getRelatedProductsPublic,
  getHomePageData,
  resolveProductImageDetails,
} = await import('../../src/services/product-service.js');
const {
  createProductRequestSchema,
  updateProductRequestSchema,
} = await import('../../src/validators/product-schema.js');
const { MAX_PRODUCT_IMAGES } = await import('../../src/constants/product-constants.js');
const { invalidateCategoryCache } = await import('../../src/services/category-service.js');

const originalCategoryFind = Category.find;
const originalCategoryFindOne = Category.findOne;
const originalProductFind = Product.find;
const originalProductFindOne = Product.findOne;
const originalProductAggregate = Product.aggregate;
const originalProcessedImageFind = ProcessedImage.find;

ProcessedImage.find = () => ({
  lean: async () => [],
});

test.after(() => {
  Category.find = originalCategoryFind;
  Category.findOne = originalCategoryFindOne;
  Product.find = originalProductFind;
  Product.findOne = originalProductFindOne;
  Product.aggregate = originalProductAggregate;
  ProcessedImage.find = originalProcessedImageFind;
});

const mockCategories = [
  {
    _id: '607f1f77bcf86cd799439001',
    name: 'Men',
    slug: 'men',
    parent: null,
    imageKey: 'categories/men.webp',
    isActive: true,
    isDeleted: false,
  },
  {
    _id: '607f1f77bcf86cd799439002',
    name: 'Topwear',
    slug: 'men-topwear',
    parent: '607f1f77bcf86cd799439001',
    imageKey: null,
    isActive: true,
    isDeleted: false,
  },
  {
    _id: '607f1f77bcf86cd799439003',
    name: 'Shirts',
    slug: 'men-topwear-shirts',
    parent: '607f1f77bcf86cd799439002',
    imageKey: null,
    isActive: true,
    isDeleted: false,
  },
  {
    _id: '607f1f77bcf86cd799439004',
    name: 'T-Shirts',
    slug: 'men-topwear-tshirts',
    parent: '607f1f77bcf86cd799439002',
    imageKey: null,
    isActive: true,
    isDeleted: false,
  },
  {
    _id: '607f1f77bcf86cd799439005',
    name: 'Inactive Branch',
    slug: 'inactive-branch',
    parent: null,
    imageKey: null,
    isActive: false,
    isDeleted: false,
  },
  {
    _id: '607f1f77bcf86cd799439006',
    name: 'Sub Inactive',
    slug: 'inactive-sub',
    parent: '607f1f77bcf86cd799439005',
    imageKey: null,
    isActive: true,
    isDeleted: false,
  },
];

const setupCategoryMocks = () => {
  invalidateCategoryCache();
  Category.find = () => ({
    select: () => ({
      lean: async () => mockCategories,
    }),
    sort: () => ({
      lean: async () => mockCategories,
    }),
    lean: async () => mockCategories,
  });
};

const createMockProduct = (overrides = {}) => ({
  _id: '507f1f77bcf86cd799439111',
  title: 'Pure Linen Mandarin Shirt',
  slug: 'pure-linen-mandarin-shirt',
  description: 'Premium pure linen shirt with a modern mandarin collar.',
  category: '607f1f77bcf86cd799439003', // Shirts
  brand: 'Giri Vastralaya',
  gender: 'men',
  fabric: '100% Linen',
  fit: 'regular',
  tags: ['linen', 'summer', 'mandarin'],
  imageKeys: [
    'products/prod-img-11111111-1111-1111-1111-111111111111-large.webp',
    'products/prod-img-22222222-2222-2222-2222-222222222222-large.webp',
  ],
  imageDetails: [
    {
      key: 'products/prod-img-11111111-1111-1111-1111-111111111111-large.webp',
      width: 1200,
      height: 1600,
    },
  ],
  basePrice: 249900,
  discountPrice: 199900,
  minEffectivePrice: 199900,
  maxEffectivePrice: 219900,
  hsnCode: '6205',
  gstPercent: 5,
  costPrice: 90000, // INTERNAL - MUST NEVER BE LEAKED
  sizeChart: [
    { size: 'M', chest: 104, waist: 98, length: 74 },
    { size: 'L', chest: 110, waist: 104, length: 76 },
  ],
  ratingsSummary: {
    average: 4.5,
    count: 12,
  },
  variants: [
    {
      _id: '507f1f77bcf86cd799439221',
      color: 'White',
      colorHex: '#FFFFFF',
      size: 'M',
      sku: 'GV-LIN-WHT-M',
      stock: 3, // Low stock: <= 5
    },
    {
      _id: '507f1f77bcf86cd799439222',
      color: 'White',
      colorHex: '#FFFFFF',
      size: 'L',
      sku: 'GV-LIN-WHT-L',
      stock: 15, // Ample stock: > 5
      priceOverride: {
        basePrice: 269900,
        discountPrice: 219900,
      },
    },
    {
      _id: '507f1f77bcf86cd799439223',
      color: 'Beige',
      colorHex: '#F5F5DC',
      size: 'M',
      sku: 'GV-LIN-BEI-M',
      stock: 0, // Out of stock
    },
  ],
  isActive: true,
  isDeleted: false,
  createdAt: new Date(Date.now() - 5 * 86400000), // 5 days old
  updatedAt: new Date(),
  __v: 1,
  ...overrides,
});

test('GET /api/v1/products/:slug returns 200 with explicit whitelist and SEO block', async () => {
  setupCategoryMocks();
  const mock = createMockProduct();

  Product.findOne = () => ({
    lean: async () => mock,
  });

  const res = await request(app)
    .get('/api/v1/products/pure-linen-mandarin-shirt')
    .expect(200);

  // Cache-Control header check
  assert.equal(
    res.headers['cache-control'],
    'public, max-age=120, stale-while-revalidate=60',
  );

  const product = res.body.data.product;

  // Basic attributes
  assert.equal(product.id, mock._id);
  assert.equal(product.title, mock.title);
  assert.equal(product.slug, mock.slug);
  assert.equal(product.description, mock.description);
  assert.equal(product.fabric, '100% Linen');
  assert.equal(product.fit, 'regular');
  assert.equal(product.gender, 'men');
  assert.deepEqual(product.tags, ['linen', 'summer', 'mandarin']);
  assert.equal(product.brand, 'Giri Vastralaya');

  // Images: ALL images included with thumb, medium, and large URLs
  assert.equal(product.images.length, 2);
  assert.ok(product.images[0].thumb);
  assert.ok(product.images[0].medium);
  assert.ok(product.images[0].large);
  assert.equal(product.images[0].width, 1200);
  assert.equal(product.images[0].height, 1600);

  // Unstored image dimensions return null
  assert.equal(product.images[1].width, null);
  assert.equal(product.images[1].height, null);

  // Category breadcrumbs path from root
  assert.deepEqual(product.categoryPath, [
    { id: '607f1f77bcf86cd799439001', name: 'Men', slug: 'men' },
    { id: '607f1f77bcf86cd799439002', name: 'Topwear', slug: 'men-topwear' },
    { id: '607f1f77bcf86cd799439003', name: 'Shirts', slug: 'men-topwear-shirts' },
  ]);

  // Variants whitelist and stock masking
  assert.equal(product.variants.length, 3);
  // Variant 1: stock = 3 (low stock <= 5)
  assert.equal(product.variants[0].in_stock, true);
  assert.equal(product.variants[0].lowStockCount, 3);
  assert.equal(product.variants[0].stock, undefined); // Exact stock NOT exposed

  // Variant 2: stock = 15 (ample stock > 5)
  assert.equal(product.variants[1].in_stock, true);
  assert.equal(product.variants[1].lowStockCount, null); // Masked
  assert.equal(product.variants[1].stock, undefined);

  // Variant 3: stock = 0
  assert.equal(product.variants[2].in_stock, false);
  assert.equal(product.variants[2].lowStockCount, null);

  // Variant prices
  assert.equal(product.variants[0].price, 199900);
  assert.equal(product.variants[0].originalPrice, 249900);
  assert.equal(product.variants[1].price, 219900);
  assert.equal(product.variants[1].originalPrice, 269900);

  // Ratings summary & placeholder breakdown
  assert.equal(product.ratingsSummary.average, 4.5);
  assert.equal(product.ratingsSummary.count, 12);
  assert.deepEqual(product.ratingBreakdown, { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 });

  // Size chart & SEO
  assert.deepEqual(product.sizeChart, mock.sizeChart);
  assert.ok(product.updatedAt);
  assert.deepEqual(product.seo, {
    title: 'Pure Linen Mandarin Shirt | Giri Vastralaya',
    description: 'Premium pure linen shirt with a modern mandarin collar.',
    canonicalPath: '/products/pure-linen-mandarin-shirt',
  });

  // Strict blacklist: verify internal & sensitive fields are NEVER exposed
  assert.equal(product.hsnCode, undefined);
  assert.equal(product.gstPercent, undefined);
  assert.equal(product.costPrice, undefined);
  assert.equal(product.isDeleted, undefined);
  assert.equal(product.deletedAt, undefined);
  assert.equal(product.__v, undefined);
});

test('GET /api/v1/products/:slug returns 404 for missing, inactive, deleted, or hidden-category products', async () => {
  setupCategoryMocks();

  // 1. Missing product
  Product.findOne = () => ({ lean: async () => null });
  const missingRes = await request(app)
    .get('/api/v1/products/does-not-exist')
    .expect(404);
  assert.equal(missingRes.body.code, 'NOT_FOUND');
  assert.equal(missingRes.body.message, 'Product not found');

  // 2. Inactive product
  Product.findOne = () => ({
    lean: async () => createMockProduct({ isActive: false }),
  });
  const inactiveRes = await request(app)
    .get('/api/v1/products/inactive-product')
    .expect(404);
  assert.equal(inactiveRes.body.code, 'NOT_FOUND');

  // 3. Soft-deleted product
  Product.findOne = () => ({
    lean: async () => createMockProduct({ isDeleted: true }),
  });
  const deletedRes = await request(app)
    .get('/api/v1/products/deleted-product')
    .expect(404);
  assert.equal(deletedRes.body.code, 'NOT_FOUND');

  // 4. Product belonging to category with inactive ancestor chain (inactive-sub under inactive-branch)
  Product.findOne = () => ({
    lean: async () => createMockProduct({ category: '607f1f77bcf86cd799439006' }),
  });
  const hiddenCategoryRes = await request(app)
    .get('/api/v1/products/hidden-category-product')
    .expect(404);
  assert.equal(hiddenCategoryRes.body.code, 'NOT_FOUND');
  assert.equal(hiddenCategoryRes.body.message, 'Product not found');
});

test('GET /api/v1/products/:slug/related ranks by shared tags, popularity, and falls back to parent category', async () => {
  setupCategoryMocks();
  const target = createMockProduct({
    tags: ['cotton', 'casual', 'summer'],
  });

  // Target product
  Product.findOne = () => ({ lean: async () => target });

  // Only 2 products in same leaf category (less than 4, triggering fallback to parent category)
  const leafCandidates = [
    {
      _id: '507f1f77bcf86cd799439301',
      title: 'Leaf Shirt 1 (3 shared tags)',
      slug: 'leaf-shirt-1',
      tags: ['cotton', 'casual', 'summer'],
      ratingsSummary: { count: 5, average: 4 },
      basePrice: 100000,
      imageKeys: [],
      variants: [{ size: 'M', stock: 10 }],
      category: target.category,
      createdAt: new Date(),
    },
    {
      _id: '507f1f77bcf86cd799439302',
      title: 'Leaf Shirt 2 (1 shared tag)',
      slug: 'leaf-shirt-2',
      tags: ['cotton'],
      ratingsSummary: { count: 20, average: 4.8 },
      basePrice: 120000,
      imageKeys: [],
      variants: [{ size: 'M', stock: 10 }],
      category: target.category,
      createdAt: new Date(),
    },
  ];

  // 3 products in parent category (Topwear)
  const parentCandidates = [
    {
      _id: '507f1f77bcf86cd799439401',
      title: 'Parent T-Shirt 1 (2 shared tags)',
      slug: 'parent-tshirt-1',
      tags: ['cotton', 'summer'],
      ratingsSummary: { count: 10, average: 4.2 },
      basePrice: 80000,
      imageKeys: [],
      variants: [{ size: 'M', stock: 5 }],
      category: '607f1f77bcf86cd799439004',
      createdAt: new Date(),
    },
    {
      _id: '507f1f77bcf86cd799439402',
      title: 'Parent T-Shirt 2 (0 shared tags, high popularity)',
      slug: 'parent-tshirt-2',
      tags: ['plain'],
      ratingsSummary: { count: 50, average: 4.9 },
      basePrice: 90000,
      imageKeys: [],
      variants: [{ size: 'M', stock: 5 }],
      category: '607f1f77bcf86cd799439004',
      createdAt: new Date(),
    },
  ];

  let queryCallCount = 0;
  Product.find = () => ({
    sort: () => ({
      limit: () => ({
        lean: async () => {
          queryCallCount += 1;
          if (queryCallCount === 1) return leafCandidates;
          return parentCandidates;
        },
      }),
    }),
  });

  const res = await request(app)
    .get('/api/v1/products/pure-linen-mandarin-shirt/related')
    .expect(200);

  assert.equal(
    res.headers['cache-control'],
    'public, max-age=120, stale-while-revalidate=60',
  );

  const related = res.body.data.products;
  assert.equal(related.length, 4);

  // Order verification:
  // 1st: Leaf Shirt 1 (3 shared tags)
  assert.equal(related[0].id, '507f1f77bcf86cd799439301');
  // 2nd: Leaf Shirt 2 (1 shared tag)
  assert.equal(related[1].id, '507f1f77bcf86cd799439302');
  // 3rd: Parent T-Shirt 1 (2 shared tags from fallback)
  assert.equal(related[2].id, '507f1f77bcf86cd799439401');
  // 4th: Parent T-Shirt 2 (0 shared tags from fallback)
  assert.equal(related[3].id, '507f1f77bcf86cd799439402');

  // Same card shape as C2.5
  assert.ok(related[0].prices);
  assert.ok(related[0].variantsSummary);
});

test('GET /api/v1/home returns trending, newArrivals, and top-level categories with product count', async () => {
  setupCategoryMocks();

  const mockProductDoc = (id, title, isFeatured, featuredRank, stock) => ({
    _id: id,
    title,
    slug: `product-${id}`,
    basePrice: 150000,
    minEffectivePrice: 150000,
    maxEffectivePrice: 150000,
    isFeatured,
    featuredRank,
    imageKeys: [],
    variants: [{ size: 'M', stock }],
    ratingsSummary: { count: 10, average: 4.5 },
    category: '607f1f77bcf86cd799439003',
    createdAt: new Date(),
  });

  // Mock product finds:
  // Call 1: featured products
  // Call 2: popular fill
  // Call 3: new arrivals (stock > 0)
  let findCount = 0;
  Product.find = (filter) => ({
    sort: () => ({
      limit: (l) => ({
        lean: async () => {
          findCount += 1;
          if (filter.isFeatured) {
            return [
              mockProductDoc('1', 'Featured Top', true, 1, 10),
            ];
          }
          if (filter._id?.$nin) {
            return [
              mockProductDoc('2', 'Popular Fill', false, 0, 5),
            ];
          }
          if (filter['variants.stock']) {
            return [
              mockProductDoc('3', 'New Arrival', false, 0, 8),
            ];
          }
          return [];
        },
      }),
    }),
  });

  // Mock aggregate for categories product count
  Product.aggregate = async () => [
    { _id: '607f1f77bcf86cd799439003', count: 15 }, // Shirts
    { _id: '607f1f77bcf86cd799439004', count: 10 }, // T-Shirts
  ];

  const res = await request(app).get('/api/v1/home').expect(200);

  assert.equal(
    res.headers['cache-control'],
    'public, max-age=120, stale-while-revalidate=60',
  );

  const { trending, newArrivals, categories } = res.body.data;

  // Trending has 2 products (1 featured + 1 popular fill)
  assert.equal(trending.length, 2);
  assert.equal(trending[0].id, '1');
  assert.equal(trending[1].id, '2');

  // New arrivals has 1 product
  assert.equal(newArrivals.length, 1);
  assert.equal(newArrivals[0].id, '3');

  // Top level categories
  assert.equal(categories.length, 1); // Only 'Men' is root (parent === null)
  assert.equal(categories[0].name, 'Men');
  assert.equal(categories[0].slug, 'men');
  assert.ok(categories[0].imageUrl);
  // Total count under 'Men' department (Shirts + T-Shirts = 15 + 10 = 25)
  assert.equal(categories[0].productCount, 25);
});

test('Public detail, related, and home reject unexpected query parameters', async () => {
  // 1. /products/:slug?unknown=1
  const slugRes = await request(app)
    .get('/api/v1/products/any-slug?unknown=1')
    .expect(400);
  assert.equal(slugRes.body.code, 'VALIDATION_ERROR');

  // 2. /products/:slug/related?unknown=1
  const relatedRes = await request(app)
    .get('/api/v1/products/any-slug/related?unknown=1')
    .expect(400);
  assert.equal(relatedRes.body.code, 'VALIDATION_ERROR');

  // 3. /home?unknown=1
  const homeRes = await request(app).get('/api/v1/home?unknown=1').expect(400);
  assert.equal(homeRes.body.code, 'VALIDATION_ERROR');
});

test('Public GET responses include Cache-Control and Vary: Origin when CORS is active', async () => {
  Product.find = () => ({
    sort: () => ({
      limit: () => ({
        lean: async () => [],
      }),
    }),
  });
  Product.aggregate = async () => [];

  const res = await request(app)
    .get('/api/v1/home')
    .set('Origin', 'http://client.example.test')
    .expect(200);

  assert.equal(res.headers['cache-control'], 'public, max-age=120, stale-while-revalidate=60');
  assert.ok(res.headers['vary'], 'Vary header should be present');
  assert.match(res.headers['vary'], /Origin/i, 'Vary header should contain Origin');
});

test('Product validation caps imageKeys at MAX_PRODUCT_IMAGES (8) and enforces imageDetails key matching and dimension bounds', async () => {
  assert.equal(MAX_PRODUCT_IMAGES, 8);

  const validKey = (i) => `products/prod-img-11111111-1111-1111-1111-11111111111${i}-large.webp`;

  const validPayload = {
    title: 'Valid Product',
    description: 'A test product description that satisfies validation.',
    category: '607f1f77bcf86cd799439003',
    gender: 'men',
    fabric: 'Cotton',
    fit: 'regular',
    basePrice: 199900,
    hsnCode: '6205',
    imageKeys: [validKey(1)],
    variants: [
      {
        color: 'White',
        size: 'M',
        sku: 'GV-TEST-WHT-M',
        stock: 10,
      },
    ],
  };

  // 1. Rejects 9 images (> MAX_PRODUCT_IMAGES)
  const nineImages = Array.from({ length: 9 }, (_, i) => validKey(i));
  const nineImagesResult = createProductRequestSchema.safeParse({
    body: {
      ...validPayload,
      imageKeys: nineImages,
    },
    params: {},
    query: {},
  });
  assert.equal(nineImagesResult.success, false);
  assert.match(nineImagesResult.error.issues[0].message, /cannot have more than 8 images/i);

  // 2. Rejects imageDetails with key not in imageKeys
  const foreignKeyResult = createProductRequestSchema.safeParse({
    body: {
      ...validPayload,
      imageDetails: [
        {
          key: validKey(9), // Not in imageKeys!
          width: 800,
          height: 1067,
        },
      ],
    },
    params: {},
    query: {},
  });
  assert.equal(foreignKeyResult.success, false);
  assert.match(foreignKeyResult.error.issues[0].message, /must exist in imageKeys/i);

  // 3. Rejects large image width exceeding 1280
  const oversizedWidthResult = createProductRequestSchema.safeParse({
    body: {
      ...validPayload,
      imageDetails: [
        {
          key: validKey(1),
          width: 1400, // Exceeds 1280 max
          height: 1867,
        },
      ],
    },
    params: {},
    query: {},
  });
  assert.equal(oversizedWidthResult.success, false);
  assert.match(oversizedWidthResult.error.issues[0].message, /cannot exceed 1280/i);
});

test('resolveProductImageDetails reads server-side dimensions from ProcessedImage and removes details of removed keys', async () => {
  const originalProcessedFind = ProcessedImage.find;
  try {
    const key1 = 'products/prod-img-11111111-1111-1111-1111-111111111111-large.webp';
    const key2 = 'products/prod-img-22222222-2222-2222-2222-222222222222-large.webp';
    const removedKey = 'products/prod-img-33333333-3333-3333-3333-333333333333-large.webp';

    // Mock ProcessedImage.find
    ProcessedImage.find = ({ key }) => ({
      lean: async () => {
        const keys = key.$in || [];
        const records = [];
        if (keys.includes(key1)) {
          records.push({ key: key1, width: 1200, height: 1600 });
        }
        return records;
      },
    });

    // Case A: key1 found in DB -> uses DB dimensions (1200x1600)
    // Case B: key2 has client-provided dimensions (800x1067)
    // Case C: removedKey was in old details -> should be completely dropped because not in imageKeys
    const details = await resolveProductImageDetails(
      [key1, key2], // new imageKeys (removedKey is not here)
      [
        { key: key1, width: 999, height: 999 }, // client attempts to spoof key1
        { key: key2, width: 800, height: 1067 },
        { key: removedKey, width: 600, height: 800 },
      ],
    );

    assert.equal(details.length, 2);
    // key1 strictly preferred server DB record over client spoofed dimensions
    assert.deepEqual(details[0], { key: key1, width: 1200, height: 1600 });
    // key2 used validated client fallback
    assert.deepEqual(details[1], { key: key2, width: 800, height: 1067 });
    // removedKey is not in the output
    assert.equal(details.some((d) => d.key === removedKey), false);
  } finally {
    ProcessedImage.find = originalProcessedFind;
  }
});
