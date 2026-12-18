import { randomBytes, randomUUID } from 'node:crypto';

import { getRazorpayConfig } from '../config/env.js';
import { COUPON_USAGE_STATUSES } from '../constants/coupon-constants.js';
import { RESERVATION_STATUSES } from '../constants/inventory-reservation-constants.js';
import { ORDER_STATUSES, PAYMENT_METHODS, PAYMENT_STATUSES } from '../constants/order-constants.js';
import {
  ACTIVE_OR_UNRESOLVED_INITIATION_STATES,
  MAX_RAZORPAY_INR_AMOUNT_PAISE,
  MIN_RAZORPAY_INR_AMOUNT_PAISE,
  PAYMENT_CURRENCY,
  PAYMENT_INITIATION_STATES,
  PAYMENT_PROVIDERS,
  PAYMENT_STALE_INITIATING_TIMEOUT_MS,
  PROVIDER_PAYMENT_STATUSES,
} from '../constants/payment-constants.js';
import CouponUsage from '../models/coupon-usage-model.js';
import InventoryReservation from '../models/inventory-reservation-model.js';
import Order from '../models/order-model.js';
import Payment from '../models/payment-model.js';
import { AppError } from '../utils/app-error.js';
import logger from '../utils/logger.js';
import { createRazorpayOrder } from './razorpay-service.js';
import { getStoreSettings } from './store-settings-service.js';

export const formatPaymentInitiationResponse = ({ order, payment, keyId }) => ({
  orderId: order._id.toString(),
  orderNumber: order.orderNumber,
  paymentAttemptId: payment.attemptId,
  razorpayOrderId: payment.razorpayOrderId,
  razorpayKeyId: keyId,
  amount: payment.amount,
  currency: payment.currency,
  reservationExpiresAt: order.reservationExpiresAt || null,
  initiationStatus: payment.initiationStatus,
});

const validateOrderAndReservationEligibility = async ({ orderId, userId, now }) => {
  const order = await Order.findById(orderId).lean();
  if (!order || order.user?.toString() !== userId.toString()) {
    throw new AppError('Order not found', 404, 'ORDER_NOT_FOUND');
  }

  if (order.paymentMethod !== PAYMENT_METHODS.ONLINE) {
    throw new AppError(
      'Payment initiation is only supported for online payment orders',
      400,
      'ORDER_NOT_ONLINE',
    );
  }

  if (order.paymentStatus === PAYMENT_STATUSES.PAID) {
    throw new AppError('Order is already paid', 409, 'ORDER_ALREADY_PAID');
  }

  if (
    order.status !== ORDER_STATUSES.PENDING_PAYMENT ||
    order.paymentStatus !== PAYMENT_STATUSES.PENDING
  ) {
    throw new AppError(
      `Order in status '${order.status}' is not eligible for payment initiation`,
      409,
      'INVALID_ORDER_STATUS',
    );
  }

  if (order.reservationExpiresAt && now >= new Date(order.reservationExpiresAt)) {
    throw new AppError(
      'Order reservation has expired and cannot initiate payment',
      409,
      'ORDER_RESERVATION_EXPIRED',
    );
  }

  const reservation = await InventoryReservation.findOne({ order: orderId }).lean();
  if (
    !reservation ||
    reservation.status !== RESERVATION_STATUSES.ACTIVE ||
    (reservation.expiresAt && now >= new Date(reservation.expiresAt))
  ) {
    throw new AppError(
      'Order inventory reservation is expired or invalid',
      409,
      'ORDER_RESERVATION_EXPIRED',
    );
  }

  if (order.couponSnapshot?.coupon) {
    const couponUsage = await CouponUsage.findOne({ order: orderId }).lean();
    if (
      !couponUsage ||
      couponUsage.status !== COUPON_USAGE_STATUSES.RESERVED ||
      (couponUsage.expiresAt && now >= new Date(couponUsage.expiresAt))
    ) {
      throw new AppError(
        'Order coupon reservation is expired or invalid',
        409,
        'COUPON_RESERVATION_EXPIRED',
      );
    }
  }

  const settings = await getStoreSettings();
  if (
    settings.availability?.maintenanceMode ||
    !settings.order?.acceptOrders ||
    !settings.payment?.onlinePaymentEnabled
  ) {
    throw new AppError(
      'Online payments are currently unavailable',
      400,
      'ONLINE_PAYMENT_NOT_AVAILABLE',
    );
  }

  const grandTotal = order.pricingSnapshot?.grandTotal;
  if (order.currency !== PAYMENT_CURRENCY || order.pricingSnapshot?.currency !== PAYMENT_CURRENCY) {
    throw new AppError(
      'Order currency is not eligible for Razorpay INR payment',
      400,
      'INVALID_PAYMENT_CURRENCY',
    );
  }

  if (
    !Number.isSafeInteger(grandTotal) ||
    grandTotal < MIN_RAZORPAY_INR_AMOUNT_PAISE ||
    grandTotal > MAX_RAZORPAY_INR_AMOUNT_PAISE
  ) {
    throw new AppError(
      'Stored order amount is outside allowed Razorpay payment limits',
      400,
      'INVALID_PAYMENT_AMOUNT',
    );
  }

  return order;
};

