import { createHash } from 'node:crypto';

import mongoose from 'mongoose';

import Product from '../models/product-model.js';
import { AppError } from '../utils/app-error.js';
import { getAddressById } from './address-service.js';
import { getCartWithLivePrices } from './cart-service.js';
import { validateCouponForCustomer } from './coupon-service.js';
import { calculateShippingQuote } from './shipping-quote-service.js';
import { getStoreSettings } from './store-settings-service.js';
import { calculateOrderTaxBreakdown } from './tax-calculation-service.js';

export const assertSafeNonNegativeInt = (value, label = 'Monetary value') => {
  if (!Number.isSafeInteger(value) || value < 0) {
    throw new AppError(
      `${label} must be a non-negative safe integer in paise`,
      400,
      'PRICE_CALCULATION_INVALID',
    );
  }
  return value;
};

export const safeAdd = (...values) => {
  let sum = 0;
  for (const val of values) {
    assertSafeNonNegativeInt(val, 'Operand');
    sum += val;
    if (!Number.isSafeInteger(sum)) {
      throw new AppError(
        'Monetary sum exceeds safe integer bounds',
        400,
        'PRICE_CALCULATION_INVALID',
      );
    }
  }
  return sum;
};

export const safeMultiply = (a, b) => {
  assertSafeNonNegativeInt(a, 'Multiplicand');
  assertSafeNonNegativeInt(b, 'Multiplier');
  const result = a * b;
  if (!Number.isSafeInteger(result)) {
    throw new AppError(
      'Monetary product exceeds safe integer bounds',
      400,
      'PRICE_CALCULATION_INVALID',
    );
  }
  return result;
};

/**
 * Deterministically allocates a total integer-paise coupon discount across cart lines
 * proportionally to lineMerchandiseSubtotal using the largest-remainder method,
 * guaranteeing sum(allocatedCouponDiscount) === totalCouponDiscount.
 */
export const allocateCouponDiscountAcrossLines = (lines, totalCouponDiscount) => {
  assertSafeNonNegativeInt(totalCouponDiscount, 'totalCouponDiscount');
  if (totalCouponDiscount === 0 || lines.length === 0) {
    return lines.map(() => 0);
  }

  const totalMerchandise = lines.reduce((acc, l) => safeAdd(acc, l.lineMerchandiseSubtotal), 0);
  if (totalMerchandise === 0) {
    return lines.map(() => 0);
  }

  const allocations = lines.map((line, index) => {
    const numerator = totalCouponDiscount * line.lineMerchandiseSubtotal;
    const base = Math.floor(numerator / totalMerchandise);
    const remainder = numerator % totalMerchandise;
    return { index, base, remainder };
  });

  const allocatedSum = allocations.reduce((acc, a) => acc + a.base, 0);
  let remainingPaise = totalCouponDiscount - allocatedSum;

  const sortedByRemainder = [...allocations].sort((a, b) => {
    if (b.remainder !== a.remainder) return b.remainder - a.remainder;
    return a.index - b.index;
  });

  for (let i = 0; i < sortedByRemainder.length && remainingPaise > 0; i += 1) {
    allocations[sortedByRemainder[i].index].base += 1;
    remainingPaise -= 1;
  }

  return allocations.map((a) => a.base);
};

export const canonicalSerialize = (value) => {
  if (value === null || typeof value !== 'object') {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return `[${value.map((item) => canonicalSerialize(item)).join(',')}]`;
  }
  const keys = Object.keys(value).sort();
  return `{${keys.map((k) => `${JSON.stringify(k)}:${canonicalSerialize(value[k])}`).join(',')}}`;
};

