import mongoose from 'mongoose';

import {
  ACTIVE_OR_UNRESOLVED_INITIATION_STATES,
  MIN_RAZORPAY_INR_AMOUNT_PAISE,
  PAYMENT_CURRENCY,
  PAYMENT_INITIATION_STATE_VALUES,
  PAYMENT_PROVIDER_VALUES,
  PAYMENT_PROVIDERS,
  PROVIDER_PAYMENT_STATUSES,
  PROVIDER_PAYMENT_STATUS_VALUES,
  RAZORPAY_RECEIPT_MAX_LENGTH,
} from '../constants/payment-constants.js';

const { Schema, model } = mongoose;

const paymentSchema = new Schema(
  {
    order: {
      type: Schema.Types.ObjectId,
      ref: 'Order',
      required: true,
      immutable: true,
    },
    user: {
      type: Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      immutable: true,
    },
    provider: {
      type: String,
      enum: PAYMENT_PROVIDER_VALUES,
      default: PAYMENT_PROVIDERS.RAZORPAY,
      required: true,
      immutable: true,
    },
    attemptId: {
      type: String,
      required: true,
      trim: true,
      immutable: true,
    },
    receipt: {
      type: String,
      required: true,
      trim: true,
      maxlength: RAZORPAY_RECEIPT_MAX_LENGTH,
      immutable: true,
    },
    amount: {
      type: Number,
      required: true,
      immutable: true,
      validate: {
        validator: (v) => Number.isSafeInteger(v) && v >= MIN_RAZORPAY_INR_AMOUNT_PAISE,
        message: `Amount must be a safe integer >= ${MIN_RAZORPAY_INR_AMOUNT_PAISE} paise`,
      },
    },
    currency: {
      type: String,
      enum: [PAYMENT_CURRENCY],
      default: PAYMENT_CURRENCY,
      required: true,
      immutable: true,
    },
    initiationStatus: {
      type: String,
      enum: PAYMENT_INITIATION_STATE_VALUES,
      required: true,
    },
    providerPaymentStatus: {
      type: String,
      enum: PROVIDER_PAYMENT_STATUS_VALUES,
      default: PROVIDER_PAYMENT_STATUSES.NONE,
      required: true,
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
    signatureVerified: {
      type: Boolean,
      default: false,
      required: true,
    },
    reconciliationRequired: {
      type: Boolean,
      default: false,
      required: true,
    },
    reconciliationReason: {
      type: String,
      trim: true,
      maxlength: 200,
      default: null,
    },
    lastFailedPaymentId: {
      type: String,
      trim: true,
      default: null,
    },
    latePaymentId: {
      type: String,
      trim: true,
      default: null,
    },
    latePaymentAmount: {
      type: Number,
      default: null,
    },
    conflictingPaymentIds: {
      type: [String],
      default: [],
    },
    capturedPayments: {
      type: [
        new Schema(
          {
            razorpayPaymentId: { type: String, required: true, trim: true },
            amount: { type: Number, required: true },
            currency: { type: String, required: true, default: PAYMENT_CURRENCY },
            capturedAt: { type: Date, required: true },
            source: { type: String, trim: true, default: 'unknown' },
            recordedAt: { type: Date, default: Date.now },
          },
          { _id: false },
        ),
      ],
      default: [],
    },
    capturedAt: {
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
    providerOrderCreatedAt: {
      type: Date,
      default: null,
    },
  },
  {
    timestamps: true,
    collection: 'payments',
    autoIndex: false,
    autoCreate: false,
  },
);

paymentSchema.index({ attemptId: 1 }, { unique: true });
paymentSchema.index({ receipt: 1 }, { unique: true });
paymentSchema.index(
  { razorpayOrderId: 1 },
  {
    unique: true,
    partialFilterExpression: { razorpayOrderId: { $type: 'string' } },
  },
);
paymentSchema.index(
  { razorpayPaymentId: 1 },
  {
    unique: true,
    partialFilterExpression: { razorpayPaymentId: { $type: 'string' } },
  },
);
paymentSchema.index(
  { order: 1 },
  {
    unique: true,
    partialFilterExpression: {
      initiationStatus: { $in: ACTIVE_OR_UNRESOLVED_INITIATION_STATES },
    },
  },
);
paymentSchema.index({ order: 1, createdAt: -1 });
paymentSchema.index({ user: 1, createdAt: -1 });

const Payment = mongoose.models.Payment || model('Payment', paymentSchema);

export default Payment;
