import mongoose from 'mongoose';

import { ORDER_STATUSES, PAYMENT_METHODS, PAYMENT_STATUSES } from '../constants/order-constants.js';
import Order from '../models/order-model.js';
import { AppError } from '../utils/app-error.js';
import logger from '../utils/logger.js';
import { consumePurchasedCartItems } from './cart-service.js';
import { commitCouponUsage } from './coupon-reservation-service.js';
import { sendOrderConfirmationEmail } from './email-service.js';
import { commitInventoryReservation } from './inventory-reservation-service.js';
import { getStoreSettings } from './store-settings-service.js';

export const formatCodConfirmedOrderResponse = (order) => ({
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
});

const requireTransactionSession = async () => {
  const isConnected = mongoose.connection?.readyState === 1;
  const isSessionOverridden = mongoose.startSession !== mongoose.Mongoose?.prototype?.startSession;
  if ((!isConnected && !isSessionOverridden) || typeof mongoose.startSession !== 'function') {
    throw new AppError(
      'MongoDB transaction support is required to confirm a COD order',
      503,
      'ORDER_TRANSACTION_REQUIRED',
    );
  }
  return mongoose.startSession();
};

/**
 * Confirms a PENDING_COD_CONFIRMATION order inside a single MongoDB transaction.
 * Commits inventory and coupon reservations, cleans up only purchased cart quantities,
 * keeps paymentStatus PENDING, and sends non-blocking confirmation email after commit.
 */
export const confirmCodOrder = async ({ orderId, userId, now = new Date() }) => {
  const session = await requireTransactionSession();
  let confirmedOrder = null;
  let alreadyConfirmed = false;

  try {
    await session.withTransaction(async () => {
      const existing = await Order.findOne({ _id: orderId }, null, { session }).lean();

      if (!existing || existing.user?.toString() !== userId.toString()) {
        throw new AppError('Order not found', 404, 'ORDER_NOT_FOUND');
      }

      if (existing.paymentMethod !== PAYMENT_METHODS.COD) {
        throw new AppError(
          'Only Cash on Delivery orders can be confirmed through this endpoint',
          400,
          'ORDER_NOT_COD',
        );
      }

      if (existing.status === ORDER_STATUSES.CONFIRMED) {
        confirmedOrder = existing;
        alreadyConfirmed = true;
        return;
      }

      if (existing.status === ORDER_STATUSES.CANCELLED) {
        const isExpired = existing.cancellation?.reason === 'reservation_expired';
        throw new AppError(
          isExpired
            ? 'Order reservation has expired and cannot be confirmed'
            : 'Cancelled order cannot be confirmed',
          409,
          isExpired ? 'ORDER_RESERVATION_EXPIRED' : 'ORDER_ALREADY_CANCELLED',
        );
      }

      if (existing.status !== ORDER_STATUSES.PENDING_COD_CONFIRMATION) {
        throw new AppError(
          `Order in status '${existing.status}' cannot be confirmed`,
          409,
          'INVALID_ORDER_TRANSITION',
        );
      }

      if (existing.reservationExpiresAt && now >= new Date(existing.reservationExpiresAt)) {
        throw new AppError(
          'Order reservation has expired and cannot be confirmed',
          409,
          'ORDER_RESERVATION_EXPIRED',
        );
      }

      const settings = await getStoreSettings({ session });
      if (
        settings.availability?.maintenanceMode ||
        !settings.order?.acceptOrders ||
        !settings.payment?.codEnabled
      ) {
        throw new AppError('Cash on Delivery is currently unavailable', 400, 'COD_NOT_AVAILABLE');
      }

      const updated = await Order.findOneAndUpdate(
        {
          _id: orderId,
          user: userId,
          paymentMethod: PAYMENT_METHODS.COD,
          status: ORDER_STATUSES.PENDING_COD_CONFIRMATION,
          paymentStatus: PAYMENT_STATUSES.PENDING,
          $or: [{ reservationExpiresAt: null }, { reservationExpiresAt: { $gt: now } }],
        },
        {
          $set: {
            status: ORDER_STATUSES.CONFIRMED,
          },
          $push: {
            statusHistory: {
              previousStatus: ORDER_STATUSES.PENDING_COD_CONFIRMATION,
              newStatus: ORDER_STATUSES.CONFIRMED,
              actorType: 'customer',
              actorId: userId,
              reason: 'cod_confirmed',
              timestamp: now,
            },
          },
          $inc: { __v: 1 },
        },
        { returnDocument: 'after', session },
      ).lean();

      if (!updated) {
        const raced = await Order.findById(orderId, null, { session }).lean();
        if (raced && raced.status === ORDER_STATUSES.CONFIRMED) {
          confirmedOrder = raced;
          alreadyConfirmed = true;
          return;
        }
        throw new AppError(
          'Order state changed concurrently and could not be confirmed',
          409,
          'ORDER_CONFIRMATION_CONFLICT',
        );
      }

      await commitInventoryReservation({ orderId, now, session });

      if (updated.couponSnapshot?.coupon) {
        await commitCouponUsage({ orderId, now, session });
      }

      await consumePurchasedCartItems({
        userId,
        purchasedItems: updated.items,
        session,
      });

      confirmedOrder = updated;
      alreadyConfirmed = false;
    });
  } finally {
    await session.endSession();
  }

  // Send confirmation email strictly after transaction commit; failures never roll back order
  if (!alreadyConfirmed && confirmedOrder?.customerSnapshot?.email) {
    try {
      await sendOrderConfirmationEmail({
        recipient: confirmedOrder.customerSnapshot.email,
        name: confirmedOrder.customerSnapshot.name,
        orderNumber: confirmedOrder.orderNumber,
        grandTotalPaise: confirmedOrder.pricingSnapshot.grandTotal,
        paymentMethod: confirmedOrder.paymentMethod,
      });
    } catch (err) {
      logger.warn('Failed to send COD order confirmation email', {
        orderId: confirmedOrder._id?.toString(),
        error: err.message,
      });
    }
  }

  return {
    order: formatCodConfirmedOrderResponse(confirmedOrder),
    alreadyConfirmed,
  };
};

export default {
  confirmCodOrder,
  formatCodConfirmedOrderResponse,
};
