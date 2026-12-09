import assert from 'node:assert/strict';
import { before, describe, it } from 'node:test';

import { cleanSeedProducts, seedProducts } from '../../scripts/seed-products.js';
import { DEFAULT_CATEGORY_TREE, seedCategories } from '../../scripts/seed-categories.js';
import { migrateIndexes } from '../../scripts/migrate-indexes.js';
import Category from '../../src/models/category-model.js';
import Product from '../../src/models/product-model.js';
import User from '../../src/models/user-model.js';
import {
  createCategory,
  deleteCategory,
  toggleCategoryActive,
  updateCategory,
} from '../../src/services/category-admin-service.js';
import { getCategoryBySlug, getCategoryTree } from '../../src/services/category-public-service.js';
import { getCategoryDepth } from '../../src/services/category-tree-service.js';
import { createProduct } from '../../src/services/product-admin-service.js';

describe('Integration 02: Catalog & Categories', () => {
  before(async () => {
    // Ensure all schema indexes (including slug unique index) are active
    await migrateIndexes({ apply: true });
  });

  it('4. Category rules: depth limit 3, cycles, hidden ancestors, delete guard', async () => {
    // A. Depth limit 3
    const root = await createCategory({ name: 'Root Category', description: 'Depth 1' });
    assert.equal(await getCategoryDepth(root), 1);

    const child = await createCategory({
      name: 'Child Category',
      parent: root._id,
      description: 'Depth 2',
    });
    assert.equal(await getCategoryDepth(child), 2);

    const leaf = await createCategory({
      name: 'Leaf Category',
      parent: child._id,
      description: 'Depth 3',
    });
    assert.equal(await getCategoryDepth(leaf), 3);

    // Attempting depth 4 must fail
    await assert.rejects(
      () =>
        createCategory({
          name: 'Over Depth Category',
          parent: leaf._id,
          description: 'Depth 4',
        }),
      (err) => err.code === 'CATEGORY_MAX_DEPTH_EXCEEDED' || err.statusCode === 400,
    );

    // B. Cycle prevention (attempt moving root to be a child of leaf)
    await assert.rejects(
      () => updateCategory(root._id, { parent: leaf._id }),
      (err) => err.code === 'CATEGORY_CYCLE_DETECTED' || err.statusCode === 400,
    );

    // C. Hidden ancestors: Deactivating root hides child and leaf from public tree and public by-slug
    await toggleCategoryActive(root._id, false);

    const publicTree = await getCategoryTree();
    const findInTree = (nodes, targetId) => {
      for (const n of nodes) {
        if (n._id.toString() === targetId.toString()) return true;
        if (n.children && findInTree(n.children, targetId)) return true;
      }
      return false;
    };
    assert.equal(
      findInTree(publicTree, leaf._id),
      false,
      'Leaf under inactive root must be hidden',
    );

    await assert.rejects(
      () => getCategoryBySlug(leaf.slug),
      (err) => err.code === 'CATEGORY_NOT_FOUND' || err.statusCode === 404,
    );

    // Reactivate root
    await toggleCategoryActive(root._id, true);

    // D. Delete guard: category with active product cannot be deleted
    const prod = await createProduct({
      title: 'Category Guard Test Product',
      category: leaf._id,
      gender: 'unisex',
      fabric: 'Cotton',
      fit: 'regular',
      hsnCode: '6205',
      basePrice: 199900,
      description: 'Test product for category deletion guard',
      isActive: false,
      variants: [
        { sku: 'GUARD-TEST-SKU-M', size: 'M', color: 'Blue', colorHex: '#0000FF', stock: 10 },
      ],
    });

    await assert.rejects(
      () => deleteCategory(leaf._id),
      (err) => err.code === 'CATEGORY_DELETE_BLOCKED_BY_PRODUCTS' || err.statusCode === 400,
    );

    // Cleanup product
    await Product.deleteOne({ _id: prod._id });
  });

  it('5. SKU uniqueness across products and within one product', async () => {
    // Find or create a leaf category
    let leaf = await Category.findOne({ name: 'Leaf Category', isDeleted: false });
    if (!leaf) {
      leaf = await createCategory({ name: 'Leaf Category SKU', description: 'Leaf for SKU tests' });
    }

    const testSku = `SKU-UNIQUE-${Date.now()}`;

    // A. Create product A with testSku
    const prodA = await createProduct({
      title: 'Product A SKU Unique',
      category: leaf._id,
      gender: 'men',
      fabric: 'Cotton',
      fit: 'regular',
      hsnCode: '6205',
      basePrice: 99900,
      description: 'Product A unique SKU description',
      isActive: false,
      variants: [{ sku: testSku, size: 'M', color: 'Red', colorHex: '#FF0000', stock: 5 }],
    });
    assert.ok(prodA._id);

    // B. Attempt to create Product B with same SKU across products
    await assert.rejects(
      () =>
        createProduct({
          title: 'Product B SKU Conflict',
          category: leaf._id,
          gender: 'women',
          fabric: 'Cotton',
          fit: 'regular',
          hsnCode: '6205',
          basePrice: 89900,
          description: 'Product B SKU conflict description',
          isActive: false,
          variants: [{ sku: testSku, size: 'S', color: 'Blue', colorHex: '#0000FF', stock: 5 }],
        }),
      (err) =>
        err.code === 'SKU_ALREADY_EXISTS' ||
        err.code === 'DUPLICATE_SKU' ||
        err.statusCode === 409 ||
        err.statusCode === 400,
    );

    // C. Duplicate SKU within same product
    await assert.rejects(
      () =>
        createProduct({
          title: 'Product Internal Duplicate SKU',
          category: leaf._id,
          gender: 'men',
          fabric: 'Silk',
          fit: 'regular',
          hsnCode: '6205',
          basePrice: 129900,
          description: 'Internal duplicate SKU description',
          isActive: false,
          variants: [
            { sku: 'DUP-INT-1', size: 'M', color: 'Red', colorHex: '#FF0000', stock: 5 },
            { sku: 'DUP-INT-1', size: 'L', color: 'Red', colorHex: '#FF0000', stock: 5 },
          ],
        }),
      (err) =>
        err.code === 'SKU_DUPLICATE_IN_PAYLOAD' ||
        err.code === 'DUPLICATE_SKU' ||
        err.statusCode === 400,
    );

    await Product.deleteOne({ _id: prodA._id });
  });

  it('6. 10 parallel product creates with same title produce distinct slugs', async () => {
    let leaf = await Category.findOne({ name: 'Leaf Category', isDeleted: false });
    if (!leaf) {
      leaf = await createCategory({ name: 'Leaf For Parallel', description: 'Leaf' });
    }

    const title = 'Pure Banarasi Festive Kurta Special';
    const timestamp = Date.now();

    // 10 concurrent creations with identical title
    const creates = Array.from({ length: 10 }, (_, i) =>
      createProduct({
        title,
        category: leaf._id,
        gender: 'women',
        fabric: 'Silk',
        fit: 'regular',
        hsnCode: '6204',
        basePrice: 299900,
        description: 'Festive Banarasi Silk Kurta description',
        isActive: false,
        variants: [
          {
            sku: `PAR-SLUG-${timestamp}-${i}`,
            size: 'M',
            color: 'Gold',
            colorHex: '#FFD700',
            stock: 10,
          },
        ],
      }),
    );

    const products = await Promise.all(creates);
    assert.equal(products.length, 10);

    const slugs = new Set(products.map((p) => p.slug));
    assert.equal(slugs.size, 10, 'All 10 parallel products must have unique slugs');

    // Clean up created products
    const ids = products.map((p) => p._id);
    await Product.deleteMany({ _id: { $in: ids } });
  });

  it('7. Seed, clean, and re-seed lifecycle (S3 mocked)', async () => {
    // Ensure admin user exists for seed
    const admin = await User.findOne({ role: 'admin', isDeleted: false });
    if (!admin) {
      await User.create({
        name: 'Integration Admin',
        email: 'it-admin@girivastralaya.com',
        password: 'Password123!@#',
        role: 'admin',
        emailVerified: true,
      });
    }

    // Ensure standard categories exist for seed
    await seedCategories(DEFAULT_CATEGORY_TREE, { confirm: true });

    // Seed
    const seedRes1 = await seedProducts({ isConfirmed: true, quiet: true });
    assert.ok(seedRes1.createdCount > 0, 'First seed must create products');

    // Re-run seed immediately (idempotent)
    const seedRes2 = await seedProducts({ isConfirmed: true, quiet: true });
    assert.equal(seedRes2.createdCount, 0, 'Second seed must create 0 products');

    // Clean
    const cleanRes = await cleanSeedProducts({ isConfirmed: true, quiet: true });
    assert.ok(
      (cleanRes.deletedProductsCount ?? cleanRes.deletedCount) > 0,
      'Clean must remove seeded products',
    );

    // Re-seed after clean
    const seedRes3 = await seedProducts({ isConfirmed: true, quiet: true });
    assert.ok(seedRes3.createdCount > 0, 'Seed after clean must re-create products');
  });
});
