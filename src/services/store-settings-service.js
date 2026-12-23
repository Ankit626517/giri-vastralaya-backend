import {
  DEFAULT_STORE_SETTINGS,
  SERVER_MANAGED_STORE_SETTINGS_FIELDS,
  STORE_SETTINGS_SINGLETON_KEY,
} from '../constants/store-settings-constants.js';
import StoreSettings from '../models/store-settings-model.js';
import { AppError } from '../utils/app-error.js';

const cloneDefaults = () => structuredClone(DEFAULT_STORE_SETTINGS);

const mergeSection = (baseSection, patchSection) => {
  if (!patchSection || typeof patchSection !== 'object') {
    return { ...baseSection };
  }
  return { ...baseSection, ...patchSection };
};

const mergeStoreSettingsState = (existing, updates) => {
  const baseGeneral = existing.general || cloneDefaults().general;
  const patchGeneral = updates.general || {};
  const baseTax = existing.tax || cloneDefaults().tax;
  const patchTax = updates.tax || {};

  return {
    general: {
      ...baseGeneral,
      ...patchGeneral,
      businessAddress: mergeSection(
        baseGeneral.businessAddress || cloneDefaults().general.businessAddress,
        patchGeneral.businessAddress,
      ),
    },
    order: mergeSection(existing.order || cloneDefaults().order, updates.order),
    shipping: mergeSection(existing.shipping || cloneDefaults().shipping, updates.shipping),
    payment: mergeSection(existing.payment || cloneDefaults().payment, updates.payment),
    returnPolicy: mergeSection(
      existing.returnPolicy || cloneDefaults().returnPolicy,
      updates.returnPolicy,
    ),
    tax: {
      ...baseTax,
      ...patchTax,
      apparelRule: mergeSection(
        baseTax.apparelRule || cloneDefaults().tax.apparelRule,
        patchTax.apparelRule,
      ),
    },
    availability: mergeSection(
      existing.availability || cloneDefaults().availability,
      updates.availability,
    ),
    socialLinks: mergeSection(
      existing.socialLinks || cloneDefaults().socialLinks,
      updates.socialLinks,
    ),
  };
};

const assertNoServerManagedFields = (payload) => {
  if (!payload || typeof payload !== 'object') return;
  for (const field of SERVER_MANAGED_STORE_SETTINGS_FIELDS) {
    if (Object.prototype.hasOwnProperty.call(payload, field)) {
      throw new AppError(
        `Field '${field}' is server-managed and cannot be modified by client`,
        400,
        'STORE_SETTINGS_INVALID',
      );
    }
  }
};

export const validateMergedStoreSettings = (merged) => {
  const { order, shipping, payment, tax } = merged;

  if (
    order.maxOrderAmount !== null &&
    order.maxOrderAmount !== undefined &&
    order.maxOrderAmount < order.minOrderAmount
  ) {
    throw new AppError(
      'maxOrderAmount cannot be less than minOrderAmount',
      400,
      'STORE_SETTINGS_INVALID_ORDER_LIMIT',
    );
  }

  if (order.acceptOrders && !payment.codEnabled && !payment.onlinePaymentEnabled) {
    throw new AppError(
      'Cannot accept orders when both COD and online payment methods are disabled',
      400,
      'STORE_SETTINGS_INVALID_PAYMENT_CONFIGURATION',
    );
  }

  if (
    shipping.freeShippingEnabled &&
    (shipping.freeShippingThreshold === null || shipping.freeShippingThreshold === undefined)
  ) {
    throw new AppError(
      'freeShippingThreshold is required when freeShippingEnabled is true',
      400,
      'STORE_SETTINGS_INVALID',
    );
  }

  if (tax.gstRegistered && !tax.gstin) {
    throw new AppError(
      'GSTIN is required when gstRegistered is true',
      400,
      'STORE_SETTINGS_INVALID',
    );
  }

  if (
    tax.apparelRule?.enabled &&
    (tax.apparelRule.thresholdPaise === null ||
      tax.apparelRule.thresholdPaise === undefined ||
      tax.apparelRule.belowThresholdPercent === null ||
      tax.apparelRule.belowThresholdPercent === undefined ||
      tax.apparelRule.aboveThresholdPercent === null ||
      tax.apparelRule.aboveThresholdPercent === undefined)
  ) {
    throw new AppError(
      'apparelRule requires thresholdPaise, belowThresholdPercent, and aboveThresholdPercent when enabled',
      400,
      'STORE_SETTINGS_INVALID',
    );
  }

  if (
    tax.shippingTaxMode === 'separate' &&
    (tax.shippingTaxRatePercent === null || tax.shippingTaxRatePercent === undefined)
  ) {
    throw new AppError(
      'shippingTaxRatePercent is required when shippingTaxMode is separate',
      400,
      'STORE_SETTINGS_INVALID',
    );
  }

  if (
    tax.codTaxMode === 'separate' &&
    (tax.codTaxRatePercent === null || tax.codTaxRatePercent === undefined)
  ) {
    throw new AppError(
      'codTaxRatePercent is required when codTaxMode is separate',
      400,
      'STORE_SETTINGS_INVALID',
    );
  }
};