const handleExistingPaymentAttempt = async ({ existing, order, keyId, now }) => {
  if (existing.initiationStatus === PAYMENT_INITIATION_STATES.PROVIDER_ORDER_CREATED) {
    return {
      payment: existing,
      reused: true,
      response: formatPaymentInitiationResponse({ order, payment: existing, keyId }),
    };
  }

  if (existing.initiationStatus === PAYMENT_INITIATION_STATES.RECONCILIATION_REQUIRED) {
    throw new AppError(
      'A previous payment initiation has an unresolved outcome and requires reconciliation',
      409,
      'PAYMENT_RECONCILIATION_REQUIRED',
    );
  }

  if (existing.initiationStatus === PAYMENT_INITIATION_STATES.INITIATING) {
    const createdAtMs = existing.createdAt ? new Date(existing.createdAt).getTime() : now.getTime();
    if (now.getTime() - createdAtMs >= PAYMENT_STALE_INITIATING_TIMEOUT_MS) {
      await Payment.findOneAndUpdate(
        { _id: existing._id, initiationStatus: PAYMENT_INITIATION_STATES.INITIATING },
        {
          $set: {
            initiationStatus: PAYMENT_INITIATION_STATES.RECONCILIATION_REQUIRED,
            reconciliationRequired: true,
            failureCode: 'STALE_INITIATION_INTERRUPTED',
            failureReason: 'Previous payment initiation was interrupted before completion',
          },
        },
        { returnDocument: 'after' },
      );
      throw new AppError(
        'A previous payment initiation was interrupted and requires reconciliation',
        409,
        'PAYMENT_RECONCILIATION_REQUIRED',
      );
    }

    throw new AppError(
      'Payment initiation is already in progress for this order',
      409,
      'PAYMENT_INITIATION_IN_PROGRESS',
    );
  }

  return null;
};

/**
 * Initiates a Razorpay order for an eligible PENDING_PAYMENT online order.
 * Durable workflow:
 * 1. Validate Razorpay config + order/reservation/settings eligibility.
 * 2. Atomically acquire or reuse a Payment record (partial unique index prevents concurrent duplicates).
 * 3. Call Razorpay outside any MongoDB transaction.
 * 4. Persist provider outcome (PROVIDER_ORDER_CREATED, FAILED, or RECONCILIATION_REQUIRED).
 * 5. Re-verify order & reservation eligibility before returning checkout details.
 */
