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
const { computeProductEffectivePrices } = await import('../../src/services/product-service.js');
const { getActiveCategoryBranchIds, invalidateCategoryCache } =
  await import('../../src/services/category-service.js');
const { sanitizeSearchQuery } = await import('../../src/validators/product-query-schema.js');
const { backfillEffectivePrice } = await import('../../scripts/backfill-effective-price.js');
const { backfillColorKey } = await import('../../scripts/backfill-color-key.js');

const originalCategoryFind = Category.find;
const originalCategoryFindOne = Category.findOne;
const originalProductFind = Product.find;
const originalProductCountDocuments = Product.countDocuments;
const originalProductUpdateOne = Product.updateOne;

test.after(() => {
  Category.find = originalCategoryFind;
  Category.findOne = originalCategoryFindOne;
  Product.find = originalProductFind;
  Product.countDocuments = originalProductCountDocuments;
  Product.updateOne = originalProductUpdateOne;
});

const mockCategories = [
  {
    _id: '607f1f77bcf86cd799439001',
    name: 'Men',
    slug: 'men',
    parent: null,
    isActive: true,
    isDeleted: false,
  },
  {
    _id: '607f1f77bcf86cd799439002',
    name: 'Topwear',
    slug: 'men-topwear',
    parent: '607f1f77bcf86cd799439001',
    isActive: true,
    isDeleted: false,
  },
  {
    _id: '607f1f77bcf86cd799439003',
    name: 'Shirts',
    slug: 'men-topwear-shirts',
    parent: '607f1f77bcf86cd799439002',
    isActive: true,
    isDeleted: false,
  },
  {
    _id: '607f1f77bcf86cd799439004',
    name: 'Inactive Branch',
    slug: 'inactive-branch',
    parent: null,
    isActive: false,
    isDeleted: false,
  },
  {
    _id: '607f1f77bcf86cd799439005',
    name: 'Sub Inactive',
    slug: 'inactive-sub',
    parent: '607f1f77bcf86cd799439004',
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
    lean: async () => mockCategories,
  });
};

test('GET /api/v1/products is publicly accessible without authentication', async () => {
  setupCategoryMocks();
  Product.countDocuments = async () => 0;
  Product.find = () => ({
    sort: () => ({
      skip: () => ({
        limit: () => ({
          lean: async () => [],
        }),
      }),
    }),
  });

  const res = await request(app).get('/api/v1/products').expect(200);

  assert.equal(res.body.success, true);
  assert.deepEqual(res.body.data.products, []);
  assert.equal(res.body.data.total, 0);
  assert.equal(res.body.data.page, 1);
  assert.equal(res.body.data.limit, 20);
});

test('Validation: Rejects unknown query parameters, invalid sorts, and excessive pagination', async () => {
  // 1. Unknown param
  const unknownParamRes = await request(app).get('/api/v1/products?unknownParam=true').expect(400);
  assert.equal(unknownParamRes.body.code, 'VALIDATION_ERROR');

  // 2. Invalid sort
  const invalidSortRes = await request(app)
    .get('/api/v1/products?sort=unsupported_sort')
    .expect(400);
  assert.equal(invalidSortRes.body.code, 'VALIDATION_ERROR');

  // 3. Relevance sort without search query q
  const relevanceNoQRes = await request(app).get('/api/v1/products?sort=relevance').expect(400);
  assert.equal(relevanceNoQRes.body.code, 'VALIDATION_ERROR');

  // 4. page * limit > 10000 cap
  const deepPagingRes = await request(app)
    .get('/api/v1/products?page=250&limit=41') // 250 * 41 = 10250 > 10000
    .expect(400);
  assert.equal(deepPagingRes.body.code, 'VALIDATION_ERROR');
  assert.ok(
    deepPagingRes.body.errors?.some((e) => e.message.includes('10,000')),
    'Expected 10,000 cap validation message in errors',
  );

  // 5. minPrice > maxPrice
  const invertedPriceRes = await request(app)
    .get('/api/v1/products?minPrice=50000&maxPrice=20000')
    .expect(400);
  assert.equal(invertedPriceRes.body.code, 'VALIDATION_ERROR');

  // 6. q < 2 characters
  const shortQRes = await request(app).get('/api/v1/products?q=a').expect(400);
  assert.equal(shortQRes.body.code, 'VALIDATION_ERROR');
});

