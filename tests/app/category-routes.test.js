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
const { slugify } = await import('../../src/utils/slugify.js');
const { default: Category } = await import('../../src/models/category-model.js');
const { default: Product } = await import('../../src/models/product-model.js');
const { default: User } = await import('../../src/models/user-model.js');
const { createAccessToken } = await import('../../src/utils/token.js');
const {
  createCategory,
  deleteCategory,
  getCategoryBySlug,
  getCategoryDepth,
  getCategoryTree,
  saveCategoryWithSlugRetry,
  toggleCategoryActive,
  updateCategory,
} = await import('../../src/services/category-service.js');
const { seedCategories } = await import('../../scripts/seed-categories.js');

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
const originalCategoryFindById = Category.findById;
const originalCategoryFind = Category.find;
const originalCategoryCountDocuments = Category.countDocuments;
const originalCategorySave = Category.prototype.save;
const originalProductCountDocuments = Product.countDocuments;

Product.countDocuments = async () => 0;

Category.prototype.save = async function () {
  return this;
};

test.after(() => {
  User.findOne = originalUserFindOne;
  Category.findOne = originalCategoryFindOne;
  Category.findById = originalCategoryFindById;
  Category.find = originalCategoryFind;
  Category.countDocuments = originalCategoryCountDocuments;
  Category.prototype.save = originalCategorySave;
  Product.countDocuments = originalProductCountDocuments;
});

test('slugify preserves Devanagari Hindi marks and NFC normalization', () => {
  const hindiInput = 'कुर्ता & पायजामा';
  const slug = slugify(hindiInput);
  assert.equal(slug, 'कुर्ता-पायजामा');

  const longInput = 'A'.repeat(100);
  const cappedSlug = slugify(longInput, 80);
  assert.equal(cappedSlug.length, 80);
  assert.equal(cappedSlug, 'a'.repeat(80));
});

test('Child slug incorporates parent slug and renaming parent keeps existing child slug stable', async () => {
  const categoriesDb = new Map();

  const mockSave = async function () {
    categoriesDb.set(this._id.toString(), this);
    return this;
  };

  Category.prototype.save = mockSave;

  Category.findOne = async (query) => {
    for (const item of categoriesDb.values()) {
      if (query._id && item._id.toString() !== query._id.toString()) continue;
      if (query.slug && item.slug !== query.slug) continue;
      if (query.isDeleted !== undefined && item.isDeleted !== query.isDeleted) continue;
      if (query._id?.$ne && item._id.toString() === query._id.$ne.toString()) continue;
      return item;
    }
    return null;
  };

  Category.findById = async (id) => categoriesDb.get(id?.toString()) || null;

  // 1. Create parent "Men"
  const menCategory = new Category({
    _id: '507f1f77bcf86cd799439001',
    name: 'Men',
    slug: 'men',
    parent: null,
    save: mockSave,
  });
  categoriesDb.set(menCategory._id.toString(), menCategory);

  // 2. Create parent "Women"
  const womenCategory = new Category({
    _id: '507f1f77bcf86cd799439002',
    name: 'Women',
    slug: 'women',
    parent: null,
    save: mockSave,
  });
  categoriesDb.set(womenCategory._id.toString(), womenCategory);

  // 3. Create "Shirts" under Men -> slug should be "men-shirts"
  const menShirts = await createCategory({
    name: 'Shirts',
    parent: menCategory._id.toString(),
  });
  menShirts._id = '507f1f77bcf86cd799439003';
  menShirts.save = mockSave;
  await menShirts.save();
  assert.equal(menShirts.slug, 'men-shirts');

  // 4. Create "Shirts" under Women -> slug should be "women-shirts"
  const womenShirts = await createCategory({
    name: 'Shirts',
    parent: womenCategory._id.toString(),
  });
  womenShirts._id = '507f1f77bcf86cd799439004';
  womenShirts.save = mockSave;
  await womenShirts.save();
  assert.equal(womenShirts.slug, 'women-shirts');

  // 5. Renaming parent "Men" to "Gentlemen" does NOT change menShirts slug
  await updateCategory(menCategory._id.toString(), { name: 'Gentlemen' });
  assert.equal(menCategory.name, 'Gentlemen');
  assert.equal(menCategory.slug, 'gentlemen');
  assert.equal(menShirts.slug, 'men-shirts');
});

