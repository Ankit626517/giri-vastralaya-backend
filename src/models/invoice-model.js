import mongoose from 'mongoose';

import {
  ORDER_CURRENCY,
  PAYMENT_METHOD_VALUES,
  PAYMENT_STATUS_VALUES,
} from '../constants/order-constants.js';
import {
  INVOICE_DOCUMENT_TYPE_VALUES,
  INVOICE_GENERATION_STATUSES,
  INVOICE_GENERATION_STATUS_VALUES,
  INVOICE_NUMBER_REGEX,
  INVOICE_TEMPLATE_VERSION,
  MAX_INVOICE_PDF_BYTES,
} from '../constants/tax-constants.js';
import { AppError } from '../utils/app-error.js';

const { Schema, model } = mongoose;

const safeNonNegInt = {
  validator: (v) => Number.isSafeInteger(v) && v >= 0,
  message: 'Monetary value must be a non-negative safe integer in paise',
};

const invoiceSchema = new Schema(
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
    invoiceNumber: {
      type: String,
      required: true,
      trim: true,
      immutable: true,
      match: [INVOICE_NUMBER_REGEX, 'Invalid invoice number format'],
    },
    financialYear: {
      type: String,
      required: true,
      trim: true,
      immutable: true,
      match: [/^\d{2}-\d{2}$/, 'Invalid financialYear format (YY-YY)'],
    },
    documentType: {
      type: String,
      required: true,
      enum: INVOICE_DOCUMENT_TYPE_VALUES,
    },
    currency: {
      type: String,
      required: true,
      enum: [ORDER_CURRENCY],
      default: ORDER_CURRENCY,
      immutable: true,
    },
    generationStatus: {
      type: String,
      required: true,
      enum: INVOICE_GENERATION_STATUS_VALUES,
      default: INVOICE_GENERATION_STATUSES.PENDING,
    },
    sellerSnapshot: {
      type: Schema.Types.Mixed,
      required: true,
    },
    customerSnapshot: {
      type: Schema.Types.Mixed,
      required: true,
    },
    billingAddressSnapshot: {
      type: Schema.Types.Mixed,
      required: true,
    },
    shippingAddressSnapshot: {
      type: Schema.Types.Mixed,
      required: true,
    },
    itemsSnapshot: {
      type: [Schema.Types.Mixed],
      required: true,
    },
    pricingSnapshot: {
      type: Schema.Types.Mixed,
      required: true,
    },
    taxSnapshot: {
      type: Schema.Types.Mixed,
      required: true,
    },
    paymentSnapshot: {
      method: { type: String, required: true, enum: PAYMENT_METHOD_VALUES },
      statusAtIssuance: { type: String, required: true, enum: PAYMENT_STATUS_VALUES },
      grandTotal: { type: Number, required: true, validate: safeNonNegInt },
    },
    issuedAt: {
      type: Date,
      default: null,
    },
    pdfObjectKey: {
      type: String,
      trim: true,
      default: null,
    },
    pdfChecksum: {
      type: String,
      trim: true,
      default: null,
    },
    pdfSizeBytes: {
      type: Number,
      default: null,
      min: 1,
      max: MAX_INVOICE_PDF_BYTES,
    },
    templateVersion: {
      type: String,
      required: true,
      default: INVOICE_TEMPLATE_VERSION,
    },
    generationAttempts: {
      type: Number,
      required: true,
      default: 0,
      min: 0,
    },
    lastFailureCode: {
      type: String,
      trim: true,
      maxlength: 100,
      default: null,
    },
    lastFailureReason: {
      type: String,
      trim: true,
      maxlength: 500,
      default: null,
    },
    workerLockId: {
      type: String,
      trim: true,
      default: null,
    },
    generationStartedAt: {
      type: Date,
      default: null,
    },
    generationCompletedAt: {
      type: Date,
      default: null,
    },
    isVoided: {
      type: Boolean,
      required: true,
      default: false,
    },
    voidedAt: {
      type: Date,
      default: null,
    },
    voidedBy: {
      type: Schema.Types.ObjectId,
      ref: 'User',
      default: null,
    },
    voidedByType: {
      type: String,
      trim: true,
      maxlength: 32,
      default: null,
    },
    voidReason: {
      type: String,
      trim: true,
      maxlength: 500,
      default: null,
    },
    voidSource: {
      type: String,
      trim: true,
      maxlength: 32,
      default: null,
    },
    cancellationOrderId: {
      type: Schema.Types.ObjectId,
      ref: 'Order',
      default: null,
    },
  },
  {
    timestamps: true,
    collection: 'invoices',
    autoIndex: false,
    autoCreate: false,
  },
);

const rejectHardDelete = function () {
  throw new AppError(
    'Invoices cannot be hard-deleted to preserve financial audit integrity',
    403,
    'INVOICE_IMMUTABLE',
  );
};

invoiceSchema.pre('deleteOne', rejectHardDelete);
invoiceSchema.pre('deleteMany', rejectHardDelete);
invoiceSchema.pre('findOneAndDelete', rejectHardDelete);
invoiceSchema.pre('replaceOne', rejectHardDelete);
invoiceSchema.pre('findOneAndReplace', rejectHardDelete);

invoiceSchema.index({ order: 1 }, { unique: true });
invoiceSchema.index({ invoiceNumber: 1 }, { unique: true });
invoiceSchema.index({ generationStatus: 1, generationStartedAt: 1 });
invoiceSchema.index({ user: 1, issuedAt: -1 });

const Invoice = mongoose.models.Invoice || model('Invoice', invoiceSchema);

export default Invoice;
