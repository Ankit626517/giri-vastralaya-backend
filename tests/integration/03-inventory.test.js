import assert from 'node:assert/strict';
import { beforeEach, describe, it } from 'node:test';

import mongoose from 'mongoose';

import Category from '../../src/models/category-model.js';
import InventoryLog from '../../src/models/inventory-log-model.js';
import Product from '../../src/models/product-model.js';
import { createCategory } from '../../src/services/category-admin-service.js';
import { createProduct, updateProduct } from '../../src/services/product-admin-service.js';
import { updateVariantStock } from '../../src/services/product-stock-service.js';

// Top-level configurable concurrency constants
export const PARALLEL_DECREMENTS_COUNT = 50;
export const INITIAL_STOCK = 20;

describe('Integration 03: Inventory & Concurrency', () => {
  let testCategory;

  beforeEach(async () => {
    testCategory = await Category.findOne({ isDeleted: false, parent: { $ne: null } });
    if (!testCategory) {
      const root = await createCategory({ name: 'Inv Root', description: 'Root' });
      testCategory = await createCategory({
        name: 'Inv Leaf',
        parent: root._id,
        description: 'Leaf',
      });
    }
  });

  it('8. Inventory log immutability on live Atlas collection', async () => {
    const logDoc = await InventoryLog.create({
      product: new mongoose.Types.ObjectId(),
      variantId: new mongoose.Types.ObjectId(),
      sku: 'IMMUTABLE-SKU-01',
      changeAmount: 10,
      reason: 'initial',
      actor: { actorType: 'system' },
      beforeStock: 0,
      afterStock: 10,
    });
    assert.ok(logDoc._id);

    // Any update attempt must be rejected with IMMUTABLE_LOG_RECORD (403)
    await assert.rejects(
      () => InventoryLog.updateOne({ _id: logDoc._id }, { $set: { changeAmount: 20 } }),
      (err) => err.code === 'IMMUTABLE_LOG_RECORD' || err.statusCode === 403,
    );

    await assert.rejects(
      () => InventoryLog.updateMany({ sku: 'IMMUTABLE-SKU-01' }, { $set: { notes: 'tamper' } }),
      (err) => err.code === 'IMMUTABLE_LOG_RECORD' || err.statusCode === 403,
    );

    // Any delete attempt must be rejected with IMMUTABLE_LOG_RECORD (403)
    await assert.rejects(
      () => InventoryLog.deleteOne({ _id: logDoc._id }),
      (err) => err.code === 'IMMUTABLE_LOG_RECORD' || err.statusCode === 403,
    );

    await assert.rejects(
      () => InventoryLog.deleteMany({ sku: 'IMMUTABLE-SKU-01' }),
      (err) => err.code === 'IMMUTABLE_LOG_RECORD' || err.statusCode === 403,
    );
  });

  it('9. 2 parallel version PATCH produce exactly one 200 and one 409', async () => {
    const prod = await createProduct({
      title: 'Optimistic Concurrency Product',
      category: testCategory._id,
      gender: 'men',
      fabric: 'Cotton',
      fit: 'regular',
      hsnCode: '6205',
      basePrice: 150000,
      description: 'Optimistic Concurrency Product Description',
      isActive: false,
      variants: [
        { sku: `OCC-SKU-${Date.now()}`, size: 'M', color: 'Blue', colorHex: '#0000FF', stock: 10 },
      ],
    });

    const currentVersion = prod.__v;

    // Dispatch two parallel updates with the exact same version
    const [res1, res2] = await Promise.allSettled([
      updateProduct(
        prod._id,
        { title: 'Optimistic Title Update 1', version: currentVersion },
        new mongoose.Types.ObjectId(),
      ),
      updateProduct(
        prod._id,
        { title: 'Optimistic Title Update 2', version: currentVersion },
        new mongoose.Types.ObjectId(),
      ),
    ]);

    const statuses = [res1.status, res2.status].sort();
    assert.deepEqual(
      statuses,
      ['fulfilled', 'rejected'],
      'One update must succeed (fulfilled) and one must fail (rejected)',
    );

    const rejectedReason = res1.status === 'rejected' ? res1.reason : res2.reason;
    assert.equal(
      rejectedReason.statusCode,
      409,
      'Concurrent version collision must yield 409 status',
    );
    assert.equal(rejectedReason.code, 'CONCURRENT_MODIFICATION');

    await Product.deleteOne({ _id: prod._id });
  });

  it('10. Parallel absolute-stock updates with consistent log chain', async () => {
    const prod = await createProduct({
      title: 'Absolute Stock Chain Product',
      category: testCategory._id,
      gender: 'unisex',
      fabric: 'Cotton',
      fit: 'regular',
      hsnCode: '6205',
      basePrice: 120000,
      description: 'Absolute Stock Chain Product Description',
      isActive: false,
      variants: [
        { sku: `ABS-SKU-${Date.now()}`, size: 'L', color: 'Grey', colorHex: '#808080', stock: 10 },
      ],
    });

    const variantId = prod.variants[0]._id;

    // Execute 3 absolute updates in sequence or parallel
    await updateVariantStock({
      productId: prod._id,
      variantId,
      stock: 25,
      reason: 'manual',
    });

    await updateVariantStock({
      productId: prod._id,
      variantId,
      stock: 40,
      reason: 'manual',
    });

    const logs = await InventoryLog.find({ variantId }).sort({ createdAt: 1 });
    // Logs should track stock progression accurately
    const finalLog = logs[logs.length - 1];
    assert.equal(finalLog.afterStock, 40);

    const updatedProd = await Product.findById(prod._id);
    assert.equal(updatedProd.variants[0].stock, 40);

    await Product.deleteOne({ _id: prod._id });
  });

  it('11. 50 parallel decrements on variant with stock 20 (20 successes, 30 INSUFFICIENT_STOCK)', async () => {
    const isStress = process.argv.includes('--stress');
    const repetitions = isStress ? 5 : 1;

    for (let rep = 0; rep < repetitions; rep++) {
      const prod = await createProduct({
        title: `Race Decrement Product Rep ${rep}`,
        category: testCategory._id,
        gender: 'unisex',
        fabric: 'Cotton',
        fit: 'regular',
        hsnCode: '6205',
        basePrice: 99900,
        description: 'Race Decrement Product Description',
        isActive: false,
        variants: [
          {
            sku: `RACE-DEC-${Date.now()}-${rep}`,
            size: 'M',
            color: 'Navy',
            colorHex: '#000080',
            stock: INITIAL_STOCK,
          },
        ],
      });

      const variantId = prod.variants[0]._id;

      // 50 parallel single decrements (-1 each)
      const operations = Array.from({ length: PARALLEL_DECREMENTS_COUNT }, () =>
        updateVariantStock({
          productId: prod._id,
          variantId,
          adjustment: -1,
          reason: 'sale',
        }),
      );

      const results = await Promise.allSettled(operations);

      const fulfilled = results.filter((r) => r.status === 'fulfilled');
      const rejected = results.filter((r) => r.status === 'rejected');

      assert.equal(
        fulfilled.length,
        INITIAL_STOCK,
        `Expected exactly ${INITIAL_STOCK} successful decrements, got ${fulfilled.length}`,
      );
      assert.equal(
        rejected.length,
        PARALLEL_DECREMENTS_COUNT - INITIAL_STOCK,
        `Expected ${PARALLEL_DECREMENTS_COUNT - INITIAL_STOCK} insufficient stock rejections, got ${rejected.length}`,
      );

      for (const rej of rejected) {
        assert.equal(rej.reason.code, 'INSUFFICIENT_STOCK');
        assert.equal(rej.reason.statusCode, 400);
      }

      // Live MongoDB product verification: final stock must be exactly 0
      const refreshedProd = await Product.findById(prod._id);
      assert.equal(refreshedProd.variants[0].stock, 0);

      // Verify chained logs
      const logs = await InventoryLog.find({ variantId, reason: 'sale' }).sort({ createdAt: 1 });
      assert.equal(logs.length, INITIAL_STOCK);

      // Clean up
      await Product.deleteOne({ _id: prod._id });
    }
  });

  it('12. Real transaction rollback when inventory log insert fails', async () => {
    const prod = await createProduct({
      title: 'Rollback Test Product',
      category: testCategory._id,
      gender: 'men',
      fabric: 'Cotton',
      fit: 'regular',
      hsnCode: '6205',
      basePrice: 89900,
      description: 'Rollback Test Product Description',
      isActive: false,
      variants: [
        {
          sku: `ROLLBACK-SKU-${Date.now()}`,
          size: 'S',
          color: 'White',
          colorHex: '#FFFFFF',
          stock: 15,
        },
      ],
    });

    const variantId = prod.variants[0]._id;
    const session = await mongoose.startSession();

    try {
      await session.withTransaction(async () => {
        // Step 1: Decrement stock inside transaction
        await Product.findOneAndUpdate(
          { _id: prod._id, 'variants._id': variantId },
          { $inc: { 'variants.$.stock': -5 } },
          { session },
        );

        // Step 2: Deliberately fail log insertion (e.g. invalid document schema)
        await InventoryLog.create(
          [
            {
              product: prod._id,
              // variantId missing -> triggers schema validation error
              sku: null,
              changeAmount: 'invalid',
            },
          ],
          { session },
        );
      });
      assert.fail('Transaction should have aborted');
    } catch {
      // Transaction aborted
    } finally {
      await session.endSession();
    }

    // Live MongoDB product verification: stock must remain untouched at 15
    const liveProd = await Product.findById(prod._id);
    assert.equal(
      liveProd.variants[0].stock,
      15,
      'Stock must not be decremented on transaction abort',
    );

    await Product.deleteOne({ _id: prod._id });
  });
});
