import mongoose from 'mongoose';

import {
  INVENTORY_RESTORATION_DEFAULT_LIMIT,
  INVENTORY_RESTORATION_DEFAULT_PAGE,
  INVENTORY_RESTORATION_STATUSES,
  NOTIFICATION_RESOURCE_TYPES,
  NOTIFICATION_TYPES,
} from '../constants/cancellation-constants.js';
import { ORDER_STATUSES } from '../constants/order-constants.js';
import InventoryReservation from '../models/inventory-reservation-model.js';
import InventoryRestoration from '../models/inventory-restoration-model.js';
import Order from '../models/order-model.js';
import { AppError } from '../utils/app-error.js';
import logger from '../utils/logger.js';
import { persistAdminNotifications } from './notification-service.js';
import { escapeRegex, parseIstEndDateExclusive, parseIstStartDate } from './order-query-service.js';
import { applyProductVariantStockUpdate } from './product-stock-service.js';

const requireTransactionSession = async () => {
  const isConnected = mongoose.connection?.readyState === 1;
  const isSessionOverridden = mongoose.startSession !== mongoose.Mongoose?.prototype?.startSession;
  if ((!isConnected && !isSessionOverridden) || typeof mongoose.startSession !== 'function') {
    throw new AppError(
      'MongoDB transaction support is required for inventory restoration',
      503,
      'ORDER_TRANSACTION_REQUIRED',
    );
  }
  return mongoose.startSession();
};

export const formatInventoryRestoration = (doc) => {
  if (!doc) return null;
  return {
    id: doc._id.toString(),
    orderId: doc.order ? doc.order.toString() : null,
    orderNumber: doc.orderNumber,
    reservationId: doc.reservation ? doc.reservation.toString() : null,
    status: doc.status,
    items: (doc.items || []).map((item) => ({
      productId: item.product ? item.product.toString() : null,
      variantId: item.variantId ? item.variantId.toString() : null,
      sku: item.sku,
      committedQuantity: item.committedQuantity,
      resellableQuantity: item.resellableQuantity ?? null,
      nonResellableQuantity: item.nonResellableQuantity ?? null,
      dispositionNote: item.dispositionNote ?? null,
    })),
    requestedAt: doc.requestedAt,
    requestedBy: doc.requestedBy ? doc.requestedBy.toString() : null,
    requestedByActorType: doc.requestedByActorType,
    resolvedAt: doc.resolvedAt || null,
    resolvedBy: doc.resolvedBy ? doc.resolvedBy.toString() : null,
    resolutionReason: doc.resolutionReason || null,
    verificationHistory: (doc.verificationHistory || []).map((entry) => ({
      action: entry.action,
      actorType: entry.actorType,
      actorId: entry.actorId ? entry.actorId.toString() : null,
      reason: entry.reason || null,
      timestamp: entry.timestamp,
    })),
    createdAt: doc.createdAt,
    updatedAt: doc.updatedAt,
  };
};

/**
 * Creates a PENDING_VERIFICATION restoration obligation for committed inventory
 * inside the order cancellation transaction. Idempotent per order.
 */
export const createInventoryRestorationObligation = async ({
  order,
  reservation,
  actorType,
  actorId = null,
  now = new Date(),
  session = null,
}) => {
  const sessionOpt = session ? { session } : {};
  const existing = await InventoryRestoration.findOne(
    { order: order._id },
    null,
    sessionOpt,
  ).lean();
  if (existing) {
    return { restoration: existing, alreadyExists: true };
  }

  const items = (reservation.items || []).map((item) => ({
    product: item.product,
    variantId: item.variantId,
    sku: item.sku,
    committedQuantity: item.quantity,
    resellableQuantity: null,
    nonResellableQuantity: null,
    dispositionNote: null,
  }));

  if (items.length === 0) {
    throw new AppError(
      'Committed inventory reservation contains no items for restoration',
      409,
      'INVENTORY_RESTORATION_INCONSISTENT',
    );
  }

  const createdDocs = await InventoryRestoration.create(
    [
      {
        order: order._id,
        orderNumber: order.orderNumber,
        reservation: reservation._id,
        status: INVENTORY_RESTORATION_STATUSES.PENDING_VERIFICATION,
        items,
        requestedAt: now,
        requestedBy: actorId,
        requestedByActorType: actorType,
        verificationHistory: [
          {
            action: 'REQUESTED',
            actorType,
            actorId,
            reason: 'Order cancelled after inventory commitment; awaiting physical verification',
            timestamp: now,
          },
        ],
      },
    ],
    sessionOpt,
  );

  const created = Array.isArray(createdDocs) ? createdDocs[0] : createdDocs;
  return {
    restoration: created?.toObject ? created.toObject() : created,
    alreadyExists: false,
  };
};