test('Text search sanitization: neutralizes leading minus and double quotes', () => {
  assert.equal(sanitizeSearchQuery('"cotton kurta"'), 'cotton kurta');
  assert.equal(sanitizeSearchQuery('-linen -shirt'), 'linen shirt');
  assert.equal(sanitizeSearchQuery('“premium” --silk'), 'premium silk');
  assert.equal(sanitizeSearchQuery('plain t-shirt'), 'plain t-shirt'); // Keeps internal hyphen
});

test('Same-variant filter ($elemMatch): Red in L and Blue in M must NOT match size=M&color=Red', async () => {
  setupCategoryMocks();

  let capturedFilter = null;
  Product.countDocuments = async (filter) => {
    capturedFilter = filter;
    return 1;
  };
  Product.find = (filter) => {
    capturedFilter = filter;
    return {
      sort: () => ({
        skip: () => ({
          limit: () => ({
            lean: async () => [
              {
                _id: '507f1f77bcf86cd799439099',
                title: 'Two Tone Shirt',
                slug: 'two-tone-shirt',
                basePrice: 150000,
                minEffectivePrice: 150000,
                maxEffectivePrice: 150000,
                createdAt: new Date(),
                imageKeys: ['products/prod-img-11111111-1111-1111-1111-111111111111-large.webp'],
                variants: [
                  { color: 'Red', size: 'L', stock: 10, sku: 'SKU-RED-L' },
                  { color: 'Blue', size: 'M', stock: 10, sku: 'SKU-BLU-M' },
                ],
                category: mockCategories[2],
              },
            ],
          }),
        }),
      }),
    };
  };

  await request(app).get('/api/v1/products?size=M&color=Red&inStock=true').expect(200);

  // Assert that $elemMatch is used on variants
  assert.ok(capturedFilter.variants?.$elemMatch);
  assert.deepEqual(capturedFilter.variants.$elemMatch.size, { $in: ['M'] });
  assert.deepEqual(capturedFilter.variants.$elemMatch.stock, { $gt: 0 });

  const elemMatch = capturedFilter.variants.$elemMatch;
  assert.ok(elemMatch.$or);
  assert.deepEqual(elemMatch.$or[0].colorKey, { $in: ['red'] });
  assert.ok(elemMatch.$or[1].color.$in.some((r) => r.test('Red')));

  // Simulate MongoDB $elemMatch logic in JS to prove product with Red(L) and Blue(M) fails
  const product = {
    variants: [
      { color: 'Red', colorKey: 'red', size: 'L', stock: 10 },
      { color: 'Blue', colorKey: 'blue', size: 'M', stock: 10 },
    ],
  };

  const matches = product.variants.some((v) => {
    const sizeOk = !elemMatch.size || elemMatch.size.$in.includes(v.size);
    const colorOk =
      !elemMatch.$or ||
      (v.colorKey && elemMatch.$or[0].colorKey.$in.includes(v.colorKey)) ||
      (!v.colorKey && elemMatch.$or[1].color.$in.some((regex) => regex.test(v.color)));
    const stockOk = !elemMatch.stock || v.stock > 0;
    return sizeOk && colorOk && stockOk;
  });

  assert.equal(
    matches,
    false,
    'Product with Red in L and Blue in M must NOT match size=M and color=Red',
  );
});

