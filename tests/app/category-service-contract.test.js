import assert from 'node:assert/strict';
import test from 'node:test';

process.env.NODE_ENV = 'test';

const categoryService = await import('../../src/services/category-service.js');
const { default: Category } = await import('../../src/models/category-model.js');
const { default: Product } = await import('../../src/models/product-model.js');

const EXPECTED_EXPORTS = [
  'assertCategoryCanBeDeactivated',
  'assertCategoryCanBeDeleted',
  'createCategory',
  'deleteCategory',
  'generateUniqueSlug',
  'getActiveCategoryBranchIds',
  'getActiveCategoryBreadcrumbs',
  'getActiveTopLevelCategoriesWithSubtreeIds',
  'getCategoryByIdAdmin',
  'getCategoryBySlug',
  'getCategoryDepth',
  'getCategorySubtreeIds',
  'getCategoryTree',
  'getSubtreeHeight',
  'invalidateCategoryCache',
  'isDescendant',
  'listCategoriesAdmin',
  'saveCategoryWithSlugRetry',
  'toggleCategoryActive',
  'updateCategory',
];

test('category-service facade exports exactly the approved 20 named functions', () => {
  const actualExports = Object.keys(categoryService).sort();
  assert.deepEqual(actualExports, EXPECTED_EXPORTS);

  for (const name of EXPECTED_EXPORTS) {
    assert.equal(
      typeof categoryService[name],
      'function',
      `Expected ${name} to be an exported function`,
    );
  }
});

test('category cache invalidation: admin write paths clear the active category cache read by branch & breadcrumb queries', async () => {
  const originalFind = Category.find;
  const originalFindOne = Category.findOne;
  const originalCountDocuments = Category.countDocuments;
  const originalProductCountDocuments = Product.countDocuments;

  let cacheFetchCount = 0;

  const mockCategories = [
    {
      _id: '507f1f77bcf86cd799439201',
      name: 'Men',
      slug: 'men',
      parent: null,
      isActive: true,
      isDeleted: false,
    },
    {
      _id: '507f1f77bcf86cd799439202',
      name: 'Shirts',
      slug: 'men-shirts',
      parent: '507f1f77bcf86cd799439201',
      isActive: true,
      isDeleted: false,
    },
  ];

  Category.find = (query = {}) => {
    if (query.isActive === true && query.isDeleted === false) {
      cacheFetchCount += 1;
    }
    return {
      lean: async () => mockCategories,
      select: async () => [],
    };
  };

  try {
    // 1. Invalidate initially and read: should hit DB (cacheFetchCount = 1)
    categoryService.invalidateCategoryCache();
    cacheFetchCount = 0;
    const branch1 = await categoryService.getActiveCategoryBranchIds('men');
    assert.equal(branch1.length, 2);
    assert.equal(cacheFetchCount, 1);

    // 2. Second read: should hit cache without increasing cacheFetchCount
    const branch2 = await categoryService.getActiveCategoryBranchIds('men');
    assert.equal(branch2.length, 2);
    assert.equal(cacheFetchCount, 1, 'Cache should serve subsequent read without DB query');

    // 3. Test toggleCategoryActive: write path must invalidate cache
    Category.findOne = () => ({
      _id: '507f1f77bcf86cd799439201',
      name: 'Men',
      isActive: true,
      isDeleted: false,
      save: async () => true,
    });
    Product.countDocuments = async () => 0;

    await categoryService.toggleCategoryActive('507f1f77bcf86cd799439201', true);
    // After write, next read must refresh cache from DB
    await categoryService.getActiveCategoryBranchIds('men');
    assert.equal(cacheFetchCount, 2, 'toggleCategoryActive write must invalidate cache');

    // 4. Test deleteCategory: write path must invalidate cache
    Category.countDocuments = async () => 0;
    Category.findOne = () => ({
      _id: '507f1f77bcf86cd799439202',
      name: 'Shirts',
      isActive: true,
      isDeleted: false,
      save: async () => true,
    });
    await categoryService.deleteCategory('507f1f77bcf86cd799439202');
    await categoryService.getActiveCategoryBranchIds('men');
    assert.equal(cacheFetchCount, 3, 'deleteCategory write must invalidate cache');

    // 5. Test updateCategory: write path must invalidate cache
    Category.findOne = () => ({
      _id: '507f1f77bcf86cd799439201',
      name: 'Men',
      slug: 'men',
      isActive: true,
      isDeleted: false,
      save: async () => true,
    });
    await categoryService.updateCategory('507f1f77bcf86cd799439201', { sortOrder: 5 });
    await categoryService.getActiveCategoryBranchIds('men');
    assert.equal(cacheFetchCount, 4, 'updateCategory write must invalidate cache');
  } finally {
    Category.find = originalFind;
    Category.findOne = originalFindOne;
    Category.countDocuments = originalCountDocuments;
    Product.countDocuments = originalProductCountDocuments;
    categoryService.invalidateCategoryCache();
  }
});
