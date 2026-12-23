import { timingSafeEqual } from 'node:crypto';

import mongoose from 'mongoose';

import Coupon from '../models/coupon-model.js';
import Product from '../models/product-model.js';
import ShippingRate from '../models/shipping-rate-model.js';
import User from '../models/user-model.js';
import { AppError } from '../utils/app-error.js';
import { getAddressById } from './address-service.js';
import { getCartWithLivePrices } from './cart-service.js';
import { buildOrderSnapshotPayload } from './order-lifecycle-service.js';
import { calculateCheckoutPricing } from './price-calculation-service.js';
import { getStoreSettings } from './store-settings-service.js';

const fingerprintsMatch = (provided, current) => {
  if (typeof provided !== 'string' || typeof current !== 'string') return false;
  if (provided.length !== current.length) return false;
  return timingSafeEqual(Buffer.from(provided, 'utf8'), Buffer.from(current, 'utf8'));
};

/**
 * Performs authoritative final checkout validation for order placement readiness.
 * - Resolves fresh User, StoreSettings, Address, and single Cart snapshot.
 * - Recomputes full C3.7 pricing and verifies checkoutReady === true.
 * - Compares reviewed checkoutFingerprint against current authoritative fingerprint (409 CHECKOUT_CHANGED).
 * - Prepares a detached orderContext compatible with C4.1 buildOrderSnapshotPayload (without persisting Order or consuming stock/coupons).
 */
export const validateCheckoutForOrder = async ({
  userId,
  addressId,
  billingAddressId = null,
  shippingRateId,
  couponCode,
  paymentMethod,
  checkoutFingerprint,
  session = null,
}) => {
  if (!checkoutFingerprint || typeof checkoutFingerprint !== 'string') {
    throw new AppError(
      'checkoutFingerprint is required for final checkout validation',
      400,
      'CHECKOUT_FINGERPRINT_REQUIRED',
    );
  }

  const sessionOpt = session ? { session } : {};

  // 1. Validate active customer account
  const user = await User.findOne(
    { _id: userId, isDeleted: false, blocked: false },
    null,
    sessionOpt,
  ).lean();

  if (!user) {
    throw new AppError('Customer account is inactive or not found', 401, 'AUTHENTICATION_INVALID');
  }

  const needsDistinctBilling =
    billingAddressId && billingAddressId.toString() !== addressId.toString();

  // 2. Load StoreSettings, Address, Optional Billing Address, and single Cart snapshot (sequentially when sharing a session)
  let settings;
  let address;
  let billingAddress;
  let cart;
  if (session) {
    settings = await getStoreSettings({ session });
    address = await getAddressById(userId, addressId, { session });
    billingAddress = needsDistinctBilling
      ? await getAddressById(userId, billingAddressId, { session })
      : address;
    cart = await getCartWithLivePrices(userId, { session });
  } else {
    [settings, address, billingAddress, cart] = await Promise.all([
      getStoreSettings(),
      getAddressById(userId, addressId),
      needsDistinctBilling ? getAddressById(userId, billingAddressId) : Promise.resolve(null),
      getCartWithLivePrices(userId),
    ]);
    if (!needsDistinctBilling) {
      billingAddress = address;
    }
  }

  // 3. Run centralized C3.7 price calculation using the shared snapshot
  const preview = await calculateCheckoutPricing({
    userId,
    addressId,
    billingAddressId: needsDistinctBilling ? billingAddressId : null,
    shippingRateId,
    couponCode,
    paymentMethod,
    preloadedCart: cart,
    preloadedSettings: settings,
    preloadedAddress: address,
    preloadedBillingAddress: billingAddress,
    session,
  });

  if (!preview.checkoutReady) {
    const code =
      Array.isArray(preview.readinessErrors) &&
      preview.readinessErrors.includes('TAX_CONFIGURATION_INCOMPLETE')
        ? 'TAX_CONFIGURATION_INCOMPLETE'
        : 'CHECKOUT_VALIDATION_FAILED';
    throw new AppError(
      'Checkout cannot proceed because required pricing or tax configuration is incomplete',
      400,
      code,
    );
  }

  // 4. Consistency check against customer-reviewed checkoutFingerprint
  if (!fingerprintsMatch(checkoutFingerprint, preview.checkoutFingerprint)) {
    throw new AppError(
      'Checkout details have changed since your last preview. Please review the updated totals.',
      409,
      'CHECKOUT_CHANGED',
      { updatedPreview: preview },
    );
  }

  // 5. Prepare detached internal orderContext compatible with C4.1 buildOrderSnapshotPayload
  const productIds = [
    ...new Set(preview.lines.map((l) => l.productId).filter((id) => mongoose.isValidObjectId(id))),
  ];
  let products;
  let rateDoc;
  let couponDoc;
  if (session) {
    products = await Product.find({ _id: { $in: productIds } }, null, sessionOpt)
      .select(
        'variants._id variants.sku variants.color variants.size variants.colorHex primaryImageKey imageKeys gstPercent hsnCode',
      )
      .lean();
    rateDoc = await ShippingRate.findById(shippingRateId, null, sessionOpt)
      .select('shippingZone')
      .lean();
    couponDoc = preview.coupon
      ? await Coupon.findOne({ code: preview.coupon.code, isDeleted: false }, null, sessionOpt)
          .select('_id code type value')
          .lean()
      : null;
  } else {
    [products, rateDoc, couponDoc] = await Promise.all([
      Product.find({ _id: { $in: productIds } })
        .select(
          'variants._id variants.sku variants.color variants.size variants.colorHex primaryImageKey imageKeys gstPercent hsnCode',
        )
        .lean(),
      ShippingRate.findById(shippingRateId).select('shippingZone').lean(),
      preview.coupon
        ? Coupon.findOne({ code: preview.coupon.code, isDeleted: false })
            .select('_id code type value')
            .lean()
        : Promise.resolve(null),
    ]);
  }

  const productMap = new Map(products.map((p) => [p._id.toString(), p]));
  const orderItemsMeta = preview.lines.map((line) => {
    const product = productMap.get(line.productId);
    const variant = (product?.variants || []).find(
      (v) => v.sku?.toUpperCase() === line.variantSku.toUpperCase(),
    );
    return {
      productId: line.productId,
      variantSku: line.variantSku,
      variantId: variant?._id,
      color: variant?.color ?? null,
      size: variant?.size ?? null,
      colorHex: variant?.colorHex ?? null,
      imageKey: product?.primaryImageKey || product?.imageKeys?.[0] || null,
      gstPercent: product?.gstPercent ?? null,
      hsnCode: product?.hsnCode ?? null,
    };
  });

  const orderContext = buildOrderSnapshotPayload({
    orderNumber: 'GV-00000000-000000', // Placeholder only; real orderNumber is generated atomically in C4.3/C4.4
    user,
    address,
    billingAddress,
    orderItemsMeta,
    shippingQuoteMethod: { rateId: preview.shipping.rateId },
    shippingZoneId: rateDoc?.shippingZone ?? null,
    storeSettings: settings,
    pricingPreview: preview,
    couponDoc,
  });

  // Remove placeholder orderNumber so callers must explicitly generate an atomic orderNumber on creation
  delete orderContext.orderNumber;

  return {
    validatedPreview: preview,
    orderContext,
  };
};

export default {
  validateCheckoutForOrder,
};
