import mongoose from 'mongoose';

const { Schema, model } = mongoose;

const couponUserCounterSchema = new Schema(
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
    activeCount: {
      type: Number,
      required: true,
      default: 0,
      min: [0, 'Active coupon usage count cannot be negative'],
      validate: {
        validator: Number.isInteger,
        message: 'Active coupon usage count must be an integer',
      },
    },
  },
  {
    timestamps: true,
    collection: 'coupon_user_counters',
    autoIndex: false,
    autoCreate: false,
  },
);

couponUserCounterSchema.index({ coupon: 1, user: 1 }, { unique: true });

const CouponUserCounter =
  mongoose.models.CouponUserCounter || model('CouponUserCounter', couponUserCounterSchema);

export default CouponUserCounter;
