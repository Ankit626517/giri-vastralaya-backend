import mongoose from 'mongoose';

import { COUPON_USAGE_STATUSES } from '../constants/coupon-constants.js';
import { RESERVATION_STATUSES } from '../constants/inventory-reservation-constants.js';
import { ORDER_STATUSES, PAYMENT_METHODS, PAYMENT_STATUSES } from '../constants/order-constants.js';
import {
  PAYMENT_CURRENCY,
  PAYMENT_INITIATION_STATES,
  PAYMENT_PROVIDERS,
  PROVIDER_PAYMENT_STATUSES,
} from '../constants/payment-constants.js';
import CouponUsage from '../models/coupon-usage-model.js';
import InventoryReservation from '../models/inventory-reservation-model.js';
import Order from '../models/order-model.js';
import Payment from '../models/payment-model.js';
import PaymentWebhookEvent, {
  WEBHOOK_EVENT_STATUSES,
} from '../models/payment-webhook-event-model.js';
import { AppError } from '../utils/app-error.js';
import logger from '../utils/logger.js';
import { consumePurchasedCartItems } from './cart-service.js';
import { commitCouponUsage } from './coupon-reservation-service.js';
import { sendOrderConfirmationEmail } from './email-service.js';
import { commitInventoryReservation } from './inventory-reservation-service.js';

export const formatOnlineConfirmedOrderResponse = ({ order, payment }) => ({
  orderId: order._id.toString(),
  orderNumber: order.orderNumber,
  status: order.status,
  paymentStatus: order.paymentStatus,
  paymentMethod: order.paymentMethod,
  currency: order.currency,
  paymentAttemptId: payment.attemptId,
  razorpayOrderId: payment.razorpayOrderId,
  razorpayPaymentId: payment.razorpayPaymentId,
  providerPaymentStatus: payment.providerPaymentStatus,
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
      'MongoDB transaction support is required to confirm an online payment',
      503,
      'ORDER_TRANSACTION_REQUIRED',
    );
  }
  return mongoose.startSession();
};

const markWebhookEventProcessedInSession = async ({ webhookEventId, now, session }) => {
  if (!webhookEventId) return;
  await PaymentWebhookEvent.findOneAndUpdate(
    { provider: PAYMENT_PROVIDERS.RAZORPAY, eventId: webhookEventId },
    {
      $set: {
        status: WEBHOOK_EVENT_STATUSES.PROCESSED,
        processedAt: now,
        failureCode: null,
        failureReason: null,
      },
    },
    { returnDocument: 'after', session },
  );
};

/**
 * Shared transactional online order confirmation service used by both:
 * - Customer verification (POST /api/v1/payments/razorpay/verify)
 * - Razorpay webhook (POST /api/v1/webhooks/razorpay)
 *
 * Executes all DB operations sequentially within one MongoDB transaction (no Promise.all).
 */