export const formatAdminStoreSettings = (doc, isConfigured = true) => {
  const raw = doc?.toObject ? doc.toObject() : doc;
  const merged = mergeStoreSettingsState(cloneDefaults(), raw || {});

  return {
    isConfigured,
    singletonKey: raw?.singletonKey || STORE_SETTINGS_SINGLETON_KEY,
    ...merged,
    version: raw?.__v ?? 0,
    updatedBy: raw?.updatedBy ? raw.updatedBy.toString() : null,
    createdAt: raw?.createdAt ?? null,
    updatedAt: raw?.updatedAt ?? null,
  };
};

export const formatPublicStoreSettings = (doc) => {
  const raw = doc?.toObject ? doc.toObject() : doc;
  const merged = mergeStoreSettingsState(cloneDefaults(), raw || {});

  return {
    storeName: merged.general.storeName,
    storeDescription: merged.general.storeDescription,
    support: {
      email: merged.general.supportEmail,
      phone: merged.general.supportPhone,
      whatsappNumber: merged.general.whatsappNumber,
      businessAddress: {
        city: merged.general.businessAddress?.city ?? null,
        state: merged.general.businessAddress?.state ?? null,
        country: merged.general.businessAddress?.country ?? 'India',
      },
    },
    currency: merged.general.currency,
    timezone: merged.general.timezone,
    order: {
      acceptOrders: merged.order.acceptOrders,
      minOrderAmount: merged.order.minOrderAmount,
      maxOrderAmount: merged.order.maxOrderAmount,
      allowCancellation: merged.order.allowCancellation,
    },
    shipping: {
      standardShippingCharge: merged.shipping.standardShippingCharge,
      freeShippingEnabled: merged.shipping.freeShippingEnabled,
      freeShippingThreshold: merged.shipping.freeShippingThreshold,
    },
    payment: {
      codEnabled: merged.payment.codEnabled,
      onlinePaymentEnabled: merged.payment.onlinePaymentEnabled,
      codExtraCharge: merged.payment.codExtraCharge,
    },
    returnPolicy: {
      returnEnabled: merged.returnPolicy.returnEnabled,
      returnWindowDays: merged.returnPolicy.returnWindowDays,
      exchangeEnabled: merged.returnPolicy.exchangeEnabled,
      exchangeWindowDays: merged.returnPolicy.exchangeWindowDays,
    },
    availability: {
      acceptOrders: merged.order.acceptOrders,
      maintenanceMode: merged.availability.maintenanceMode,
      maintenanceMessage: merged.availability.maintenanceMessage,
    },
    socialLinks: {
      instagram: merged.socialLinks.instagram,
      facebook: merged.socialLinks.facebook,
      youtube: merged.socialLinks.youtube,
      website: merged.socialLinks.website,
    },
  };
};

/**
 * Idempotently initializes the singleton store settings document without overwriting existing values.
 */
