import assert from 'node:assert/strict';
import test from 'node:test';

import mongoose from 'mongoose';

const { default: Product } = await import('../../src/models/product-model.js');
const { default: InventoryLog } = await import('../../src/models/inventory-log-model.js');
const { default: InventoryReservation } =
  await import('../../src/models/inventory-reservation-model.js');
const { default: Order } = await import('../../src/models/order-model.js');
const { RESERVATION_STATUSES } =
  await import('../../src/constants/inventory-reservation-constants.js');
const {
  commitInventoryReservation,
  releaseExpiredReservations,
  releaseInventoryReservation,
  reserveInventoryForOrder,
} = await import('../../src/services/inventory-reservation-service.js');

const orderId = new mongoose.Types.ObjectId();
const userId = new mongoose.Types.ObjectId();
const productId = new mongoose.Types.ObjectId();
const variantId = new mongoose.Types.ObjectId();

const originals = {
  ResFindOne: InventoryReservation.findOne,
  ResFind: InventoryReservation.find,
  ResCreate: InventoryReservation.create,
  ResFindOneAndUpdate: InventoryReservation.findOneAndUpdate,
  ProdFindOneAndUpdate: Product.findOneAndUpdate,
  ProdFindOne: Product.findOne,
  LogCreate: InventoryLog.create,
  OrderFindById: Order.findById,
};

const restoreMocks = () => {
  Order.findById = originals.OrderFindById;
  InventoryReservation.findOne = originals.ResFindOne;
  InventoryReservation.find = originals.ResFind;
  InventoryReservation.create = originals.ResCreate;
  InventoryReservation.findOneAndUpdate = originals.ResFindOneAndUpdate;
  Product.findOneAndUpdate = originals.ProdFindOneAndUpdate;
  Product.findOne = originals.ProdFindOne;
  InventoryLog.create = originals.LogCreate;
};

test('reserveInventoryForOrder validates inputs, consolidates items, and is idempotent', async () => {
  restoreMocks();

  // Invalid TTL / empty items
  await assert.rejects(
    () =>
      reserveInventoryForOrder({
        orderId,
        userId,
        items: [],
        idempotencyKey: 'key-1',
      }),
    { code: 'VALIDATION_ERROR' },
  );

  await assert.rejects(
    () =>
      reserveInventoryForOrder({
        orderId,
        userId,
        items: [{ productId, variantId, sku: 'SKU-1', quantity: 1 }],
        idempotencyKey: 'key-1',
        ttlMinutes: 0,
      }),
    { code: 'VALIDATION_ERROR' },
  );

  // Fast idempotency return
  const existingDoc = {
    _id: new mongoose.Types.ObjectId(),
    order: orderId,
    user: userId,
    status: RESERVATION_STATUSES.ACTIVE,
    items: [{ product: productId, variantId, sku: 'SKU-1', quantity: 2 }],
  };
  InventoryReservation.findOne = () => ({ lean: async () => existingDoc });

  const idempRes = await reserveInventoryForOrder({
    orderId,
    userId,
    items: [{ productId, variantId, sku: 'SKU-1', quantity: 2 }],
    idempotencyKey: 'key-1',
  });
  assert.equal(idempRes.alreadyReserved, true);
  assert.equal(idempRes.reservation._id, existingDoc._id);

  // Fresh reservation consolidates duplicate variant lines
  InventoryReservation.findOne = () => ({ lean: async () => null });
  let capturedAdjustment = null;
  Product.findOneAndUpdate = (_filter, update) => {
    capturedAdjustment = update.$inc['variants.$.stock'];
    return {
      _id: productId,
      variants: [{ _id: variantId, sku: 'SKU-1', stock: 10 }],
    };
  };
  InventoryLog.create = async () => ({});
  InventoryReservation.create = async (docs) => docs;

  const res = await reserveInventoryForOrder({
    orderId,
    userId,
    items: [
      { productId, variantId, sku: 'SKU-1', quantity: 2 },
      { productId, variantId, sku: 'SKU-1', quantity: 3 },
    ],
    idempotencyKey: 'key-new',
  });
  assert.equal(res.alreadyReserved, false);
  assert.equal(capturedAdjustment, -5);
  assert.equal(res.reservation.items.length, 1);
  assert.equal(res.reservation.items[0].quantity, 5);
});