test('Price range behavior & card display: "from" price, hasVariantPricing, and discount rounding', async () => {
  setupCategoryMocks();

  // Test computeProductEffectivePrices
  const productWithOverrides = {
    basePrice: 200000, // 2000
    discountPrice: 150000, // 1500 (25% off)
    variants: [
      { sku: 'V1', priceOverride: { basePrice: 180000, discountPrice: 120000 } }, // 1200 (33% off)
      { sku: 'V2', priceOverride: { basePrice: 240000, discountPrice: 180000 } }, // 1800 (25% off)
    ],
  };

  const computed = computeProductEffectivePrices(productWithOverrides);
  assert.equal(computed.minEffectivePrice, 120000);
  assert.equal(computed.maxEffectivePrice, 180000);

  // Mock product listing response
  Product.countDocuments = async () => 1;
  Product.find = () => ({
    sort: () => ({
      skip: () => ({
        limit: () => ({
          lean: async () => [
            {
              _id: '507f1f77bcf86cd799439099',
              title: 'Silk Saree',
              slug: 'silk-saree',
              basePrice: 200000,
              discountPrice: 150000,
              minEffectivePrice: 120000,
              maxEffectivePrice: 180000,
              createdAt: new Date(),
              imageKeys: [
                'products/prod-img-11111111-1111-1111-1111-111111111111-large.webp',
                'products/prod-img-22222222-2222-2222-2222-222222222222-large.webp',
                'products/prod-img-33333333-3333-3333-3333-333333333333-large.webp', // 3rd image must be excluded
              ],
              variants: [{ color: 'Red', colorHex: '#FF0000', size: 'FREE', stock: 3, sku: 'S1' }],
              category: mockCategories[2],
            },
          ],
        }),
      }),
    }),
  });

  const res = await request(app).get('/api/v1/products').expect(200);
  const card = res.body.data.products[0];

  // From price and variant pricing flag
  assert.equal(card.price, 120000);
  assert.equal(card.minPrice, 120000);
  assert.equal(card.maxPrice, 180000);
  assert.equal(card.hasVariantPricing, true);

  // Discount percentage rounding rule: Math.round(((200000 - 120000) / 200000) * 100) = 40%
  assert.equal(card.discountPercent, 40);

  // Images: max 2 images, thumb and medium only
  assert.equal(card.images.length, 2);
  assert.ok(card.images[0].thumb);
  assert.ok(card.images[0].medium);
  assert.equal(card.images[0].large, undefined);

  // isNew flag
  assert.equal(card.isNew, true);

  // Stock masking: low stock warning without leaking exact stock
  assert.equal(card.variantsSummary.isLowStock, true);
  assert.equal(card.variantsSummary.inStock, true);
  assert.equal(card.variantsSummary.sizes.includes('FREE'), true);
});

test('Deterministic sorting: every sort includes _id tie-breaker', async () => {
  setupCategoryMocks();

  let capturedSort = null;
  Product.countDocuments = async () => 0;
  Product.find = () => ({
    sort: (sortObj) => {
      capturedSort = sortObj;
      return {
        skip: () => ({
          limit: () => ({
            lean: async () => [],
          }),
        }),
      };
    },
  });

  // 1. newest
  await request(app).get('/api/v1/products?sort=newest').expect(200);
  assert.deepEqual(capturedSort, { createdAt: -1, _id: -1 });

  // 2. price_asc
  await request(app).get('/api/v1/products?sort=price_asc').expect(200);
  assert.deepEqual(capturedSort, { minEffectivePrice: 1, _id: 1 });

  // 3. price_desc
  await request(app).get('/api/v1/products?sort=price_desc').expect(200);
  assert.deepEqual(capturedSort, { minEffectivePrice: -1, _id: -1 });

  // 4. rating
  await request(app).get('/api/v1/products?sort=rating').expect(200);
  assert.deepEqual(capturedSort, {
    'ratingsSummary.average': -1,
    'ratingsSummary.count': -1,
    _id: -1,
  });

  // 5. popular
  await request(app).get('/api/v1/products?sort=popular').expect(200);
  assert.deepEqual(capturedSort, {
    'ratingsSummary.count': -1,
    'ratingsSummary.average': -1,
    _id: -1,
  });
});

test('Pagination across multiple pages returns no duplicates or gaps', async () => {
  // Simulate 5 items sorted deterministically by _id: 1
  const allItems = [
    { _id: '1', title: 'Item 1' },
    { _id: '2', title: 'Item 2' },
    { _id: '3', title: 'Item 3' },
    { _id: '4', title: 'Item 4' },
    { _id: '5', title: 'Item 5' },
  ];

  setupCategoryMocks();
  Product.countDocuments = async () => allItems.length;
  Product.find = () => ({
    sort: () => ({
      skip: (s) => ({
        limit: (l) => ({
          lean: async () =>
            allItems.slice(s, s + l).map((item) => ({
              ...item,
              slug: `item-${item._id}`,
              basePrice: 100000,
              minEffectivePrice: 100000,
              maxEffectivePrice: 100000,
              createdAt: new Date(),
              imageKeys: [],
              variants: [],
              category: mockCategories[2],
            })),
        }),
      }),
    }),
  });

  // Page 1 with limit 2
  const p1 = await request(app).get('/api/v1/products?page=1&limit=2').expect(200);
  // Page 2 with limit 2
  const p2 = await request(app).get('/api/v1/products?page=2&limit=2').expect(200);
  // Page 3 with limit 2
  const p3 = await request(app).get('/api/v1/products?page=3&limit=2').expect(200);

  const idsP1 = p1.body.data.products.map((p) => p.id);
  const idsP2 = p2.body.data.products.map((p) => p.id);
  const idsP3 = p3.body.data.products.map((p) => p.id);

  assert.deepEqual(idsP1, ['1', '2']);
  assert.deepEqual(idsP2, ['3', '4']);
  assert.deepEqual(idsP3, ['5']);

  const allCollected = [...idsP1, ...idsP2, ...idsP3];
  assert.equal(new Set(allCollected).size, 5, 'No duplicate items across pages');
  assert.deepEqual(allCollected, ['1', '2', '3', '4', '5'], 'No gaps across pages');
});