export const initializeStoreSettings = async (adminId = null) => {
  try {
    const doc = await StoreSettings.findOneAndUpdate(
      { singletonKey: STORE_SETTINGS_SINGLETON_KEY },
      {
        $setOnInsert: {
          singletonKey: STORE_SETTINGS_SINGLETON_KEY,
          ...cloneDefaults(),
          updatedBy: adminId,
        },
      },
      { upsert: true, returnDocument: 'after' },
    ).lean();

    return formatAdminStoreSettings(doc, true);
  } catch (err) {
    if (err.code === 11000) {
      const existing = await StoreSettings.findOne({
        singletonKey: STORE_SETTINGS_SINGLETON_KEY,
      }).lean();
      if (existing) {
        return formatAdminStoreSettings(existing, true);
      }
    }
    throw err;
  }
};

const readStoreSettingsRaw = async ({ session = null } = {}) =>
  StoreSettings.findOne(
    { singletonKey: STORE_SETTINGS_SINGLETON_KEY },
    null,
    session ? { session } : undefined,
  ).lean();

export const getStoreSettings = async (options = {}) => {
  const existing = await readStoreSettingsRaw(options);
  if (!existing) {
    return formatAdminStoreSettings(null, false);
  }
  return formatAdminStoreSettings(existing, true);
};

export const getPublicStoreSettings = async () => {
  const existing = await readStoreSettingsRaw();
  return formatPublicStoreSettings(existing);
};

export const updateStoreSettings = async ({ updates, version, adminId }) => {
  assertNoServerManagedFields(updates);

  let existing = await readStoreSettingsRaw();
  if (!existing) {
    if (version !== 0) {
      throw new AppError(
        'Store settings were modified or not initialized at this version',
        409,
        'STORE_SETTINGS_VERSION_CONFLICT',
      );
    }
    await initializeStoreSettings(adminId);
    existing = await readStoreSettingsRaw();
  }

  if (existing.__v !== version) {
    throw new AppError(
      'Store settings were modified by another administrator. Please refresh and retry.',
      409,
      'STORE_SETTINGS_VERSION_CONFLICT',
    );
  }

  const merged = mergeStoreSettingsState(existing, updates);
  validateMergedStoreSettings(merged);

  const updated = await StoreSettings.findOneAndUpdate(
    {
      singletonKey: STORE_SETTINGS_SINGLETON_KEY,
      __v: version,
    },
    {
      $set: {
        ...merged,
        updatedBy: adminId,
      },
      $inc: { __v: 1 },
    },
    { returnDocument: 'after', runValidators: true },
  ).lean();

  if (!updated) {
    throw new AppError(
      'Store settings were modified by another administrator. Please refresh and retry.',
      409,
      'STORE_SETTINGS_VERSION_CONFLICT',
    );
  }

  return formatAdminStoreSettings(updated, true);
};

// Reusable internal getters for upcoming modules (C3.6 Shipping, B-4 Orders/Payments/Returns)
export const getOrderSettings = async () => {
  const settings = await getStoreSettings();
  return settings.order;
};

export const getShippingSettings = async () => {
  const settings = await getStoreSettings();
  return settings.shipping;
};

export const getPaymentSettings = async () => {
  const settings = await getStoreSettings();
  return settings.payment;
};

export const getReturnPolicy = async () => {
  const settings = await getStoreSettings();
  return settings.returnPolicy;
};

export const getStoreAvailability = async () => {
  const settings = await getStoreSettings();
  return {
    acceptOrders: settings.order.acceptOrders,
    maintenanceMode: settings.availability.maintenanceMode,
    maintenanceMessage: settings.availability.maintenanceMessage,
  };
};

export default {
  initializeStoreSettings,
  getStoreSettings,
  getPublicStoreSettings,
  updateStoreSettings,
  getOrderSettings,
  getShippingSettings,
  getPaymentSettings,
  getReturnPolicy,
  getStoreAvailability,
  validateMergedStoreSettings,
  formatAdminStoreSettings,
  formatPublicStoreSettings,
};
