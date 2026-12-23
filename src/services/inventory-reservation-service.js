import mongoose from 'mongoose';

import {
  DEFAULT_RESERVATION_TTL_MINUTES,
  EXPIRED_RESERVATION_BATCH_LIMIT,
  MAX_RESERVATION_TTL_MINUTES,
  RESERVATION_STATUSES,
} from '../constants/inventory-reservation-constants.js';
import InventoryReservation from '../models/inventory-reservation-model.js';
import Order from '../models/order-model.js';
import { AppError } from '../utils/app-error.js';
import logger from '../utils/logger.js';
import { applyProductVariantStockUpdate } from './product-stock-service.js';

const runWithOptionalTransaction = async (callerSession, fn) => {
  if (callerSession) {
    return fn(callerSession);
  }

  const isConnected = mongoose.connection?.readyState === 1;
  if (isConnected && typeof mongoose.startSession === 'function') {
    const session = await mongoose.startSession();
    try {
      let result;
      await session.withTransaction(async () => {
        result = await fn(session);
      });
      return result;
    } finally {
      await session.endSession();
    }
  }

  return fn(null);
};

const consolidateAndSortItems = (items) => {
  if (!Array.isArray(items) || items.length === 0) {
    throw new AppError(
      'At least one item is required for inventory reservation',
      400,
      'VALIDATION_ERROR',
    );
  }

  const map = new Map();
  for (const item of items) {
    const productId = (item.productId || item.product)?.toString();
    const variantId = item.variantId?.toString();
    const sku = item.sku?.trim().toUpperCase();
    const quantity = item.quantity;

    if (!productId || !variantId || !sku || !Number.isInteger(quantity) || quantity < 1) {
      throw new AppError('Invalid item in inventory reservation payload', 400, 'VALIDATION_ERROR');
    }

    const key = `${productId}:${variantId}`;
    const existing = map.get(key);
    if (existing) {
      existing.quantity += quantity;
    } else {
      map.set(key, { product: productId, variantId, sku, quantity });
    }
  }

  // Deterministic ordering prevents deadlocks across concurrent multi-item reservations
  return [...map.values()].sort((a, b) =>
    `${a.product}:${a.variantId}`.localeCompare(`${b.product}:${b.variantId}`),
  );
};

const itemsMatchReservation = (existingItems = [], normalizedItems = []) => {
  if (existingItems.length !== normalizedItems.length) return false;
  const sortKey = (i) =>
    `${i.product?.toString()}:${i.variantId?.toString()}:${i.sku}:${i.quantity}`;
  const existingSorted = existingItems.map(sortKey).sort();
  const incomingSorted = normalizedItems.map(sortKey).sort();
  return existingSorted.every((val, idx) => val === incomingSorted[idx]);
};

const assertReservationIdempotencyMatch = (existing, { orderId, userId, normalizedItems }) => {
  if (
    existing.user?.toString() !== userId.toString() ||
    existing.order?.toString() !== orderId.toString() ||
    !itemsMatchReservation(existing.items, normalizedItems)
  ) {
    throw new AppError(
      'Idempotency key or order conflicts with an existing inventory reservation',
      409,
      'RESERVATION_IDEMPOTENCY_CONFLICT',
    );
  }
};

/**
 * Atomically reserves inventory for an order inside a MongoDB transaction.
 * Idempotent by orderId and idempotencyKey.
 */