export const computeCheckoutFingerprint = ({
  userId,
  address,
  billingAddress = null,
  preview,
  settings,
}) => {
  const sortedLines = [...preview.lines]
    .sort((a, b) => {
      const keyA = `${a.productId}:${a.variantSku}`;
      const keyB = `${b.productId}:${b.variantSku}`;
      return keyA.localeCompare(keyB);
    })
    .map((l) => ({
      productId: l.productId,
      variantSku: l.variantSku,
      quantity: l.quantity,
      unitMrp: l.unitMrp,
      unitSalePrice: l.unitSalePrice,
      lineMerchandiseSubtotal: l.lineMerchandiseSubtotal,
      allocatedCouponDiscount: l.allocatedCouponDiscount,
    }));

  const material = {
    userId: userId.toString(),
    currency: preview.currency,
    paymentMethod: preview.paymentMethod,
    address: {
      id: address._id.toString(),
      name: address.name ?? address.fullName ?? null,
      phone: address.phone ?? null,
      line1: address.line1,
      line2: address.line2 ?? null,
      landmark: address.landmark ?? null,
      city: address.city,
      state: address.state,
      pincode: address.pincode,
      country: address.country ?? address.countryCode ?? 'IN',
    },
    billingAddress: billingAddress
      ? {
          id: billingAddress._id?.toString?.() || null,
          line1: billingAddress.line1,
          city: billingAddress.city,
          state: billingAddress.state,
          pincode: billingAddress.pincode,
        }
      : null,
    lines: sortedLines,
    coupon: preview.coupon
      ? {
          code: preview.coupon.code,
          type: preview.coupon.type,
          value: preview.coupon.value,
          discount: preview.coupon.discount,
        }
      : null,
    shipping: {
      rateId: preview.shipping.rateId,
      zoneCode: preview.shipping.zoneCode,
      rateCode: preview.shipping.rateCode,
      shippingCharge: preview.pricing.shippingCharge,
      shippingDiscount: preview.pricing.shippingDiscount,
      freeShippingApplied: preview.shipping.freeShippingApplied,
    },
    pricing: {
      mrpTotal: preview.pricing.mrpTotal,
      productDiscount: preview.pricing.productDiscount,
      merchandiseSubtotal: preview.pricing.merchandiseSubtotal,
      couponDiscount: preview.pricing.couponDiscount,
      discountedSubtotal: preview.pricing.discountedSubtotal,
      shippingCharge: preview.pricing.shippingCharge,
      shippingDiscount: preview.pricing.shippingDiscount,
      codCharge: preview.pricing.codCharge,
      additionalTax: preview.pricing.additionalTax,
      grandTotal: preview.pricing.grandTotal,
    },
    policy: {
      allowCancellation: settings.order.allowCancellation,
      returnEnabled: settings.returnPolicy.returnEnabled,
      returnWindowDays: settings.returnPolicy.returnWindowDays,
      exchangeEnabled: settings.returnPolicy.exchangeEnabled,
      exchangeWindowDays: settings.returnPolicy.exchangeWindowDays,
      taxPricingMode: settings.tax.taxPricingMode,
    },
  };

  return createHash('sha256').update(canonicalSerialize(material)).digest('hex');
};

