import mongoose from 'mongoose';

import { INDIAN_PINCODE_REGEX, SUPPORTED_COUNTRY_CODE } from '../constants/shipping-constants.js';

const { Schema, model } = mongoose;

const shippingPincodeSchema = new Schema(
  {
    pincode: {
      type: String,
      required: [true, 'Pincode is required'],
      trim: true,
      match: [INDIAN_PINCODE_REGEX, 'Pincode must be a valid 6-digit Indian PIN code'],
    },
    city: {
      type: String,
      required: [true, 'City is required'],
      trim: true,
      minlength: 1,
      maxlength: 100,
    },
    district: {
      type: String,
      trim: true,
      maxlength: 100,
      default: null,
    },
    state: {
      type: String,
      required: [true, 'State is required'],
      trim: true,
      minlength: 1,
      maxlength: 100,
    },
    countryCode: {
      type: String,
      required: true,
      enum: [SUPPORTED_COUNTRY_CODE],
      default: SUPPORTED_COUNTRY_CODE,
    },
    shippingZone: {
      type: Schema.Types.ObjectId,
      ref: 'ShippingZone',
      required: [true, 'Shipping zone reference is required'],
    },
    isServiceable: {
      type: Boolean,
      default: true,
    },
    codAvailable: {
      type: Boolean,
      default: true,
    },
    isActive: {
      type: Boolean,
      default: true,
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
    collection: 'shipping_pincodes',
    autoIndex: false,
    autoCreate: false,
  },
);

shippingPincodeSchema.index({ pincode: 1 }, { unique: true });
shippingPincodeSchema.index({ shippingZone: 1, isActive: 1, isServiceable: 1 });
shippingPincodeSchema.index({ state: 1, city: 1 });

const ShippingPincode =
  mongoose.models.ShippingPincode || model('ShippingPincode', shippingPincodeSchema);

export default ShippingPincode;
