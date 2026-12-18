import { getRazorpayWebhookSecret } from '../config/env.js';
import {
  PAYMENT_CURRENCY,
  PAYMENT_PROVIDERS,
  PROVIDER_PAYMENT_STATUSES,
} from '../constants/payment-constants.js';
import Payment from '../models/payment-model.js';
import PaymentWebhookEvent, {
  WEBHOOK_EVENT_STATUSES,
} from '../models/payment-webhook-event-model.js';
import { AppError } from '../utils/app-error.js';
import { confirmOnlinePaymentOrder } from './online-payment-confirmation-service.js';
import { verifyWebhookSignature } from './razorpay-service.js';

const STALE_WEBHOOK_PROCESSING_MS = 5 * 60 * 1000;

const SUPPORTED_WEBHOOK_EVENTS = new Set([
  'payment.authorized',
  'payment.captured',
  'payment.failed',
  'order.paid',
]);

const extractPaymentRefsFromPayload = (payload) => {
  const paymentEntity = payload?.payload?.payment?.entity || null;
  const orderEntity = payload?.payload?.order?.entity || null;
  const razorpayOrderId = paymentEntity?.order_id || orderEntity?.id || null;
  const razorpayPaymentId = paymentEntity?.id || null;
  return { paymentEntity, orderEntity, razorpayOrderId, razorpayPaymentId };
};

/**
 * Processes Razorpay webhook events securely:
 * 1. Verifies HMAC-SHA256 signature on exact raw body bytes before JSON parsing.
 * 2. Deduplicates atomically using PaymentWebhookEvent ({ provider, eventId } unique).
 * 3. Preserves retry eligibility on transient failures (FAILED -> PROCESSING).
 * 4. Confirms paid orders via shared transactional confirmOnlinePaymentOrder.
 */
