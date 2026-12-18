import { createHmac, timingSafeEqual } from 'node:crypto';

import Razorpay from 'razorpay';

import { getRazorpayConfig } from '../config/env.js';
import {
  MAX_RAZORPAY_INR_AMOUNT_PAISE,
  MIN_RAZORPAY_INR_AMOUNT_PAISE,
  PAYMENT_CURRENCY,
  RAZORPAY_RECEIPT_MAX_LENGTH,
} from '../constants/payment-constants.js';
import { AppError } from '../utils/app-error.js';

const AMBIGUOUS_NETWORK_ERROR_CODES = new Set([
  'ETIMEDOUT',
  'ESOCKETTIMEDOUT',
  'ECONNRESET',
  'ECONNREFUSED',
  'ENOTFOUND',
  'EAI_AGAIN',
  'EPIPE',
  'ABORT_ERR',
]);

export const createRazorpayClient = ({ keyId, keySecret }) =>
  new Razorpay({
    key_id: keyId,
    key_secret: keySecret,
  });

const sanitizeErrorText = (err) => {
  const raw =
    err?.error?.description || err?.description || err?.message || 'Razorpay request failed';
  return String(raw).slice(0, 300);
};

export const classifyRazorpayOrderError = (err) => {
  const statusCode = err?.statusCode ?? err?.status ?? null;
  const networkCode = err?.code || err?.cause?.code || null;

  if (networkCode && AMBIGUOUS_NETWORK_ERROR_CODES.has(String(networkCode).toUpperCase())) {
    return {
      outcome: 'AMBIGUOUS',
      code: String(networkCode).toUpperCase(),
      message: 'Payment provider request timed out or encountered a network interruption',
    };
  }

  if (typeof statusCode === 'number' && statusCode >= 400 && statusCode < 500) {
    // 408 Request Timeout and 429 Too Many Requests are ambiguous/transient;
    // other 4xx responses are definitive provider rejections (no order created).
    if (statusCode === 408 || statusCode === 429) {
      return {
        outcome: 'AMBIGUOUS',
        code: statusCode === 429 ? 'PROVIDER_RATE_LIMITED' : 'PROVIDER_TIMEOUT',
        message:
          statusCode === 429
            ? 'Payment provider rate limit encountered'
            : 'Payment provider request timed out',
      };
    }
    return {
      outcome: 'DEFINITIVE_FAILURE',
      code: String(err?.error?.code || `PROVIDER_HTTP_${statusCode}`),
      message: sanitizeErrorText(err),
    };
  }

  return {
    outcome: 'AMBIGUOUS',
    code: String(
      err?.error?.code ||
        networkCode ||
        (statusCode ? `PROVIDER_HTTP_${statusCode}` : 'PROVIDER_UNKNOWN_ERROR'),
    ),
    message: sanitizeErrorText(err),
  };
};

export const validateRazorpayOrderResponse = (
  providerOrder,
  { expectedAmount, expectedCurrency },
) => {
  if (!providerOrder || typeof providerOrder !== 'object') {
    return false;
  }
  if (typeof providerOrder.id !== 'string' || !providerOrder.id.startsWith('order_')) {
    return false;
  }
  if (providerOrder.amount !== expectedAmount || providerOrder.currency !== expectedCurrency) {
    return false;
  }
  if (providerOrder.status && providerOrder.status !== 'created') {
    return false;
  }
  return true;
};

/**
 * Calls Razorpay Orders API to create a provider order for an internal order.
 * Never exposes or logs key_secret. Returns a classified result instead of blindly retrying.
 */
