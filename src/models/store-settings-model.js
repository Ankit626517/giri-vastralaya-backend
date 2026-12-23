import mongoose from 'mongoose';

import {
  DEFAULT_STORE_SETTINGS,
  DEFAULT_TIMEZONE,
  GSTIN_REGEX,
  INDIAN_PHONE_REGEX,
  INDIAN_PINCODE_REGEX,
  MAX_EXCHANGE_WINDOW_DAYS,
  MAX_RETURN_WINDOW_DAYS,
  STORE_SETTINGS_SINGLETON_KEY,
  SUPPORTED_CURRENCY,
  TAX_PRICING_MODES,
} from '../constants/store-settings-constants.js';
import {
  SAC_CODE_REGEX,
  SHIPPING_COD_TAX_MODES,
  TAX_ROUNDING_MODES,
} from '../constants/tax-constants.js';

const { Schema, model } = mongoose;

const isNullableSafeInt = (val) =>
  val === null || val === undefined || (Number.isSafeInteger(val) && val >= 0);

const businessAddressSchema = new Schema(
  {
    line1: { type: String, trim: true, maxlength: 200, default: null },
    line2: { type: String, trim: true, maxlength: 200, default: null },
    city: { type: String, trim: true, maxlength: 100, default: null },
    state: { type: String, trim: true, maxlength: 100, default: null },
    pincode: {
      type: String,
      trim: true,
      default: null,
      validate: {
        validator: (val) => val === null || val === undefined || INDIAN_PINCODE_REGEX.test(val),
        message: 'Business address pincode must be a valid 6-digit Indian PIN code',
      },
    },
    country: { type: String, trim: true, maxlength: 100, default: 'India' },
  },
  { _id: false },
);