export const processRazorpayWebhook = async ({
  rawBodyBuffer,
  signature,
  eventId,
  now = new Date(),
}) => {
  const webhookSecret = getRazorpayWebhookSecret();
  if (!webhookSecret) {
    throw new AppError('Webhook secret is not configured', 503, 'WEBHOOK_NOT_CONFIGURED');
  }

  const validSignature = verifyWebhookSignature({
    rawBodyBuffer,
    signature,
    webhookSecret,
  });

  if (!validSignature) {
    throw new AppError('Invalid webhook signature', 401, 'INVALID_WEBHOOK_SIGNATURE');
  }

  let parsed;
  try {
    parsed = JSON.parse(rawBodyBuffer.toString('utf8'));
  } catch {
    throw new AppError('Malformed webhook JSON payload', 400, 'INVALID_WEBHOOK_PAYLOAD');
  }

  const resolvedEventId = (typeof eventId === 'string' && eventId.trim()) || null;
  if (!resolvedEventId) {
    throw new AppError('x-razorpay-event-id header is required', 400, 'MISSING_WEBHOOK_EVENT_ID');
  }

  const eventType = typeof parsed?.event === 'string' ? parsed.event : 'unknown';
  const { paymentEntity, razorpayOrderId, razorpayPaymentId } =
    extractPaymentRefsFromPayload(parsed);

  // Acquire atomic deduplication lock in PaymentWebhookEvent
  let eventRecord;
  try {
    const created = await PaymentWebhookEvent.create({
      provider: PAYMENT_PROVIDERS.RAZORPAY,
      eventId: resolvedEventId,
      eventType,
      razorpayOrderId,
      razorpayPaymentId,
      status: WEBHOOK_EVENT_STATUSES.PROCESSING,
      receivedAt: now,
      processingStartedAt: now,
    });
    eventRecord = created?.toObject ? created.toObject() : created;
  } catch (err) {
    if (err.code === 11000) {
      const existing = await PaymentWebhookEvent.findOne({
        provider: PAYMENT_PROVIDERS.RAZORPAY,
        eventId: resolvedEventId,
      }).lean();

      if (
        existing &&
        (existing.status === WEBHOOK_EVENT_STATUSES.PROCESSED ||
          existing.status === WEBHOOK_EVENT_STATUSES.IGNORED)
      ) {
        return {
          acknowledged: true,
          duplicate: true,
          status: existing.status,
        };
      }

      if (existing && existing.status === WEBHOOK_EVENT_STATUSES.PROCESSING) {
        const staleCutoff = new Date(now.getTime() - STALE_WEBHOOK_PROCESSING_MS);
        const recovered = await PaymentWebhookEvent.findOneAndUpdate(
          {
            _id: existing._id,
            status: WEBHOOK_EVENT_STATUSES.PROCESSING,
            $or: [
              { processingStartedAt: { $lte: staleCutoff } },
              { processingStartedAt: null, receivedAt: { $lte: staleCutoff } },
            ],
          },
          {
            $set: {
              processingStartedAt: now,
              failureCode: null,
              failureReason: null,
            },
          },
          { returnDocument: 'after' },
        ).lean();

        if (!recovered) {
          return {
            acknowledged: true,
            duplicate: true,
            status: existing.status,
          };
        }
        eventRecord = recovered;
      } else if (existing && existing.status === WEBHOOK_EVENT_STATUSES.FAILED) {
        const reacquired = await PaymentWebhookEvent.findOneAndUpdate(
          { _id: existing._id, status: WEBHOOK_EVENT_STATUSES.FAILED },
          {
            $set: {
              status: WEBHOOK_EVENT_STATUSES.PROCESSING,
              failureCode: null,
              failureReason: null,
            },
          },
          { returnDocument: 'after' },
        ).lean();
        if (!reacquired) {
          return { acknowledged: true, duplicate: true, status: WEBHOOK_EVENT_STATUSES.PROCESSING };
        }
        eventRecord = reacquired;
      } else {
        throw err;
      }
    } else {
      throw err;
    }
  }

  try {
    if (!SUPPORTED_WEBHOOK_EVENTS.has(eventType)) {
      await PaymentWebhookEvent.findOneAndUpdate(
        { _id: eventRecord._id },
        { $set: { status: WEBHOOK_EVENT_STATUSES.IGNORED, processedAt: new Date() } },
      );
      return { acknowledged: true, ignored: true, eventType };
    }

    if (!razorpayOrderId) {
      await PaymentWebhookEvent.findOneAndUpdate(
        { _id: eventRecord._id },
        { $set: { status: WEBHOOK_EVENT_STATUSES.IGNORED, processedAt: new Date() } },
      );
      return { acknowledged: true, ignored: true, reason: 'NO_ORDER_REFERENCE' };
    }

    const payment = await Payment.findOne({ razorpayOrderId }).lean();
    if (!payment) {
      await PaymentWebhookEvent.findOneAndUpdate(
        { _id: eventRecord._id },
        { $set: { status: WEBHOOK_EVENT_STATUSES.IGNORED, processedAt: new Date() } },
      );
      return { acknowledged: true, ignored: true, reason: 'UNKNOWN_PROVIDER_ORDER' };
    }

    if (eventType === 'payment.authorized') {
      await Payment.findOneAndUpdate(
        {
          _id: payment._id,
          providerPaymentStatus: {
            $nin: [PROVIDER_PAYMENT_STATUSES.CAPTURED, PROVIDER_PAYMENT_STATUSES.REFUNDED],
          },
        },
        { $set: { providerPaymentStatus: PROVIDER_PAYMENT_STATUSES.AUTHORIZED } },
      );
      await PaymentWebhookEvent.findOneAndUpdate(
        { _id: eventRecord._id },
        { $set: { status: WEBHOOK_EVENT_STATUSES.PROCESSED, processedAt: new Date() } },
      );
      return { acknowledged: true, status: 'AUTHORIZED' };
    }

    if (eventType === 'payment.failed') {
      // Never overwrite a CAPTURED payment with a late/out-of-order failed event
      await Payment.findOneAndUpdate(
        {
          _id: payment._id,
          providerPaymentStatus: {
            $nin: [PROVIDER_PAYMENT_STATUSES.CAPTURED, PROVIDER_PAYMENT_STATUSES.REFUNDED],
          },
        },
        {
          $set: {
            lastFailedPaymentId: razorpayPaymentId,
            failureCode: paymentEntity?.error_code || 'PAYMENT_FAILED',
            failureReason: String(paymentEntity?.error_description || 'Payment failed').slice(
              0,
              300,
            ),
          },
        },
      );
      await PaymentWebhookEvent.findOneAndUpdate(
        { _id: eventRecord._id },
        { $set: { status: WEBHOOK_EVENT_STATUSES.PROCESSED, processedAt: new Date() } },
      );
      return { acknowledged: true, status: 'PAYMENT_FAILED_RECORDED' };
    }

    // payment.captured or order.paid
    if (!razorpayPaymentId) {
      await PaymentWebhookEvent.findOneAndUpdate(
        { _id: eventRecord._id },
        { $set: { status: WEBHOOK_EVENT_STATUSES.IGNORED, processedAt: new Date() } },
      );
      return { acknowledged: true, ignored: true, reason: 'NO_PAYMENT_ID' };
    }

    const amount = paymentEntity?.amount;
    const currency = paymentEntity?.currency || PAYMENT_CURRENCY;

    const confirmRes = await confirmOnlinePaymentOrder({
      orderId: payment.order,
      paymentId: payment._id,
      razorpayOrderId,
      razorpayPaymentId,
      amount,
      currency,
      signatureVerified: true,
      actorType: 'webhook',
      actorId: null,
      webhookEventId: resolvedEventId,
      now,
    });

    return {
      acknowledged: true,
      status: confirmRes.status,
      orderId: payment.order.toString(),
    };
  } catch (err) {
    await PaymentWebhookEvent.findOneAndUpdate(
      { _id: eventRecord._id },
      {
        $set: {
          status: WEBHOOK_EVENT_STATUSES.FAILED,
          failureCode: err.code || 'WEBHOOK_PROCESSING_FAILED',
          failureReason: String(err.message || 'Webhook processing error').slice(0, 300),
        },
      },
    );
    throw err;
  }
};

export default {
  processRazorpayWebhook,
};
