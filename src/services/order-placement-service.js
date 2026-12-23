import { createHash } from 'node:crypto';

import mongoose from 'mongoose';

import { COUPON_USAGE_STATUSES } from '../constants/coupon-constants.js';
import { RESERVATION_STATUSES } from '../constants/inventory-reservation-constants.js';
import {
  ORDER_STATUSES,
  PAYMENT_METHODS,
  PAYMENT_STATUSES,
  PENDING_ORDER_EXPIRY_BATCH_LIMIT,
} from '../constants/order-constants.js';
import OrderIdempotency from '../models/order-idempotency-model.js';
import Order from '../models/order-model.js';
import { AppError } from '../utils/app-error.js';
import logger from '../utils/logger.js';
import { validateCheckoutForOrder } from './checkout-validation-service.js';
import { releaseCouponUsage, reserveCouponUsage } from './coupon-reservation-service.js';
import {
  releaseInventoryReservation,
  reserveInventoryForOrder,
} from './inventory-reservation-service.js';
import { generateOrderNumber } from './order-lifecycle-service.js';

const PENDING_EXPIRABLE_ORDER_STATUSES = [
  ORDER_STATUSES.PENDING_PAYMENT,
  ORDER_STATUSES.PENDING_COD_CONFIRMATION,
];

const computeOrderRequestHash = ({
  userId,
  addressId,
  billingAddressId = null,
  shippingRateId,
  couponCode,
  paymentMethod,
  checkoutFingerprint,
}) => {
  const canonical = JSON.stringify({
    userId: userId.toString(),
    addressId: addressId.toString(),
    billingAddressId: billingAddressId ? billingAddressId.toString() : null,
    shippingRateId: shippingRateId.toString(),
    couponCode: couponCode ? couponCode.trim().toUpperCase() : null,
    paymentMethod,
    checkoutFingerprint,
  });
  return createHash('sha256').update(canonical).digest('hex');
};

export const formatCustomerOrderPlacementResponse = (order) => ({
  orderId: order._id.toString(),
  orderNumber: order.orderNumber,
  status: order.status,
  paymentStatus: order.paymentStatus,
  paymentMethod: order.paymentMethod,
  currency: order.currency,
  pricing: {
    merchandiseSubtotal: order.pricingSnapshot.merchandiseSubtotal,
    couponDiscount: order.pricingSnapshot.couponDiscount,
    discountedSubtotal: order.pricingSnapshot.discountedSubtotal,
    shippingCharge: order.pricingSnapshot.shippingCharge,
    codCharge: order.pricingSnapshot.codCharge,
    additionalTax: order.pricingSnapshot.additionalTax,
    grandTotal: order.pricingSnapshot.grandTotal,
  },
  reservationExpiresAt: order.reservationExpiresAt || null,
  paymentInitiated: false,
});

const requireTransactionSession = async () => {
  const isConnected = mongoose.connection?.readyState === 1;
  const isSessionOverridden = mongoose.startSession !== mongoose.Mongoose?.prototype?.startSession;
  if ((!isConnected && !isSessionOverridden) || typeof mongoose.startSession !== 'function') {
    throw new AppError(
      'MongoDB transaction support is required to place an order',
      503,
      'ORDER_TRANSACTION_REQUIRED',
    );
  }
  return mongoose.startSession();
};

/**
 * Places a pending customer order inside a single controlled MongoDB transaction.
 * Preserves the customer's cart while the order awaits payment or COD confirmation.
 */