test('commitInventoryReservation and releaseInventoryReservation enforce state transitions and idempotency', async () => {
  restoreMocks();

  // 1. Commit active -> COMMITTED
  InventoryReservation.findOneAndUpdate = () => ({
    lean: async () => ({ _id: new mongoose.Types.ObjectId(), order: orderId, status: 'COMMITTED' }),
  });
  const c1 = await commitInventoryReservation({ orderId });
  assert.equal(c1.alreadyCommitted, false);
  assert.equal(c1.reservation.status, 'COMMITTED');

  // 2. Idempotent repeat commit
  InventoryReservation.findOneAndUpdate = () => ({ lean: async () => null });
  InventoryReservation.findOne = () => ({
    lean: async () => ({ _id: new mongoose.Types.ObjectId(), order: orderId, status: 'COMMITTED' }),
  });
  const c2 = await commitInventoryReservation({ orderId });
  assert.equal(c2.alreadyCommitted, true);

  // 3. Cannot commit RELEASED reservation
  InventoryReservation.findOne = () => ({
    lean: async () => ({ _id: new mongoose.Types.ObjectId(), order: orderId, status: 'RELEASED' }),
  });
  await assert.rejects(() => commitInventoryReservation({ orderId }), {
    code: 'RESERVATION_ALREADY_RELEASED',
  });

  // 4. Cannot release COMMITTED reservation
  InventoryReservation.findOne = () => ({
    lean: async () => ({ _id: new mongoose.Types.ObjectId(), order: orderId, status: 'COMMITTED' }),
  });
  await assert.rejects(() => releaseInventoryReservation({ orderId }), {
    code: 'RESERVATION_ALREADY_COMMITTED',
  });

  // 5. Idempotent repeat release
  InventoryReservation.findOne = () => ({
    lean: async () => ({ _id: new mongoose.Types.ObjectId(), order: orderId, status: 'RELEASED' }),
  });
  const r2 = await releaseInventoryReservation({ orderId });
  assert.equal(r2.alreadyReleased, true);
});

test('releaseExpiredReservations sweeps expired ACTIVE holds and restores stock', async () => {
  restoreMocks();

  Order.findById = () => ({ select: () => ({ lean: async () => null }) });

  const expOrder1 = new mongoose.Types.ObjectId();
  InventoryReservation.find = () => ({
    sort: () => ({
      limit: () => ({
        select: () => ({
          lean: async () => [{ order: expOrder1 }],
        }),
      }),
    }),
  });

  InventoryReservation.findOneAndUpdate = () => ({
    lean: async () => ({
      _id: new mongoose.Types.ObjectId(),
      order: expOrder1,
      status: 'EXPIRED',
      items: [{ product: productId, variantId, sku: 'SKU-1', quantity: 2 }],
    }),
  });

  let restoredBy = null;
  Product.findOneAndUpdate = (_filter, update) => {
    restoredBy = update.$inc['variants.$.stock'];
    return {
      _id: productId,
      variants: [{ _id: variantId, sku: 'SKU-1', stock: 3 }],
    };
  };
  InventoryLog.create = async () => ({});

  const summary = await releaseExpiredReservations();
  assert.deepEqual(summary, { scanned: 1, released: 1, skipped: 0, failed: 0 });
  assert.equal(restoredBy, 2);
});

test('reserveInventoryForOrder rejects idempotency key reuse by another user or different items', async () => {
  restoreMocks();

  const otherUserId = new mongoose.Types.ObjectId();
  InventoryReservation.findOne = () => ({
    lean: async () => ({
      _id: new mongoose.Types.ObjectId(),
      order: orderId,
      user: userId,
      idempotencyKey: 'idem-shared',
      status: 'ACTIVE',
      items: [{ product: productId, variantId, sku: 'SKU-1', quantity: 2 }],
    }),
  });

  await assert.rejects(
    () =>
      reserveInventoryForOrder({
        orderId,
        userId: otherUserId,
        idempotencyKey: 'idem-shared',
        items: [{ productId, variantId, sku: 'SKU-1', quantity: 2 }],
      }),
    { code: 'RESERVATION_IDEMPOTENCY_CONFLICT' },
  );

  await assert.rejects(
    () =>
      reserveInventoryForOrder({
        orderId,
        userId,
        idempotencyKey: 'idem-shared',
        items: [{ productId, variantId, sku: 'SKU-1', quantity: 3 }],
      }),
    { code: 'RESERVATION_IDEMPOTENCY_CONFLICT' },
  );
});

test('commitInventoryReservation fails at or after expiry deadline with RESERVATION_EXPIRED', async () => {
  restoreMocks();

  const pastDeadline = new Date(Date.now() - 1000);
  InventoryReservation.findOneAndUpdate = () => ({ lean: async () => null });
  InventoryReservation.findOne = () => ({
    lean: async () => ({
      _id: new mongoose.Types.ObjectId(),
      order: orderId,
      status: 'ACTIVE',
      expiresAt: pastDeadline,
    }),
  });

  await assert.rejects(() => commitInventoryReservation({ orderId }), {
    code: 'RESERVATION_EXPIRED',
  });
});
