import mongoose from 'mongoose';

import {
  MAX_ZONE_PRIORITY,
  SHIPPING_CODE_REGEX,
  SHIPPING_ZONE_SCOPES,
  SHIPPING_ZONE_SCOPE_VALUES,
  SUPPORTED_COUNTRY_CODE,
} from '../constants/shipping-constants.js';

const { Schema, model } = mongoose;

const shippingZoneSchema = new Schema(
  {
    name: {
      type: String,
      required: [true, 'Shipping zone name is required'],
      trim: true,
      minlength: 2,
      maxlength: 100,
    },
    code: {
      type: String,
      required: [true, 'Shipping zone code is required'],
      trim: true,
      uppercase: true,
      match: [
        SHIPPING_CODE_REGEX,
        'Zone code must be 2-32 characters of uppercase letters, numbers, hyphens, or underscores',
      ],
    },
    description: {
      type: String,
      trim: true,
      maxlength: 500,
      default: '',
    },
    countryCode: {
      type: String,
      required: true,
      enum: [SUPPORTED_COUNTRY_CODE],
      default: SUPPORTED_COUNTRY_CODE,
    },
    scope: {
      type: String,
      required: [true, 'Shipping zone scope is required'],
      enum: SHIPPING_ZONE_SCOPE_VALUES,
    },
    states: {
      type: [String],
      default: [],
      set: (arr) =>
        Array.isArray(arr)
          ? [...new Set(arr.map((s) => String(s).trim().toLowerCase()).filter(Boolean))]
          : [],
    },
    priority: {
      type: Number,
      default: 100,
      min: 0,
      max: MAX_ZONE_PRIORITY,
      validate: {
        validator: Number.isInteger,
        message: 'Priority must be an integer',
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
    collection: 'shipping_zones',
    autoIndex: false,
    autoCreate: false,
  },
);

shippingZoneSchema.pre('validate', function validateZoneScope() {
  if (this.code && typeof this.code === 'string') {
    this.code = this.code.trim().toUpperCase();
  }

  if (this.scope === SHIPPING_ZONE_SCOPES.STATES && (!this.states || this.states.length === 0)) {
    this.invalidate('states', 'At least one state is required for states-scoped shipping zones');
  }
});

shippingZoneSchema.index({ code: 1 }, { unique: true });
shippingZoneSchema.index({ isDeleted: 1, isActive: 1, scope: 1, priority: -1, _id: 1 });
shippingZoneSchema.index({ isDeleted: 1, isActive: 1, states: 1, priority: -1 });

const ShippingZone = mongoose.models.ShippingZone || model('ShippingZone', shippingZoneSchema);

export default ShippingZone;