export const listInventoryRestorations = async ({
  page = INVENTORY_RESTORATION_DEFAULT_PAGE,
  limit = INVENTORY_RESTORATION_DEFAULT_LIMIT,
  status,
  orderId,
  orderNumber,
  startDate,
  endDate,
  sort = 'newest',
}) => {
  const filter = {};
  if (status) filter.status = status;
  if (orderId) filter.order = orderId;
  if (orderNumber) {
    filter.orderNumber = { $regex: escapeRegex(orderNumber.trim()), $options: 'i' };
  }
  if (startDate || endDate) {
    filter.requestedAt = {};
    if (startDate) filter.requestedAt.$gte = parseIstStartDate(startDate);
    if (endDate) {
      const endBoundary = parseIstEndDateExclusive(endDate);
      filter.requestedAt[endBoundary.op] = endBoundary.date;
    }
  }

  const sortOrder = sort === 'oldest' ? { requestedAt: 1, _id: 1 } : { requestedAt: -1, _id: -1 };
  const skip = (page - 1) * limit;

  const [docs, total] = await Promise.all([
    InventoryRestoration.find(filter).sort(sortOrder).skip(skip).limit(limit).lean(),
    InventoryRestoration.countDocuments(filter),
  ]);

  return {
    restorations: docs.map(formatInventoryRestoration),
    pagination: {
      total,
      page,
      limit,
      totalPages: Math.ceil(total / limit) || 1,
    },
  };
};

export const getInventoryRestorationDetails = async ({ restorationId }) => {
  const doc = await InventoryRestoration.findById(restorationId).lean();
  if (!doc) {
    throw new AppError(
      'Inventory restoration obligation not found',
      404,
      'INVENTORY_RESTORATION_NOT_FOUND',
    );
  }
  return formatInventoryRestoration(doc);
};

const isEquivalentResolution = (existing, incomingItemsByVariant, reasonNote) => {
  if (!existing || existing.resolutionReason !== reasonNote) return false;
  if ((existing.items || []).length !== incomingItemsByVariant.size) return false;
  return existing.items.every((item) => {
    const incoming = incomingItemsByVariant.get(item.variantId.toString());
    if (!incoming) return false;
    return (
      item.resellableQuantity === incoming.resellableQuantity &&
      item.nonResellableQuantity === incoming.nonResellableQuantity &&
      (item.dispositionNote ?? null) === (incoming.dispositionNote ?? null)
    );
  });
};

export const validateRestorationResolutionItems = (obligationItems, incomingItems) => {
  const incomingByVariant = new Map();
  for (const item of incomingItems) {
    incomingByVariant.set(item.variantId.toString(), {
      variantId: item.variantId.toString(),
      resellableQuantity: item.resellableQuantity,
      nonResellableQuantity: item.nonResellableQuantity,
      dispositionNote:
        typeof item.dispositionNote === 'string' && item.dispositionNote.trim()
          ? item.dispositionNote.trim()
          : null,
    });
  }

  if (incomingByVariant.size !== obligationItems.length) {
    throw new AppError(
      'Resolution must include every item from the inventory restoration obligation',
      400,
      'INVENTORY_RESTORATION_INCONSISTENT',
    );
  }

  const resolvedItems = [];
  let hasAdjustment = false;

  for (const orig of obligationItems) {
    const variantKey = orig.variantId.toString();
    const incoming = incomingByVariant.get(variantKey);
    if (!incoming) {
      throw new AppError(
        `Missing resolution decision for variant '${variantKey}'`,
        400,
        'INVENTORY_RESTORATION_INCONSISTENT',
      );
    }

    const totalAccounted = incoming.resellableQuantity + incoming.nonResellableQuantity;
    if (totalAccounted !== orig.committedQuantity) {
      throw new AppError(
        `Resellable (${incoming.resellableQuantity}) + non-resellable (${incoming.nonResellableQuantity}) must equal committed quantity (${orig.committedQuantity}) for SKU '${orig.sku}'`,
        400,
        'INVENTORY_RESTORATION_INCONSISTENT',
      );
    }

    if (incoming.nonResellableQuantity > 0) {
      hasAdjustment = true;
    }

    resolvedItems.push({
      product: orig.product,
      variantId: orig.variantId,
      sku: orig.sku,
      committedQuantity: orig.committedQuantity,
      resellableQuantity: incoming.resellableQuantity,
      nonResellableQuantity: incoming.nonResellableQuantity,
      dispositionNote: incoming.dispositionNote,
    });
  }

  return {
    resolvedItems,
    incomingByVariant,
    targetStatus: hasAdjustment
      ? INVENTORY_RESTORATION_STATUSES.RESOLVED_WITH_ADJUSTMENT
      : INVENTORY_RESTORATION_STATUSES.RESTORED,
  };
};

/**
 * Resolves a PENDING_VERIFICATION inventory restoration obligation in one MongoDB transaction.
 * Restores only verified resellable units; non-resellable units stay unavailable and are audited.
 */
