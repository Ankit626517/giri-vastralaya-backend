import mongoose from 'mongoose';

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

const CouponUsage = mongoose.models.CouponUsage || model('CouponUsage', couponUsageSchema);

export default CouponUsage;
