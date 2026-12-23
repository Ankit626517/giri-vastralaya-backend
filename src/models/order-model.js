import mongoose from 'mongoose';

import {
  IMMUTABLE_ORDER_FIELDS,
  ORDER_ACTOR_TYPES,
  ORDER_CURRENCY,
  ORDER_NUMBER_REGEX,
  ORDER_STATUS_VALUES,
  PAYMENT_METHOD_VALUES,
  PAYMENT_STATUS_VALUES,
  SHIPMENT_CORRECTION_REASON_MAX_LENGTH,
  SHIPMENT_COURIER_MAX_LENGTH,
  SHIPMENT_TRACKING_NUMBER_MAX_LENGTH,
  SHIPMENT_TRACKING_URL_MAX_LENGTH,
} from '../constants/order-constants.js';
import { COUPON_TYPE_VALUES } from '../constants/coupon-constants.js';
import { DELIVERY_TYPE_VALUES } from '../constants/shipping-constants.js';
import { TAX_PRICING_MODES } from '../constants/store-settings-constants.js';
import { AppError } from '../utils/app-error.js';

const { Schema, model } = mongoose;

const safeNonNegIntValidator = {
  validator: (v) => Number.isSafeInteger(v) && v >= 0,
  message: 'Monetary value must be a non-negative safe integer in paise',
};

const nullableSafeNonNegIntValidator = {
  validator: (v) => v === null || v === undefined || (Number.isSafeInteger(v) && v >= 0),
  message: 'Monetary value must be null or a non-negative safe integer in paise',
};

const customerSnapshotSchema = new Schema(
  {
    name: { type: String, required: true, trim: true, maxlength: 100 },
    email: { type: String, required: true, trim: true, lowercase: true, maxlength: 254 },
    phone: { type: String, trim: true, default: null },
  },
  { _id: false },
);

const addressSnapshotSchema = new Schema(
  {
    name: { type: String, required: true, trim: true, maxlength: 100 },
    phone: { type: String, required: true, trim: true, maxlength: 20 },
    alternatePhone: { type: String, trim: true, default: null },
    line1: { type: String, required: true, trim: true, maxlength: 200 },
    line2: { type: String, trim: true, default: null },
    landmark: { type: String, trim: true, default: null },
    city: { type: String, required: true, trim: true, maxlength: 100 },
    state: { type: String, required: true, trim: true, maxlength: 100 },
    pincode: { type: String, required: true, trim: true, maxlength: 10 },
    countryCode: { type: String, required: true, trim: true, default: 'IN' },
    type: { type: String, trim: true, default: 'home' },
  },
  { _id: false },
);

const orderItemSchema = new Schema(
  {
    product: { type: Schema.Types.ObjectId, ref: 'Product', required: true },
    variantId: { type: Schema.Types.ObjectId, required: true },
    title: { type: String, required: true, trim: true, maxlength: 200 },
    slug: { type: String, trim: true, default: null },
    sku: { type: String, required: true, trim: true, uppercase: true, maxlength: 50 },
    variantAttributes: {
      color: { type: String, trim: true, default: null },
      size: { type: String, trim: true, default: null },
      colorHex: { type: String, trim: true, default: null },
    },
    imageKey: { type: String, trim: true, default: null },
    quantity: {
      type: Number,
      required: true,
      min: 1,
      validate: { validator: Number.isInteger, message: 'Quantity must be an integer >= 1' },
    },
    unitMrp: { type: Number, required: true, validate: safeNonNegIntValidator },
    unitSalePrice: { type: Number, required: true, min: 1, validate: safeNonNegIntValidator },
    lineMrpTotal: { type: Number, required: true, validate: safeNonNegIntValidator },
    lineMerchandiseSubtotal: { type: Number, required: true, validate: safeNonNegIntValidator },
    productDiscount: { type: Number, required: true, validate: safeNonNegIntValidator },
    allocatedCouponDiscount: {
      type: Number,
      required: true,
      default: 0,
      validate: safeNonNegIntValidator,
    },
    taxableValue: { type: Number, default: 0, validate: safeNonNegIntValidator },
    taxAmount: { type: Number, required: true, default: 0, validate: safeNonNegIntValidator },
    cgstAmount: { type: Number, default: 0, validate: safeNonNegIntValidator },
    sgstAmount: { type: Number, default: 0, validate: safeNonNegIntValidator },
    igstAmount: { type: Number, default: 0, validate: safeNonNegIntValidator },
    gstPercent: { type: Number, default: null },
    hsnCode: { type: String, trim: true, default: null },
    finalLineAmount: { type: Number, required: true, validate: safeNonNegIntValidator },
  },
  { _id: true },
);

