import { getRazorpayConfig } from '../config/env.js';
import { PAYMENT_METHODS } from '../constants/order-constants.js';
import { PAYMENT_CURRENCY, PROVIDER_PAYMENT_STATUSES } from '../constants/payment-constants.js';
import Order from '../models/order-model.js';
import Payment from '../models/payment-model.js';
import { AppError } from '../utils/app-error.js';
import {
  confirmOnlinePaymentOrder,
  formatOnlineConfirmedOrderResponse,
} from './online-payment-confirmation-service.js';
import { fetchRazorpayPayment, verifyCheckoutSignature } from './razorpay-service.js';

/**
 * Verifies a Razorpay customer checkout payment:
 * 1. Validates order ownership & stored Razorpay order association.
 * 2. Verifies HMAC-SHA256 signature using server-stored razorpayOrderId (never client-trusted).
 * 3. Fetches authoritative payment details from Razorpay outside any MongoDB transaction.
 * 4. Validates exact amount, currency, order_id, and capture status before confirming.
 */
export const verifyCustomerRazorpayPayment = async ({
  userId,
  orderId,
  razorpayOrderId,
  razorpayPaymentId,
  razorpaySignature,
  now = new Date(),
  razorpayClient = null,
}) => {
  const config = getRazorpayConfig();
  if (!config && !razorpayClient) {
    throw new AppError(
      'Online payment provider is not configured',
      503,
      'PAYMENT_PROVIDER_NOT_CONFIGURED',
    );
  }
  const keySecret = config?.keySecret || process.env.RAZORPAY_KEY_SECRET || '';

  const order = await Order.findById(orderId).lean();
  if (!order || order.user?.toString() !== userId.toString()) {
    throw new AppError('Order not found', 404, 'ORDER_NOT_FOUND');
  }

  if (order.paymentMethod !== PAYMENT_METHODS.ONLINE) {
    throw new AppError(
      'Payment verification is only supported for online orders',
      400,
      'ORDER_NOT_ONLINE',
    );
  }

  const payment = await Payment.findOne({
    order: orderId,
    razorpayOrderId,
  }).lean();

  if (!payment || !payment.razorpayOrderId) {
    throw new AppError(
      'No matching Razorpay payment initiation found for this order',
      404,
      'PAYMENT_NOT_FOUND',
    );
  }

  // Verify checkout signature against server-stored razorpayOrderId
  const isSignatureValid = verifyCheckoutSignature({
    razorpayOrderId: payment.razorpayOrderId,
    razorpayPaymentId,
    razorpaySignature,
    keySecret,
  });

  if (!isSignatureValid) {
    throw new AppError('Invalid payment signature', 400, 'INVALID_PAYMENT_SIGNATURE');
  }

  // Fetch authoritative payment state from Razorpay outside any transaction
  let providerPayment;
  try {
    providerPayment = await fetchRazorpayPayment(razorpayPaymentId, { client: razorpayClient });
  } catch (err) {
    throw new AppError(
      'Unable to verify payment status with payment provider',
      502,
      'PAYMENT_PROVIDER_ERROR',
      { providerCode: err?.code || err?.error?.code || 'FETCH_FAILED' },
    );
  }

  if (
    !providerPayment ||
    providerPayment.id !== razorpayPaymentId ||
    providerPayment.order_id !== payment.razorpayOrderId
  ) {
    throw new AppError(
      'Provider payment does not match the expected Razorpay order',
      400,
      'PAYMENT_ORDER_MISMATCH',
    );
  }

  if (
    providerPayment.currency !== PAYMENT_CURRENCY ||
    providerPayment.amount !== order.pricingSnapshot?.grandTotal
  ) {
    throw new AppError(
      'Provider payment amount or currency does not match order total',
      400,
      'PAYMENT_AMOUNT_MISMATCH',
    );
  }

  if (providerPayment.status === 'authorized') {
    await Payment.findOneAndUpdate(
      { _id: payment._id, providerPaymentStatus: { $ne: PROVIDER_PAYMENT_STATUSES.CAPTURED } },
      {
        $set: {
          providerPaymentStatus: PROVIDER_PAYMENT_STATUSES.AUTHORIZED,
          signatureVerified: true,
        },
      },
    );
    return {
      confirmed: false,
      pendingCapture: true,
      data: {
        orderId: order._id.toString(),
        orderNumber: order.orderNumber,
        status: order.status,
        paymentStatus: order.paymentStatus,
        providerPaymentStatus: PROVIDER_PAYMENT_STATUSES.AUTHORIZED,
        razorpayOrderId: payment.razorpayOrderId,
        razorpayPaymentId,
      },
    };
  }

  if (providerPayment.status === 'failed') {
    await Payment.findOneAndUpdate(
      { _id: payment._id, providerPaymentStatus: { $ne: PROVIDER_PAYMENT_STATUSES.CAPTURED } },
      {
        $set: {
          lastFailedPaymentId: razorpayPaymentId,
          failureCode: providerPayment.error_code || 'PAYMENT_FAILED',
          failureReason: String(providerPayment.error_description || 'Payment failed').slice(
            0,
            300,
          ),
        },
      },
    );
    throw new AppError('Payment failed at provider; please retry payment', 400, 'PAYMENT_FAILED');
  }

  if (providerPayment.status !== 'captured') {
    throw new AppError(
      `Payment is in state '${providerPayment.status}' and not captured`,
      409,
      'PAYMENT_NOT_CAPTURED',
    );
  }

  const result = await confirmOnlinePaymentOrder({
    orderId: order._id,
    paymentId: payment._id,
    razorpayOrderId: payment.razorpayOrderId,
    razorpayPaymentId,
    amount: providerPayment.amount,
    currency: providerPayment.currency,
    signatureVerified: true,
    actorType: 'customer',
    actorId: userId,
    now,
  });

  if (result.status === 'LATE_PAYMENT_RECONCILIATION_REQUIRED') {
    throw new AppError(
      'Order reservation expired before payment confirmation; captured payment has been recorded for reconciliation',
      409,
      'ORDER_RESERVATION_EXPIRED',
    );
  }

  if (result.status === 'CONFLICT_RECONCILIATION_REQUIRED') {
    throw new AppError(
      'Order was already paid with a different payment; conflicting payment recorded for reconciliation',
      409,
      'PAYMENT_CONFLICT_RECONCILIATION_REQUIRED',
    );
  }

  return {
    confirmed: true,
    alreadyConfirmed: result.alreadyConfirmed,
    data: formatOnlineConfirmedOrderResponse({
      order: result.order,
      payment: result.payment,
    }),
  };
};

export default {
  verifyCustomerRazorpayPayment,
};
