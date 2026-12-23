import mongoose from 'mongoose';

import {
  COUPON_USAGE_STATUSES,
  COUPON_USAGE_STATUS_VALUES,
} from '../constants/coupon-constants.js';

const { Schema, model } = mongoose;

const couponUsageSchema = new Schema(
  {
    coupon: {
      type: Schema.Types.ObjectId,
      ref: 'Coupon',
      required: true,
    },
    user: {
      type: Schema.Types.ObjectId,
      ref: 'User',
      required: true,
    },
    order: {
      type: Schema.Types.ObjectId,
      ref: 'Order',
      required: true,
    },
    status: {
      type: String,
      enum: COUPON_USAGE_STATUS_VALUES,
      default: COUPON_USAGE_STATUSES.REDEEMED,
      required: true,
    },
    expiresAt: {
      type: Date,
      default: null,
    },
    reservedAt: {
      type: Date,
      default: null,
    },
    redeemedAt: {
      type: Date,
      default: null,
    },
    releasedAt: {
      type: Date,
      default: null,
    },
    expiredAt: {
      type: Date,
      default: null,
    },
    reversedAt: {
      type: Date,
      default: null,
    },
    releaseReason: {
      type: String,
      trim: true,
      maxlength: 200,
      default: null,
    },
    reversalReason: {
      type: String,
      trim: true,
      maxlength: 200,
      default: null,
    },
  },
  {
    timestamps: true,
    collection: 'coupon_usages',
    autoIndex: false,
    autoCreate: false,
  },
);

// Supports coupon-level usage count and per-user usage count lookups
couponUsageSchema.index({ coupon: 1, user: 1, createdAt: -1 });
// Enforces idempotent redemption per coupon + order in Phase B-4
couponUsageSchema.index({ coupon: 1, order: 1 }, { unique: true });
// Supports coordinated expiry sweeps of pending reservations
couponUsageSchema.index({ status: 1, expiresAt: 1 });

const CouponUsage = mongoose.models.CouponUsage || model('CouponUsage', couponUsageSchema);

export default CouponUsage;