const pricingSnapshotSchema = new Schema(
  {
    mrpTotal: { type: Number, required: true, validate: safeNonNegIntValidator },
    productDiscount: { type: Number, required: true, validate: safeNonNegIntValidator },
    merchandiseSubtotal: { type: Number, required: true, validate: safeNonNegIntValidator },
    couponDiscount: { type: Number, required: true, validate: safeNonNegIntValidator },
    discountedSubtotal: { type: Number, required: true, validate: safeNonNegIntValidator },
    baseShippingCharge: { type: Number, required: true, validate: safeNonNegIntValidator },
    shippingDiscount: { type: Number, required: true, validate: safeNonNegIntValidator },
    shippingCharge: { type: Number, required: true, validate: safeNonNegIntValidator },
    codCharge: { type: Number, required: true, validate: safeNonNegIntValidator },
    additionalTax: { type: Number, required: true, validate: safeNonNegIntValidator },
    grandTotal: { type: Number, required: true, validate: safeNonNegIntValidator },
    totalSavings: { type: Number, required: true, validate: safeNonNegIntValidator },
    currency: { type: String, required: true, enum: [ORDER_CURRENCY], default: ORDER_CURRENCY },
    taxMode: { type: String, required: true, enum: TAX_PRICING_MODES },
  },
  { _id: false },
);

const couponSnapshotSchema = new Schema(
  {
    coupon: { type: Schema.Types.ObjectId, ref: 'Coupon', required: true },
    code: { type: String, required: true, trim: true, uppercase: true },
    type: { type: String, required: true, enum: COUPON_TYPE_VALUES },
    value: { type: Number, required: true, validate: safeNonNegIntValidator },
    discountAmount: { type: Number, required: true, validate: safeNonNegIntValidator },
  },
  { _id: false },
);

const shippingSnapshotSchema = new Schema(
  {
    shippingRate: { type: Schema.Types.ObjectId, ref: 'ShippingRate', required: true },
    shippingZone: { type: Schema.Types.ObjectId, ref: 'ShippingZone', default: null },
    zoneCode: { type: String, required: true, trim: true },
    rateCode: { type: String, required: true, trim: true },
    deliveryMethodName: { type: String, required: true, trim: true },
    deliveryType: { type: String, required: true, enum: DELIVERY_TYPE_VALUES },
    shippingCharge: { type: Number, required: true, validate: safeNonNegIntValidator },
    minDeliveryDays: { type: Number, required: true, min: 0 },
    maxDeliveryDays: { type: Number, required: true, min: 0 },
    freeShippingApplied: { type: Boolean, required: true, default: false },
  },
  { _id: false },
);

const policySnapshotSchema = new Schema(
  {
    allowCancellation: { type: Boolean, required: true },
    returnEnabled: { type: Boolean, required: true },
    returnWindowDays: { type: Number, required: true, min: 0 },
    exchangeEnabled: { type: Boolean, required: true },
    exchangeWindowDays: { type: Number, required: true, min: 0 },
    taxPricingMode: { type: String, required: true, enum: TAX_PRICING_MODES },
  },
  { _id: false },
);

const statusHistoryEntrySchema = new Schema(
  {
    previousStatus: { type: String, enum: [...ORDER_STATUS_VALUES, null], default: null },
    newStatus: { type: String, required: true, enum: ORDER_STATUS_VALUES },
    actorType: { type: String, required: true, enum: ORDER_ACTOR_TYPES },
    actorId: { type: Schema.Types.ObjectId, ref: 'User', default: null },
    reason: { type: String, trim: true, maxlength: 500, default: '' },
    timestamp: { type: Date, required: true, default: Date.now },
  },
  { _id: true },
);

const cancellationSchema = new Schema(
  {
    reason: { type: String, trim: true, maxlength: 500, default: null },
    reasonCode: { type: String, trim: true, maxlength: 64, default: null },
    reasonNote: { type: String, trim: true, maxlength: 500, default: null },
    previousStatus: { type: String, enum: [...ORDER_STATUS_VALUES, null], default: null },
    source: { type: String, trim: true, maxlength: 32, default: null },
    cancelledBy: { type: Schema.Types.ObjectId, ref: 'User', default: null },
    cancelledByActorType: { type: String, enum: [...ORDER_ACTOR_TYPES, null], default: null },
    cancelledAt: { type: Date, default: null },
    inventoryRestorationId: {
      type: Schema.Types.ObjectId,
      ref: 'InventoryRestoration',
      default: null,
    },
    refundObligationId: {
      type: Schema.Types.ObjectId,
      ref: 'RefundObligation',
      default: null,
    },
  },
  { _id: false },
);

const shipmentCorrectionEntrySchema = new Schema(
  {
    changedFields: { type: [String], required: true, default: [] },
    reason: {
      type: String,
      required: true,
      trim: true,
      maxlength: SHIPMENT_CORRECTION_REASON_MAX_LENGTH,
    },
    updatedBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    updatedAt: { type: Date, required: true, default: Date.now },
  },
  { _id: true },
);

const shipmentSchema = new Schema(
  {
    courierName: {
      type: String,
      required: true,
      trim: true,
      maxlength: SHIPMENT_COURIER_MAX_LENGTH,
    },
    trackingNumber: {
      type: String,
      required: true,
      trim: true,
      maxlength: SHIPMENT_TRACKING_NUMBER_MAX_LENGTH,
    },
    trackingUrl: {
      type: String,
      trim: true,
      maxlength: SHIPMENT_TRACKING_URL_MAX_LENGTH,
      default: null,
    },
    estimatedDeliveryDate: {
      type: String,
      trim: true,
      match: [/^\d{4}-\d{2}-\d{2}$/, 'estimatedDeliveryDate must be YYYY-MM-DD'],
      default: null,
    },
    shippedAt: { type: Date, required: true },
    shippedBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    updatedAt: { type: Date, required: true },
    updatedBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    correctionHistory: {
      type: [shipmentCorrectionEntrySchema],
      default: [],
    },
  },
  { _id: false },
);

