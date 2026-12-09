import mongoose from 'mongoose';

import {
  CALCULATION_TYPES,
  CALCULATION_TYPE_VALUES,
  DELIVERY_TYPE_VALUES,
  MAX_DELIVERY_DAYS,
  MAX_WEIGHT_GRAMS,
  SHIPPING_CODE_REGEX,
} from '../constants/shipping-constants.js';

const { Schema, model } = mongoose;

const isNullablePositiveInt = (val) =>
  val === null || val === undefined || (Number.isInteger(val) && val >= 1);

const isNullableNonNegativeInt = (val) =>
  val === null || val === undefined || (Number.isInteger(val) && val >= 0);

const shippingRateSchema = new Schema(
  {
    shippingZone: {
      type: Schema.Types.ObjectId,
      ref: 'ShippingZone',
      required: [true, 'Shipping zone is required'],
    },
    name: {
      type: String,
      required: [true, 'Shipping rate name is required'],
      trim: true,
      minlength: 2,
      maxlength: 100,
    },
    code: {
      type: String,
      required: [true, 'Shipping rate code is required'],
      trim: true,
      uppercase: true,
      match: [
        SHIPPING_CODE_REGEX,
        'Rate code must be 2-32 characters of uppercase letters, numbers, hyphens, or underscores',
      ],
    },
    deliveryType: {
      type: String,
      required: [true, 'Delivery type is required'],
      enum: DELIVERY_TYPE_VALUES,
    },
    calculationType: {
      type: String,
      required: [true, 'Calculation type is required'],
      enum: CALCULATION_TYPE_VALUES,
    },
    baseCharge: {
      type: Number,
      required: [true, 'Base charge is required'],
      min: 0,
      validate: {
        validator: Number.isSafeInteger,
        message: 'Base charge must be a safe integer in paise',
      },
    },
    baseWeightGrams: {
      type: Number,
      default: null,
      validate: {
        validator: (val) => isNullablePositiveInt(val) && (val === null || val <= MAX_WEIGHT_GRAMS),
        message: 'baseWeightGrams must be a positive integer in grams',
      },
    },
    additionalWeightStepGrams: {
      type: Number,
      default: null,
      validate: {
        validator: (val) => isNullablePositiveInt(val) && (val === null || val <= MAX_WEIGHT_GRAMS),
        message: 'additionalWeightStepGrams must be a positive integer in grams',
      },
    },
    additionalWeightCharge: {
      type: Number,
      default: null,
      validate: {
        validator: isNullableNonNegativeInt,
        message: 'additionalWeightCharge must be a non-negative integer in paise',
      },
    },
    maxSupportedWeightGrams: {
      type: Number,
      default: null,
      validate: {
        validator: (val) => isNullablePositiveInt(val) && (val === null || val <= MAX_WEIGHT_GRAMS),
        message: 'maxSupportedWeightGrams must be a positive integer in grams',
      },
    },
    freeShippingEligible: {
      type: Boolean,
      default: false,
    },
    codAvailable: {
      type: Boolean,
      default: true,
    },
    minDeliveryDays: {
      type: Number,
      required: [true, 'Minimum delivery days is required'],
      min: 0,
      max: MAX_DELIVERY_DAYS,
      validate: {
        validator: Number.isInteger,
        message: 'minDeliveryDays must be an integer',
      },
    },
    maxDeliveryDays: {
      type: Number,
      required: [true, 'Maximum delivery days is required'],
      min: 0,
      max: MAX_DELIVERY_DAYS,
      validate: {
        validator: Number.isInteger,
        message: 'maxDeliveryDays must be an integer',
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
    collection: 'shipping_rates',
    autoIndex: false,
    autoCreate: false,
  },
);

shippingRateSchema.pre('validate', function validateRateInvariants() {
  if (this.code && typeof this.code === 'string') {
    this.code = this.code.trim().toUpperCase();
  }

  if (this.maxDeliveryDays < this.minDeliveryDays) {
    this.invalidate('maxDeliveryDays', 'maxDeliveryDays must be >= minDeliveryDays');
  }

  if (this.calculationType === CALCULATION_TYPES.WEIGHT_BASED) {
    if (!this.baseWeightGrams || this.baseWeightGrams < 1) {
      this.invalidate('baseWeightGrams', 'baseWeightGrams is required for weight_based rates');
    }
    if (!this.additionalWeightStepGrams || this.additionalWeightStepGrams < 1) {
      this.invalidate(
        'additionalWeightStepGrams',
        'additionalWeightStepGrams is required for weight_based rates',
      );
    }
    if (this.additionalWeightCharge === null || this.additionalWeightCharge === undefined) {
      this.invalidate(
        'additionalWeightCharge',
        'additionalWeightCharge is required for weight_based rates',
      );
    }
    if (
      this.maxSupportedWeightGrams !== null &&
      this.maxSupportedWeightGrams !== undefined &&
      this.baseWeightGrams &&
      this.maxSupportedWeightGrams < this.baseWeightGrams
    ) {
      this.invalidate(
        'maxSupportedWeightGrams',
        'maxSupportedWeightGrams cannot be less than baseWeightGrams',
      );
    }
  }
});

shippingRateSchema.index(
  { shippingZone: 1, code: 1 },
  { unique: true, partialFilterExpression: { isDeleted: false } },
);
shippingRateSchema.index({ shippingZone: 1, isDeleted: 1, isActive: 1, deliveryType: 1 });

const ShippingRate = mongoose.models.ShippingRate || model('ShippingRate', shippingRateSchema);

export default ShippingRate;