export const initiateRazorpayPayment = async ({
  orderId,
  userId,
  now = new Date(),
  razorpayClient = null,
}) => {
  const config = razorpayClient
    ? { keyId: getRazorpayConfig()?.keyId || 'rzp_test_injected' }
    : getRazorpayConfig();
  if (!config) {
    throw new AppError(
      'Online payment provider is not configured',
      503,
      'PAYMENT_PROVIDER_NOT_CONFIGURED',
    );
  }

  const order = await validateOrderAndReservationEligibility({ orderId, userId, now });

  // Check if an active/created/unresolved attempt already exists
  const existingPre = await Payment.findOne({
    order: orderId,
    initiationStatus: { $in: ACTIVE_OR_UNRESOLVED_INITIATION_STATES },
  }).lean();

  if (existingPre) {
    const handled = await handleExistingPaymentAttempt({
      existing: existingPre,
      order,
      keyId: config.keyId,
      now,
    });
    if (handled) {
      return { payment: handled.response, reused: true };
    }
  }

  // Acquire atomic INITIATING lock in DB before calling Razorpay
  const attemptId = randomUUID();
  const receipt = `rcpt_${randomBytes(12).toString('hex')}`; // 29 chars <= 40
  let attempt;

  try {
    const created = await Payment.create({
      order: orderId,
      user: userId,
      provider: PAYMENT_PROVIDERS.RAZORPAY,
      attemptId,
      receipt,
      amount: order.pricingSnapshot.grandTotal,
      currency: PAYMENT_CURRENCY,
      initiationStatus: PAYMENT_INITIATION_STATES.INITIATING,
      providerPaymentStatus: PROVIDER_PAYMENT_STATUSES.NONE,
      reconciliationRequired: false,
    });
    attempt = created?.toObject ? created.toObject() : created;
  } catch (err) {
    if (err.code === 11000) {
      const raced = await Payment.findOne({
        order: orderId,
        initiationStatus: { $in: ACTIVE_OR_UNRESOLVED_INITIATION_STATES },
      }).lean();
      if (raced) {
        const handled = await handleExistingPaymentAttempt({
          existing: raced,
          order,
          keyId: config.keyId,
          now,
        });
        if (handled) {
          return { payment: handled.response, reused: true };
        }
      }
      throw new AppError(
        'Concurrent payment initiation conflict for this order',
        409,
        'PAYMENT_INITIATION_CONFLICT',
      );
    }
    throw err;
  }

  // Call Razorpay outside any retryable MongoDB transaction (minimal non-PII notes only)
  const providerResult = await createRazorpayOrder(
    {
      amount: order.pricingSnapshot.grandTotal,
      currency: PAYMENT_CURRENCY,
      receipt: attempt.receipt,
      notes: {
        internalOrderId: orderId.toString(),
        orderNumber: order.orderNumber,
        attemptId: attempt.attemptId,
      },
    },
    { client: razorpayClient },
  );

  if (providerResult.outcome === 'DEFINITIVE_FAILURE') {
    await Payment.findOneAndUpdate(
      { _id: attempt._id, initiationStatus: PAYMENT_INITIATION_STATES.INITIATING },
      {
        $set: {
          initiationStatus: PAYMENT_INITIATION_STATES.FAILED,
          providerPaymentStatus: PROVIDER_PAYMENT_STATUSES.FAILED,
          failureCode: providerResult.code,
          failureReason: providerResult.message,
        },
      },
      { returnDocument: 'after' },
    );

    throw new AppError(
      providerResult.message || 'Payment provider rejected order creation',
      502,
      'PAYMENT_PROVIDER_ERROR',
    );
  }

  if (providerResult.outcome === 'AMBIGUOUS') {
    await Payment.findOneAndUpdate(
      { _id: attempt._id, initiationStatus: PAYMENT_INITIATION_STATES.INITIATING },
      {
        $set: {
          initiationStatus: PAYMENT_INITIATION_STATES.RECONCILIATION_REQUIRED,
          reconciliationRequired: true,
          failureCode: providerResult.code,
          failureReason: providerResult.message,
        },
      },
      { returnDocument: 'after' },
    );

    throw new AppError(
      'Payment provider outcome could not be confirmed; reconciliation required before retry',
      504,
      'PAYMENT_RECONCILIATION_REQUIRED',
    );
  }

  // Provider order created: persist razorpayOrderId locally
  let persistedPayment;
  try {
    persistedPayment = await Payment.findOneAndUpdate(
      { _id: attempt._id, initiationStatus: PAYMENT_INITIATION_STATES.INITIATING },
      {
        $set: {
          initiationStatus: PAYMENT_INITIATION_STATES.PROVIDER_ORDER_CREATED,
          providerPaymentStatus: PROVIDER_PAYMENT_STATUSES.CREATED,
          razorpayOrderId: providerResult.providerOrder.id,
          providerOrderCreatedAt: new Date(),
        },
      },
      { returnDocument: 'after' },
    ).lean();
  } catch (dbErr) {
    logger.error('Failed to persist Razorpay order ID locally; marking reconciliation required', {
      orderId: orderId.toString(),
      attemptId: attempt.attemptId,
      razorpayOrderId: providerResult.providerOrder.id,
      error: dbErr.message,
    });
    try {
      await Payment.findOneAndUpdate(
        { _id: attempt._id, initiationStatus: PAYMENT_INITIATION_STATES.INITIATING },
        {
          $set: {
            initiationStatus: PAYMENT_INITIATION_STATES.RECONCILIATION_REQUIRED,
            reconciliationRequired: true,
            failureCode: 'LOCAL_PERSISTENCE_FAILED',
            failureReason: 'Provider order created but local persistence failed',
          },
        },
      );
    } catch {
      // Best-effort reconciliation flag; stale INITIATING guard also handles recovery
    }
    throw new AppError(
      'Failed to persist payment initiation record',
      500,
      'PAYMENT_PERSISTENCE_FAILED',
    );
  }

  if (!persistedPayment) {
    throw new AppError(
      'Payment initiation state changed unexpectedly',
      409,
      'PAYMENT_RECONCILIATION_REQUIRED',
    );
  }

  // Re-verify order & reservation eligibility after provider call (use fresh wall-clock time unless test injected past now)
  const postCallNow = new Date(Math.max(now.getTime(), Date.now()));
  const freshOrder = await Order.findById(orderId).lean();
  const freshReservation = await InventoryReservation.findOne({ order: orderId }).lean();
  if (
    !freshOrder ||
    freshOrder.status !== ORDER_STATUSES.PENDING_PAYMENT ||
    (freshOrder.reservationExpiresAt && postCallNow >= new Date(freshOrder.reservationExpiresAt)) ||
    !freshReservation ||
    freshReservation.status !== RESERVATION_STATUSES.ACTIVE ||
    (freshReservation.expiresAt && postCallNow >= new Date(freshReservation.expiresAt))
  ) {
    // Preserve Payment record with razorpayOrderId for reconciliation, but do not hand out as checkout-ready
    await Payment.findOneAndUpdate(
      { _id: persistedPayment._id },
      {
        $set: {
          reconciliationRequired: true,
          failureCode: 'RESERVATION_EXPIRED_DURING_INITIATION',
          failureReason: 'Order reservation expired while creating provider order',
        },
      },
    );
    throw new AppError(
      'Order reservation expired during payment initiation',
      409,
      'ORDER_RESERVATION_EXPIRED',
    );
  }

  return {
    payment: formatPaymentInitiationResponse({
      order: freshOrder,
      payment: persistedPayment,
      keyId: providerResult.keyId,
    }),
    reused: false,
  };
};

export default {
  initiateRazorpayPayment,
  formatPaymentInitiationResponse,
};
