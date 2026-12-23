import mongoose from 'mongoose';

import {
  REFUND_OBLIGATION_SOURCES,
  REFUND_OBLIGATION_SOURCE_VALUES,
  REFUND_OBLIGATION_STATUSES,
  REFUND_OBLIGATION_STATUS_VALUES,
  REFUND_OBLIGATION_TYPES,
  REFUND_OBLIGATION_TYPE_VALUES,
} from '../constants/cancellation-constants.js';
import { ORDER_CURRENCY } from '../constants/order-constants.js';
import { PAYMENT_PROVIDERS, PAYMENT_PROVIDER_VALUES } from '../constants/payment-constants.js';

const { Schema, model } = mongoose;

const safeNonNegInt = {
  validator: (v) => Number.isSafeInteger(v) && v >= 0,
  message: 'Monetary value must be a non-negative safe integer in paise',
};

const refundObligationSchema = new Schema(
  {
    order: {
      type: Schema.Types.ObjectId,
      ref: 'Order',
      required: true,
      immutable: true,
    },
    orderNumber: {
      type: String,
      required: true,
      trim: true,
      immutable: true,
    },
    user: {
      type: Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      immutable: true,
    },
    payment: {
      type: Schema.Types.ObjectId,
      ref: 'Payment',
      default: null,
      immutable: true,
    },
    provider: {
      type: String,
      enum: PAYMENT_PROVIDER_VALUES,
      default: PAYMENT_PROVIDERS.RAZORPAY,
      required: true,
      immutable: true,
    },
    providerPaymentId: {
      type: String,
      trim: true,
      default: null,
      immutable: true,
    },
    currency: {
      type: String,
      enum: [ORDER_CURRENCY],
      default: ORDER_CURRENCY,
      required: true,
      immutable: true,
    },
    capturedAmount: {
      type: Number,
      required: true,
      validate: safeNonNegInt,
      immutable: true,
    },
    previouslyRefundedAmount: {
      type: Number,
      required: true,
      default: 0,
      validate: safeNonNegInt,
      immutable: true,
    },
    outstandingRefundAmount: {
      type: Number,
      required: true,
      validate: safeNonNegInt,
    },
    obligationType: {
      type: String,
      required: true,
      enum: REFUND_OBLIGATION_TYPE_VALUES,
      default: REFUND_OBLIGATION_TYPES.ORDER_CANCELLATION,
      immutable: true,
    },
    source: {
      type: String,
      required: true,
      enum: REFUND_OBLIGATION_SOURCE_VALUES,
      default: REFUND_OBLIGATION_SOURCES.CUSTOMER_CANCELLATION,
      immutable: true,
    },
    status: {
      type: String,
      required: true,
      enum: REFUND_OBLIGATION_STATUS_VALUES,
      default: REFUND_OBLIGATION_STATUSES.PENDING_INITIATION,
    },
    reconciliationRequired: {
      type: Boolean,
      required: true,
      default: false,
    },
    reconciliationReason: {
      type: String,
      trim: true,
      maxlength: 300,
      default: null,
    },
    cancellationOrderId: {
      type: Schema.Types.ObjectId,
      ref: 'Order',
      default: null,
      immutable: true,
    },
    dedupKey: {
      type: String,
      required: true,
      trim: true,
      maxlength: 200,
      immutable: true,
    },
  },
  {
    timestamps: true,
    collection: 'refund_obligations',
    autoIndex: false,
    autoCreate: false,
  },
);

refundObligationSchema.index({ dedupKey: 1 }, { unique: true });
refundObligationSchema.index({ order: 1, createdAt: -1 });
refundObligationSchema.index({ user: 1, createdAt: -1 });
refundObligationSchema.index({ status: 1, createdAt: -1 });

const RefundObligation =
  mongoose.models.RefundObligation || model('RefundObligation', refundObligationSchema);

export default RefundObligation;