export const placeOrder = async ({
  userId,
  addressId,
  billingAddressId = null,
  shippingRateId,
  couponCode = null,
  paymentMethod,
  checkoutFingerprint,
  idempotencyKey,
}) => {
  if (!idempotencyKey || typeof idempotencyKey !== 'string' || !idempotencyKey.trim()) {
    throw new AppError('Idempotency-Key header is required', 400, 'ORDER_IDEMPOTENCY_KEY_REQUIRED');
  }

  const trimmedKey = idempotencyKey.trim();
  const requestHash = computeOrderRequestHash({
    userId,
    addressId,
    billingAddressId,
    shippingRateId,
    couponCode,
    paymentMethod,
    checkoutFingerprint,
  });

  // 1. Pre-check existing idempotency before starting a transaction or revalidating cart
  const existingPre = await OrderIdempotency.findOne({
    user: userId,
    key: trimmedKey,
  }).lean();

  if (existingPre) {
    if (existingPre.requestHash !== requestHash) {
      throw new AppError(
        'Idempotency-Key was already used with a different order request',
        409,
        'ORDER_IDEMPOTENCY_CONFLICT',
      );
    }
    const existingOrder = await Order.findById(existingPre.order).lean();
    if (!existingOrder) {
      throw new AppError(
        'Existing idempotent order record could not be resolved',
        500,
        'ORDER_CREATION_FAILED',
      );
    }
    return {
      order: formatCustomerOrderPlacementResponse(existingOrder),
      idempotentRetry: true,
    };
  }

  const session = await requireTransactionSession();
  try {
    let result;
    await session.withTransaction(async () => {
      // 2. Recheck idempotency inside the transaction
      const existingInTx = await OrderIdempotency.findOne({ user: userId, key: trimmedKey }, null, {
        session,
      }).lean();

      if (existingInTx) {
        if (existingInTx.requestHash !== requestHash) {
          throw new AppError(
            'Idempotency-Key was already used with a different order request',
            409,
            'ORDER_IDEMPOTENCY_CONFLICT',
          );
        }
        const existingOrder = await Order.findById(existingInTx.order, null, { session }).lean();
        if (!existingOrder) {
          throw new AppError(
            'Existing idempotent order record could not be resolved',
            500,
            'ORDER_CREATION_FAILED',
          );
        }
        result = {
          order: formatCustomerOrderPlacementResponse(existingOrder),
          idempotentRetry: true,
        };
        return;
      }

      // 3. Revalidate authoritative checkout context using the active session
      const { orderContext } = await validateCheckoutForOrder({
        userId,
        addressId,
        billingAddressId,
        shippingRateId,
        couponCode,
        paymentMethod,
        checkoutFingerprint,
        session,
      });

      // 4. Pre-assign internal order identity before reserving inventory and coupon
      const orderId = new mongoose.Types.ObjectId();

      // 5. Reserve inventory atomically inside the caller-owned transaction
      const reserveItems = orderContext.items.map((item) => ({
        productId: item.product,
        variantId: item.variantId,
        sku: item.sku,
        quantity: item.quantity,
      }));

      const { reservation } = await reserveInventoryForOrder({
        orderId,
        userId,
        items: reserveItems,
        idempotencyKey: `order:${orderId.toString()}`,
        session,
      });

      // 6. Reserve coupon usage atomically when a coupon is applied
      if (orderContext.couponSnapshot?.coupon) {
        await reserveCouponUsage({
          couponId: orderContext.couponSnapshot.coupon,
          userId,
          orderId,
          expiresAt: reservation.expiresAt,
          session,
        });
      }

      // 7. Generate unique IST order number inside the same transaction
      const orderNumber = await generateOrderNumber({ session });

      // 8. Persist immutable Order snapshot in explicit pending state (cart preserved)
      const initialStatus =
        paymentMethod === PAYMENT_METHODS.COD
          ? ORDER_STATUSES.PENDING_COD_CONFIRMATION
          : ORDER_STATUSES.PENDING_PAYMENT;

      const createdDocs = await Order.create(
        [
          {
            _id: orderId,
            ...orderContext,
            orderNumber,
            status: initialStatus,
            paymentStatus: PAYMENT_STATUSES.PENDING,
            reservationExpiresAt: reservation.expiresAt,
            statusHistory: [
              {
                previousStatus: null,
                newStatus: initialStatus,
                actorType: 'customer',
                actorId: userId,
                reason: 'order_placed',
                timestamp: new Date(),
              },
            ],
          },
        ],
        { session },
      );

      const createdOrder = Array.isArray(createdDocs) ? createdDocs[0] : createdDocs;
      const orderObj = createdOrder?.toObject ? createdOrder.toObject() : createdOrder;

      // 9. Persist idempotency record in the same transaction
      await OrderIdempotency.create(
        [
          {
            user: userId,
            key: trimmedKey,
            requestHash,
            order: orderId,
            orderNumber,
          },
        ],
        { session },
      );

      result = {
        order: formatCustomerOrderPlacementResponse(orderObj),
        idempotentRetry: false,
      };
    });

    return result;
  } catch (err) {
    if (err.code === 11000) {
      const existingAfterRace = await OrderIdempotency.findOne({
        user: userId,
        key: trimmedKey,
      }).lean();

      if (existingAfterRace) {
        if (existingAfterRace.requestHash !== requestHash) {
          throw new AppError(
            'Idempotency-Key was already used with a different order request',
            409,
            'ORDER_IDEMPOTENCY_CONFLICT',
          );
        }
        const existingOrder = await Order.findById(existingAfterRace.order).lean();
        if (existingOrder) {
          return {
            order: formatCustomerOrderPlacementResponse(existingOrder),
            idempotentRetry: true,
          };
        }
      }
    }
    throw err;
  } finally {
    await session.endSession();
  }
};