test('Category depth is limited to 3 levels and subtree move depth check prevents over-depth and cycles', async () => {
  const categoriesDb = new Map();

  const mockSave = async function () {
    categoriesDb.set(this._id.toString(), this);
    return this;
  };

  Category.findOne = async (query) => {
    for (const item of categoriesDb.values()) {
      if (query._id && item._id.toString() !== query._id.toString()) continue;
      if (query.slug && item.slug !== query.slug) continue;
      if (query.isDeleted !== undefined && item.isDeleted !== query.isDeleted) continue;
      return item;
    }
    return null;
  };

  Category.findById = async (id) => categoriesDb.get(id?.toString()) || null;
  Category.find = async (query) => {
    const results = [];
    for (const item of categoriesDb.values()) {
      if (query.parent && item.parent?.toString() !== query.parent.toString()) continue;
      if (query.isDeleted !== undefined && item.isDeleted !== query.isDeleted) continue;
      results.push(item);
    }
    return results;
  };

  // Level 1: Root
  const root = new Category({
    _id: '507f1f77bcf86cd799439101',
    name: 'Ethnic',
    slug: 'ethnic',
    parent: null,
    save: mockSave,
  });
  categoriesDb.set(root._id.toString(), root);

  // Level 2: Subcategory
  const sub = new Category({
    _id: '507f1f77bcf86cd799439102',
    name: 'Kurtas',
    slug: 'ethnic-kurtas',
    parent: root._id,
    save: mockSave,
  });
  categoriesDb.set(sub._id.toString(), sub);

  // Level 3: Sub-subcategory
  const subSub = new Category({
    _id: '507f1f77bcf86cd799439103',
    name: 'Embroidered',
    slug: 'ethnic-kurtas-embroidered',
    parent: sub._id,
    save: mockSave,
  });
  categoriesDb.set(subSub._id.toString(), subSub);

  assert.equal(await getCategoryDepth(root), 1);
  assert.equal(await getCategoryDepth(sub), 2);
  assert.equal(await getCategoryDepth(subSub), 3);

  // Attempting to create a level 4 category under subSub throws 400 MAX_DEPTH_EXCEEDED
  await assert.rejects(
    () =>
      createCategory({
        name: 'Gold Thread',
        parent: subSub._id.toString(),
      }),
    {
      code: 'MAX_DEPTH_EXCEEDED',
      statusCode: 400,
    },
  );

  // Cycle check: moving root into sub throws 400 CIRCULAR_DEPENDENCY
  await assert.rejects(
    () =>
      updateCategory(root._id.toString(), {
        parent: sub._id.toString(),
      }),
    {
      code: 'CIRCULAR_DEPENDENCY',
      statusCode: 400,
    },
  );

  // Moving category into itself throws 400 CIRCULAR_DEPENDENCY
  await assert.rejects(
    () =>
      updateCategory(root._id.toString(), {
        parent: root._id.toString(),
      }),
    {
      code: 'CIRCULAR_DEPENDENCY',
      statusCode: 400,
    },
  );

  // Subtree depth check when moving:
  // Another tree: Root2 (Level 1) -> Sub2 (Level 2)
  const root2 = new Category({
    _id: '507f1f77bcf86cd799439104',
    name: 'Western',
    slug: 'western',
    parent: null,
    save: mockSave,
  });
  const sub2 = new Category({
    _id: '507f1f77bcf86cd799439105',
    name: 'Casual',
    slug: 'western-casual',
    parent: root2._id,
    save: mockSave,
  });
  categoriesDb.set(root2._id.toString(), root2);
  categoriesDb.set(sub2._id.toString(), sub2);

  // Subtree of `sub` has height 2 (sub -> subSub).
  // If we try to move `sub` under `sub2` (which is at depth 2):
  // targetParentDepth (2) + subtreeHeight (2) = 4 > 3 -> throws MAX_DEPTH_EXCEEDED
  await assert.rejects(
    () =>
      updateCategory(sub._id.toString(), {
        parent: sub2._id.toString(),
      }),
    {
      code: 'MAX_DEPTH_EXCEEDED',
      statusCode: 400,
    },
  );
});