test('Category filter: includes active descendants and hides inactive ancestor branch', async () => {
  setupCategoryMocks();

  // 1. Valid branch 'men' includes Men, Topwear, Shirts
  const branchIds = await getActiveCategoryBranchIds('men');
  assert.equal(branchIds.length, 3);
  assert.ok(branchIds.includes('607f1f77bcf86cd799439001'));
  assert.ok(branchIds.includes('607f1f77bcf86cd799439002'));
  assert.ok(branchIds.includes('607f1f77bcf86cd799439003'));

  // 2. Inactive ancestor branch 'inactive-sub' has inactive parent 'inactive-branch'
  const inactiveBranchIds = await getActiveCategoryBranchIds('inactive-sub');
  assert.equal(
    inactiveBranchIds.length,
    0,
    'Subcategory under inactive parent must be considered hidden with 0 branch IDs',
  );

  // 3. Querying with inactive category returns empty product list immediately
  const res = await request(app).get('/api/v1/products?category=inactive-sub').expect(200);
  assert.deepEqual(res.body.data.products, []);
  assert.equal(res.body.data.total, 0);
});

test('Backfill script: computes minEffectivePrice and maxEffectivePrice idempotently and safely twice', async () => {
  const testProducts = [
    {
      _id: 'prod1',
      basePrice: 200000,
      discountPrice: 150000,
      variants: [
        { priceOverride: { basePrice: 180000, discountPrice: 120000 } },
        { priceOverride: { basePrice: 200000, discountPrice: 150000 } },
      ],
      minEffectivePrice: null,
      maxEffectivePrice: null,
    },
    {
      _id: 'prod2',
      basePrice: 300000,
      discountPrice: null,
      variants: [],
      minEffectivePrice: 300000,
      maxEffectivePrice: 300000,
    },
  ];

  Product.find = () => ({
    lean: async () => testProducts,
  });

  const updateOperations = [];
  Product.updateOne = async (filter, update) => {
    updateOperations.push({ filter, update });
    const p = testProducts.find((item) => item._id === filter._id);
    if (p) {
      Object.assign(p, update.$set);
    }
    return { modifiedCount: 1 };
  };

  // Run 0: Dry-run default reports what would update without writing to MongoDB
  const dryRun = await backfillEffectivePrice();
  assert.equal(dryRun.dryRun, true);
  assert.equal(dryRun.total, 2);
  assert.equal(dryRun.updated, 1);
  assert.equal(dryRun.unchanged, 1);
  assert.equal(testProducts[0].minEffectivePrice, null, 'Dry run must not modify product');

  // Run 1: Confirmed execution: prod1 updated, prod2 unchanged
  const run1 = await backfillEffectivePrice({ confirm: true });
  assert.equal(run1.dryRun, false);
  assert.equal(run1.total, 2);
  assert.equal(run1.updated, 1);
  assert.equal(run1.unchanged, 1);
  assert.equal(testProducts[0].minEffectivePrice, 120000);
  assert.equal(testProducts[0].maxEffectivePrice, 150000);

  // Run 2: Confirmed execution idempotent: 0 updated, 2 unchanged
  const run2 = await backfillEffectivePrice({ confirm: true });
  assert.equal(run2.dryRun, false);
  assert.equal(run2.total, 2);
  assert.equal(run2.updated, 0);
  assert.equal(run2.unchanged, 2);
});