const orderSchema = new Schema(
  {
    orderNumber: {
      type: String,
      required: true,
      immutable: true,
      match: [ORDER_NUMBER_REGEX, 'Invalid order number format'],
    },
    user: {
      type: Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      immutable: true,
    },
    currency: {
      type: String,
      required: true,
      enum: [ORDER_CURRENCY],
      default: ORDER_CURRENCY,
      immutable: true,
    },
    status: {
      type: String,
      required: true,
      enum: ORDER_STATUS_VALUES,
    },
    paymentStatus: {
      type: String,
      required: true,
      enum: PAYMENT_STATUS_VALUES,
    },
    paymentMethod: {
      type: String,
      required: true,
      enum: PAYMENT_METHOD_VALUES,
      immutable: true,
    },
    customerSnapshot: {
      type: customerSnapshotSchema,
      required: true,
      immutable: true,
    },
    shippingAddressSnapshot: {
      type: addressSnapshotSchema,
      required: true,
      immutable: true,
    },
    billingAddressSnapshot: {
      type: addressSnapshotSchema,
      default: null,
      immutable: true,
    },
    taxSnapshot: {
      type: Schema.Types.Mixed,
      default: null,
      immutable: true,
    },
    items: {
      type: [orderItemSchema],
      required: true,
      immutable: true,
      validate: {
        validator: (arr) => Array.isArray(arr) && arr.length > 0,
        message: 'Order must contain at least one item',
      },
    },
    pricingSnapshot: {
      type: pricingSnapshotSchema,
      required: true,
      immutable: true,
    },
    couponSnapshot: {
      type: couponSnapshotSchema,
      default: null,
      immutable: true,
    },
    shippingSnapshot: {
      type: shippingSnapshotSchema,
      required: true,
      immutable: true,
    },
    policySnapshot: {
      type: policySnapshotSchema,
      required: true,
      immutable: true,
    },
    cancellation: {
      type: cancellationSchema,
      default: () => ({}),
    },
    shipment: {
      type: shipmentSchema,
      default: null,
    },
    invoice: {
      invoiceId: { type: Schema.Types.ObjectId, ref: 'Invoice', default: null },
      invoiceNumber: { type: String, trim: true, default: null },
      issuedAt: { type: Date, default: null },
    },
    statusHistory: {
      type: [statusHistoryEntrySchema],
      required: true,
      default: [],
    },
    refundedAmount: {
      type: Number,
      default: 0,
      validate: nullableSafeNonNegIntValidator,
    },
    reservationExpiresAt: {
      type: Date,
      default: null,
    },
  },
  {
    timestamps: true,
    collection: 'orders',
    autoIndex: false,
    autoCreate: false,
  },
);

const assertNoImmutableUpdate = function () {
  const update = this.getUpdate() || {};
  const checkPaths = [];

  for (const op of ['$set', '$unset', '$inc', '$push', '$pull', '$addToSet']) {
    if (update[op] && typeof update[op] === 'object') {
      checkPaths.push(...Object.keys(update[op]));
    }
  }
  for (const key of Object.keys(update)) {
    if (!key.startsWith('$')) checkPaths.push(key);
  }

  for (const path of checkPaths) {
    const rootField = path.split('.')[0];
    if (IMMUTABLE_ORDER_FIELDS.includes(rootField)) {
      throw new AppError(
        `Order field '${rootField}' is immutable and cannot be modified after creation`,
        400,
        'IMMUTABLE_ORDER_FIELD',
      );
    }
  }
};

orderSchema.pre('findOneAndUpdate', assertNoImmutableUpdate);
orderSchema.pre('updateOne', assertNoImmutableUpdate);
orderSchema.pre('updateMany', assertNoImmutableUpdate);

const rejectOrderReplacement = function () {
  throw new AppError(
    'Order replacement operations are prohibited to protect immutable purchase snapshots',
    400,
    'IMMUTABLE_ORDER_FIELD',
  );
};

orderSchema.pre('replaceOne', rejectOrderReplacement);
orderSchema.pre('findOneAndReplace', rejectOrderReplacement);

orderSchema.index({ orderNumber: 1 }, { unique: true });
orderSchema.index({ user: 1, createdAt: -1 });
orderSchema.index({ status: 1, createdAt: -1 });
orderSchema.index({ paymentStatus: 1, createdAt: -1 });
orderSchema.index({ status: 1, reservationExpiresAt: 1 });

const Order = mongoose.models.Order || model('Order', orderSchema);

Order.bulkWrite = () => {
  throw new AppError(
    'Bulk write operations on orders are prohibited to protect immutable purchase snapshots',
    400,
    'IMMUTABLE_ORDER_FIELD',
  );
};

export default Order;