test('Public tree and GET /:slug hide categories whose parent or ancestor is inactive or deleted', async () => {
  const categories = [
    {
      _id: '507f1f77bcf86cd799439201',
      name: 'Root Active',
      slug: 'root-active',
      parent: null,
      isActive: true,
      isDeleted: false,
      sortOrder: 1,
    },
    {
      _id: '507f1f77bcf86cd799439202',
      name: 'Child Active',
      slug: 'root-active-child-active',
      parent: '507f1f77bcf86cd799439201',
      isActive: true,
      isDeleted: false,
      sortOrder: 1,
    },
    {
      _id: '507f1f77bcf86cd799439203',
      name: 'Root Inactive',
      slug: 'root-inactive',
      parent: null,
      isActive: false,
      isDeleted: false,
      sortOrder: 2,
    },
    {
      _id: '507f1f77bcf86cd799439204',
      name: 'Child of Inactive Parent',
      slug: 'root-inactive-child',
      parent: '507f1f77bcf86cd799439203',
      isActive: true,
      isDeleted: false,
      sortOrder: 1,
    },
  ];

  Category.find = (query) => ({
    sort: () => ({
      lean: async () => {
        return categories.filter((c) => {
          if (query.isDeleted !== undefined && c.isDeleted !== query.isDeleted) return false;
          if (query.isActive !== undefined && c.isActive !== query.isActive) return false;
          if (query.parent !== undefined) {
            const p = c.parent ? c.parent.toString() : null;
            const qp = query.parent ? query.parent.toString() : null;
            if (p !== qp) return false;
          }
          return true;
        });
      },
    }),
  });

  Category.findOne = (query) => ({
    lean: async () => {
      return (
        categories.find((c) => {
          if (query.slug && c.slug !== query.slug) return false;
          if (query.isDeleted !== undefined && c.isDeleted !== query.isDeleted) return false;
          if (query.isActive !== undefined && c.isActive !== query.isActive) return false;
          return true;
        }) || null
      );
    },
  });

  Category.findById = (id) => ({
    lean: async () => categories.find((c) => c._id.toString() === id.toString()) || null,
  });

  // 1. Public tree returns only Root Active with its Child Active; Root Inactive & its child are excluded
  const tree = await getCategoryTree();
  assert.equal(tree.length, 1);
  assert.equal(tree[0].slug, 'root-active');
  assert.equal(tree[0].children.length, 1);
  assert.equal(tree[0].children[0].slug, 'root-active-child-active');

  // 2. GET /:slug for child of inactive parent throws 404
  await assert.rejects(() => getCategoryBySlug('root-inactive-child'), {
    code: 'CATEGORY_NOT_FOUND',
    statusCode: 404,
  });

  // 3. GET /:slug for valid active category with active parent succeeds
  const activeDetail = await getCategoryBySlug('root-active-child-active');
  assert.equal(activeDetail.slug, 'root-active-child-active');
});

test('Slug uniqueness survives race conditions via retry on duplicate key error (code 11000)', async () => {
  let attemptCount = 0;
  const dummyDoc = {
    slug: 'kurta',
    save: async function () {
      attemptCount += 1;
      if (attemptCount === 1) {
        const error = new Error(
          'E11000 duplicate key error collection: categories index: slug_1 dup key',
        );
        error.code = 11000;
        error.keyPattern = { slug: 1 };
        throw error;
      }
      return this;
    },
  };

  const saved = await saveCategoryWithSlugRetry(dummyDoc, 'kurta');
  assert.equal(attemptCount, 2);
  assert.equal(saved.slug, 'kurta-2');
});

test('Parent category validation returns 400 if parent does not exist or is soft-deleted', async () => {
  Category.findOne = async () => null;

  await assert.rejects(
    () =>
      createCategory({
        name: 'Test Child',
        parent: '507f1f77bcf86cd799439999',
      }),
    {
      code: 'PARENT_CATEGORY_NOT_FOUND',
      statusCode: 400,
    },
  );
});