test('Unmigrated products without minEffectivePrice do not silently disappear', async () => {
  setupCategoryMocks();

  let capturedFilter = null;
  Product.countDocuments = async (filter) => {
    capturedFilter = filter;
    return 0;
  };
  Product.find = (filter) => {
    capturedFilter = filter;
    return {
      sort: () => ({
        skip: () => ({
          limit: () => ({
            lean: async () => [],
          }),
        }),
      }),
    };
  };

  await request(app).get('/api/v1/products?minPrice=100000&maxPrice=200000').expect(200);

  // The query must include a fallback for documents where minEffectivePrice / maxEffectivePrice are not yet set
  assert.ok(capturedFilter.$and || capturedFilter.$or);
  const filterString = JSON.stringify(capturedFilter);
  assert.ok(filterString.includes('minEffectivePrice'));
  assert.ok(filterString.includes('discountPrice'));
  assert.ok(filterString.includes('basePrice'));
});

test('Color filter escapes hostile regex values, anchors (^...$), and limits count/length', async () => {
  setupCategoryMocks();

  let capturedFilter = null;
  Product.countDocuments = async (filter) => {
    capturedFilter = filter;
    return 0;
  };
  Product.find = (filter) => {
    capturedFilter = filter;
    return {
      sort: () => ({
        skip: () => ({
          limit: () => ({
            lean: async () => [],
          }),
        }),
      }),
    };
  };

  // 1. Hostile regex value (a+)+$ and wildcard .*
  await request(app).get('/api/v1/products?color=%28a%2B%29%2B%24,.*').expect(200);

  const elemMatch = capturedFilter.variants.$elemMatch;
  assert.ok(elemMatch.$or);
  assert.deepEqual(elemMatch.$or[0].colorKey, { $in: ['(a+)+$', '.*'] });

  const regexes = elemMatch.$or[1].color.$in;
  assert.equal(regexes.length, 2);

  // Verify regexes are anchored and safely escaped
  const hostileRegex = regexes[0];
  const wildcardRegex = regexes[1];

  assert.equal(hostileRegex.source, '^\\(a\\+\\)\\+\\$$');
  assert.equal(wildcardRegex.source, '^\\.\\*$');

  // Verify hostile value only matches literal '(a+)+$' and does not match regular colors or cause ReDoS
  assert.equal(hostileRegex.test('aaaaaaaaaaaaaaaaaaaaaaaa!'), false);
  assert.equal(hostileRegex.test('(a+)+$'), true);

  // Verify .* only matches literal '.*' and does not match arbitrary colors
  assert.equal(wildcardRegex.test('Red'), false);
  assert.equal(wildcardRegex.test('.*'), true);

  // 2. Reject color exceeding 30 characters
  const longColorRes = await request(app)
    .get('/api/v1/products?color=ThisColorNameIsFarTooLongAndExceedsThirtyChars')
    .expect(400);
  assert.equal(longColorRes.body.code, 'VALIDATION_ERROR');

  // 3. Reject more than 10 colors
  const elevenColors = Array.from({ length: 11 }, (_, i) => `Color${i}`).join(',');
  const tooManyColorsRes = await request(app)
    .get(`/api/v1/products?color=${elevenColors}`)
    .expect(400);
  assert.equal(tooManyColorsRes.body.code, 'VALIDATION_ERROR');
});

test('Size filter normalizes lowercase size to uppercase and limits count/length', async () => {
  setupCategoryMocks();

  let capturedFilter = null;
  Product.countDocuments = async (filter) => {
    capturedFilter = filter;
    return 0;
  };
  Product.find = (filter) => {
    capturedFilter = filter;
    return {
      sort: () => ({
        skip: () => ({
          limit: () => ({
            lean: async () => [],
          }),
        }),
      }),
    };
  };

  // 1. size=m matches size M
  await request(app).get('/api/v1/products?size=m').expect(200);
  assert.deepEqual(capturedFilter.variants.$elemMatch.size, { $in: ['M'] });

  // 2. multiple lowercase sizes: size=s,xl
  await request(app).get('/api/v1/products?size=s,xl').expect(200);
  assert.deepEqual(capturedFilter.variants.$elemMatch.size, { $in: ['S', 'XL'] });

  // 3. Reject size exceeding 10 characters
  const longSizeRes = await request(app).get('/api/v1/products?size=EXTRA_EXTRA_LARGE').expect(400);
  assert.equal(longSizeRes.body.code, 'VALIDATION_ERROR');

  // 4. Reject more than 10 sizes
  const elevenSizes = Array.from({ length: 11 }, (_, i) => `S${i}`).join(',');
  const tooManySizesRes = await request(app)
    .get(`/api/v1/products?size=${elevenSizes}`)
    .expect(400);
  assert.equal(tooManySizesRes.body.code, 'VALIDATION_ERROR');
});