/**
 * Atomically expires a single pending order and releases its linked inventory & coupon reservations.
 */
export const expirePendingOrderById = async ({ orderId, now = new Date() }) => {
  const session = await requireTransactionSession();
  try {
    let outcome = { expired: false, skipped: true };

    await session.withTransaction(async () => {
      const candidate = await Order.findOne(
        {
          _id: orderId,
          status: { $in: PENDING_EXPIRABLE_ORDER_STATUSES },
          paymentStatus: PAYMENT_STATUSES.PENDING,
          reservationExpiresAt: { $lte: now },
        },
        null,
        { session },
      )
        .select('status')
        .lean();

      if (!candidate) {
        outcome = { expired: false, skipped: true };
        return;
      }

      const updatedOrder = await Order.findOneAndUpdate(
        {
          _id: orderId,
          status: candidate.status,
          paymentStatus: PAYMENT_STATUSES.PENDING,
          reservationExpiresAt: { $lte: now },
        },
        {
          $set: {
            status: ORDER_STATUSES.CANCELLED,
            'cancellation.reason': 'reservation_expired',
            'cancellation.cancelledBy': null,
            'cancellation.cancelledByActorType': 'system',
            'cancellation.cancelledAt': now,
          },
          $push: {
            statusHistory: {
              previousStatus: candidate.status,
              newStatus: ORDER_STATUSES.CANCELLED,
              actorType: 'system',
              actorId: null,
              reason: 'reservation_expired',
              timestamp: now,
            },
          },
          $inc: { __v: 1 },
        },
        { returnDocument: 'after', session },
      ).lean();

      if (!updatedOrder) {
        outcome = { expired: false, skipped: true };
        return;
      }

      try {
        await releaseInventoryReservation({
          orderId,
          reason: 'reservation_expired',
          targetStatus: RESERVATION_STATUSES.EXPIRED,
          actorType: 'system',
          session,
        });
      } catch (err) {
        if (err.code !== 'RESERVATION_NOT_FOUND') throw err;
      }

      if (updatedOrder.couponSnapshot?.coupon) {
        try {
          await releaseCouponUsage({
            orderId,
            targetStatus: COUPON_USAGE_STATUSES.EXPIRED,
            reason: 'reservation_expired',
            now,
            session,
          });
        } catch (err) {
          if (err.code !== 'COUPON_RESERVATION_NOT_FOUND') throw err;
        }
      }

      outcome = { expired: true, skipped: false, orderId: updatedOrder._id.toString() };
    });

    return outcome;
  } finally {
    await session.endSession();
  }
};

/**
 * Bounded coordinator that expires pending orders past their reservation deadline,
 * atomically releasing linked inventory and coupon reservations in one transaction per order.
 */
export const expirePendingOrders = async ({
  now = new Date(),
  limit = PENDING_ORDER_EXPIRY_BATCH_LIMIT,
} = {}) => {
  const candidates = await Order.find({
    status: { $in: PENDING_EXPIRABLE_ORDER_STATUSES },
    paymentStatus: PAYMENT_STATUSES.PENDING,
    reservationExpiresAt: { $lte: now },
  })
    .sort({ reservationExpiresAt: 1 })
    .limit(limit)
    .select('_id')
    .lean();

  let expiredCount = 0;
  let skippedCount = 0;
  let failedCount = 0;

  for (const doc of candidates) {
    try {
      const res = await expirePendingOrderById({ orderId: doc._id, now });
      if (res.expired) {
        expiredCount += 1;
      } else {
        skippedCount += 1;
      }
    } catch (err) {
      failedCount += 1;
      logger.error('Failed to expire pending order', {
        orderId: doc._id?.toString(),
        errorCode: err.code || err.message,
      });
    }
  }

  return {
    scanned: candidates.length,
    expired: expiredCount,
    skipped: skippedCount,
    failed: failedCount,
  };
};

export default {
  placeOrder,
  expirePendingOrderById,
  expirePendingOrders,
  formatCustomerOrderPlacementResponse,
};