export const resolveInventoryRestoration = async ({
  restorationId,
  items,
  reasonNote,
  adminId,
  requestId = null,
  now = new Date(),
}) => {
  const trimmedReason = reasonNote.trim();
  const session = await requireTransactionSession();
  let outcome = null;

  try {
    await session.withTransaction(async () => {
      const existing = await InventoryRestoration.findById(restorationId, null, { session }).lean();
      if (!existing) {
        throw new AppError(
          'Inventory restoration obligation not found',
          404,
          'INVENTORY_RESTORATION_NOT_FOUND',
        );
      }

      const { resolvedItems, incomingByVariant, targetStatus } = validateRestorationResolutionItems(
        existing.items,
        items,
      );

      if (existing.status !== INVENTORY_RESTORATION_STATUSES.PENDING_VERIFICATION) {
        if (isEquivalentResolution(existing, incomingByVariant, trimmedReason)) {
          outcome = {
            restoration: formatInventoryRestoration(existing),
            alreadyResolved: true,
          };
          return;
        }
        throw new AppError(
          `Inventory restoration obligation is already resolved with status '${existing.status}'`,
          409,
          'INVENTORY_RESTORATION_ALREADY_RESOLVED',
        );
      }

      const order = await Order.findById(existing.order, null, { session })
        .select('orderNumber status')
        .lean();
      if (!order || order.status !== ORDER_STATUSES.CANCELLED) {
        throw new AppError(
          'Order must remain CANCELLED to resolve its inventory restoration obligation',
          409,
          'INVENTORY_RESTORATION_CONFLICT',
        );
      }

      // Atomically claim the obligation first to prevent concurrent double restoration
      const claimed = await InventoryRestoration.findOneAndUpdate(
        {
          _id: existing._id,
          status: INVENTORY_RESTORATION_STATUSES.PENDING_VERIFICATION,
          __v: existing.__v,
        },
        {
          $set: {
            status: targetStatus,
            items: resolvedItems,
            resolvedAt: now,
            resolvedBy: adminId,
            resolutionReason: trimmedReason,
          },
          $push: {
            verificationHistory: {
              action: targetStatus,
              actorType: 'admin',
              actorId: adminId,
              reason: trimmedReason,
              timestamp: now,
            },
          },
          $inc: { __v: 1 },
        },
        { returnDocument: 'after', session },
      ).lean();

      if (!claimed) {
        throw new AppError(
          'Inventory restoration obligation was modified concurrently',
          409,
          'INVENTORY_RESTORATION_CONFLICT',
        );
      }

      // Restore only verified resellable quantities sequentially inside the transaction
      for (const item of resolvedItems) {
        if (item.resellableQuantity > 0) {
          await applyProductVariantStockUpdate({
            productId: item.product,
            variantId: item.variantId,
            adjustment: item.resellableQuantity,
            reason: 'cancel',
            actor: { actorType: 'admin', actorId: adminId },
            reference: { entityType: 'order', entityId: order._id.toString() },
            notes: `Verified resellable restoration (${item.resellableQuantity}/${item.committedQuantity}): ${trimmedReason}`,
            session,
          });
        }
      }

      await InventoryReservation.findOneAndUpdate(
        { _id: existing.reservation },
        {
          $set: {
            releasedAt: now,
            releaseReason:
              targetStatus === INVENTORY_RESTORATION_STATUSES.RESTORED
                ? 'inventory_restoration_verified'
                : 'inventory_restoration_with_adjustment',
          },
        },
        { session },
      );

      await persistAdminNotifications({
        type: NOTIFICATION_TYPES.INVENTORY_RESTORATION_RESOLVED,
        title: 'Inventory restoration resolved',
        message: `Inventory restoration for cancelled order ${order.orderNumber} was resolved as ${targetStatus}.`,
        resourceType: NOTIFICATION_RESOURCE_TYPES.INVENTORY_RESTORATION,
        resourceId: claimed._id,
        metadata: {
          orderId: order._id.toString(),
          orderNumber: order.orderNumber,
          status: targetStatus,
        },
        eventKey: `inventory-restoration-resolved:${claimed._id.toString()}`,
        session,
      });

      outcome = {
        restoration: formatInventoryRestoration(claimed),
        alreadyResolved: false,
      };
    });
  } finally {
    await session.endSession();
  }

  logger.info('Admin resolved inventory restoration obligation', {
    requestId,
    restorationId,
    adminId: adminId.toString(),
    status: outcome?.restoration?.status,
    alreadyResolved: outcome?.alreadyResolved,
  });

  return outcome;
};

export default {
  formatInventoryRestoration,
  createInventoryRestorationObligation,
  listInventoryRestorations,
  getInventoryRestorationDetails,
  validateRestorationResolutionItems,
  resolveInventoryRestoration,
};
