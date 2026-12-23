import { DEFAULT_STORE_NAME } from '../config/env.js';

export const STORE_SETTINGS_SINGLETON_KEY = 'default';

export const SUPPORTED_CURRENCY = 'INR';
export const DEFAULT_TIMEZONE = 'Asia/Kolkata';

export const TAX_PRICING_MODES = ['inclusive', 'exclusive'];

// Standard 15-character Indian GSTIN format
export const GSTIN_REGEX = /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z]{1}[1-9A-Z]{1}Z[0-9A-Z]{1}$/;

// Indian 10-digit mobile number starting with 6-9
export const INDIAN_PHONE_REGEX = /^[6-9]\d{9}$/;

// Indian 6-digit PIN code (non-zero first digit)
export const INDIAN_PINCODE_REGEX = /^[1-9][0-9]{5}$/;

export const MAX_MONETARY_PAISE = 100_000_000; // Rs 10,00,000 in paise
export const MAX_RETURN_WINDOW_DAYS = 90;
export const MAX_EXCHANGE_WINDOW_DAYS = 90;

export const SERVER_MANAGED_STORE_SETTINGS_FIELDS = [
  'singletonKey',
  'updatedBy',
  'createdAt',
  'updatedAt',
  '__v',
];

export const DEFAULT_STORE_SETTINGS = {
  general: {
    storeName: DEFAULT_STORE_NAME,
    storeDescription: '',
    supportEmail: null,
    supportPhone: null,
    whatsappNumber: null,
    businessAddress: {
      line1: null,
      line2: null,
      city: null,
      state: null,
      pincode: null,
      country: 'India',
    },
    currency: SUPPORTED_CURRENCY,
    timezone: DEFAULT_TIMEZONE,
  },
  order: {
    acceptOrders: false,
    minOrderAmount: 0,
    maxOrderAmount: null,
    allowCancellation: true,
  },
  shipping: {
    standardShippingCharge: 0,
    freeShippingEnabled: false,
    freeShippingThreshold: null,
  },
  payment: {
    codEnabled: false,
    onlinePaymentEnabled: false,
    codExtraCharge: 0,
  },
  returnPolicy: {
    returnEnabled: false,
    returnWindowDays: 7,
    exchangeEnabled: false,
    exchangeWindowDays: 7,
  },
  tax: {
    legalBusinessName: null,
    gstRegistered: false,
    gstin: null,
    taxPricingMode: 'inclusive',
    taxPolicyApproved: false,
    sellerStateCode: null,
    apparelRule: {
      enabled: false,
      thresholdPaise: null,
      belowThresholdPercent: null,
      aboveThresholdPercent: null,
    },
    shippingTaxMode: 'exempt',
    shippingTaxRatePercent: null,
    shippingSacCode: null,
    codTaxMode: 'exempt',
    codTaxRatePercent: null,
    codSacCode: null,
    roundingMode: 'rate_group_half_up',
    invoicePrefix: 'GV',
  },
  availability: {
    maintenanceMode: false,
    maintenanceMessage: '',
  },
  socialLinks: {
    instagram: null,
    facebook: null,
    youtube: null,
    website: null,
  },
};

export default {
  STORE_SETTINGS_SINGLETON_KEY,
  SUPPORTED_CURRENCY,
  DEFAULT_TIMEZONE,
  TAX_PRICING_MODES,
  GSTIN_REGEX,
  INDIAN_PHONE_REGEX,
  INDIAN_PINCODE_REGEX,
  MAX_MONETARY_PAISE,
  MAX_RETURN_WINDOW_DAYS,
  MAX_EXCHANGE_WINDOW_DAYS,
  SERVER_MANAGED_STORE_SETTINGS_FIELDS,
  DEFAULT_STORE_SETTINGS,
};