const storeSettingsSchema = new Schema(
  {
    singletonKey: {
      type: String,
      required: true,
      default: STORE_SETTINGS_SINGLETON_KEY,
      immutable: true,
    },
    general: {
      storeName: {
        type: String,
        required: true,
        trim: true,
        minlength: 2,
        maxlength: 100,
        default: DEFAULT_STORE_SETTINGS.general.storeName,
      },
      storeDescription: {
        type: String,
        trim: true,
        maxlength: 500,
        default: DEFAULT_STORE_SETTINGS.general.storeDescription,
      },
      supportEmail: {
        type: String,
        trim: true,
        lowercase: true,
        maxlength: 254,
        default: null,
      },
      supportPhone: {
        type: String,
        trim: true,
        default: null,
        validate: {
          validator: (val) => val === null || val === undefined || INDIAN_PHONE_REGEX.test(val),
          message: 'Support phone must be a valid 10-digit Indian mobile number',
        },
      },
      whatsappNumber: {
        type: String,
        trim: true,
        default: null,
        validate: {
          validator: (val) => val === null || val === undefined || INDIAN_PHONE_REGEX.test(val),
          message: 'WhatsApp number must be a valid 10-digit Indian mobile number',
        },
      },
      businessAddress: {
        type: businessAddressSchema,
        default: () => ({ ...DEFAULT_STORE_SETTINGS.general.businessAddress }),
      },
      currency: {
        type: String,
        required: true,
        enum: [SUPPORTED_CURRENCY],
        default: SUPPORTED_CURRENCY,
      },
      timezone: {
        type: String,
        required: true,
        trim: true,
        default: DEFAULT_TIMEZONE,
      },
    },
    order: {
      acceptOrders: {
        type: Boolean,
        default: DEFAULT_STORE_SETTINGS.order.acceptOrders,
      },
      minOrderAmount: {
        type: Number,
        default: DEFAULT_STORE_SETTINGS.order.minOrderAmount,
        min: 0,
        validate: {
          validator: Number.isSafeInteger,
          message: 'minOrderAmount must be a safe integer in paise',
        },
      },
      maxOrderAmount: {
        type: Number,
        default: null,
        validate: {
          validator: isNullableSafeInt,
          message: 'maxOrderAmount must be null or a non-negative safe integer in paise',
        },
      },
      allowCancellation: {
        type: Boolean,
        default: DEFAULT_STORE_SETTINGS.order.allowCancellation,
      },
    },
    shipping: {
      standardShippingCharge: {
        type: Number,
        default: DEFAULT_STORE_SETTINGS.shipping.standardShippingCharge,
        min: 0,
        validate: {
          validator: Number.isSafeInteger,
          message: 'standardShippingCharge must be a safe integer in paise',
        },
      },
      freeShippingEnabled: {
        type: Boolean,
        default: DEFAULT_STORE_SETTINGS.shipping.freeShippingEnabled,
      },
      freeShippingThreshold: {
        type: Number,
        default: null,
        validate: {
          validator: isNullableSafeInt,
          message: 'freeShippingThreshold must be null or a non-negative safe integer in paise',
        },
      },
    },
    payment: {
      codEnabled: {
        type: Boolean,
        default: DEFAULT_STORE_SETTINGS.payment.codEnabled,
      },
      onlinePaymentEnabled: {
        type: Boolean,
        default: DEFAULT_STORE_SETTINGS.payment.onlinePaymentEnabled,
      },
      codExtraCharge: {
        type: Number,
        default: DEFAULT_STORE_SETTINGS.payment.codExtraCharge,
        min: 0,
        validate: {
          validator: Number.isSafeInteger,
          message: 'codExtraCharge must be a safe integer in paise',
        },
      },
    },
    returnPolicy: {
      returnEnabled: {
        type: Boolean,
        default: DEFAULT_STORE_SETTINGS.returnPolicy.returnEnabled,
      },
      returnWindowDays: {
        type: Number,
        default: DEFAULT_STORE_SETTINGS.returnPolicy.returnWindowDays,
        min: 0,
        max: MAX_RETURN_WINDOW_DAYS,
        validate: {
          validator: Number.isInteger,
          message: 'returnWindowDays must be an integer',
        },
      },
      exchangeEnabled: {
        type: Boolean,
        default: DEFAULT_STORE_SETTINGS.returnPolicy.exchangeEnabled,
      },
      exchangeWindowDays: {
        type: Number,
        default: DEFAULT_STORE_SETTINGS.returnPolicy.exchangeWindowDays,
        min: 0,
        max: MAX_EXCHANGE_WINDOW_DAYS,
        validate: {
          validator: Number.isInteger,
          message: 'exchangeWindowDays must be an integer',
        },
      },
    },
    tax: {
      legalBusinessName: {
        type: String,
        trim: true,
        maxlength: 200,
        default: null,
      },
      gstRegistered: {
        type: Boolean,
        default: DEFAULT_STORE_SETTINGS.tax.gstRegistered,
      },
      gstin: {
        type: String,
        trim: true,
        uppercase: true,
        default: null,
        validate: {
          validator: (val) => val === null || val === undefined || GSTIN_REGEX.test(val),
          message: 'GSTIN must be a valid 15-character Indian GSTIN',
        },
      },
      taxPricingMode: {
        type: String,
        enum: TAX_PRICING_MODES,
        default: DEFAULT_STORE_SETTINGS.tax.taxPricingMode,
      },
      taxPolicyApproved: {
        type: Boolean,
        default: DEFAULT_STORE_SETTINGS.tax.taxPolicyApproved,
      },
      sellerStateCode: {
        type: String,
        trim: true,
        default: null,
      },
      apparelRule: {
        enabled: { type: Boolean, default: false },
        thresholdPaise: { type: Number, default: null, validate: isNullableSafeInt },
        belowThresholdPercent: { type: Number, default: null, min: 0, max: 28 },
        aboveThresholdPercent: { type: Number, default: null, min: 0, max: 28 },
      },
      shippingTaxMode: {
        type: String,
        enum: SHIPPING_COD_TAX_MODES,
        default: DEFAULT_STORE_SETTINGS.tax.shippingTaxMode,
      },
      shippingTaxRatePercent: { type: Number, default: null, min: 0, max: 28 },
      shippingSacCode: {
        type: String,
        trim: true,
        default: null,
        validate: {
          validator: (v) => v === null || v === undefined || SAC_CODE_REGEX.test(v),
          message: 'shippingSacCode must be 4 to 8 digits',
        },
      },
      codTaxMode: {
        type: String,
        enum: SHIPPING_COD_TAX_MODES,
        default: DEFAULT_STORE_SETTINGS.tax.codTaxMode,
      },
      codTaxRatePercent: { type: Number, default: null, min: 0, max: 28 },
      codSacCode: {
        type: String,
        trim: true,
        default: null,
        validate: {
          validator: (v) => v === null || v === undefined || SAC_CODE_REGEX.test(v),
          message: 'codSacCode must be 4 to 8 digits',
        },
      },
      roundingMode: {
        type: String,
        enum: TAX_ROUNDING_MODES,
        default: DEFAULT_STORE_SETTINGS.tax.roundingMode,
      },
      invoicePrefix: {
        type: String,
        trim: true,
        uppercase: true,
        maxlength: 10,
        default: DEFAULT_STORE_SETTINGS.tax.invoicePrefix,
      },
    },
    availability: {
      maintenanceMode: {
        type: Boolean,
        default: DEFAULT_STORE_SETTINGS.availability.maintenanceMode,
      },
      maintenanceMessage: {
        type: String,
        trim: true,
        maxlength: 500,
        default: DEFAULT_STORE_SETTINGS.availability.maintenanceMessage,
      },
    },
    socialLinks: {
      instagram: { type: String, trim: true, maxlength: 300, default: null },
      facebook: { type: String, trim: true, maxlength: 300, default: null },
      youtube: { type: String, trim: true, maxlength: 300, default: null },
      website: { type: String, trim: true, maxlength: 300, default: null },
    },
    updatedBy: {
      type: Schema.Types.ObjectId,
      ref: 'User',
      default: null,
    },
  },
  {
    timestamps: true,
    collection: 'store_settings',
    autoIndex: false,
    autoCreate: false,
  },
);

storeSettingsSchema.index({ singletonKey: 1 }, { unique: true });

const StoreSettings = mongoose.models.StoreSettings || model('StoreSettings', storeSettingsSchema);

export default StoreSettings;
