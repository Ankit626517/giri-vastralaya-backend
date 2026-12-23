import {
  REFUND_OBLIGATION_SOURCES,
  REFUND_OBLIGATION_STATUSES,
  REFUND_OBLIGATION_TYPES,
} from '../constants/cancellation-constants.js';
import { ORDER_CURRENCY } from '../constants/order-constants.js';
import { PAYMENT_PROVIDERS } from '../constants/payment-constants.js';
import RefundObligation from '../models/refund-obligation-model.js';
import { AppError } from '../utils/app-error.js';

export const calculateRefundObligationAmounts = ({
  capturedAmount,
  previouslyRefundedAmount = 0,
}) => {
  if (!Number.isSafeInteger(capturedAmount) || capturedAmount < 0) {
    throw new AppError(
      'capturedAmount must be a non-negative safe integer in paise',
      400,
      'REFUND_RECONCILIATION_REQUIRED',
    );
  }
  if (!Number.isSafeInteger(previouslyRefundedAmount) || previouslyRefundedAmount < 0) {
    throw new AppError(
      'previouslyRefundedAmount must be a non-negative safe integer in paise',
      400,
      'REFUND_RECONCILIATION_REQUIRED',
    );
  }
  if (previouslyRefundedAmount > capturedAmount) {
    throw new AppError(
      'previouslyRefundedAmount cannot exceed capturedAmount',
      409,
      'REFUND_RECONCILIATION_REQUIRED',
    );
  }

  return {
    capturedAmount,
    previouslyRefundedAmount,
    outstandingRefundAmount: capturedAmount - previouslyRefundedAmount,
  };
};

export const buildRefundObligationDedupKey = ({
  provider = PAYMENT_PROVIDERS.RAZORPAY,
  providerPaymentId = null,
  orderId,
  paymentId = null,
  obligationType,
}) => {
  if (providerPaymentId) {
    return `capture:${provider}:${providerPaymentId}:${obligationType}`;
  }
  return `order:${orderId.toString()}:payment:${paymentId ? paymentId.toString() : 'none'}:${obligationType}`;
};

/**
 * Formats a customer-safe refund obligation summary without internal reconciliation notes,
 * provider payment IDs, or admin details.
 */
export const formatCustomerRefundSummary = (obligations = []) => {
  if (!Array.isArray(obligations) || obligations.length === 0) {
    return {
      applicable: false,
      status: null,
      currency: ORDER_CURRENCY,
      refundableAmount: 0,
      message: null,
    };
  }

  const totalOutstanding = obligations.reduce(
    (sum, ob) =>
      sum + (Number.isSafeInteger(ob.outstandingRefundAmount) ? ob.outstandingRefundAmount : 0),
    0,
  );
  const needsReconciliation = obligations.some(
    (ob) => ob.status === REFUND_OBLIGATION_STATUSES.RECONCILIATION_REQUIRED,
  );

  return {
    applicable: true,
    status: needsReconciliation
      ? REFUND_OBLIGATION_STATUSES.RECONCILIATION_REQUIRED
      : REFUND_OBLIGATION_STATUSES.PENDING_INITIATION,
    currency: obligations[0].currency || ORDER_CURRENCY,
    refundableAmount: totalOutstanding,
    message: needsReconciliation
      ? 'Your payment is under review for refund processing'
      : 'Refund obligation recorded and pending initiation',
  };
};

export const formatAdminRefundObligation = (ob) => {
  if (!ob) return null;
  return {
    id: ob._id.toString(),
    orderId: ob.order ? ob.order.toString() : null,
    orderNumber: ob.orderNumber,
    paymentId: ob.payment ? ob.payment.toString() : null,
    provider: ob.provider,
    providerPaymentId: ob.providerPaymentId || null,
    currency: ob.currency,
    capturedAmount: ob.capturedAmount,
    previouslyRefundedAmount: ob.previouslyRefundedAmount,
    outstandingRefundAmount: ob.outstandingRefundAmount,
    obligationType: ob.obligationType,
    source: ob.source,
    status: ob.status,
    reconciliationRequired: Boolean(ob.reconciliationRequired),
    reconciliationReason: ob.reconciliationReason || null,
    createdAt: ob.createdAt,
  };
};

/**
 * Creates a durable refund obligation idempotently inside the caller's MongoDB transaction.
 * Never calls Razorpay Refund API (handled in C4.14).
 */
export const createRefundObligation = async ({
  order,
  payment = null,
  provider = PAYMENT_PROVIDERS.RAZORPAY,
  providerPaymentId = null,
  currency = ORDER_CURRENCY,
  capturedAmount,
  previouslyRefundedAmount = 0,
  obligationType = REFUND_OBLIGATION_TYPES.ORDER_CANCELLATION,
  source = REFUND_OBLIGATION_SOURCES.CUSTOMER_CANCELLATION,
  reconciliationRequired = false,
  reconciliationReason = null,
  session = null,
}) => {
  if (currency !== ORDER_CURRENCY) {
    throw new AppError(
      `Unsupported refund obligation currency '${currency}'`,
      409,
      'REFUND_RECONCILIATION_REQUIRED',
    );
  }

  const amounts = calculateRefundObligationAmounts({
    capturedAmount,
    previouslyRefundedAmount,
  });

  const status = reconciliationRequired
    ? REFUND_OBLIGATION_STATUSES.RECONCILIATION_REQUIRED
    : REFUND_OBLIGATION_STATUSES.PENDING_INITIATION;

  const dedupKey = buildRefundObligationDedupKey({
    provider,
    providerPaymentId,
    orderId: order._id,
    paymentId: payment?._id || null,
    obligationType,
  });

  const sessionOpt = session ? { session } : {};

  const existing = await RefundObligation.findOne({ dedupKey }, null, sessionOpt).lean();
  if (existing) {
    return { obligation: existing, alreadyExists: true };
  }

  const createdDocs = await RefundObligation.create(
    [
      {
        order: order._id,
        orderNumber: order.orderNumber,
        user: order.user,
        payment: payment?._id || null,
        provider,
        providerPaymentId,
        currency,
        capturedAmount: amounts.capturedAmount,
        previouslyRefundedAmount: amounts.previouslyRefundedAmount,
        outstandingRefundAmount: amounts.outstandingRefundAmount,
        obligationType,
        source,
        status,
        reconciliationRequired: Boolean(reconciliationRequired),
        reconciliationReason: reconciliationReason
          ? String(reconciliationReason).slice(0, 300)
          : null,
        cancellationOrderId: order._id,
        dedupKey,
      },
    ],
    sessionOpt,
  );

  const created = Array.isArray(createdDocs) ? createdDocs[0] : createdDocs;
  return {
    obligation: created?.toObject ? created.toObject() : created,
    alreadyExists: false,
  };
};

export default {
  calculateRefundObligationAmounts,
  buildRefundObligationDedupKey,
  formatCustomerRefundSummary,
  formatAdminRefundObligation,
  createRefundObligation,
};