export const confirmOnlinePaymentOrder = async ({
  orderId,
  paymentId,
  razorpayOrderId,
  razorpayPaymentId,
  amount,
  currency,
  signatureVerified = false,
  actorType = 'customer',
  actorId = null,
  webhookEventId = null,
  now = new Date(),
}) => {
  const session = await requireTransactionSession();
  let outcome = null;

  try {
    await session.withTransaction(async () => {
      const order = await Order.findById(orderId, null, { session }).lean();
      if (!order) {
        throw new AppError('Order not found', 404, 'ORDER_NOT_FOUND');
      }

      if (order.paymentMethod !== PAYMENT_METHODS.ONLINE) {
        throw new AppError('Order does not use online payment', 400, 'ORDER_NOT_ONLINE');
      }

      const payment = await Payment.findById(paymentId, null, { session }).lean();
      if (
        !payment ||
        payment.order?.toString() !== order._id.toString() ||
        payment.razorpayOrderId !== razorpayOrderId
      ) {
        throw new AppError('Payment record mismatch for order', 400, 'PAYMENT_ORDER_MISMATCH');
      }

      if (
        currency !== PAYMENT_CURRENCY ||
        order.currency !== PAYMENT_CURRENCY ||
        amount !== order.pricingSnapshot?.grandTotal
      ) {
        throw new AppError(
          'Verified payment amount or currency does not match order total',
          400,
          'PAYMENT_AMOUNT_MISMATCH',
        );
      }

      // 1. Idempotent replay or conflicting captured payment check
      if (
        order.status === ORDER_STATUSES.CONFIRMED &&
        order.paymentStatus === PAYMENT_STATUSES.PAID
      ) {
        if (payment.razorpayPaymentId === razorpayPaymentId) {
          await markWebhookEventProcessedInSession({ webhookEventId, now, session });
          outcome = {
            status: 'ALREADY_CONFIRMED',
            alreadyConfirmed: true,
            order,
            payment,
          };
          return;
        }

        // Different captured payment for an already-paid order: preserve evidence and flag reconciliation
        const flaggedPayment = await Payment.findOneAndUpdate(
          { _id: payment._id },
          {
            $set: {
              reconciliationRequired: true,
              reconciliationReason: 'DUPLICATE_CAPTURED_PAYMENT_CONFLICT',
              latePaymentId: payment.latePaymentId || razorpayPaymentId,
              latePaymentAmount: payment.latePaymentAmount ?? amount,
            },
            $addToSet: {
              conflictingPaymentIds: razorpayPaymentId,
            },
          },
          { returnDocument: 'after', session },
        ).lean();
        await markWebhookEventProcessedInSession({ webhookEventId, now, session });
        outcome = {
          status: 'CONFLICT_RECONCILIATION_REQUIRED',
          alreadyConfirmed: true,
          conflictReconciliation: true,
          order,
          payment: flaggedPayment || payment,
        };
        return;
      }

      // 2. Check order status, deadline, inventory reservation, and coupon reservation
      const reservation = await InventoryReservation.findOne({ order: order._id }, null, {
        session,
      }).lean();

      const couponUsage = order.couponSnapshot?.coupon
        ? await CouponUsage.findOne({ order: order._id }, null, { session }).lean()
        : null;

      let lateReason = null;
      if (
        order.status !== ORDER_STATUSES.PENDING_PAYMENT ||
        order.paymentStatus !== PAYMENT_STATUSES.PENDING
      ) {
        lateReason = `ORDER_IN_STATUS_${order.status}`;
      } else if (order.reservationExpiresAt && now >= new Date(order.reservationExpiresAt)) {
        lateReason = 'ORDER_RESERVATION_EXPIRED';
      } else if (
        !reservation ||
        reservation.status !== RESERVATION_STATUSES.ACTIVE ||
        (reservation.expiresAt && now >= new Date(reservation.expiresAt))
      ) {
        lateReason = `INVENTORY_RESERVATION_${reservation?.status || 'MISSING'}`;
      } else if (
        order.couponSnapshot?.coupon &&
        (!couponUsage ||
          couponUsage.status !== COUPON_USAGE_STATUSES.RESERVED ||
          (couponUsage.expiresAt && now >= new Date(couponUsage.expiresAt)))
      ) {
        lateReason = `COUPON_RESERVATION_${couponUsage?.status || 'MISSING'}`;
      }

      if (lateReason) {
        // Never resurrect expired/cancelled orders or commit released reservations.
        // Preserve verified financial evidence for manual reconciliation / future refund.
        const latePayment = await Payment.findOneAndUpdate(
          { _id: payment._id },
          {
            $set: {
              initiationStatus: PAYMENT_INITIATION_STATES.PROVIDER_ORDER_CREATED,
              providerPaymentStatus: PROVIDER_PAYMENT_STATUSES.CAPTURED,
              razorpayPaymentId: payment.razorpayPaymentId || razorpayPaymentId,
              signatureVerified: Boolean(payment.signatureVerified || signatureVerified),
              capturedAt: payment.capturedAt || now,
              reconciliationRequired: true,
              reconciliationReason: lateReason,
              latePaymentId: razorpayPaymentId,
              latePaymentAmount: amount,
            },
          },
          { returnDocument: 'after', session },
        ).lean();

        await markWebhookEventProcessedInSession({ webhookEventId, now, session });
        outcome = {
          status: 'LATE_PAYMENT_RECONCILIATION_REQUIRED',
          latePaymentReconciliationRequired: true,
          reason: lateReason,
          order,
          payment: latePayment || payment,
        };
        return;
      }

      // 3. Atomically transition Order to CONFIRMED + PAID
      const updatedOrder = await Order.findOneAndUpdate(
        {
          _id: order._id,
          paymentMethod: PAYMENT_METHODS.ONLINE,
          status: ORDER_STATUSES.PENDING_PAYMENT,
          paymentStatus: PAYMENT_STATUSES.PENDING,
        },
        {
          $set: {
            status: ORDER_STATUSES.CONFIRMED,
            paymentStatus: PAYMENT_STATUSES.PAID,
          },
          $push: {
            statusHistory: {
              previousStatus: ORDER_STATUSES.PENDING_PAYMENT,
              newStatus: ORDER_STATUSES.CONFIRMED,
              actorType,
              actorId,
              reason: 'online_payment_captured',
              timestamp: now,
            },
          },
          $inc: { __v: 1 },
        },
        { returnDocument: 'after', session },
      ).lean();

      if (!updatedOrder) {
        throw new AppError(
          'Order state changed concurrently during online payment confirmation',
          409,
          'ORDER_CONFIRMATION_CONFLICT',
        );
      }

      // 4. Persist captured payment details
      const updatedPayment = await Payment.findOneAndUpdate(
        { _id: payment._id },
        {
          $set: {
            initiationStatus: PAYMENT_INITIATION_STATES.PROVIDER_ORDER_CREATED,
            providerPaymentStatus: PROVIDER_PAYMENT_STATUSES.CAPTURED,
            razorpayPaymentId,
            signatureVerified: Boolean(payment.signatureVerified || signatureVerified),
            capturedAt: payment.capturedAt || now,
            reconciliationRequired: false,
            reconciliationReason: null,
          },
        },
        { returnDocument: 'after', session },
      ).lean();

      // 5. Commit inventory reservation, coupon usage, and selectively consume purchased cart quantities
      await commitInventoryReservation({ orderId: order._id, now, session });

      if (updatedOrder.couponSnapshot?.coupon) {
        await commitCouponUsage({ orderId: order._id, now, session });
      }

      await consumePurchasedCartItems({
        userId: updatedOrder.user,
        purchasedItems: updatedOrder.items,
        session,
      });

      await markWebhookEventProcessedInSession({ webhookEventId, now, session });

      outcome = {
        status: 'CONFIRMED',
        alreadyConfirmed: false,
        order: updatedOrder,
        payment: updatedPayment,
      };
    });
  } finally {
    await session.endSession();
  }

  // Send confirmation email strictly after transaction commit, only for the winning confirmation path
  if (outcome?.status === 'CONFIRMED' && outcome.order?.customerSnapshot?.email) {
    try {
      await sendOrderConfirmationEmail({
        recipient: outcome.order.customerSnapshot.email,
        name: outcome.order.customerSnapshot.name,
        orderNumber: outcome.order.orderNumber,
        grandTotalPaise: outcome.order.pricingSnapshot.grandTotal,
        paymentMethod: outcome.order.paymentMethod,
      });
    } catch (err) {
      logger.warn('Failed to send online order confirmation email', {
        orderId: outcome.order._id?.toString(),
        error: err.message,
      });
    }
  }

  return outcome;
};

export default {
  confirmOnlinePaymentOrder,
  formatOnlineConfirmedOrderResponse,
};