test('imageKey validation rejects path traversal (..) and backslashes', async () => {
  User.findOne = async () => adminUser;

  // 1. Contains '..'
  const dotResponse = await request(app)
    .post('/api/v1/admin/categories')
    .set('Authorization', `Bearer ${adminToken}`)
    .send({
      name: 'Jackets',
      imageKey: 'categories/../secret.png',
    })
    .expect(400);

  assert.equal(dotResponse.body.code, 'VALIDATION_ERROR');

  // 2. Contains backslash
  const backslashResponse = await request(app)
    .post('/api/v1/admin/categories')
    .set('Authorization', `Bearer ${adminToken}`)
    .send({
      name: 'Jackets',
      imageKey: 'categories\\banner.png',
    })
    .expect(400);

  assert.equal(backslashResponse.body.code, 'VALIDATION_ERROR');

  // 3. Invalid extension
  const exeResponse = await request(app)
    .post('/api/v1/admin/categories')
    .set('Authorization', `Bearer ${adminToken}`)
    .send({
      name: 'Jackets',
      imageKey: 'categories/banner.exe',
    })
    .expect(400);

  assert.equal(exeResponse.body.code, 'VALIDATION_ERROR');
});

test('Category deletion is blocked when active children exist and soft deletes otherwise', async () => {
  const cat = {
    _id: '507f1f77bcf86cd799439301',
    name: 'Parent Cat',
    isDeleted: false,
    isActive: true,
    save: async () => {},
  };

  Category.findOne = async () => cat;

  // Has active children -> blocked
  Category.countDocuments = async () => 2;
  await assert.rejects(() => deleteCategory(cat._id), {
    code: 'HAS_ACTIVE_CHILDREN',
    statusCode: 400,
  });

  // No active children -> succeeds with soft delete
  Category.countDocuments = async () => 0;
  Product.countDocuments = async () => 0;
  const result = await deleteCategory(cat._id);
  assert.equal(result.isDeleted, true);
  assert.equal(cat.isDeleted, true);
  assert.equal(cat.isActive, false);
  assert.notEqual(cat.deletedAt, null);
});

test('Category deletion is blocked for any non-deleted products and deactivation is blocked only for active products', async () => {
  const cat = {
    _id: '507f1f77bcf86cd799439302',
    name: 'Leaf Cat with Products',
    isDeleted: false,
    isActive: true,
    save: async () => {},
  };

  Category.findOne = async () => cat;
  Category.find = () => ({
    select: async () => [],
  });
  Category.countDocuments = async () => 0; // no subcategories

  // 1. Deletion blocked when non-deleted products exist (even if inactive)
  Product.countDocuments = async (query) => {
    // If querying for any non-deleted products (no isActive filter)
    if (query && query.isDeleted === false && query.isActive === undefined) {
      return 2; // inactive non-deleted products exist
    }
    // If querying for active products
    if (query && query.isActive === true) {
      return 0; // no active products
    }
    return 0;
  };

  await assert.rejects(() => deleteCategory(cat._id), {
    code: 'CATEGORY_HAS_PRODUCTS',
    statusCode: 400,
  });

  // 2. Deactivation succeeds when products exist but are all inactive
  const toggledInactive = await toggleCategoryActive(cat._id, false);
  assert.equal(toggledInactive.isActive, false);

  // 3. Deactivation blocked when active products exist
  Product.countDocuments = async (query) => {
    if (query && query.isActive === true) {
      return 3; // active products exist
    }
    return 3;
  };
  cat.isActive = true; // reset to active for test

  await assert.rejects(() => toggleCategoryActive(cat._id, false), {
    code: 'HAS_ACTIVE_PRODUCTS',
    statusCode: 400,
  });

  await assert.rejects(() => updateCategory(cat._id, { isActive: false }), {
    code: 'HAS_ACTIVE_PRODUCTS',
    statusCode: 400,
  });

  // 4. When products count is 0, deletion succeeds
  Product.countDocuments = async () => 0;
  const result = await deleteCategory(cat._id);
  assert.equal(result.isDeleted, true);
});

