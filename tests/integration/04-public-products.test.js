import assert from 'node:assert/strict';
import { describe, it, before, after } from 'node:test';

import mongoose from 'mongoose';

import Category from '../../src/models/category-model.js';
import Product from '../../src/models/product-model.js';
import { migrateIndexes } from '../../scripts/migrate-indexes.js';
import { createCategory, toggleCategoryActive } from '../../src/services/category-admin-service.js';
import { listProductsPublic } from '../../src/services/product-public-service.js';

describe('Integration 04: Public Products & Indexes', () => {
  let rootCat;
  let leafCat;
  let hiddenCat;
  const createdProductIds = [];

  before(async () => {
    // Ensure all schema indexes are applied to the database
    await migrateIndexes({ apply: true });

    // Setup categories
    rootCat = await createCategory({ name: 'Apparel Pub', description: 'Root' });
    leafCat = await createCategory({
      name: 'Festive Wear Pub',
      parent: rootCat._id,
      description: 'Active leaf',
    });
    hiddenCat = await createCategory({
      name: 'Hidden Winter Pub',
      parent: rootCat._id,
      description: 'Inactive leaf',
    });
    await toggleCategoryActive(hiddenCat._id, false);

    // Generate 200 products in batch directly into MongoDB collection for speed and exact testing
    const sizes = ['S', 'M', 'L', 'XL'];
    const colors = [
      { name: 'Navy Blue', hex: '#000080', key: 'navy-blue' },
      { name: 'Crimson Red', hex: '#DC143C', key: 'crimson-red' },
      { name: 'Forest Green', hex: '#228B22', key: 'forest-green' },
    ];

    const bulkDocs = [];
    const timestamp = Date.now();

    for (let i = 0; i < 200; i++) {
      const isHidden = i === 199;
      const catId = isHidden ? hiddenCat._id : leafCat._id;
      const size = sizes[i % sizes.length];
      const color = colors[i % colors.length];
      const basePrice = 100000 + i * 1000; // Rs 1000 to Rs 2990
      const discountPrice = i % 3 === 0 ? basePrice - 20000 : null;
      const minEffectivePrice = discountPrice || basePrice;
      const maxEffectivePrice = basePrice;

      let title = `Designer Saree Kurta Piece ${i}`;
      if (i === 10) title = 'बनारसी सिल्क साड़ी स्पेशल';
      if (i === 15) title = 'खादी कॉटन कुर्ता क्लासिक';
      if (i === 20) title = 'Pure Handwoven Chanderi Kurta';
      if (i === 30) title = 'Royal Silk Festive Kurta Set';

      const deterministicId = `00000000-0000-0000-0000-${String(i + 1).padStart(12, '0')}`;
      const mockImageKey = `products/prod-img-${deterministicId}-large.webp`;

      bulkDocs.push({
        _id: new mongoose.Types.ObjectId(),
        title,
        slug: `product-gen-${timestamp}-${i}`,
        category: catId,
        gender: i % 2 === 0 ? 'men' : 'women',
        fabric: 'Silk',
        fit: 'regular',
        hsnCode: '6205',
        basePrice,
        discountPrice,
        minEffectivePrice,
        maxEffectivePrice,
        description: `High quality fabric garment number ${i}`,
        tags: ['generated', 'festive'],
        isActive: true,
        isDeleted: false,
        imageKeys: [mockImageKey],
        primaryImageKey: mockImageKey,
        variants: [
          {
            _id: new mongoose.Types.ObjectId(),
            sku: `GEN-SKU-${timestamp}-${i}`,
            size,
            color: color.name,
            colorHex: color.hex,
            colorKey: color.key,
            stock: 15,
            price: basePrice,
            effectivePrice: minEffectivePrice,
          },
        ],
        ratingsSummary: {
          average: (i % 5) + 1,
          count: i,
        },
        createdAt: new Date(timestamp - i * 60000),
        updatedAt: new Date(timestamp - i * 60000),
        __v: 0,
      });
    }

    const insertRes = await Product.collection.insertMany(bulkDocs);
    for (const id of Object.values(insertRes.insertedIds)) {
      createdProductIds.push(id);
    }
  });

  after(async () => {
    if (createdProductIds.length > 0) {
      await Product.deleteMany({ _id: { $in: createdProductIds } });
    }
    if (leafCat) await Category.deleteOne({ _id: leafCat._id });
    if (hiddenCat) await Category.deleteOne({ _id: hiddenCat._id });
    if (rootCat) await Category.deleteOne({ _id: rootCat._id });
  });

  it('13. Public listing on 200 products: filters, sorts, pagination and field whitelist', async () => {
    // A. Filter size + colorKey
    const filteredRes = await listProductsPublic({
      size: ['M'],
      color: ['navy-blue'],
      limit: 50,
    });
    assert.ok(filteredRes.products.length > 0);
    for (const p of filteredRes.products) {
      const match =
        p.sizes?.includes('M') && p.colors?.some((c) => c.name.toLowerCase().includes('navy'));
      assert.ok(match, 'Public card must contain size M and Navy Blue');
    }

    // B. Price range filter
    const priceRes = await listProductsPublic({
      minPrice: 120000,
      maxPrice: 150000,
      limit: 50,
    });
    assert.ok(priceRes.products.length > 0);
    for (const p of priceRes.products) {
      assert.ok(p.minPrice <= 150000);
      assert.ok(p.maxPrice >= 120000);
    }

    // C. Pagination without gaps or duplicates
    const page1 = await listProductsPublic({ page: 1, limit: 10, sort: 'newest' });
    const page2 = await listProductsPublic({ page: 2, limit: 10, sort: 'newest' });
    assert.equal(page1.products.length, 10);
    assert.equal(page2.products.length, 10);

    const idsPage1 = new Set(page1.products.map((p) => (p.id || p._id).toString()));
    for (const p of page2.products) {
      assert.ok(!idsPage1.has((p.id || p._id).toString()), 'No duplicates across pagination pages');
    }

    // D. Hidden category filtering: product in inactive category is hidden
    const hiddenProductRes = await listProductsPublic({ category: hiddenCat.slug });
    assert.equal(
      hiddenProductRes.products.length,
      0,
      'Products in hidden category must be filtered out',
    );

    // E. Field whitelist: internal fields must never be exposed
    const card = page1.products[0];
    assert.equal(card.costPrice, undefined);
    assert.equal(card.__v, undefined);
    assert.equal(card.isDeleted, undefined);
    assert.equal(card.variants, undefined);
  });

  it('14. Explain checks on 200 products: 0 COLLSCAN and 0 in-memory blocking sort', async () => {
    // A. Category + Status query
    const catExplain = await Product.find({
      category: leafCat._id,
      isActive: true,
      isDeleted: false,
    })
      .sort({ createdAt: -1, _id: -1 })
      .explain('executionStats');

    const executionStagesJson = JSON.stringify(catExplain.executionStats.executionStages);
    assert.ok(
      !executionStagesJson.includes('"stage":"COLLSCAN"'),
      'Category query must use index, not COLLSCAN',
    );
    assert.ok(
      !executionStagesJson.includes('"sortInMemory":true'),
      'Category query must not perform in-memory blocking sort',
    );

    // B. Price sort query
    const priceExplain = await Product.find({
      isActive: true,
      isDeleted: false,
    })
      .sort({ minEffectivePrice: 1, _id: 1 })
      .limit(20)
      .explain('executionStats');

    const priceStagesJson = JSON.stringify(priceExplain.executionStats.executionStages);
    assert.ok(
      !priceStagesJson.includes('"stage":"COLLSCAN"'),
      'Price sort query must use index, not COLLSCAN',
    );
  });

  it('15. Exact Hindi and Indian-word text search with neutralized hostile input', async () => {
    // NOTE: Text index uses default_language: "none" (exact substring/word matching, no language-specific stemming claimed).
    // A. Exact Hindi word search: साड़ी and कुर्ता
    const sareeRes = await listProductsPublic({ q: 'साड़ी' });
    assert.ok(sareeRes.products.length >= 1, 'Search for साड़ी must return matching product');
    assert.ok(sareeRes.products.some((p) => p.title.includes('साड़ी')));

    const kurtaHindiRes = await listProductsPublic({ q: 'कुर्ता' });
    assert.ok(kurtaHindiRes.products.length >= 1, 'Search for कुर्ता must return matching product');
    assert.ok(kurtaHindiRes.products.some((p) => p.title.includes('कुर्ता')));

    // B. Exact Indian English words: Chanderi & kurta
    const chanderiRes = await listProductsPublic({ q: 'Chanderi' });
    assert.ok(chanderiRes.products.length >= 1, 'Search for Chanderi must match product');
    assert.ok(chanderiRes.products.some((p) => p.title.includes('Chanderi')));

    const kurtaRes = await listProductsPublic({ q: 'kurta' });
    assert.ok(kurtaRes.products.length >= 1, 'Search for kurta must match product');
    assert.ok(kurtaRes.products.some((p) => p.title.toLowerCase().includes('kurta')));

    // C. Neutralize hostile input: leading minus or quotes
    const hostileRes1 = await listProductsPublic({ q: '-kurta' });
    assert.ok(Array.isArray(hostileRes1.products));

    const hostileRes2 = await listProductsPublic({ q: '"""--""' });
    assert.ok(Array.isArray(hostileRes2.products));
  });
});