export const reserveInventoryForOrder = async ({
  orderId,
  userId,
  items,
  idempotencyKey,
  ttlMinutes = DEFAULT_RESERVATION_TTL_MINUTES,
  session: callerSession = null,
}) => {
  if (!orderId || !userId || !idempotencyKey) {
    throw new AppError(
      'orderId, userId, and idempotencyKey are required for reservation',
      400,
      'VALIDATION_ERROR',
    );
  }

  if (!Number.isInteger(ttlMinutes) || ttlMinutes < 1 || ttlMinutes > MAX_RESERVATION_TTL_MINUTES) {
    throw new AppError(
      `ttlMinutes must be an integer between 1 and ${MAX_RESERVATION_TTL_MINUTES}`,
      400,
      'VALIDATION_ERROR',
    );
  }

  const normalizedItems = consolidateAndSortItems(items);
  const trimmedKey = idempotencyKey.trim();

  // Fast idempotency check
  const existingPre = await InventoryReservation.findOne(
    { $or: [{ order: orderId }, { idempotencyKey: trimmedKey }] },
    null,
    callerSession ? { session: callerSession } : undefined,
  ).lean();

  if (existingPre) {
    assertReservationIdempotencyMatch(existingPre, {
      orderId,
      userId,
      normalizedItems,
    });
    return { reservation: existingPre, alreadyReserved: true };
  }

  try {
    return await runWithOptionalTransaction(callerSession, async (session) => {
      const sessionOpt = session ? { session } : {};
      const existingInTx = await InventoryReservation.findOne(
        { $or: [{ order: orderId }, { idempotencyKey: trimmedKey }] },
        null,
        sessionOpt,
      ).lean();

      if (existingInTx) {
        assertReservationIdempotencyMatch(existingInTx, {
          orderId,
          userId,
          normalizedItems,
        });
        return { reservation: existingInTx, alreadyReserved: true };
      }

      for (const item of normalizedItems) {
        await applyProductVariantStockUpdate({
          productId: item.product,
          variantId: item.variantId,
          adjustment: -item.quantity,
          reason: 'reservation',
          actor: { actorType: 'system', actorId: userId },
          reference: { entityType: 'order', entityId: orderId.toString() },
          notes: `Inventory reserved for order ${orderId.toString()}`,
          session,
        });
      }

      const expiresAt = new Date(Date.now() + ttlMinutes * 60_000);
      const createdDocs = await InventoryReservation.create(
        [
          {
            order: orderId,
            user: userId,
            idempotencyKey: trimmedKey,
            status: RESERVATION_STATUSES.ACTIVE,
            items: normalizedItems,
            expiresAt,
          },
        ],
        sessionOpt,
      );

      const created = Array.isArray(createdDocs) ? createdDocs[0] : createdDocs;
      return {
        reservation: created?.toObject ? created.toObject() : created,
        alreadyReserved: false,
      };
    });
  } catch (err) {
    if (err.code === 11000) {
      const existingAfterRace = await InventoryReservation.findOne({
        $or: [{ order: orderId }, { idempotencyKey: trimmedKey }],
      }).lean();
      if (existingAfterRace) {
        assertReservationIdempotencyMatch(existingAfterRace, {
          orderId,
          userId,
          normalizedItems,
        });
        return { reservation: existingAfterRace, alreadyReserved: true };
      }
    }
    throw err;
  }
};

/**
 * Permanently commits an ACTIVE inventory reservation (e.g. upon confirmed payment).
 * Idempotent if already COMMITTED.
 */
export const commitInventoryReservation = async ({
  orderId,
  now = new Date(),
  session: callerSession = null,
}) => {
  const sessionOpt = callerSession ? { session: callerSession } : {};

  const committed = await InventoryReservation.findOneAndUpdate(
    {
      order: orderId,
      status: RESERVATION_STATUSES.ACTIVE,
      expiresAt: { $gt: now },
    },
    { $set: { status: RESERVATION_STATUSES.COMMITTED, committedAt: now } },
    { returnDocument: 'after', ...sessionOpt },
  ).lean();

  if (committed) {
    return { reservation: committed, alreadyCommitted: false };
  }

  const existing = await InventoryReservation.findOne({ order: orderId }, null, sessionOpt).lean();
  if (!existing) {
    throw new AppError('Inventory reservation not found for order', 404, 'RESERVATION_NOT_FOUND');
  }
  if (existing.status === RESERVATION_STATUSES.COMMITTED) {
    return { reservation: existing, alreadyCommitted: true };
  }
  if (existing.status === RESERVATION_STATUSES.ACTIVE && existing.expiresAt <= now) {
    throw new AppError(
      'Inventory reservation has expired and cannot be committed',
      409,
      'RESERVATION_EXPIRED',
    );
  }

  throw new AppError(
    `Cannot commit reservation in status '${existing.status}'`,
    409,
    'RESERVATION_ALREADY_RELEASED',
  );
};

