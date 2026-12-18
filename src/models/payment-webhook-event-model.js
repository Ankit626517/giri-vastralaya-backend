import mongoose from 'mongoose';

import { PAYMENT_PROVIDER_VALUES, PAYMENT_PROVIDERS } from '../constants/payment-constants.js';

const { Schema, model } = mongoose;

export const WEBHOOK_EVENT_STATUSES = {
  PROCESSING: 'PROCESSING',
  PROCESSED: 'PROCESSED',
  IGNORED: 'IGNORED',
  FAILED: 'FAILED',
};

const paymentWebhookEventSchema = new Schema(
  {
    provider: {
      type: String,
      enum: PAYMENT_PROVIDER_VALUES,
      default: PAYMENT_PROVIDERS.RAZORPAY,
      required: true,
      immutable: true,
    },
    eventId: {
      type: String,
      required: true,
      trim: true,
      maxlength: 128,
      immutable: true,
    },
    eventType: {
      type: String,
      required: true,
      trim: true,
      maxlength: 100,
    },
    razorpayOrderId: {
      type: String,
      trim: true,
      default: null,
    },
    razorpayPaymentId: {
      type: String,
      trim: true,
      default: null,
    },
    status: {
      type: String,
      enum: Object.values(WEBHOOK_EVENT_STATUSES),
      default: WEBHOOK_EVENT_STATUSES.PROCESSING,
      required: true,
    },
    receivedAt: {
      type: Date,
      default: Date.now,
      required: true,
    },
    processingStartedAt: {
      type: Date,
      default: Date.now,
    },
    processedAt: {
      type: Date,
      default: null,
    },
    failureCode: {
      type: String,
      trim: true,
      maxlength: 100,
      default: null,
    },
    failureReason: {
      type: String,
      trim: true,
      maxlength: 500,
      default: null,
    },
  },
  {
    timestamps: true,
    collection: 'payment_webhook_events',
    autoIndex: false,
    autoCreate: false,
  },
);

paymentWebhookEventSchema.index({ provider: 1, eventId: 1 }, { unique: true });
paymentWebhookEventSchema.index({ status: 1, receivedAt: -1 });

const PaymentWebhookEvent =
  mongoose.models.PaymentWebhookEvent || model('PaymentWebhookEvent', paymentWebhookEventSchema);

export default PaymentWebhookEvent;