export const createRazorpayOrder = async (
  { amount, currency = PAYMENT_CURRENCY, receipt, notes = {} },
  { client = null } = {},
) => {
  if (
    !Number.isSafeInteger(amount) ||
    amount < MIN_RAZORPAY_INR_AMOUNT_PAISE ||
    amount > MAX_RAZORPAY_INR_AMOUNT_PAISE
  ) {
    throw new AppError(
      `Payment amount must be an integer between ${MIN_RAZORPAY_INR_AMOUNT_PAISE} and ${MAX_RAZORPAY_INR_AMOUNT_PAISE} paise`,
      400,
      'INVALID_PAYMENT_AMOUNT',
    );
  }

  if (currency !== PAYMENT_CURRENCY) {
    throw new AppError(
      'Only INR currency is supported for Razorpay orders',
      400,
      'INVALID_PAYMENT_CURRENCY',
    );
  }

  if (!receipt || typeof receipt !== 'string' || receipt.length > RAZORPAY_RECEIPT_MAX_LENGTH) {
    throw new AppError(
      `Razorpay receipt must be a non-empty string up to ${RAZORPAY_RECEIPT_MAX_LENGTH} characters`,
      400,
      'VALIDATION_ERROR',
    );
  }

  let resolvedClient = client;
  let keyId;
  if (!resolvedClient) {
    const config = getRazorpayConfig();
    if (!config) {
      throw new AppError(
        'Online payment provider is not configured',
        503,
        'PAYMENT_PROVIDER_NOT_CONFIGURED',
      );
    }
    keyId = config.keyId;
    resolvedClient = createRazorpayClient(config);
  } else {
    keyId = getRazorpayConfig()?.keyId || 'rzp_test_injected';
  }

  try {
    const providerOrder = await resolvedClient.orders.create({
      amount,
      currency,
      receipt,
      partial_payment: false,
      notes,
    });

    if (
      !validateRazorpayOrderResponse(providerOrder, {
        expectedAmount: amount,
        expectedCurrency: currency,
      })
    ) {
      return {
        outcome: 'AMBIGUOUS',
        keyId,
        code: 'INVALID_PROVIDER_RESPONSE',
        message: 'Provider returned an invalid or mismatched order response',
      };
    }

    return {
      outcome: 'SUCCESS',
      keyId,
      providerOrder,
    };
  } catch (err) {
    const classified = classifyRazorpayOrderError(err);
    return {
      ...classified,
      keyId,
    };
  }
};

const constantTimeHexEqual = (a, b) => {
  if (typeof a !== 'string' || typeof b !== 'string' || !a || !b) return false;
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length !== bufB.length) return false;
  return timingSafeEqual(bufA, bufB);
};

export const verifyCheckoutSignature = ({
  razorpayOrderId,
  razorpayPaymentId,
  razorpaySignature,
  keySecret,
}) => {
  if (!razorpayOrderId || !razorpayPaymentId || !razorpaySignature || !keySecret) {
    return false;
  }
  const expected = createHmac('sha256', keySecret)
    .update(`${razorpayOrderId}|${razorpayPaymentId}`)
    .digest('hex');
  return constantTimeHexEqual(expected, razorpaySignature);
};

export const verifyWebhookSignature = ({ rawBodyBuffer, signature, webhookSecret }) => {
  if (!rawBodyBuffer || !Buffer.isBuffer(rawBodyBuffer) || !signature || !webhookSecret) {
    return false;
  }
  const expected = createHmac('sha256', webhookSecret).update(rawBodyBuffer).digest('hex');
  return constantTimeHexEqual(expected, signature);
};

export const fetchRazorpayPayment = async (paymentId, { client = null } = {}) => {
  let resolvedClient = client;
  if (!resolvedClient) {
    const config = getRazorpayConfig();
    if (!config) {
      throw new AppError(
        'Online payment provider is not configured',
        503,
        'PAYMENT_PROVIDER_NOT_CONFIGURED',
      );
    }
    resolvedClient = createRazorpayClient(config);
  }
  return resolvedClient.payments.fetch(paymentId);
};

export const fetchRazorpayOrder = async (orderId, { client = null } = {}) => {
  let resolvedClient = client;
  if (!resolvedClient) {
    const config = getRazorpayConfig();
    if (!config) {
      throw new AppError(
        'Online payment provider is not configured',
        503,
        'PAYMENT_PROVIDER_NOT_CONFIGURED',
      );
    }
    resolvedClient = createRazorpayClient(config);
  }
  return resolvedClient.orders.fetch(orderId);
};

export const fetchRazorpayOrderPayments = async (orderId, { client = null } = {}) => {
  let resolvedClient = client;
  if (!resolvedClient) {
    const config = getRazorpayConfig();
    if (!config) {
      throw new AppError(
        'Online payment provider is not configured',
        503,
        'PAYMENT_PROVIDER_NOT_CONFIGURED',
      );
    }
    resolvedClient = createRazorpayClient(config);
  }
  return resolvedClient.orders.fetchPayments(orderId);
};

export default {
  createRazorpayClient,
  createRazorpayOrder,
  classifyRazorpayOrderError,
  validateRazorpayOrderResponse,
  verifyCheckoutSignature,
  verifyWebhookSignature,
  fetchRazorpayPayment,
  fetchRazorpayOrder,
  fetchRazorpayOrderPayments,
};
