import {
  PAYMENT_INITIATION_STATES,
  PAYMENT_STALE_INITIATING_TIMEOUT_MS,
  PROVIDER_PAYMENT_STATUSES,
} from '../constants/payment-constants.js';
import Payment from '../models/payment-model.js';
import { AppError } from '../utils/app-error.js';
import { confirmOnlinePaymentOrder } from './online-payment-confirmation-service.js';
import { fetchRazorpayOrder, fetchRazorpayOrderPayments } from './razorpay-service.js';

/**
 * Reconciles stale INITIATING or RECONCILIATION_REQUIRED payment attempts against Razorpay.
 * Uses only documented Razorpay Orders/Payments fetch APIs.
 * Never blindly creates a new Razorpay order when provider state is unknown.
 */
export const reconcilePaymentAttempt = async ({
  paymentId,
  now = new Date(),
  razorpayClient = null,
}) => {
  const payment = await Payment.findById(paymentId).lean();
  if (!payment) {
    throw new AppError('Payment attempt not found', 404, 'PAYMENT_NOT_FOUND');
  }

  // If stale INITIATING with no razorpayOrderId, mark RECONCILIATION_REQUIRED (operator-assisted recovery)
  if (!payment.razorpayOrderId) {
    const createdAtMs = payment.createdAt ? new Date(payment.createdAt).getTime() : now.getTime();
    const isStale = now.getTime() - createdAtMs >= PAYMENT_STALE_INITIATING_TIMEOUT_MS;
    if (payment.initiationStatus === PAYMENT_INITIATION_STATES.INITIATING && !isStale) {
      return { reconciled: false, status: 'INITIATION_STILL_ACTIVE' };
    }

    const updated = await Payment.findOneAndUpdate(
      { _id: payment._id },
      {
        $set: {
          initiationStatus: PAYMENT_INITIATION_STATES.RECONCILIATION_REQUIRED,
          reconciliationRequired: true,
          reconciliationReason:
            payment.reconciliationReason || 'MISSING_PROVIDER_ORDER_ID_OPERATOR_CHECK',
        },
      },
      { returnDocument: 'after' },
    ).lean();

    return {
      reconciled: false,
      operatorActionRequired: true,
      payment: updated,
    };
  }

  // Provider order ID exists: fetch authoritative order & payments from Razorpay
  const providerOrder = await fetchRazorpayOrder(payment.razorpayOrderId, {
    client: razorpayClient,
  });
  const paymentsCollection = await fetchRazorpayOrderPayments(payment.razorpayOrderId, {
    client: razorpayClient,
  });

  const providerPayments = Array.isArray(paymentsCollection?.items) ? paymentsCollection.items : [];
  const captured = providerPayments.find((p) => p.status === 'captured');

  if (captured) {
    const confirmRes = await confirmOnlinePaymentOrder({
      orderId: payment.order,
      paymentId: payment._id,
      razorpayOrderId: payment.razorpayOrderId,
      razorpayPaymentId: captured.id,
      amount: captured.amount,
      currency: captured.currency,
      signatureVerified: true,
      actorType: 'system',
      actorId: null,
      now,
    });
    return {
      reconciled: true,
      outcome: confirmRes.status,
      order: confirmRes.order,
      payment: confirmRes.payment,
    };
  }

  const authorized = providerPayments.find((p) => p.status === 'authorized');
  const nextProviderStatus = authorized
    ? PROVIDER_PAYMENT_STATUSES.AUTHORIZED
    : PROVIDER_PAYMENT_STATUSES.CREATED;

  const updated = await Payment.findOneAndUpdate(
    { _id: payment._id },
    {
      $set: {
        initiationStatus: PAYMENT_INITIATION_STATES.PROVIDER_ORDER_CREATED,
        providerPaymentStatus: nextProviderStatus,
        reconciliationRequired: false,
        reconciliationReason: null,
      },
    },
    { returnDocument: 'after' },
  ).lean();

  return {
    reconciled: true,
    outcome: providerOrder?.status || 'PROVIDER_ORDER_SYNCED',
    payment: updated,
  };
};

export default {
  reconcilePaymentAttempt,
};
