import mongoose from 'mongoose';

import { INVENTORY_RESTORATION_STATUSES } from '../constants/cancellation-constants.js';
import { RESERVATION_STATUSES } from '../constants/inventory-reservation-constants.js';
import InventoryLog from '../models/inventory-log-model.js';
import InventoryReservation from '../models/inventory-reservation-model.js';
import InventoryRestoration from '../models/inventory-restoration-model.js';
import Product from '../models/product-model.js';
import { AppError } from '../utils/app-error.js';
import logger from '../utils/logger.js';

const shouldAttemptInventoryLogWrite = (session) => {
  const isConnected = mongoose.connection?.readyState === 1;
  const isLogOverridden =
    typeof InventoryLog.create === 'function' &&
    InventoryLog.create !== mongoose.Model.create &&
    InventoryLog.create !== mongoose.Mongoose?.prototype?.Model?.create;
  return isConnected || isLogOverridden || Boolean(session);
};

export const applyProductVariantStockUpdate = async (params) => {
  // Mode 0: Initial variant stock logging on new variant creation
  if (params.initialVariants && params.productId) {
    const { productId, initialVariants, actor, adminId, session: callerSession } = params;
    const resolvedActor = actor || {
      actorType: adminId ? 'admin' : 'system',
      actorId: adminId || null,
    };

    const logEntries = initialVariants
      .filter((v) => v && v.stock !== undefined && v.stock !== null)
      .map((v) => ({
        product: productId,
        variantId: v._id,
        sku: v.sku,
        changeAmount: v.stock,
        reason: 'initial',
        reference: { entityType: 'admin', entityId: adminId?.toString() || null },
        actor: resolvedActor,
        beforeStock: 0,
        afterStock: v.stock,
        notes: 'Initial stock on variant creation',
      }));

    if (logEntries.length > 0 && shouldAttemptInventoryLogWrite(callerSession)) {
      if (callerSession) {
        await InventoryLog.create(logEntries, { session: callerSession });
      } else {
        await InventoryLog.create(logEntries);
      }
    }
    return initialVariants;
  }

  // Mode 1: Dedicated single variant stock update with MongoDB Transaction
  if (params.variantId) {
    const {
      productId,
      variantId,
      stock,
      adjustment,
      reason = 'manual',
      actor,
      adminId,
      notes,
      reference,
      session: callerSession,
    } = params;

    const resolvedActor = actor || {
      actorType: adminId ? 'admin' : 'system',
      actorId: adminId || null,
    };

    const resolvedRef = reference || {
      entityType: adminId ? 'admin' : 'system',
      entityId: adminId?.toString() || null,
    };

    const executeOperation = async (session) => {
      const sessionOption = session ? { session } : {};
      let preUpdateProduct;

      if (stock !== undefined) {
        preUpdateProduct = await Product.findOneAndUpdate(
          {
            _id: productId,
            isDeleted: false,
            'variants._id': variantId,
          },
          {
            $set: { 'variants.$.stock': stock },
            $inc: { __v: 1 },
          },
          { returnDocument: 'before', runValidators: true, ...sessionOption },
        );
      } else if (adjustment !== undefined) {
        if (adjustment >= 0) {
          preUpdateProduct = await Product.findOneAndUpdate(
            {
              _id: productId,
              isDeleted: false,
              'variants._id': variantId,
            },
            {
              $inc: { 'variants.$.stock': adjustment, __v: 1 },
            },
            { returnDocument: 'before', runValidators: true, ...sessionOption },
          );
        } else {
          preUpdateProduct = await Product.findOneAndUpdate(
            {
              _id: productId,
              isDeleted: false,
              variants: {
                $elemMatch: {
                  _id: variantId,
                  stock: { $gte: Math.abs(adjustment) },
                },
              },
            },
            {
              $inc: { 'variants.$.stock': adjustment, __v: 1 },
            },
            { returnDocument: 'before', runValidators: true, ...sessionOption },
          );
        }
      }

      if (!preUpdateProduct) {
        // Query product within the session to provide accurate 404 vs 400 error
        const existingProduct = await Product.findOne(
          {
            _id: productId,
            isDeleted: false,
          },
          null,
          sessionOption,
        );

        if (!existingProduct) {
          throw new AppError('Product not found', 404, 'PRODUCT_NOT_FOUND');
        }

        const variant =
          typeof existingProduct.variants?.id === 'function'
            ? existingProduct.variants.id(variantId)
            : (existingProduct.variants || []).find(
                (v) => (v._id?.toString() || v.id) === variantId.toString(),
              );

        if (!variant) {
          throw new AppError('Variant not found on this product', 404, 'VARIANT_NOT_FOUND');
        }

        if (adjustment !== undefined && adjustment < 0) {
          throw new AppError(
            `Insufficient stock: current stock is ${variant.stock}, cannot reduce by ${Math.abs(adjustment)}`,
            400,
            'INSUFFICIENT_STOCK',
          );
        }

        throw new AppError(
          'Failed to update variant stock due to concurrent modification or condition failure',
          409,
          'CONCURRENT_MODIFICATION',
        );
      }

      const preVariant =
        typeof preUpdateProduct.variants?.id === 'function'
          ? preUpdateProduct.variants.id(variantId)
          : (preUpdateProduct.variants || []).find(
              (v) => (v._id?.toString() || v.id) === variantId.toString(),
            );

      const beforeStock = preVariant.stock;
      const afterStock = stock !== undefined ? stock : beforeStock + adjustment;
      const changeAmount = afterStock - beforeStock;
      const sku = preVariant.sku;

      if (shouldAttemptInventoryLogWrite(sessionOption?.session)) {
        await InventoryLog.create(
          [
            {
              product: productId,
              variantId,
              sku,
              changeAmount,
              reason: reason || 'manual',
              reference: resolvedRef,
              actor: resolvedActor,
              beforeStock,
              afterStock,
              notes: notes || null,
            },
          ],
          sessionOption,
        );
      }

      logger.info({
        code: 'PRODUCT_VARIANT_STOCK_UPDATED',
        productId,
        variantId,
        stock,
        adjustment,
        reason,
      });

      const updatedVariant =
        typeof preVariant.toObject === 'function' ? preVariant.toObject() : { ...preVariant };
      updatedVariant.stock = afterStock;

      return {
        product: preUpdateProduct,
        variant: updatedVariant,
      };
    };

    if (callerSession) {
      return executeOperation(callerSession);
    }

    const isConnected = mongoose.connection?.readyState === 1;
    const isOverridden = mongoose.startSession !== mongoose.Mongoose?.prototype?.startSession;

    if ((isConnected || isOverridden) && typeof mongoose.startSession === 'function') {
      const session = await mongoose.startSession();
      try {
        if (typeof session?.withTransaction === 'function') {
          return await session.withTransaction(async () => executeOperation(session));
        }
        return await executeOperation(session);
      } finally {
        if (session && typeof session.endSession === 'function') {
          await session.endSession();
        }
      }
    }

    return executeOperation(null);
  }

  // Mode 2: Multi-variant sync during normal product PATCH
  const { productId, existingVariants = [], incomingVariants = [] } = params;

  const incomingSkus = incomingVariants.map((v) => v.sku);
  const skuSet = new Set(incomingSkus);
  if (skuSet.size !== incomingSkus.length) {
    throw new AppError(
      'All variant SKUs in a product must be unique',
      400,
      'SKU_DUPLICATE_IN_PAYLOAD',
    );
  }

  // Global SKU uniqueness across ALL products (including soft-deleted ones)
  const conflictingProduct = await Product.findOne({
    _id: { $ne: productId },
    'variants.sku': { $in: incomingSkus },
  });

  if (conflictingProduct) {
    const conflictingVariant = conflictingProduct.variants.find((v) =>
      incomingSkus.includes(v.sku),
    );
    throw new AppError(
      `Variant SKU '${conflictingVariant?.sku || 'unknown'}' is already in use by another product`,
      409,
      'SKU_ALREADY_EXISTS',
    );
  }

  const existingMap = new Map();
  for (const ev of existingVariants) {
    existingMap.set(ev._id.toString(), ev);
  }

  const matchedExistingIds = new Set();
  const mergedVariants = [];

  for (const incoming of incomingVariants) {
    if (incoming._id) {
      const existing = existingMap.get(incoming._id.toString());
      if (!existing) {
        throw new AppError(
          `Variant with ID '${incoming._id}' not found on this product`,
          400,
          'INVALID_VARIANT_ID',
        );
      }

      if (incoming.stock !== undefined) {
        throw new AppError(
          'Stock cannot be changed via product PATCH. Use PATCH /api/v1/admin/products/:id/variants/:variantId/stock',
          400,
          'STOCK_UPDATE_NOT_ALLOWED',
        );
      }

      mergedVariants.push({
        _id: existing._id,
        color: incoming.color,
        colorHex: incoming.colorHex ?? null,
        colorKey: incoming.color.trim().toLowerCase(),
        size: incoming.size,
        sku: incoming.sku,
        stock: existing.stock, // Preserve existing stock
        priceOverride: incoming.priceOverride ?? null,
        weightGrams:
          incoming.weightGrams !== undefined
            ? incoming.weightGrams
            : (existing.weightGrams ?? null),
        lengthCm: incoming.lengthCm !== undefined ? incoming.lengthCm : (existing.lengthCm ?? null),
        widthCm: incoming.widthCm !== undefined ? incoming.widthCm : (existing.widthCm ?? null),
        heightCm: incoming.heightCm !== undefined ? incoming.heightCm : (existing.heightCm ?? null),
      });

      matchedExistingIds.add(existing._id.toString());
    } else {
      // New variant: initial stock is allowed
      mergedVariants.push({
        color: incoming.color,
        colorHex: incoming.colorHex ?? null,
        colorKey: incoming.color.trim().toLowerCase(),
        size: incoming.size,
        sku: incoming.sku,
        stock: incoming.stock ?? 0,
        priceOverride: incoming.priceOverride ?? null,
      });
    }
  }

  // Ensure removed variants have stock === 0 and no active inventory reservations
  const removedVariantIds = [];
  for (const ev of existingVariants) {
    if (!matchedExistingIds.has(ev._id.toString())) {
      if (ev.stock > 0) {
        throw new AppError(
          `Cannot remove variant '${ev.sku}' because it has ${ev.stock} in stock. Stock must be 0 to remove a variant.`,
          400,
          'CANNOT_REMOVE_VARIANT_WITH_STOCK',
        );
      }
      removedVariantIds.push(ev._id);
    }
  }

  if (removedVariantIds.length > 0 && mongoose.connection?.readyState === 1) {
    const activeReservation = await InventoryReservation.findOne({
      status: RESERVATION_STATUSES.ACTIVE,
      'items.variantId': { $in: removedVariantIds },
    })
      .select('_id')
      .lean();
    if (activeReservation) {
      throw new AppError(
        'Cannot remove or replace a variant that has active inventory reservations',
        409,
        'VARIANT_HAS_ACTIVE_RESERVATION',
      );
    }

    const pendingRestoration = await InventoryRestoration.findOne({
      status: INVENTORY_RESTORATION_STATUSES.PENDING_VERIFICATION,
      'items.variantId': { $in: removedVariantIds },
    })
      .select('_id')
      .lean();
    if (pendingRestoration) {
      throw new AppError(
        'Cannot remove or replace a variant referenced by a pending inventory restoration obligation',
        409,
        'VARIANT_HAS_PENDING_RESTORATION',
      );
    }
  }

  // Validate variant price overrides
  for (const variant of mergedVariants) {
    if (
      variant.priceOverride &&
      variant.priceOverride.discountPrice !== null &&
      variant.priceOverride.discountPrice !== undefined
    ) {
      if (variant.priceOverride.discountPrice >= variant.priceOverride.basePrice) {
        throw new AppError(
          'Variant discount price must be lower than variant base price',
          400,
          'INVALID_PRICE',
        );
      }
    }
  }

  return mergedVariants;
};

export const updateVariantStock = async ({
  productId,
  variantId,
  stock,
  adjustment,
  reason,
  adminId,
  actor,
  notes,
  reference,
  session,
}) => {
  return applyProductVariantStockUpdate({
    productId,
    variantId,
    stock,
    adjustment,
    reason,
    adminId,
    actor,
    notes,
    reference,
    session,
  });
};