/**
 * Releases an ACTIVE inventory reservation and restores variant stock atomically with InventoryLog entries.
 * Idempotent if already RELEASED or EXPIRED.
 */
export const releaseInventoryReservation = async ({
  orderId,
  reason = 'order_cancelled',
  targetStatus = RESERVATION_STATUSES.RELEASED,
  actorType = 'system',
  actorId = null,
  session: callerSession = null,
}) => {
  if (
    targetStatus !== RESERVATION_STATUSES.RELEASED &&
    targetStatus !== RESERVATION_STATUSES.EXPIRED
  ) {
    throw new AppError('Invalid release targetStatus', 400, 'VALIDATION_ERROR');
  }

  return runWithOptionalTransaction(callerSession, async (session) => {
    const sessionOpt = session ? { session } : {};

    const released = await InventoryReservation.findOneAndUpdate(
      { order: orderId, status: RESERVATION_STATUSES.ACTIVE },
      {
        $set: {
          status: targetStatus,
          releasedAt: new Date(),
          releaseReason: reason,
        },
      },
      { returnDocument: 'after', ...sessionOpt },
    ).lean();

    if (!released) {
      const existing = await InventoryReservation.findOne(
        { order: orderId },
        null,
        sessionOpt,
      ).lean();

      if (!existing) {
        throw new AppError(
          'Inventory reservation not found for order',
          404,
          'RESERVATION_NOT_FOUND',
        );
      }
      if (
        existing.status === RESERVATION_STATUSES.RELEASED ||
        existing.status === RESERVATION_STATUSES.EXPIRED
      ) {
        return { reservation: existing, alreadyReleased: true };
      }
      if (existing.status === RESERVATION_STATUSES.COMMITTED) {
        throw new AppError(
          'Committed inventory reservation cannot be released via reservation release',
          409,
          'RESERVATION_ALREADY_COMMITTED',
        );
      }
    }

    const logActorType = actorType === 'customer' ? 'user' : actorType;

    for (const item of released.items) {
      await applyProductVariantStockUpdate({
        productId: item.product,
        variantId: item.variantId,
        adjustment: item.quantity,
        reason: 'release',
        actor: { actorType: logActorType, actorId },
        reference: { entityType: 'order', entityId: orderId.toString() },
        notes: `Inventory released (${reason})`,
        session,
      });
    }

    return { reservation: released, alreadyReleased: false };
  });
};

/**
 * Sweeps expired ACTIVE reservations and atomically restores their stock.
 */
export const releaseExpiredReservations = async ({
  now = new Date(),
  limit = EXPIRED_RESERVATION_BATCH_LIMIT,
} = {}) => {
  const expiredDocs = await InventoryReservation.find({
    status: RESERVATION_STATUSES.ACTIVE,
    expiresAt: { $lte: now },
  })
    .sort({ expiresAt: 1 })
    .limit(limit)
    .select('order')
    .lean();

  let releasedCount = 0;
  let skippedCount = 0;
  let failedCount = 0;

  for (const doc of expiredDocs) {
    try {
      // Never independently release an order-linked reservation when an Order record exists;
      // route linked expirations through coordinated pending-order expiry orchestration.
      const linkedOrder = await Order.findById(doc.order).select('_id').lean();
      if (linkedOrder) {
        skippedCount += 1;
        continue;
      }

      const res = await releaseInventoryReservation({
        orderId: doc.order,
        reason: 'reservation_expired',
        targetStatus: RESERVATION_STATUSES.EXPIRED,
        actorType: 'system',
      });
      if (res.alreadyReleased) {
        skippedCount += 1;
      } else {
        releasedCount += 1;
      }
    } catch (err) {
      failedCount += 1;
      logger.error('Failed to release expired inventory reservation', {
        orderId: doc.order?.toString(),
        error: err.message,
      });
    }
  }

  return {
    scanned: expiredDocs.length,
    released: releasedCount,
    skipped: skippedCount,
    failed: failedCount,
  };
};

export default {
  reserveInventoryForOrder,
  commitInventoryReservation,
  releaseInventoryReservation,
  releaseExpiredReservations,
};