test('Color filter: "red", "Red", "RED" query all produce normalized colorKey "red", and unmigrated fallback matches', async () => {
  setupCategoryMocks();

  let capturedFilter = null;
  Product.countDocuments = async (filter) => {
    capturedFilter = filter;
    return 1;
  };
  Product.find = (filter) => {
    capturedFilter = filter;
    return {
      sort: () => ({
        skip: () => ({
          limit: () => ({
            lean: async () => [],
          }),
        }),
      }),
    };
  };

  for (const casing of ['red', 'Red', 'RED']) {
    await request(app).get(`/api/v1/products?color=${casing}`).expect(200);
    const elemMatch = capturedFilter.variants.$elemMatch;
    assert.ok(elemMatch.$or, `Expected $or for color=${casing}`);
    assert.deepEqual(elemMatch.$or[0], { colorKey: { $in: ['red'] } });
  }

  // Verify backward compatibility: variant without colorKey still matches via fallback branch
  const unmigratedProduct = {
    variants: [
      { color: 'Crimson Red', size: 'M', stock: 5 }, // No colorKey
    ],
  };
  await request(app).get('/api/v1/products?color=Crimson%20Red').expect(200);
  const elemMatch = capturedFilter.variants.$elemMatch;
  const fallbackRegexes = elemMatch.$or[1].color.$in;
  const matchesFallback = unmigratedProduct.variants.some((v) =>
    fallbackRegexes.some((r) => r.test(v.color)),
  );
  assert.equal(matchesFallback, true, 'Unmigrated product variant must match via fallback regex');
});

test('backfill:color-key script: dry run reports counts without writes; confirmed updates variants idempotently', async () => {
  const originalFind = Product.find;
  const originalCollectionUpdateOne = Product.collection.updateOne;

  const mockDbProducts = [
    {
      _id: 'prod1',
      title: 'Shirt One',
      variants: [
        { color: 'Navy Blue', size: 'M', sku: 'SKU-1' }, // Missing colorKey
        { color: 'Sky Blue', colorKey: 'sky blue', size: 'L', sku: 'SKU-2' }, // Has colorKey
      ],
    },
    {
      _id: 'prod2',
      title: 'Shirt Two',
      variants: [
        { color: ' Crimson Red ', colorKey: null, size: 'S', sku: 'SKU-3' }, // Null colorKey & un-trimmed
      ],
    },
  ];

  try {
    Product.find = () => ({
      lean: async () => {
        // Return products matching the missing colorKey query
        return mockDbProducts.filter((p) =>
          p.variants.some((v) => !v.colorKey || v.colorKey === null || v.colorKey === ''),
        );
      },
    });

    const writes = [];
    Product.collection.updateOne = async (filter, update) => {
      writes.push({ filter, update });
      // Apply the update to mockDbProducts to simulate real MongoDB persistence
      const p = mockDbProducts.find((item) => item._id === filter._id);
      if (p) {
        p.variants = update.$set.variants;
      }
      return { modifiedCount: 1 };
    };

    // 1. Dry run
    const dryRunResult = await backfillColorKey({ confirm: false });
    assert.equal(dryRunResult.dryRun, true);
    assert.equal(dryRunResult.productsNeedingUpdate, 2);
    assert.equal(dryRunResult.variantsNeedingUpdate, 2);
    assert.equal(dryRunResult.updatedProducts, 0);
    assert.equal(writes.length, 0, 'Dry run must not perform writes');

    // 2. Confirmed run
    const confirmResult = await backfillColorKey({ confirm: true });
    assert.equal(confirmResult.dryRun, false);
    assert.equal(confirmResult.productsNeedingUpdate, 2);
    assert.equal(confirmResult.updatedProducts, 2);
    assert.equal(writes.length, 2);
    assert.equal(mockDbProducts[0].variants[0].colorKey, 'navy blue');
    assert.equal(mockDbProducts[1].variants[0].colorKey, 'crimson red');

    // 3. Idempotent re-run: nothing needs updating
    const rerunResult = await backfillColorKey({ confirm: true });
    assert.equal(rerunResult.productsNeedingUpdate, 0);
    assert.equal(rerunResult.updatedProducts, 0);
    assert.equal(writes.length, 2, 'Re-run must perform no additional writes');
  } finally {
    Product.find = originalFind;
    Product.collection.updateOne = originalCollectionUpdateOne;
  }
});