test('Category deletion is blocked when descendant subcategory has non-deleted products', async () => {
  const parentCat = {
    _id: '507f1f77bcf86cd799439310',
    name: 'Parent Cat',
    isDeleted: false,
    isActive: true,
    save: async () => {},
  };
  const childCat = {
    _id: '507f1f77bcf86cd799439311',
    parent: parentCat._id,
    name: 'Child Inactive Subcat',
    isDeleted: false,
    isActive: false, // inactive child
    save: async () => {},
  };

  Category.findOne = async (q) => {
    if (q._id === parentCat._id) return parentCat;
    if (q._id === childCat._id) return childCat;
    return null;
  };
  Category.countDocuments = async (q) => {
    // Parent has no ACTIVE children (child is inactive)
    if (q.isActive === true) return 0;
    return 1;
  };
  Category.find = (q) => ({
    select: async () => {
      if (q.parent === parentCat._id) return [childCat];
      return [];
    },
  });

  // Product is attached to the descendant subcategory (childCat._id)
  Product.countDocuments = async (q) => {
    assert.ok(Array.isArray(q.category.$in), 'Query must check $in subtreeIds');
    const hasChildInQuery = q.category.$in.some((id) => id?.toString() === childCat._id.toString());
    assert.equal(hasChildInQuery, true, 'Subtree IDs must include descendant category ID');
    return 1; // descendant has 1 product
  };

  await assert.rejects(() => deleteCategory(parentCat._id), {
    code: 'CATEGORY_HAS_PRODUCTS',
    statusCode: 400,
  });
});

test('Admin category endpoints require admin authentication', async () => {
  User.findOne = async (query) => {
    if (query._id === adminUser.id) return adminUser;
    if (query._id === customerUser.id) return customerUser;
    return null;
  };

  // 1. Unauthenticated request -> 401
  await request(app).post('/api/v1/admin/categories').send({ name: 'Jeans' }).expect(401);

  // 2. Regular customer token -> 403 Forbidden
  const forbiddenResponse = await request(app)
    .post('/api/v1/admin/categories')
    .set('Authorization', `Bearer ${customerToken}`)
    .send({ name: 'Jeans' })
    .expect(403);

  assert.equal(forbiddenResponse.body.code, 'FORBIDDEN');
});

test('seedCategories is idempotent and seeds initial catalog tree', async () => {
  const seeded = new Map();
  let mockIdCounter = 1;

  Category.prototype.save = async function () {
    if (!this._id) {
      this._id = `507f1f77bcf86cd79943990${mockIdCounter++}`;
    }
    seeded.set(this._id.toString(), this);
    return this;
  };

  Category.findOne = async (query) => {
    for (const item of seeded.values()) {
      if (query._id && item._id.toString() !== query._id.toString()) continue;
      if (query.name && item.name !== query.name) continue;
      if (query.slug && item.slug !== query.slug) continue;
      if (query.parent === null && item.parent !== null) continue;
      if (query.parent && item.parent?.toString() !== query.parent.toString()) continue;
      if (query.isDeleted !== undefined && item.isDeleted !== query.isDeleted) continue;
      return item;
    }
    return null;
  };

  Category.findById = async (id) => seeded.get(id?.toString()) || null;

  // 0. Dry-run default: reports planned creations without saving to database
  const dryRes = await seedCategories();
  assert.equal(dryRes.dryRun, true);
  assert.equal(dryRes.createdCount > 0, true);
  assert.equal(seeded.size, 0, 'Dry run must not write any categories to database');

  // 1. Confirmed run seeds tree
  const res1 = await seedCategories(undefined, { confirm: true });
  assert.equal(res1.dryRun, false);
  assert.equal(res1.createdCount > 0, true);
  assert.equal(seeded.size > 0, true);

  // 2. Second confirmed run detects existing categories without error
  const res2 = await seedCategories(undefined, { confirm: true });
  assert.equal(res2.existingCount >= 4, true);
});

test('GET /api/v1/categories validates empty query and rejects unknown query parameters', async () => {
  Category.find = () => ({
    sort: () => ({
      lean: async () => [],
    }),
  });

  // 1. Success case without query
  const successRes = await request(app).get('/api/v1/categories').expect(200);
  assert.equal(successRes.body.success, true);

  // 2. Failure case with unexpected query parameters
  const errorRes = await request(app).get('/api/v1/categories?unexpectedParam=hostile').expect(400);

  assert.equal(errorRes.body.success, false);
  assert.equal(errorRes.body.code, 'VALIDATION_ERROR');
});
