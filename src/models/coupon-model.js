import mongoose from 'mongoose';

import {
  COUPON_CODE_MAX_LENGTH,
  COUPON_CODE_MIN_LENGTH,
  COUPON_CODE_REGEX,
  COUPON_DESCRIPTION_MAX_LENGTH,
  COUPON_NAME_MAX_LENGTH,
  COUPON_NAME_MIN_LENGTH,
  COUPON_TYPES,
  COUPON_TYPE_VALUES,
  MAX_PERCENT_VALUE,
  MIN_PERCENT_VALUE,
} from '../constants/coupon-constants.js';

const { Schema, model } = mongoose;

const isNullableInteger = (val) => val === null || val === undefined || Number.isInteger(val);

const couponSchema = new Schema(
  {
    name: {
      type: String,
      required: [true, 'Coupon name is required'],
      trim: true,
      minlength: [
        COUPON_NAME_MIN_LENGTH,
        `Coupon name must be at least ${COUPON_NAME_MIN_LENGTH} characters`,
      ],
      maxlength: [
        COUPON_NAME_MAX_LENGTH,
        `Coupon name cannot exceed ${COUPON_NAME_MAX_LENGTH} characters`,
      ],
    },
    description: {
      type: String,
      trim: true,
      default: '',
      maxlength: [
        COUPON_DESCRIPTION_MAX_LENGTH,
        `Coupon description cannot exceed ${COUPON_DESCRIPTION_MAX_LENGTH} characters`,
      ],
    },
    code: {
      type: String,
      required: [true, 'Coupon code is required'],
      trim: true,
      uppercase: true,
      minlength: [
        COUPON_CODE_MIN_LENGTH,
        `Coupon code must be at least ${COUPON_CODE_MIN_LENGTH} characters`,
      ],
      maxlength: [
        COUPON_CODE_MAX_LENGTH,
        `Coupon code cannot exceed ${COUPON_CODE_MAX_LENGTH} characters`,
      ],
      match: [
        COUPON_CODE_REGEX,
        'Coupon code must contain only uppercase letters, numbers, hyphens, or underscores',
      ],
    },
    type: {
      type: String,
      required: [true, 'Coupon type is required'],
      enum: {
        values: COUPON_TYPE_VALUES,
        message: `Coupon type must be one of: ${COUPON_TYPE_VALUES.join(', ')}`,
      },
    },
    value: {
      type: Number,
      required: [true, 'Coupon value is required'],
      min: [1, 'Coupon value must be at least 1'],
      validate: {
        validator: Number.isInteger,
        message: 'Coupon value must be an integer',
      },
    },
    minOrderAmount: {
      type: Number,
      default: 0,
      min: [0, 'Minimum order amount cannot be negative'],
      validate: {
        validator: Number.isInteger,
        message: 'Minimum order amount must be an integer in paise',
      },
    },
    maxDiscount: {
      type: Number,
      default: null,
      validate: [
        {
          validator: isNullableInteger,
          message: 'Maximum discount must be an integer in paise',
        },
        {
          validator: (val) => val === null || val === undefined || val >= 1,
          message: 'Maximum discount must be a positive integer in paise',
        },
      ],
    },
    startsAt: {
      type: Date,
      required: [true, 'Coupon start date and time (startsAt) is required'],
    },
    expiresAt: {
      type: Date,
      required: [true, 'Coupon expiry date and time (expiresAt) is required'],
    },
    totalUsageLimit: {
      type: Number,
      default: null,
      validate: [
        {
          validator: isNullableInteger,
          message: 'Total usage limit must be an integer',
        },
        {
          validator: (val) => val === null || val === undefined || val >= 1,
          message: 'Total usage limit must be at least 1',
        },
      ],
    },
    perUserLimit: {
      type: Number,
      default: null,
      validate: [
        {
          validator: isNullableInteger,
          message: 'Per-user usage limit must be an integer',
        },
        {
          validator: (val) => val === null || val === undefined || val >= 1,
          message: 'Per-user usage limit must be at least 1',
        },
      ],
    },
    usedCount: {
      type: Number,
      default: 0,
      min: [0, 'Used count cannot be negative'],
      validate: {
        validator: Number.isInteger,
        message: 'Used count must be an integer',
      },
    },
    reservedCount: {
      type: Number,
      default: 0,
      min: [0, 'Reserved count cannot be negative'],
      validate: {
        validator: Number.isInteger,
        message: 'Reserved count must be an integer',
      },
    },
    isActive: {
      type: Boolean,
      default: true,
    },
    isDeleted: {
      type: Boolean,
      default: false,
    },
    deletedAt: {
      type: Date,
      default: null,
    },
    createdBy: {
      type: Schema.Types.ObjectId,
      ref: 'User',
      required: true,
    },
    updatedBy: {
      type: Schema.Types.ObjectId,
      ref: 'User',
      default: null,
    },
  },
  {
    timestamps: true,
    autoIndex: false,
    autoCreate: false,
  },
);

couponSchema.pre('validate', function validateCouponInvariants() {
  if (this.code && typeof this.code === 'string') {
    this.code = this.code.trim().toUpperCase();
  }

  if (this.type === COUPON_TYPES.PERCENT) {
    if (
      !Number.isInteger(this.value) ||
      this.value < MIN_PERCENT_VALUE ||
      this.value > MAX_PERCENT_VALUE
    ) {
      this.invalidate(
        'value',
        `Percent coupon value must be an integer between ${MIN_PERCENT_VALUE} and ${MAX_PERCENT_VALUE}`,
      );
    }
  } else if (this.type === COUPON_TYPES.FLAT) {
    if (!Number.isInteger(this.value) || this.value < 1) {
      this.invalidate('value', 'Flat coupon value must be a positive integer in paise');
    }
  }

  if (this.startsAt && this.expiresAt && this.expiresAt <= this.startsAt) {
    this.invalidate('expiresAt', 'Expiry date must be later than start date');
  }

  if (
    this.totalUsageLimit !== null &&
    this.totalUsageLimit !== undefined &&
    this.usedCount + (this.reservedCount ?? 0) > this.totalUsageLimit
  ) {
    this.invalidate(
      'totalUsageLimit',
      'Total usage limit cannot be less than confirmed and reserved usage',
    );
  }
});

// Global unique index across all coupons (including soft-deleted) so deleted codes remain reserved
couponSchema.index({ code: 1 }, { unique: true });
couponSchema.index({ isDeleted: 1, isActive: 1, startsAt: 1, expiresAt: 1, createdAt: -1 });
couponSchema.index({ isDeleted: 1, startsAt: 1, _id: 1 });
couponSchema.index({ isDeleted: 1, expiresAt: 1, _id: 1 });

const Coupon = mongoose.models.Coupon || model('Coupon', couponSchema);

export default Coupon;
