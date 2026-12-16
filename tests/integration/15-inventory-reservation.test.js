import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';

import mongoose from 'mongoose';

import { migrateIndexes } from '../../scripts/migrate-indexes.js';
import { RESERVATION_STATUSES } from '../../src/constants/inventory-reservation-constants.js';
import Category from '../../src/models/category-model.js';
import InventoryLog from '../../src/models/inventory-log-model.js';
import InventoryReservation from '../../src/models/inventory-reservation-model.js';
import Product from '../../src/models/product-model.js';
import User from '../../src/models/user-model.js';
import {
  commitInventoryReservation,
  releaseExpiredReservations,
  releaseInventoryReservation,
  reserveInventoryForOrder,
} from '../../src/services/inventory-reservation-service.js';

describe('Integration 15: Inventory Reservation, Concurrency & Transaction Rollback', () => {
  const createdUserIds = [];
  const createdCategoryIds = [];
  const createdProductIds = [];

  const createTestUser = async (role = 'user') => {
    const user = await User.create({
      name: `Resv ${role} IT`,
      email: `resv.${role}.${Date.now()}.${Math.random().toString(36).slice(2, 8)}@example.test`,
      password: 'HashedTestPassword123!',
      role,
      emailVerified: true,
      isDeleted: false,
    });
    createdUserIds.push(user._id);
    return user;
  };

  const createTestProduct = async (adminId, stock1 = 5, stock2 = 1) => {
    const suffix = `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    const cat = await Category.create({
      name: `Resv Cat ${suffix}`,
      slug: `resv-cat-${suffix}`,
      isActive: true,
      isDeleted: false,
    });
    createdCategoryIds.push(cat._id);

    const product = await Product.create({
      title: `Resv Kurta ${suffix}`,
      slug: `resv-kurta-${suffix}`,
      description: 'Kurta for inventory reservation IT',
      category: cat._id,
      gender: 'men',
      fabric: 'Cotton',
      fit: 'regular',
      hsnCode: '6205',
      basePrice: 100000,
      discountPrice: 100000,
      minEffectivePrice: 100000,
      maxEffectivePrice: 100000,
      isActive: true,
      isDeleted: false,
      createdBy: adminId,
      variants: [
        { color: 'Red', colorKey: 'red', size: 'M', sku: `RSV-M-${suffix}`, stock: stock1 },
        { color: 'Blue', colorKey: 'blue', size: 'L', sku: `RSV-L-${suffix}`, stock: stock2 },
      ],
    });
    createdProductIds.push(product._id);
    return product;
  };

  before(async () => {
    await migrateIndexes({ apply: true });
    await InventoryReservation.deleteMany({});
  });

  after(async () => {
    await InventoryReservation.deleteMany({});
    await InventoryLog.collection.deleteMany({ product: { $in: createdProductIds } });
    await Product.deleteMany({ _id: { $in: createdProductIds } });
    await Category.deleteMany({ _id: { $in: createdCategoryIds } });
    await User.deleteMany({ _id: { $in: createdUserIds } });
  });

  it('61. Multi-item transaction rolls back atomically when second variant has insufficient stock', async () => {
    const admin = await createTestUser('admin');
    const customer = await createTestUser('user');
    const product = await createTestProduct(admin._id, 5, 1);

    const v1 = product.variants[0];
    const v2 = product.variants[1];
    const orderId = new mongoose.Types.ObjectId();

    await assert.rejects(
      () =>
        reserveInventoryForOrder({
          orderId,
          userId: customer._id,
          idempotencyKey: `idem-rb-${orderId}`,
          items: [
            { productId: product._id, variantId: v1._id, sku: v1.sku, quantity: 3 },
            { productId: product._id, variantId: v2._id, sku: v2.sku, quantity: 2 }, // exceeds stock 1
          ],
        }),
      { code: 'INSUFFICIENT_STOCK' },
    );

    // First variant stock must remain completely unchanged at 5
    const fresh = await Product.findById(product._id).lean();
    assert.equal(fresh.variants[0].stock, 5);
    assert.equal(fresh.variants[1].stock, 1);
    assert.equal(await InventoryReservation.findOne({ order: orderId }).lean(), null);
  });

  it('62. Concurrent reservations prevent overselling (2 stock, 5 parallel buyers -> 2 succeed, 3 fail)', async () => {
    const admin = await createTestUser('admin');
    const customer = await createTestUser('user');
    const product = await createTestProduct(admin._id, 2, 0);
    const v1 = product.variants[0];

    const attempts = await Promise.allSettled(
      Array.from({ length: 5 }, (_, idx) => {
        const oid = new mongoose.Types.ObjectId();
        return reserveInventoryForOrder({
          orderId: oid,
          userId: customer._id,
          idempotencyKey: `idem-race-${oid}-${idx}`,
          items: [{ productId: product._id, variantId: v1._id, sku: v1.sku, quantity: 1 }],
        });
      }),
    );

    const succeeded = attempts.filter((r) => r.status === 'fulfilled');
    const failed = attempts.filter((r) => r.status === 'rejected');
    assert.equal(succeeded.length, 2);
    assert.equal(failed.length, 3);
    for (const f of failed) {
      assert.equal(f.reason.code, 'INSUFFICIENT_STOCK');
    }

    const fresh = await Product.findById(product._id).lean();
    assert.equal(fresh.variants[0].stock, 0);
  });

  it('63. Reservation commit, release, idempotency, and expired-hold sweeper on Atlas', async () => {
    const admin = await createTestUser('admin');
    const customer = await createTestUser('user');
    const product = await createTestProduct(admin._id, 10, 10);
    const v1 = product.variants[0];

    // 1. Reserve 4 units -> stock 6, then idempotent retry -> stock still 6
    const order1 = new mongoose.Types.ObjectId();
    const r1 = await reserveInventoryForOrder({
      orderId: order1,
      userId: customer._id,
      idempotencyKey: `idem-life-${order1}`,
      items: [{ productId: product._id, variantId: v1._id, sku: v1.sku, quantity: 4 }],
    });
    assert.equal(r1.alreadyReserved, false);

    const r1Retry = await reserveInventoryForOrder({
      orderId: order1,
      userId: customer._id,
      idempotencyKey: `idem-life-${order1}`,
      items: [{ productId: product._id, variantId: v1._id, sku: v1.sku, quantity: 4 }],
    });
    assert.equal(r1Retry.alreadyReserved, true);
    assert.equal((await Product.findById(product._id).lean()).variants[0].stock, 6);

    // 2. Commit order1 -> status COMMITTED, stock stays 6
    const c1 = await commitInventoryReservation({ orderId: order1 });
    assert.equal(c1.reservation.status, RESERVATION_STATUSES.COMMITTED);

    // 3. Reserve 2 units for order2, then release -> stock restored to 6
    const order2 = new mongoose.Types.ObjectId();
    await reserveInventoryForOrder({
      orderId: order2,
      userId: customer._id,
      idempotencyKey: `idem-rel-${order2}`,
      items: [{ productId: product._id, variantId: v1._id, sku: v1.sku, quantity: 2 }],
    });
    assert.equal((await Product.findById(product._id).lean()).variants[0].stock, 4);

    await releaseInventoryReservation({ orderId: order2, reason: 'payment_failed' });
    assert.equal((await Product.findById(product._id).lean()).variants[0].stock, 6);

    // 4. Expired hold sweeper
    const order3 = new mongoose.Types.ObjectId();
    await reserveInventoryForOrder({
      orderId: order3,
      userId: customer._id,
      idempotencyKey: `idem-exp-${order3}`,
      items: [{ productId: product._id, variantId: v1._id, sku: v1.sku, quantity: 3 }],
    });
    assert.equal((await Product.findById(product._id).lean()).variants[0].stock, 3);

    // Force expiresAt into the past for deterministic expiry sweep
    await InventoryReservation.updateOne(
      { order: order3 },
      { $set: { expiresAt: new Date(Date.now() - 60_000) } },
    );

    const sweep = await releaseExpiredReservations();
    assert.equal(sweep.released, 1);
    assert.equal((await Product.findById(product._id).lean()).variants[0].stock, 6);
  });
});