export const calculateCheckoutPricing = async ({
  userId,
  addressId,
  billingAddressId = null,
  shippingRateId,
  couponCode,
  paymentMethod,
  preloadedCart = null,
  preloadedSettings = null,
  preloadedAddress = null,
  preloadedBillingAddress = null,
  session = null,
}) => {
  // 1. Resolve authoritative StoreSettings, Customer Address, Optional Billing Address, and Cart Snapshot once
  // Execute sequentially when sharing a MongoDB transaction session.
  const needsDistinctBilling =
    billingAddressId && billingAddressId.toString() !== addressId.toString();

  let settings;
  let address;
  let billingAddress;
  let cart;
  if (session) {
    settings = preloadedSettings || (await getStoreSettings({ session }));
    address = preloadedAddress || (await getAddressById(userId, addressId, { session }));
    billingAddress = needsDistinctBilling
      ? preloadedBillingAddress || (await getAddressById(userId, billingAddressId, { session }))
      : address;
    cart = preloadedCart || (await getCartWithLivePrices(userId, { session }));
  } else {
    [settings, address, billingAddress, cart] = await Promise.all([
      preloadedSettings ? Promise.resolve(preloadedSettings) : getStoreSettings(),
      preloadedAddress ? Promise.resolve(preloadedAddress) : getAddressById(userId, addressId),
      needsDistinctBilling
        ? preloadedBillingAddress
          ? Promise.resolve(preloadedBillingAddress)
          : getAddressById(userId, billingAddressId)
        : Promise.resolve(null),
      preloadedCart ? Promise.resolve(preloadedCart) : getCartWithLivePrices(userId),
    ]);
    if (!needsDistinctBilling) {
      billingAddress = address;
    }
  }

  if (settings.availability.maintenanceMode || !settings.order.acceptOrders) {
    throw new AppError(
      settings.availability.maintenanceMode
        ? settings.availability.maintenanceMessage || 'Store is currently under maintenance'
        : 'Store is currently not accepting orders',
      400,
      'CHECKOUT_NOT_AVAILABLE',
    );
  }

  if (!cart.items || cart.items.length === 0) {
    throw new AppError('Your cart is empty', 400, 'CART_EMPTY');
  }

  if (cart.summary.hasUnavailableItems || !cart.summary.allStockAvailable) {
    throw new AppError(
      'One or more items in your cart are unavailable or out of stock',
      400,
      'CART_ITEMS_UNAVAILABLE',
    );
  }

  // 2. Build authoritative line-level merchandise pricing
  let totalQuantity = 0;
  let mrpTotal = 0;
  let merchandiseSubtotal = 0;

  const rawLines = cart.items.map((item) => {
    if (!Number.isInteger(item.quantity) || item.quantity < 1) {
      throw new AppError('Invalid item quantity in cart', 400, 'PRICE_CALCULATION_INVALID');
    }

    const unitMrp = item.pricing?.originalPricePaise;
    const unitSalePrice = item.pricing?.unitPricePaise;
    assertSafeNonNegativeInt(unitMrp, 'unitMrp');
    assertSafeNonNegativeInt(unitSalePrice, 'unitSalePrice');
    if (unitSalePrice <= 0 || unitMrp < unitSalePrice) {
      throw new AppError('Invalid catalog pricing detected', 400, 'PRICE_CALCULATION_INVALID');
    }

    const lineMrpTotal = safeMultiply(unitMrp, item.quantity);
    const lineMerchandiseSubtotal = safeMultiply(unitSalePrice, item.quantity);
    const lineProductDiscount = lineMrpTotal - lineMerchandiseSubtotal;

    totalQuantity += item.quantity;
    mrpTotal = safeAdd(mrpTotal, lineMrpTotal);
    merchandiseSubtotal = safeAdd(merchandiseSubtotal, lineMerchandiseSubtotal);

    return {
      productId: item.productId,
      variantSku: item.variantSku,
      title: item.title,
      slug: item.slug,
      quantity: item.quantity,
      unitMrp,
      unitSalePrice,
      lineMrpTotal,
      lineMerchandiseSubtotal,
      lineProductDiscount,
    };
  });

  const productDiscount = mrpTotal - merchandiseSubtotal;

  // 3. Validate optional coupon using the SAME cart snapshot (read-only)
  let couponPreview = null;
  if (couponCode) {
    couponPreview = await validateCouponForCustomer({
      userId,
      code: couponCode,
      preloadedCart: cart,
      session,
    });
  }

  const couponDiscount = couponPreview
    ? assertSafeNonNegativeInt(couponPreview.discount, 'couponDiscount')
    : 0;
  if (couponDiscount > merchandiseSubtotal) {
    throw new AppError(
      'Coupon discount cannot exceed merchandise subtotal',
      400,
      'PRICE_CALCULATION_INVALID',
    );
  }

  const discountedSubtotal = merchandiseSubtotal - couponDiscount;

  // Allocate coupon discount deterministically across lines
  const lineCouponDiscounts = allocateCouponDiscountAcrossLines(rawLines, couponDiscount);
  const lines = rawLines.map((line, idx) => ({
    ...line,
    allocatedCouponDiscount: lineCouponDiscounts[idx],
    lineNetSubtotal: line.lineMerchandiseSubtotal - lineCouponDiscounts[idx],
  }));

  // 4. Enforce StoreSettings min/max order amount on discounted merchandise subtotal
  if (discountedSubtotal < settings.order.minOrderAmount) {
    throw new AppError(
      `Minimum order amount of ${settings.order.minOrderAmount} paise is required`,
      400,
      'MIN_ORDER_AMOUNT_NOT_MET',
    );
  }

  if (
    settings.order.maxOrderAmount !== null &&
    settings.order.maxOrderAmount !== undefined &&
    discountedSubtotal > settings.order.maxOrderAmount
  ) {
    throw new AppError(
      `Order amount cannot exceed maximum limit of ${settings.order.maxOrderAmount} paise`,
      400,
      'MAX_ORDER_AMOUNT_EXCEEDED',
    );
  }

  // 5. Resolve shipping quote using the SAME cart, settings, address, and coupon snapshot
  const shippingQuote = await calculateShippingQuote({
    userId,
    addressId,
    couponCode,
    preloadedCart: cart,
    preloadedSettings: settings,
    preloadedCouponPreview: couponPreview,
    preloadedAddress: address,
    session,
  });

  const selectedMethod = shippingQuote.methods.find((m) => m.rateId === shippingRateId);
  if (!selectedMethod || !selectedMethod.eligible) {
    throw new AppError(
      selectedMethod?.unavailableReason
        ? `Selected shipping rate is unavailable (${selectedMethod.unavailableReason})`
        : 'Selected shipping rate is unavailable for this address and cart',
      400,
      'SHIPPING_RATE_UNAVAILABLE',
    );
  }

  const shippingCharge = assertSafeNonNegativeInt(selectedMethod.shippingCharge, 'shippingCharge');
  const shippingDiscount = selectedMethod.freeShippingApplied
    ? assertSafeNonNegativeInt(selectedMethod.baseShippingCharge, 'shippingDiscount')
    : 0;

  // 6. Payment method eligibility and surcharge
  let codCharge = 0;
  if (paymentMethod === 'online') {
    if (!selectedMethod.paymentOptions.onlinePaymentAvailable) {
      throw new AppError(
        'Online payment is not available for this order',
        400,
        'PAYMENT_METHOD_UNAVAILABLE',
      );
    }
  } else if (paymentMethod === 'cod') {
    if (!selectedMethod.paymentOptions.codAvailable) {
      throw new AppError(
        'Cash on Delivery is not available for this order or pincode',
        400,
        'PAYMENT_METHOD_UNAVAILABLE',
      );
    }
    codCharge = assertSafeNonNegativeInt(selectedMethod.paymentOptions.codExtraCharge, 'codCharge');
  } else {
    throw new AppError('Invalid payment method', 400, 'PAYMENT_METHOD_UNAVAILABLE');
  }

  // 7. GST & Tax handling via centralized tax-calculation-service
  const taxMode = settings.tax.taxPricingMode || 'inclusive';
  let taxProductsMap = new Map();
  if (settings.tax.gstRegistered === true || taxMode === 'exclusive') {
    const productIds = [
      ...new Set(lines.map((l) => l.productId).filter((id) => mongoose.isValidObjectId(id))),
    ];
    const products = await Product.find({ _id: { $in: productIds } })
      .select('gstPercent hsnCode')
      .lean();
    taxProductsMap = new Map(products.map((p) => [p._id.toString(), p]));
  }

  const linesForTax = lines.map((l) => {
    const p = taxProductsMap.get(l.productId);
    return {
      ...l,
      gstPercent: p?.gstPercent ?? null,
      hsnCode: p?.hsnCode ?? null,
    };
  });

  const taxResult = calculateOrderTaxBreakdown({
    lines: linesForTax,
    shippingCharge,
    codCharge,
    settings,
    billingAddress,
    shippingAddress: address,
    requireApprovedPolicy: false,
  });

  const additionalTax = taxResult.ready ? taxResult.additionalTax : null;
  const checkoutReady = taxResult.ready;
  const readinessErrors = [...taxResult.readinessErrors];

  if (taxResult.ready && Array.isArray(taxResult.lineBreakdowns)) {
    for (let i = 0; i < lines.length; i += 1) {
      const tb = taxResult.lineBreakdowns[i];
      if (tb) {
        lines[i].taxableValue = tb.taxableValue;
        lines[i].taxAmount = taxMode === 'exclusive' ? tb.taxAmount : 0;
        lines[i].embeddedTaxAmount = tb.taxAmount;
        lines[i].cgstAmount = tb.cgstAmount;
        lines[i].sgstAmount = tb.sgstAmount;
        lines[i].igstAmount = tb.igstAmount;
        lines[i].gstPercent = tb.gstPercent;
        lines[i].hsnCode = tb.hsnCode;
      }
    }
  }

  const grandTotal = checkoutReady
    ? safeAdd(discountedSubtotal, shippingCharge, codCharge, additionalTax)
    : null;
  const totalSavings = safeAdd(productDiscount, couponDiscount, shippingDiscount);

  const previewResult = {
    currency: settings.general.currency,
    itemCount: lines.length,
    totalQuantity,
    lines,
    pricing: {
      mrpTotal,
      productDiscount,
      merchandiseSubtotal,
      couponDiscount,
      discountedSubtotal,
      shippingCharge,
      shippingDiscount,
      codCharge,
      additionalTax,
      grandTotal,
      totalSavings,
    },
    tax: {
      mode: taxMode,
      gstRegistered: settings.tax.gstRegistered,
      additionalTax,
      snapshot: taxResult.taxSnapshot,
    },
    coupon: couponPreview
      ? {
          code: couponPreview.code,
          type: couponPreview.type,
          value: couponPreview.value,
          discount: couponPreview.discount,
        }
      : null,
    shipping: {
      zoneCode: shippingQuote.zone.code,
      zoneName: shippingQuote.zone.name,
      rateId: selectedMethod.rateId,
      rateCode: selectedMethod.code,
      rateName: selectedMethod.name,
      deliveryType: selectedMethod.deliveryType,
      freeShippingApplied: selectedMethod.freeShippingApplied,
      minDeliveryDays: selectedMethod.minDeliveryDays,
      maxDeliveryDays: selectedMethod.maxDeliveryDays,
    },
    paymentMethod,
    checkoutReady,
    readinessErrors,
    calculatedAt: new Date().toISOString(),
  };

  previewResult.checkoutFingerprint = computeCheckoutFingerprint({
    userId,
    address,
    billingAddress: needsDistinctBilling ? billingAddress : null,
    preview: previewResult,
    settings,
  });

  return previewResult;
};

export default {
  assertSafeNonNegativeInt,
  safeAdd,
  safeMultiply,
  allocateCouponDiscountAcrossLines,
  canonicalSerialize,
  computeCheckoutFingerprint,
  calculateCheckoutPricing,
};
